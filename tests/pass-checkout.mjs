// Browser-independent checkout controller. Synthetic accounts and an in-memory API only.
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import bs58 from 'bs58'
globalThis.fetch=async()=>assert.fail('Checkout tests cannot use a live endpoint')
const source=await build({stdin:{resolveDir:process.cwd(),contents:`
 export * from './lib/pass-checkout'
 export * from './lib/pass-offer'
 export {SessionExpired} from './lib/client'
`},write:false,bundle:true,platform:'node',format:'esm'})
const {openPassCheckout,passOffer,passProduct,reviewFor,SessionExpired}=await import(
 'data:text/javascript;base64,'+Buffer.from(source.outputFiles[0].contents).toString('base64'))
const fresh=()=>bs58.encode(crypto.getRandomValues(new Uint8Array(32)))
const wallet=fresh(),recipient=fresh()
const transfer={payer:wallet,recipient,reference:fresh(),blockhash:fresh()}
const chain='solana:mainnet'
const initial=passProduct.startsAt+3600000
let now=initial
Date.now=()=>now
function response(state='pending',sandbox=false,extra={}){
 const canStart=state==='ready'||state==='pending'
 const offer=passOffer({premium:state==='verified',tier:1,paidRewardsDue:0},now,!sandbox&&canStart)
 const order={state,recipient,...(state==='pending'?{transfer,expires:initial+45000,fee:5000}:{}),...extra}
 return {account:wallet,offer,...(sandbox?{sandbox:order}:{checkout:{chain,canStart,...order}})}
}
for(const change of [{account:fresh()},{offer:{...response().offer,lamports:10}},{sandbox:{}},
 {checkout:{...response().checkout,chain:'solana:devnet'}},{passBlock:'paused'}])
 assert.throws(()=>reviewFor({...response(),...change},wallet),/Review unavailable/)

for(const sandbox of [false,true]){
 const calls=[]
 const prefix=sandbox?'passTest':'pass'
 let approvals=0
 const post=async(action,body={})=>{
  calls.push([action,body])
  if(action==='passReview')return response('ready',sandbox)
  if(action===prefix+'Start')return response('pending',sandbox)
  if(action===prefix+'Submit')return response('confirming',sandbox)
  if(action===prefix+'Check')return response('verified',sandbox)
  throw Error('Unexpected request')
 }
 const signer={chain:sandbox?'solana:devnet':chain,async sign(intent){
  assert.deepEqual(intent,transfer)
  approvals++
  return 'offline-response'
 }}
 const c=await openPassCheckout(wallet,post)
 assert.ok(c.view().order.canStart)
 await c.request('Start')
 assert.ok(c.view().order.canSign)
 await c.request('Submit',{...signer,chain:'unrelated'})
 assert.equal(approvals,0)
 await c.request('Submit',{...signer,sign:async()=>{throw Error('Cancelled')}})
 assert.ok(c.view().cancelled)
 assert.equal(calls.length,2)
 await Promise.all([c.request('Submit',signer),c.request('Submit',signer)])
 assert.equal(c.view().order.state,'confirming')
 await c.request('Check')
 assert.equal(c.view().order.state,'verified')
 await c.request('Start')
 assert.equal(approvals,1)
 assert.deepEqual(calls,[
  ['passReview',{}],[prefix+'Start',{}],[prefix+'Submit',{reference:transfer.reference,signed:'offline-response'}],[prefix+'Check',{}]
 ])
 c.close()
}

for(const extra of [{fee:0},{fee:50001},{expires:initial+5000},{recipient:wallet},
 {transfer:{...transfer,payer:fresh()}},{transfer:{...transfer,recipient:fresh()}}]){
 const c=await openPassCheckout(wallet,async()=>response('pending',false,extra))
 assert.equal(c.view().order.canSign,false)
 c.close()
}
for(const interruption of ['closed','expired']){
 const calls=[]
 const c=await openPassCheckout(wallet,async action=>{calls.push(action);return response()})
 await c.request('Submit',{chain,sign:async()=>{
  if(interruption==='closed')c.close()
  else now=initial+45000
  return 'offline-response'
 }})
 assert.deepEqual(calls,['passReview'])
 now=initial
 c.close()
}
for(const reason of ['session','receiver','lost']){
 const c=await openPassCheckout(wallet,async action=>{
  if(action==='passReview')return response('ready')
  if(reason==='session')throw new SessionExpired()
  if(reason==='lost')throw Error('No response')
  return response('pending',false,{recipient:fresh()})
 })
 await c.request('Start')
 if(reason==='lost'){
  assert.equal(c.view().failed,true)
  assert.equal(c.view().order.canStart,false)
 }else assert.equal(c.view().alive,false)
 c.close()
}
console.log('Pass checkout guards, explicit approval, request binding, expiry, cancellation and recovery passed offline.')
