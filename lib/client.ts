// Wallet excerpt. Only the response type is narrowed. Game state and audio are omitted.
import bs58 from 'bs58'
import {checkSignIn} from './signin-message'
import {getWallets} from '@wallet-standard/app'
export type PassSandbox={
 state:'ready'|'unfunded'|'pending'|'confirming'|'verified'|'review'|'expired'
 recipient:string
 fee?:number
 balance?:number
 reserve?:number
 expires?:number
 signature?:string
 transfer?:import('./pass-transfer').PassTransfer
}
export type PassCheckout=PassSandbox & {chain:'solana:mainnet',canStart:boolean}
export type PassBlock='receiving-wallet'|'paused'|'sales-ended'
type Data={passBlock?:PassBlock,checkout?:PassCheckout,passLive?:boolean,sandbox?:PassSandbox,offer?:import('./pass-offer').PassOffer,account?:string,message:string,expires:number}
export class SessionExpired extends Error {
 constructor(){super('Your session expired. Sign in again to continue.')}
}
export async function api(action:string,params:object={}):Promise<Data>{
 const res=await fetch('/api/bowl',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...params}),signal:AbortSignal.timeout(10500)})
 if(res.status===401&&action!=='verify')throw new SessionExpired()
 const result=await res.json().catch(()=>({error:'Please open Bowlana in a new tab.'})) as Data & {error?:string}
 if(result.error||!res.ok)throw Error(result.error||'Please try again.')
 return result
}
export type Signer={name:string,kind?:'device',icon?:string,sign:()=>Promise<void>}
type Account={address:string,chains:readonly string[]}
type Connector={connect:()=>Promise<{accounts:readonly Account[]}>}
type Messenger={signMessage:(input:{account:Account,message:Uint8Array})=>Promise<{signature:Uint8Array,signedMessage:Uint8Array}[]>}
type PubKey={toString():string}
type Extension={
 publicKey?:PubKey
 connect:()=>Promise<{publicKey:PubKey}|void>
 signMessage:(msg:Uint8Array,encoding:string)=>Promise<{signature:Uint8Array}|Uint8Array>
}
export async function auth(wallet:string,sign:(m:Uint8Array<ArrayBuffer>)=>Promise<Uint8Array>){
 const {message,expires}=await api('challenge',{wallet})
 if(!checkSignIn(location.origin,wallet,message,expires))throw Error('Could not confirm the sign-in request. Check the site address and your device clock.')
 const signature=bs58.encode(await sign(new TextEncoder().encode(message)))
 await api('verify',{wallet,signature})
}
export function wallets(){
 const out:Signer[]=[]
 for(const wallet of getWallets().get()){
  const conn=wallet.features['standard:connect'] as Connector
  const msg=wallet.features['solana:signMessage'] as Messenger
  if(!conn||!msg)continue
  out.push({name:wallet.name,icon:wallet.icon,async sign(){
   const account=(await conn.connect()).accounts.find(a=>a.chains.some(x=>x.startsWith('solana:')))
   if(!account)throw Error('Choose a Solana account in your wallet.')
   await auth(account.address,async message=>(await msg.signMessage({account,message}))[0].signature)
  }})
 }
 const w=window as unknown as {phantom?:{solana?:Extension},solflare?:Extension,backpack?:Extension,solana?:Extension & {isPhantom?:boolean,isSolflare?:boolean}}
 const provided:Record<string,Extension|undefined>={
  Phantom:w.phantom?.solana??(w.solana?.isPhantom&&!w.solana.isSolflare?w.solana:undefined),
  Solflare:w.solflare??(w.solana?.isSolflare?w.solana:undefined),
  Backpack:w.backpack,
 }
 if(w.solana&&!Object.values(provided).includes(w.solana)&&!out.length)provided['Browser wallet']=w.solana
 for(const [name,ext] of Object.entries(provided)){
  if(!ext?.connect||!ext.signMessage||out.some(p=>p.name.toLowerCase()===name.toLowerCase()))continue
  out.push({name,async sign(){
   const connected=await ext.connect()
   const key=connected?.publicKey??ext.publicKey
   if(!key)throw Error('Select your Solana account, then reconnect.')
   await auth(key.toString(),async m=>{
    const result=await ext.signMessage(m,'utf8')
    return 'signature' in result?result.signature:result
   })
  }})
 }
 return out
}
