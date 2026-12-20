// Exercise the actual Workers fetch implementation. All outbound requests
// terminate in a local service stub, including a deliberate redirect.
import assert from 'node:assert/strict'
import {Miniflare} from 'miniflare'
import {build} from 'esbuild'
import {ed25519} from '@noble/curves/ed25519.js'
import bs58 from 'bs58'
const fresh=()=>bs58.encode(ed25519.keygen().publicKey)
const recipient=fresh(),payer=fresh(),reference=fresh(),blockhash=fresh()
const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
 import {passRpc} from './lib/pass-finality'
 export default {async fetch(){
  const rpc=passRpc('solana:mainnet')
  const {blockhash}=await rpc.freshBlock(fetch)
  await rpc.checkRecipient(fetch,'${recipient}')
  const quote=await rpc.checkFunds(fetch,{blockhash,recipient:'${recipient}',payer:'${payer}',reference:'${reference}'})
  let rejected=false
  try{await rpc.relay(fetch,'invalid-synthetic-test-data','dummy')}catch{rejected=true}
  return Response.json({quote,rejected})
 }}`},write:false,bundle:true,platform:'browser',format:'esm'})
const calls=[],urls=[]
const mf=new Miniflare({
 script:bundle.outputFiles[0].text,modules:true,compatibilityDate:'2026-03-01',
 outboundService:async req=>{
  urls.push(req.url)
  if(req.url!=='https://api.mainnet-beta.solana.com/')return new Response('Unexpected host',{status:400})
  const {method,id}=await req.json()
  calls.push(method)
  if(method==='sendTransaction')return Response.redirect('https://invalid.example/',307)
  const results={
   getGenesisHash:'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',
   getLatestBlockhash:{value:{blockhash,lastValidBlockHeight:150}},
   getAccountInfo:{value:{owner:'11111111111111111111111111111111',executable:false,lamports:5000000,space:0}},
   getBalance:{value:0},getFeeForMessage:{value:5000},getMinimumBalanceForRentExemption:890880
  }
  return Response.json({jsonrpc:'2.0',id,result:results[method]})
 }
})
try{
 const res=await mf.dispatchFetch('http://localhost/')
 assert.equal(res.status,200)
 assert.deepEqual(await res.json(),{quote:{fee:5000,balance:0,reserve:890880,enough:false},rejected:true})
 assert.equal(calls.length,7)
 assert.deepEqual([...new Set(urls)],['https://api.mainnet-beta.solana.com/'])
 console.log('Worker runtime passed. Mainnet quote and unfunded status verified. Redirect blocked.')
}finally{await mf.dispose()}
