// Payment branch of the game API. Session lookup and season summaries are host adapters.
// Load both from server-side records. Never trust a wallet or eligibility sent in JSON.
import type {D1Database,PassSeason} from './pass-contracts'
import {InputError} from './league-server'
import {mainnetPass,probePass,onSale,type MainnetConfig,type Background} from './pass-mainnet'
import {testPass,type SandboxConfig} from './pass-sandbox'
import {lastOrderAt,passOffer} from './pass-offer'

export type PassHost={
 authenticatedWallet:(request:Request)=>Promise<string|undefined>
 readSeason:(wallet:string,now:number)=>Promise<PassSeason>
}
export async function handlePass(request:Request,db:D1Database,host:PassHost,
 config:SandboxConfig|MainnetConfig|undefined,send:typeof fetch,background?:Background){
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
  const live=config&&'chain' in config?config:undefined
  const passLive=onSale(live,now)
  if(action==='passInfo')return respond({passLive})
  if(raw.length>2048)throw new InputError('Request too large.')
  const w=await host.authenticatedWallet(request)
  if(!w)throw new InputError('Sign in to play with your wallet.',401)
  const {readSeason}=host
  if(['passProbe','passReview','passStart','passSubmit','passCheck','passTestStart','passTestCheck','passTestSubmit'].includes(action)){
   const submission=action==='passTestSubmit'||action==='passSubmit'
   if(submission?(Object.keys(body).length!==3||typeof body.reference!=='string'||typeof body.signed!=='string'):
     Object.keys(body).length!==1)throw new InputError('Invalid transfer request.')
   const test=config&&'tester' in config&&config.tester===w?config:undefined
   const season=await readSeason(w,now)
   const offer=passOffer(season,now)
   const input=submission?{reference:body.reference,signed:body.signed}:undefined
   try{
    if(action==='passProbe')return respond(await probePass(live,w,send))
    if(live&&!action.startsWith('passTest')){
     const checkout=await mainnetPass(db,live,w,season.premium,action,now,send,input,background)
     if(checkout?.state==='verified')season.premium=true
     // Keep the public availability signal separate from an account-specific block.
     // Existing receipts always take priority over a reason that would hide recovery.
     const passBlock=checkout||offer.phase!=='preview'?undefined:
      now>=lastOrderAt?'sales-ended':!live.live?'paused':w===live.recipient?'receiving-wallet':undefined
     return respond({account:w,offer:passOffer(season,now,checkout?.canStart),checkout,passBlock})
    }
    if(test&&(action.startsWith('passTest')||action==='passReview')&&(offer.phase==='preview'||action==='passTestCheck'))
     return respond({account:w,offer,sandbox:await testPass(db,test,action,now,send,input)})
    if(action==='passReview')return respond({account:w,offer})
    throw new InputError('Checkout unavailable.',403)
   }catch(e){
    if(e instanceof InputError)throw e
    const known=['Wrong Solana network','Missing block','Could not quote the transfer','Receiving wallet unavailable','Invalid pass transfer','Could not check block']
    console.error('Battle Pass payment',action,e instanceof Error&&known.includes(e.message)?e.message:'unavailable')
    throw new InputError('Unable to verify checkout. Check the receipt before trying again.',503)
   }
  }
  throw new InputError('Unsupported action.')
 }catch(e){
  if(e instanceof InputError)return respond({error:e.message},e.status)
  if(e instanceof SyntaxError)return respond({error:'Invalid data.'},400)
  return respond({error:'Checkout unavailable.'},503)
 }
}
