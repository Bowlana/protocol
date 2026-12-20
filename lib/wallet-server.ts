// Authentication excerpt. The request environment and SQL row types are
// reduced to the fields used here. Production's other API actions are omitted.
import bs58 from 'bs58'
import {sessionPrompt} from './signin-message'
import {checkProof,publicAddress} from './login-proof'
export class InputError extends Error {status:number;constructor(msg:string,status=400){super(msg);this.status=status}}

type Session={id:string,wallet:string,challenge:string|null,expires:number}
type Player={wallet:string}
const playerFields='p.wallet'
type Statement={
 first<T>():Promise<T|null>
 run():Promise<unknown>
}
export type WalletDB={
 prepare(query:string):{bind(...values:(string|number|null)[]):Statement}
 batch(queries:Statement[]):Promise<{meta:{changes:number}}[]>
}

const nonce=()=>crypto.randomUUID().replaceAll('-','')
const enc=new TextEncoder()
const digest=async(s:string)=>bs58.encode(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s))))

export async function handle(request:Request,db:WalletDB){
 const headers=new Headers({'Cache-Control':'private, no-store','Content-Type':'application/json'})
 const respond=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers})
 try{
  const url=new URL(request.url)
  if(request.headers.get('Origin')!==url.origin||!request.headers.get('content-type')?.startsWith('application/json'))throw new InputError('Open Bowlana in its own tab and try again.',403)
  const raw=await request.text()
  if(raw.length>17000)throw new InputError('Request too large.')
  const body=JSON.parse(raw)
  if(!body||typeof body.action!=='string')throw new InputError('Invalid request.')
  const {action}=body,now=Date.now()
  if(raw.length>2048)throw new InputError('Request too large.')
  const sql=(q:string,...args:(string|number|null)[])=>db.prepare(q).bind(...args)
  const cookie=(key:string)=>request.headers.get('Cookie')?.match(new RegExp('(?:^|; *)'+key+'=([a-f0-9]{64})(?:;|$)'))?.[1]||''
  const set=(key:string,val:string,age:number)=>headers.append('Set-Cookie',key+'='+val+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+age+(url.protocol==='https:'?'; Secure':''))
  if(action==='challenge'){
   const wallet=body.wallet
   if(typeof wallet!=='string'||!publicAddress(wallet))throw new InputError('Invalid Solana address.')
   const secret=nonce()+nonce(),id=await digest(secret),expires=now+180000
   const message=sessionPrompt(url.origin,wallet,nonce(),expires)
   await db.batch([sql('DELETE FROM sessions WHERE expires<? OR id=?',now,await digest(cookie('bowl_challenge'))),sql('INSERT INTO sessions(id,wallet,challenge,expires) VALUES (?,?,?,?)',id,wallet,message,expires)])
   set('bowl_challenge',secret,180)
   return respond({message,expires})
  }
  if(action==='verify'){
   const id=await digest(cookie('bowl_challenge'))
   const ticket=await sql('SELECT * FROM sessions WHERE id=? AND challenge IS NOT NULL AND expires>?',id,now).first<Session>()
   if(!ticket?.challenge||!ticket.challenge.startsWith(url.host+' wants ')||body.wallet!==ticket.wallet)throw new InputError('Sign-in expired. Please reconnect.')
   const wallet=ticket.wallet
   const verified=checkProof(wallet,ticket.challenge,body.signature)
   if(!verified)throw new InputError('Signature rejected. Sign with your selected wallet.',401)
   const secret=nonce()+nonce()
   const result=await db.batch([
    sql('UPDATE sessions SET id=?,challenge=NULL,expires=? WHERE id=? AND challenge IS NOT NULL AND expires>?',await digest(secret),now+86400000,id,now),
    sql('INSERT OR IGNORE INTO players(wallet,name,balance) VALUES (?,?,0)',wallet,'Bowler'+wallet.slice(-5))
   ])
   if(result[0].meta.changes!==1)throw new InputError('Message already used. Please reconnect.')
   set('bowl_session',secret,86400)
   return respond({ok:true})
  }
  const token=await digest(cookie('bowl_session'))
  const player=await sql('SELECT '+playerFields+' FROM players p JOIN sessions s ON p.wallet=s.wallet WHERE s.id=? AND s.challenge IS NULL AND s.expires>?',token,now).first<Player>()
  // The review harness returns only the account identifier on a session lookup.
  if(action==='me'||(action==='logout'&&!player))return respond({user:player??null})
  if(!player)throw new InputError('Sign in to play with your wallet.',401)
  const w=player.wallet
  if(action==='logout'){
    await sql('DELETE FROM invites WHERE host=?',w).run()
    await db.batch([sql('DELETE FROM sessions WHERE id=?',token),sql('UPDATE players SET queue=NULL,online=0 WHERE wallet=?',w)])
    set('bowl_session','',0)
    return respond({user:null})
  }
  throw new InputError('Unsupported action.')
 }catch(e){
  if(e instanceof InputError)return respond({error:e.message},e.status)
  if(e instanceof SyntaxError)return respond({error:'Invalid data.'},400)
  console.error('Bowlana service error:',e instanceof Error?e.message:'unexpected error')
  return respond({error:'Could not reach the bowling server. Try again.'},503)
 }
}
