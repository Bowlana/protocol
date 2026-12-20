import {DatabaseSync} from 'node:sqlite'
import {checkoutFixture,migrations} from './pass-fixture.mjs'
import {build} from 'esbuild'
import {strict as assert} from 'node:assert'
import {ed25519} from '@noble/curves/ed25519.js'
import {LiteSVM,TransactionMetadata,FailedTransactionMetadata} from 'litesvm'
import {getTransactionDecoder,lamports} from '@solana/kit'
import {Transaction,SystemInstruction} from '@solana/web3.js'
import bs58 from 'bs58'
const files=await build({stdin:{resolveDir:process.cwd(),contents:`
 export {handle as walletHandler} from './lib/wallet-server'
 export {handlePass} from './lib/pass-handler'
 export * from './lib/pass-transfer'
 export * from './lib/pass-sandbox'`},platform:'node',bundle:true,format:'esm',write:false})
const {walletHandler,handlePass,devnetConfig,unsignedPassTransaction}=await import('data:text/javascript;base64,'+Buffer.from(files.outputFiles[0].contents).toString('base64'))
const handle=checkoutFixture(walletHandler,handlePass)
globalThis.fetch=async()=>assert.fail('The sandbox test must never access a live RPC')
let now=Date.UTC(2026,11,20,12)
Date.now=()=>now
const origin='https://bowlana.test'
const tester=ed25519.keygen(),wallet=bs58.encode(tester.publicKey),recipient=bs58.encode(ed25519.keygen().publicKey)
const env={PASS_TEST_MODE:'devnet',PASS_TEST_WALLET:wallet,PASS_TEST_RECIPIENT:recipient}
const config=devnetConfig(env)
assert.ok(config)
for(const field of Object.keys(env))assert.equal(devnetConfig({...env,[field]:undefined}),undefined)
for(const change of [{PASS_TEST_MODE:'mainnet'},{PASS_TEST_RECIPIENT:wallet},{PASS_TEST_WALLET:'bad'}])assert.equal(devnetConfig({...env,...change}),undefined)

