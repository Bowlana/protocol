// Offline integration tests. Host season data and RPC are fixtures. Real wallet
// login, payment actions, receipt SQL, Solana wire format and verifier execute.
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {checkoutFixture,migrations} from './pass-fixture.mjs'
import {build} from 'esbuild'
import {ed25519} from '@noble/curves/ed25519.js'
import {getTransactionDecoder,lamports} from '@solana/kit'
import {Transaction,SystemInstruction} from '@solana/web3.js'
import {LiteSVM,TransactionMetadata} from 'litesvm'
import bs58 from 'bs58'

globalThis.fetch=async()=>assert.fail('The checkout test must never access a live RPC')
const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
 export {handle as walletHandler} from './lib/wallet-server'
 export {handlePass} from './lib/pass-handler'
 export {unsignedPassTransaction} from './lib/pass-transfer'
 export {mainnetConfig} from './lib/pass-mainnet'
 export {devnetConfig} from './lib/pass-sandbox'
 export {passProduct} from './lib/pass-offer'
`},write:false,bundle:true,platform:'node',format:'esm'})
const {walletHandler,handlePass,unsignedPassTransaction,mainnetConfig,devnetConfig,passProduct}=await import(
 'data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text+'\n//# sourceURL=bowlana-pass-tests.mjs').toString('base64'))
const mainnet='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
const devnet='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
const amount=100_000_000,fee=5_000,initial=250_000_000
const buyer=ed25519.keygen(),merchant=ed25519.keygen(),stranger=ed25519.keygen()
const pub=pair=>bs58.encode(pair.publicKey)
const payer=pub(buyer),recipient=pub(merchant)
const env={PASS_MAINNET_MODE:'live',PASS_MAINNET_RECIPIENT:recipient}
const live=mainnetConfig(env)
const paused=mainnetConfig({...env,PASS_MAINNET_MODE:'paused'})
const test=devnetConfig({PASS_TEST_MODE:'devnet',PASS_TEST_WALLET:payer,PASS_TEST_RECIPIENT:recipient})
assert.ok(live&&test&&paused)
assert.equal(paused.live,false)
const ambiguous={...env,PASS_TEST_MODE:'devnet',PASS_TEST_WALLET:payer,PASS_TEST_RECIPIENT:recipient}
assert.equal(mainnetConfig(ambiguous),undefined)
assert.equal(devnetConfig(ambiguous),undefined)
for(const url of ['garbage','http://example.test','https://user@example.test','https://example.test/#wrong']){
 assert.equal(mainnetConfig({...env,PASS_MAINNET_RPC:url}),undefined)
}
assert.equal(passProduct.lamports,amount)
for(const mode of [undefined,'','true','devnet','LIVE'])assert.ok(!mainnetConfig({...env,PASS_MAINNET_MODE:mode}))
for(const value of [undefined,'','bad','11111111111111111111111111111111']){
 assert.ok(!mainnetConfig({...env,PASS_MAINNET_RECIPIENT:value}))
}
const handle=checkoutFixture(walletHandler,handlePass)
let now
Date.now=()=>now
function approval(transfer,signer=buyer){
 const raw=unsignedPassTransaction(transfer)
 raw.set(ed25519.sign(raw.subarray(65),signer.secretKey),1)
 return {reference:transfer.reference,signed:Buffer.from(raw).toString('base64')}
}

async function scenario(run){
 now=passProduct.startsAt+86_400_000
 const db=new DatabaseSync(':memory:')
 for(const migration of migrations)db.exec(migration)
 const query=(s,args=[])=>({
  bind(...vals){return query(s,vals)},first(){return s.get(...args)??null},
  run(){return {meta:s.run(...args)}},all(){return {results:s.all(...args)}}
 })
 const d1={prepare(sql){return query(db.prepare(sql))},batch(stmts){
  db.exec('BEGIN')
  try{const results=stmts.map(stmt=>stmt.run());db.exec('COMMIT');return results}
  catch(error){db.exec('ROLLBACK');throw error}
 }}
 const orders=()=>db.prepare('SELECT * FROM pass_transfers ORDER BY rowid').all()
 const vm=new LiteSVM().withTransactionHistory(50n)
 const balance=address=>Number(vm.getBalance(address)??0n)
 for(const account of [payer,recipient,pub(stranger)]){
  assert.ok(vm.airdrop(account,lamports(BigInt(initial))) instanceof TransactionMetadata)
 }
 const rpc={calls:[],sends:0,genesis:mainnet,valid:true,height:80,history:null,receipt:null,
  account:{owner:'11111111111111111111111111111111',data:['','base64'],space:0,executable:false,lamports:initial}}
 // Record any failed mock assertion even if a transport exception is caught
 // by the application's intentional response-loss recovery logic.
 let rpcFailure
 async function transport(url,options){
  try{
   assert.equal(url,'https://api.mainnet-beta.solana.com')
   assert.equal(options.redirect,'manual')
   const {method,id,params}=JSON.parse(options.body)
   rpc.calls.push(method)
   if(rpc.unavailable===method)return new Response('Unavailable',{status:503})
   const reply=result=>Response.json({jsonrpc:'2.0',id,result})
   switch(method){
    case 'getGenesisHash':return reply(rpc.genesis)
    case 'getAccountInfo':
     assert.equal(params[0],recipient)
     assert.equal(params[1].commitment,'finalized')
     return reply({value:rpc.account})
    case 'getLatestBlockhash':return reply({value:{blockhash:vm.latestBlockhash(),lastValidBlockHeight:150}})
    case 'getBalance':return reply({value:rpc.funds??balance(params[0])})
    case 'getFeeForMessage':return reply({value:rpc.fee??fee})
    case 'getMinimumBalanceForRentExemption':return reply(890_880)
    case 'isBlockhashValid':return reply({value:rpc.valid&&params[0]===vm.latestBlockhash()})
    case 'getBlockHeight':return reply(rpc.height)
    case 'getSignatureStatuses':
     assert.equal(params[1].searchTransactionHistory,true)
     return reply({value:[rpc.history]})
    case 'getTransaction':
     assert.equal(params[1].commitment,'finalized')
     assert.equal(params[1].encoding,'base64')
     if(rpc.probing)assert.equal(bs58.decode(params[0]).length,64)
     else assert.equal(params[0],orders().find(row=>row.chain==='solana:mainnet'&&row.slot)?.signature)
     if(rpc.onLookup)await rpc.onLookup()
     return reply(rpc.receipt)
    case 'sendTransaction':{
     rpc.sends++
     assert.equal(params[1].skipPreflight,false)
     assert.equal(params[1].encoding,'base64')
     const bytes=Buffer.from(params[0],'base64'),decoded=Transaction.from(bytes)
     const signature=bs58.encode(bytes.subarray(1,65))
     const order=orders().find(row=>row.signature===signature)
     assert.equal(order?.state,'confirming')
     assert.equal(order.chain,'solana:mainnet')
     assert.equal(decoded.feePayer.toBase58(),payer)
     assert.equal(decoded.instructions.length,1)
     const ix=decoded.instructions[0]
     const transfer=SystemInstruction.decodeTransfer(ix)
     assert.equal(transfer.fromPubkey.toBase58(),payer)
     assert.equal(transfer.toPubkey.toBase58(),recipient)
     assert.equal(transfer.lamports,BigInt(amount))
     assert.equal(ix.keys.length,3)
     assert.equal(ix.keys[2].pubkey.toBase58(),order.reference)
     assert.ok(!ix.keys[2].isSigner&&!ix.keys[2].isWritable)
     if(rpc.drop)throw Error('Disconnected before broadcast')
     const keys=decoded.compileMessage().accountKeys.map(k=>k.toBase58())
     const preBalances=keys.map(balance)
     assert.ok(vm.sendTransaction(getTransactionDecoder().decode(bytes)) instanceof TransactionMetadata)
     const postBalances=keys.map(balance)
     rpc.receipt={transaction:[params[0],'base64'],meta:{err:null,fee,preBalances,postBalances}}
     if(rpc.loseReply)throw Error('Disconnected after broadcast')
     return reply(signature)
    }
    default:assert.fail('Unexpected RPC '+method)
   }
  }catch(error){if(error instanceof assert.AssertionError)rpcFailure=error;throw error}
 }
 async function client(keys){
  const cookies={}
  async function api(action,fields={},expected=200,config=live,background){
   const cookie=Object.entries(cookies).map(([k,v])=>k+'='+v).join('; ')
   const origin='https://bowlana.test'
   const response=await handle(new Request(origin+'/api/bowl',{method:'POST',
    headers:{origin,'content-type':'application/json',cookie},body:JSON.stringify({action,...fields})}),d1,config,transport,background)
   if(rpcFailure)throw rpcFailure
   for(const entry of response.headers.getSetCookie()){const [k,v]=entry.split(';')[0].split('=');cookies[k]=v}
   const body=await response.text()
   assert.match(response.headers.get('cache-control')??'',/no-store/)
   assert.ok([expected].flat().includes(response.status),action+' returned '+response.status+' '+body.slice(0,200))
   assert.doesNotMatch(body,/"(?:signed|secretKey|privateKey|PASS_MAINNET_MODE|rpcUrl|signedTransaction)"\s*:/)
   if(fields.signed)assert.ok(!body.includes(fields.signed))
   return JSON.parse(body)
  }
  if(keys){
   const wallet=pub(keys)
   const {message}=await api('challenge',{wallet})
   const signature=bs58.encode(ed25519.sign(new TextEncoder().encode(message),keys.secretKey))
   await api('verify',{wallet,signature})
  }
  return api
 }
 try{await run({db,client,api:await client(buyer),rpc,balance,orders})}
 finally{db.close()}
}

// Access, opt-in and network boundaries.
await scenario(async({api,client,rpc,orders})=>{
 const guest=await client()
 await guest('passStart',{},401)
 assert.deepEqual(await guest('passInfo'),{passLive:true})
 const treasury=await client(merchant)
 const receiver=await treasury('passReview')
 assert.equal(receiver.passBlock,'receiving-wallet')
 assert.equal(receiver.account,recipient)
 assert.equal(receiver.offer.canPay,false)
 assert.equal(receiver.offer.chargeLamports,0)
 assert.equal(receiver.checkout,undefined)
 assert.equal(receiver.sandbox,undefined)
 assert.equal((await treasury('passReview',{},200,paused)).passBlock,'paused')
 await treasury('passStart',{},403)
 await treasury('passSubmit',{reference:'invalid',signed:'invalid'},403)
 await api('passReview',{passBlock:'receiving-wallet'},400)
 for(const config of [null,test,paused]){
  assert.deepEqual(await guest('passInfo',{},200,config),{passLive:false})
  const review=await api('passReview',{},200,config)
  assert.equal(review.checkout,undefined)
  assert.equal(review.passBlock,config===paused?'paused':undefined)
  assert.equal(review.offer.canPay,false)
  assert.equal(review.offer.chargeLamports,0)
  await api('passStart',{},403,config)
 }
 const review=await api('passReview')
 assert.equal(review.passBlock,undefined)
 assert.equal(review.sandbox,undefined)
 assert.equal(review.account,payer)
 assert.equal(review.offer.canPay,true)
 assert.equal(review.offer.chargeLamports,amount)
 assert.equal(review.checkout.chain,'solana:mainnet')
 assert.equal(review.checkout.state,'ready')
 assert.equal(review.checkout.canStart,true)
 assert.equal(review.checkout.recipient,recipient)
 await api('passTestStart',{},403)
 for(const field of [{wallet:pub(stranger)},{price:1},{recipient:payer},{network:'devnet'},{premium:true}]){
  await api('passStart',field,400)
 }
 assert.equal(orders().length,0)
 assert.equal(rpc.calls.length,0)
})
await scenario(async({api,rpc,orders})=>{
 rpc.genesis=devnet
 await api('passStart',{},503)
 assert.equal(orders().length,0)
 assert.equal(rpc.sends,0)
})
await scenario(async({api,rpc,orders})=>{
 const valid=rpc.account
 for(const account of [null,{...valid,executable:true},{...valid,space:32},{...valid,owner:payer},{...valid,lamports:0}]){
  rpc.account=account
  await api('passStart',{},503)
 }
 assert.equal(orders().length,0)
 assert.equal(rpc.sends,0)
})
await scenario(async({api,rpc,orders})=>{
 for(const funds of [0,amount,amount+fee+1]){
  rpc.funds=funds
  const {checkout}=await api('passStart')
  assert.equal(checkout.state,'unfunded')
  assert.equal(checkout.transfer,undefined)
  assert.equal(orders().length,0)
 }
 assert.equal(rpc.sends,0)
})

// The deployment probe checks the production protocol without creating a payable order.
await scenario(async({api,rpc,orders,client})=>{
 const vars={...env,PASS_MAINNET_MODE:'paused',PASS_TEST_WALLET:payer,PASS_MAINNET_RPC:'https://api.mainnet-beta.solana.com'}
 const config=mainnetConfig(vars)
 const other=await client(stranger)
 await api('passProbe',{},403,paused)
 await api('passProbe',{},403,mainnetConfig({...vars,PASS_MAINNET_MODE:'live'}))
 await other('passProbe',{},403,config)
 await api('passProbe',{recipient:payer},400,config)
 await api('passStart',{},403,config)
 assert.equal(rpc.calls.length,0)
 rpc.probing=true
 for(const value of [0,initial]){
  rpc.funds=value
  const result=await api('passProbe',{},200,config)
  assert.deepEqual(result,{chain:'solana:mainnet',recipient,price:amount,fee,reserve:890880,unfunded:value===0,receiptLookup:true,helius:false})
 }
 rpc.valid=false
 await api('passProbe',{},503,config)
 assert.equal(rpc.sends,0)
 assert.equal(orders().length,0)
})
// Simultaneous tabs, invalid inputs, response loss and recovery at a new login.
await scenario(async({api,client,rpc,balance,orders})=>{
 const other=await client(stranger)
 await api('season',{op:'claim',key:'p0'},400)
 const a=await client(buyer)
 const [first,second]=await Promise.all([api('passStart'),a('passStart')])
 assert.equal(orders().length,1)
 assert.deepEqual(first.checkout,second.checkout)
 const {transfer}=first.checkout
 assert.equal(transfer.payer,payer)
 assert.equal(transfer.recipient,recipient)
 assert.equal(first.checkout.fee,fee)
 const signed=approval(transfer)
 await other('passSubmit',signed,[403,409])
 await api('passSubmit',{...signed,paid:true},400)
 await api('passSubmit',{...signed,reference:pub(stranger)},409)
 await api('passSubmit',approval(transfer,stranger),400)
 await api('passSubmit',approval({...transfer,recipient:pub(stranger)}),400)
 await api('passSubmit',{...signed,signed:'invalid'},400)
 assert.equal(rpc.sends,0)
 rpc.loseReply=true
 await Promise.all([api('passSubmit',signed),a('passSubmit',signed)])
 assert.equal(rpc.sends,1)
 assert.equal(balance(payer),initial-amount-fee)
 assert.equal(balance(recipient),initial+amount)
 assert.equal((await api('season')).season.premium,false)
 const restored=await client(buyer)
 assert.equal((await restored('passReview')).checkout.state,'confirming')
 // The free reward lands while the receipt lookup is in flight. Granting
 // Premium must preserve changes made by another active session.
 rpc.onLookup=async()=>{
  delete rpc.onLookup
  await api('season',{op:'claim',key:'r0'})
 }
 const receipt=await restored('passCheck')
 assert.equal(receipt.checkout.state,'verified')
 assert.equal(receipt.checkout.signature,orders()[0].signature)
 assert.equal(receipt.checkout.fee,fee)
 assert.equal(orders()[0].state,'verified')
 assert.ok(!JSON.stringify(orders()).includes(signed.signed))
 const permanent=await client(buyer)
 const owned=await permanent('passReview')
 assert.equal(owned.offer.phase,'owned')
 assert.equal(owned.offer.canPay,false)
 assert.equal(owned.offer.chargeLamports,0)
 assert.equal(owned.checkout.signature,receipt.checkout.signature)
 const season=(await permanent('season')).season
 assert.equal(season.premium,true)
 assert.ok(season.owned.includes('r0'))
 assert.equal(season.balance,100)
 assert.equal((await other('season')).season.premium,false)
 await other('season',{op:'claim',key:'p0'},400)
 const grant=await permanent('season',{op:'claim',key:'p0'})
 assert.ok(grant.season.owned.includes('p0'))
 await permanent('season',{op:'claim',key:'p0'},400)
 await permanent('passStart',{},403)
 await permanent('passSubmit',signed,403)
 assert.equal(rpc.sends,1)
 assert.equal(orders().length,1)
 assert.equal(balance(recipient),initial+amount)
})

await scenario(async({api,rpc})=>{
 const {checkout}=await api('passStart')
 const signed=approval(checkout.transfer)
 rpc.genesis=devnet
 await api('passSubmit',signed,503)
 assert.equal(rpc.sends,0)
 rpc.genesis=mainnet
 now=checkout.expires+1
 assert.equal((await api('passSubmit',signed)).checkout.state,'expired')
 const second=(await api('passStart')).checkout
 assert.notEqual(second.transfer.reference,checkout.transfer.reference)
 await api('passSubmit',signed,409)
 rpc.valid=false
 assert.equal((await api('passSubmit',approval(second.transfer))).checkout.state,'expired')
 assert.equal(rpc.sends,0)
})

// Do not start a second payment while confirmation or history is ambiguous.
await scenario(async({api,rpc})=>{
 const {checkout}=await api('passStart')
 rpc.drop=true
 await api('passSubmit',approval(checkout.transfer))
 now+=90_000
 assert.equal((await api('passCheck')).checkout.state,'confirming')
 rpc.height=155
 rpc.history={confirmationStatus:'confirmed'}
 now+=5000
 assert.equal((await api('passCheck')).checkout.state,'confirming')
 assert.equal((await api('passStart')).checkout.state,'confirming')
 assert.equal(rpc.sends,1)
 assert.equal((await api('season')).season.premium,false)
})
await scenario(async({api,rpc})=>{
 const {checkout}=await api('passStart')
 await api('passSubmit',approval(checkout.transfer))
 rpc.genesis=devnet
 await api('passCheck',{},503)
 assert.equal((await api('season')).season.premium,false)
 rpc.genesis=mainnet
 rpc.receipt.meta.postBalances[1]--
 now+=5000
 assert.equal((await api('passCheck')).checkout.state,'review')
 assert.equal((await api('season')).season.premium,false)
 assert.equal(rpc.sends,1)
})
await scenario(async({api,rpc,orders})=>{
 const {checkout}=await api('passStart')
 await api('passSubmit',approval(checkout.transfer))
 rpc.receipt.meta.err={InstructionError:[0,'InsufficientFunds']}
 await api('passCheck')
 assert.notEqual(orders()[0].state,'verified')
 assert.equal((await api('season')).season.premium,false)
})
await scenario(async({client,rpc,orders})=>{
 for(const instant of [passProduct.startsAt-1,passProduct.endsAt-300_000,passProduct.endsAt]){
  now=instant
  const user=await client(buyer)
  const {offer,passBlock}=await user('passReview')
  assert.equal(passBlock,instant===passProduct.endsAt-300_000?'sales-ended':undefined)
  assert.equal(offer.canPay,false)
  assert.equal(offer.chargeLamports,0)
  await user('passStart',{},403)
 }
 assert.equal(orders().length,0)
 assert.equal(rpc.sends,0)
})
// The emergency pause forbids starts and submissions while allowing recovery
// of payments already sent. Unavailable RPCs never count as a failed payment.
await scenario(async({api,rpc,orders})=>{
 for(const invalid of [0,50_001]){
  rpc.fee=invalid
  await api('passStart',{},503)
  assert.equal(orders().length,0)
 }
 rpc.fee=fee
 rpc.unavailable='getBalance'
 await api('passStart',{},503)
 assert.equal(orders().length,0)
 rpc.unavailable=null
 const request=approval((await api('passStart')).checkout.transfer)
 const closed=await api('passReview',{},200,paused)
 assert.equal(closed.passBlock,'paused')
 assert.equal(closed.offer.canPay,false)
 assert.equal(closed.checkout?.transfer,undefined)
 await api('passSubmit',request,403,paused)
 rpc.unavailable='isBlockhashValid'
 await api('passSubmit',request,503)
 assert.equal(rpc.sends,0)
 rpc.unavailable=null
 await api('passSubmit',request)
 await api('passStart',{},403,paused)
 await api('passSubmit',request,403,paused)
 rpc.unavailable='getTransaction'
 await api('passCheck',{},503,paused)
 assert.equal((await api('season')).season.premium,false)
 assert.equal((await api('passReview',{},200,paused)).checkout.state,'confirming')
 rpc.unavailable=null
 now+=5000
 const receipt=await api('passCheck',{},200,paused)
 assert.equal(receipt.passBlock,undefined)
 assert.equal(receipt.checkout.state,'verified')
 assert.equal(receipt.checkout.canStart,false)
 assert.equal(receipt.offer.canPay,false)
 assert.equal((await api('season',{},200,paused)).season.premium,true)
 assert.equal(rpc.sends,1)
})

// Roll back a receipt commit if the entitlement write fails, then recover.
await scenario(async({api,db,orders,rpc})=>{
 const request=approval((await api('passStart')).checkout.transfer)
 await api('passSubmit',request)
 db.exec("CREATE TRIGGER reject_update BEFORE UPDATE OF winter ON players BEGIN SELECT RAISE(ABORT,'test rollback'); END;")
 await api('passCheck',{},503)
 assert.equal(orders()[0].state,'confirming')
 assert.equal((await api('season')).season.premium,false)
 db.exec('DROP TRIGGER reject_update')
 now+=5000
 await api('passCheck')
 assert.equal(orders()[0].state,'verified')
 assert.equal((await api('season')).season.premium,true)
 assert.equal(rpc.sends,1)
})

// A pre-cutoff transfer may still finalize after sales close.
await scenario(async({client,rpc})=>{
 now=passProduct.endsAt-305_000
 const api=await client(buyer)
 const {checkout}=await api('passStart')
 assert.equal(checkout.expires,passProduct.endsAt-300_000)
 const request=approval(checkout.transfer)
 await api('passSubmit',request)
 now+=5000
 assert.equal((await api('passInfo')).passLive,false)
 await api('passSubmit',request,403)
 await api('passStart',{},403)
 assert.equal((await api('passCheck')).checkout.state,'verified')
 assert.equal((await api('season')).season.premium,true)
 assert.equal(rpc.sends,1)
})

// A buyer closing the sheet cannot cancel the worker's finality check.
await scenario(async({api,rpc,orders})=>{
 const jobs=[]
 const request=approval((await api('passStart')).checkout.transfer)
 const originalTimer=globalThis.setTimeout
 try{
  const delays=[]
  globalThis.setTimeout=(fn,millis)=>delays.push(()=>{now+=millis;fn()})
  await api('passSubmit',request,200,live,job=>jobs.push(job))
  await api('passSubmit',request,200,live,job=>jobs.push(job))
  assert.equal(jobs.length,1)
  assert.equal(delays.length,1)
  globalThis.setTimeout=originalTimer
  delays[0]()
  await Promise.all(jobs)
 }finally{globalThis.setTimeout=originalTimer}
 assert.equal(orders()[0].state,'verified')
 assert.equal((await api('season')).season.premium,true)
 assert.equal(rpc.sends,1)
})
console.log('Mainnet checkout passed offline: sign-in, fixed price, real SVM execution, deduplication, finality, recovery, Premium and reward claims.')