function fixture(){
 const db=new DatabaseSync(':memory:')
 for(const migration of migrations)db.exec(migration)
 const wrap=(s,args=[])=>({bind(...xs){return wrap(s,xs)},first(){return s.get(...args)??null},run(){return {meta:s.run(...args)}},all(){return {results:s.all(...args)}}})
 const d1={prepare(q){return wrap(db.prepare(q))},batch(stmts){db.exec('begin');const r=stmts.map(s=>s.run());db.exec('commit');return r}}
 const vm=new LiteSVM().withTransactionHistory(50n)
 const balance=address=>Number(vm.getBalance(address)??0n)
 const f={calls:[],vm,hit:false,valid:true,receipt:null,drop:false,genesis:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',height:80,history:null,balance}
 const rpc=async(url,options)=>{
  assert.equal(url,'https://api.devnet.solana.com')
  assert.equal(options.redirect,'manual')
  const {method,id,params}=JSON.parse(options.body)
  f.calls.push(method)
  const reply=result=>Response.json({jsonrpc:'2.0',id,result})
  if(method==='getGenesisHash')return reply(f.genesis)
  if(method==='getBalance')return reply({value:f.funds??balance(wallet)})
  if(method==='getMinimumBalanceForRentExemption')return reply(890880)
  if(method==='getFeeForMessage')return reply({value:5000})
  if(method==='getLatestBlockhash')return reply({value:{blockhash:vm.latestBlockhash(),lastValidBlockHeight:150}})
  if(method==='isBlockhashValid')return reply({value:f.valid&&params[0]===vm.latestBlockhash()})
  if(method==='sendTransaction'){
   assert.deepEqual(params[1],{encoding:'base64',skipPreflight:false,preflightCommitment:'confirmed',maxRetries:3})
   if(f.drop)throw Error('Network interrupted before arrival')
   const bytes=Buffer.from(params[0],'base64'),decoded=Transaction.from(bytes)
   assert.equal(decoded.instructions.length,1)
   const instruction=decoded.instructions[0]
   const {fromPubkey,toPubkey,lamports:paid}=SystemInstruction.decodeTransfer(instruction)
   assert.equal(fromPubkey.toBase58(),wallet)
   assert.equal(toPubkey.toBase58(),recipient)
   assert.equal(paid,100000000n)
   assert.equal(instruction.keys[2].isSigner,false)
   assert.equal(instruction.keys[2].isWritable,false)
   assert.equal(instruction.keys[2].pubkey.toBase58(),orders().at(-1).reference)
   assert.equal(orders().at(-1).state,'confirming')
   const keys=decoded.compileMessage().accountKeys.map(k=>k.toBase58())
   const balances=()=>keys.map(balance)
   const preBalances=balances()
   const tx=getTransactionDecoder().decode(bytes)
   assert.ok(vm.sendTransaction(tx) instanceof TransactionMetadata)
   const postBalances=balances()
   f.hit=true
   f.receipt={transaction:[params[0],'base64'],meta:{err:null,fee:preBalances[0]-postBalances[0]-100000000,preBalances,postBalances}}
   assert.ok(vm.sendTransaction(tx) instanceof FailedTransactionMetadata)
   assert.deepEqual(balances(),postBalances)
   if(f.loseReply)throw Error('Network interrupted after submission')
   return reply(bs58.encode(bytes.subarray(1,65)))
  }
  if(method==='getTransaction'){
   assert.equal(params[1].commitment,'finalized')
   assert.equal(params[0],orders().at(-1).signature)
   return reply(f.receipt)
  }
  if(method==='getBlockHeight')return reply(f.height)
  if(method==='getSignatureStatuses')return reply({value:[f.history]})
  throw Error('Unexpected RPC '+method)
 }
 async function client(pair){
  const cookies={}
  async function send(action,fields={},expected=200,setting=config){
   const cookie=Object.entries(cookies).map(([k,v])=>k+'='+v).join('; ')
   const response=await handle(new Request(origin+'/api/bowl',{method:'POST',headers:{origin,'content-type':'application/json',cookie},
    body:JSON.stringify({action,...fields})}),d1,setting,rpc)
   for(const entry of response.headers.getSetCookie()){const [k,v]=entry.split(';')[0].split('='); cookies[k]=v}
   const body=await response.text()
   assert.equal(response.status,expected,body)
   return JSON.parse(body)
  }
  if(pair){
   const account=bs58.encode(pair.publicKey)
   const {message}=await send('challenge',{wallet:account})
   const signature=bs58.encode(ed25519.sign(new TextEncoder().encode(message),pair.secretKey))
   await send('verify',{wallet:account,signature})
  }
  return send
 }
 const orders=()=>db.prepare('SELECT * FROM pass_transfers ORDER BY created').all()
 assert.ok(vm.airdrop(wallet,lamports(250000000n)) instanceof TransactionMetadata)
 return {f,client,orders}
}
function approval(transfer,signer=tester){
 const raw=unsignedPassTransaction(transfer)
 raw.set(ed25519.sign(raw.subarray(65),signer.secretKey),1)
 return {reference:transfer.reference,signed:Buffer.from(raw).toString('base64')}
}
{
 const {f,client,orders}=fixture()
 const a=await client(tester),guest=await client(),other=await client(ed25519.keygen())
 await guest('passTestStart',{},401)
 await other('passTestStart',{},403)
 await other('passTestCheck',{},403)
 assert.equal((await other('passReview')).sandbox,undefined)
 await a('passTestStart',{},403,null)
 for(const extra of [{price:1},{network:'mainnet'},{wallet},{paid:true}])await a('passTestStart',extra,400)
 const before=await a('me')
 assert.equal((await a('passReview')).sandbox.state,'ready')
 assert.equal(f.calls.length,0)
 const starts=await Promise.all([a('passTestStart'),a('passTestStart')])
 assert.equal(orders().length,1)
 const {transfer}=starts[0].sandbox
 assert.deepEqual(transfer,starts[1].sandbox.transfer)
 const signed=approval(transfer)
 await other('passTestSubmit',signed,403)
 await a('passTestSubmit',{...signed,price:1},400)
 await a('passTestSubmit',{...signed,reference:wallet},409)
 await a('passTestSubmit',approval(transfer,ed25519.keygen()),400)
 await a('passTestSubmit',approval({...transfer,recipient:bs58.encode(ed25519.keygen().publicKey)}),400)
 await a('passTestSubmit',{...signed,signed:'invalid'},400)
 assert.equal(f.hit,false)
 f.loseReply=true
 await Promise.all([a('passTestSubmit',signed),a('passTestSubmit',signed)])
 assert.equal(f.calls.filter(c=>c==='sendTransaction').length,1)
 assert.equal(f.hit,true)
 assert.equal(f.balance(wallet),149995000)
 assert.equal(f.balance(recipient),100000000)
 assert.equal((await a('passReview')).sandbox.state,'confirming')
 const result=await a('passTestCheck')
 assert.equal(result.sandbox.state,'verified')
 assert.ok(result.sandbox.signature)
 assert.equal(orders()[0].fee,5000)
 assert.equal((await a('passTestStart')).sandbox.state,'verified')
 assert.equal((await a('passTestSubmit',signed)).sandbox.state,'verified')
 assert.equal(f.calls.filter(c=>c==='sendTransaction').length,1)
 assert.deepEqual(before,await a('me'))
 assert.equal((await a('season')).season.premium,false)
 assert.equal((await a('passReview')).offer.canPay,false)
}
{
 const {client,f}=fixture(),a=await client(tester)
 f.genesis='wrong network'
 await a('passTestStart',{},503)
 assert.equal(f.hit,false)
}
{
 const {client,f}=fixture(),a=await client(tester)
 const order=await a('passTestStart')
 now+=46000
 assert.equal((await a('passTestSubmit',approval(order.sandbox.transfer))).sandbox.state,'expired')
 const second=await a('passTestStart')
 assert.notEqual(order.sandbox.transfer.reference,second.sandbox.transfer.reference)
 f.valid=false
 assert.equal((await a('passTestSubmit',approval(second.sandbox.transfer))).sandbox.state,'expired')
 assert.equal(f.hit,false)
}
{
 const {client,f}=fixture(),a=await client(tester)
 const {transfer}=(await a('passTestStart')).sandbox
 f.drop=true
 assert.equal((await a('passTestSubmit',approval(transfer))).sandbox.state,'confirming')
 now+=50000
 assert.equal((await a('passTestCheck')).sandbox.state,'confirming')
 f.height=155;f.history={confirmationStatus:'confirmed'};now+=5000
 assert.equal((await a('passTestCheck')).sandbox.state,'confirming')
 f.history=null;now+=5000
 assert.equal((await a('passTestCheck')).sandbox.state,'expired')
 assert.equal(f.hit,false)
}
{
 const {client,f,orders}=fixture(),a=await client(tester)
 for(const funds of [0,100000000,100005001]){
  f.funds=funds
  const {sandbox} = await a('passTestStart')
  assert.equal(sandbox.state,'unfunded')
  assert.equal(sandbox.transfer,undefined)
  assert.equal(orders().length,0)
 }
 f.funds=250000000
 const {sandbox} = await a('passTestStart')
 assert.equal(sandbox.state,'pending')
 assert.equal(sandbox.fee,5000)
}
console.log('Two-wallet sandbox, signature binding, LiteSVM transfer, exact credit, deduplication, expiry, Devnet isolation and no Premium grant passed.')
