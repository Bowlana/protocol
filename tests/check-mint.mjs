// Offline only. Fabricated bytes never leave this process or represent a wallet.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import bs58 from 'bs58'
import {TOKEN_PROGRAM_ADDRESS} from '@solana-program/token'
import {inspectMint,token2022} from '../scripts/check-mint.mjs'

const genesis='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
const synthetic=bs58.encode(Buffer.alloc(32,0xd3))
const marker='offline-fixture-private-value'
const custom='https://rpc.invalid/rpc?trace='+marker
const calls=[]
let cases=0
globalThis.fetch=()=>{throw Error('Network disabled for fixtures')}

async function fixture(options={}){
 const {decimals=6,supply=1_000_000_000n*10n**BigInt(decimals),mint=synthetic,
  rpcUrl=custom,mutate=()=>{},amend=()=>{},failAt=0}=options
 const raw=Buffer.alloc(82)
 raw.writeBigUInt64LE(supply,36)
 raw[44]=decimals
 raw[45]=1
 mutate(raw)
 const account={owner:TOKEN_PROGRAM_ADDRESS,space:82,data:[raw.toString('base64'),'base64'],lamports:1500000,executable:false}
 calls.length=0
 const fetchImpl=async(url,request)=>{
  const body=JSON.parse(request.body)
  calls.push({url:url.href,body,request})
  if(body.id===failAt)throw Error('Connection failed '+url.href)
  const packet={id:body.id,jsonrpc:'2.0',result:body.id===1?genesis:{context:{slot:123456},value:account}}
  const special=amend(packet,body.id)
  return special instanceof Response?special:Response.json(packet)
 }
 const result=await inspectMint(mint,{rpcUrl:options.useDefault?undefined:rpcUrl,fetchImpl})
 assert.ok(!JSON.stringify(result).includes(marker))
 assert.ok(!JSON.stringify(result).includes('https://'))
 const expected=[
  {jsonrpc:'2.0',id:1,method:'getGenesisHash',params:[]},
  {jsonrpc:'2.0',id:2,method:'getAccountInfo',params:[mint,{encoding:'base64',commitment:'finalized'}]}
 ]
 assert.deepEqual(calls.map(c=>c.body),expected.slice(0,calls.length))
 for(const {url,request} of calls){
  assert.equal(url,options.useDefault?'https://api.mainnet-beta.solana.com/':custom)
  assert.equal(request.method,'POST')
  assert.equal(request.redirect,'error')
  assert.equal(request.credentials,'omit')
  assert.ok(request.signal instanceof AbortSignal)
 }
 cases++
 return result
}
async function blocked(options,reason,requests=2){
 const r=await fixture(options)
 assert.equal(r.status,'BLOCK',reason)
 assert.ok(r.blockers.includes(reason),JSON.stringify(r))
 assert.equal(calls.length,requests)
 return r
}
for(const decimals of [3,6,9]){
 const r=await fixture({decimals,useDefault:decimals===3})
 assert.equal(r.status,'REVIEW_REQUIRED')
 assert.equal(calls.length,2)
 assert.deepEqual(r.blockers,[])
 assert.deepEqual(r.policy,{arenas:20,expectedRaw:'1000000000'+'0'.repeat(decimals)})
 assert.deepEqual(r.observed,{mint:synthetic,slot:123456,decimals,supplyRaw:r.policy.expectedRaw,
  mintAuthority:'disabled',freezeAuthority:'disabled'})
}
for(const decimals of [0,1,2])await blocked({decimals},'INEXACT_EIGHTHS')
for(const decimals of [10,255])await blocked({decimals,supply:1n},'UNSUPPORTED_DECIMALS')
for(const supply of [1n,10n**18n-1n,10n**18n+1n,(1n<<64n)-1n])
 await blocked({supply,decimals:9},'LAUNCH_SUPPLY_MISMATCH')
await blocked({supply:0n},'ZERO_SUPPLY')
for(const [offset,reason] of [[0,'ACTIVE_MINT_AUTHORITY'],[46,'ACTIVE_FREEZE_AUTHORITY']]){
 await blocked({mutate:b=>{b[offset]=1}},reason)
 await blocked({mutate:b=>{b[offset+1]=1}},'INVALID_AUTHORITY_TAG')
}
const active=await blocked({mutate:b=>{b[0]=1;b[46]=1}},'ACTIVE_MINT_AUTHORITY')
assert.ok(active.blockers.includes('ACTIVE_FREEZE_AUTHORITY'))
for(const value of [0,2])await blocked({mutate:b=>{b[45]=value}},'MINT_NOT_INITIALIZED')
for(const mint of ['',synthetic+' ',marker,'1'.repeat(32),'1'.repeat(31),TOKEN_PROGRAM_ADDRESS,genesis])
 await blocked({mint},'EXPECTED_PUBLIC_MINT',0)
await blocked({mint:'So11111111111111111111111111111111111111112'},'NATIVE_MINT',0)
for(const rpcUrl of ['','not-an-endpoint','http://rpc.invalid','https://rpc.invalid/#fragment',custom+'\n'])
 await blocked({rpcUrl},'INVALID_HTTPS_RPC_URL',0)
const withAuth=new URL(custom)
withAuth.username=marker
await blocked({rpcUrl:withAuth.href},'INVALID_HTTPS_RPC_URL',0)
await blocked({amend:d=>{d.result='wrong'}},'WRONG_GENESIS',1)
await blocked({amend:d=>{d.error={message:custom}}},'INVALID_RPC_RESPONSE',1)
await blocked({amend:d=>{d.id=2}},'INVALID_RPC_RESPONSE',1)
await blocked({amend:d=>{d.jsonrpc='1.0'}},'INVALID_RPC_RESPONSE',1)
await blocked({amend:()=>new Response(custom,{status:503})},'RPC_HTTP_FAILURE',1)
await blocked({amend:()=>new Response(' '.repeat(16385))},'RPC_RESPONSE_TOO_LARGE',1)
await blocked({amend:()=>new Response(custom)},'INCOMPLETE_INSPECTION',1)
for(const failAt of [1,2])await blocked({failAt},'INCOMPLETE_INSPECTION',failAt)
const change=fn=>({amend:(d,id)=>{if(id===2)fn(d.result)}})
await blocked(change(r=>{r.context.slot=0}),'INVALID_FINALIZED_CONTEXT')
await blocked(change(r=>{r.value=null}),'MISSING_OR_INVALID_ACCOUNT')
await blocked(change(r=>{r.value.executable=true}),'MISSING_OR_INVALID_ACCOUNT')
await blocked(change(r=>{r.value.lamports=0}),'MISSING_OR_INVALID_ACCOUNT')
await blocked(change(r=>{r.value.owner=marker}),'UNSUPPORTED_TOKEN_PROGRAM')
await blocked(change(r=>{r.value.space=165}),'INVALID_MINT_LAYOUT')
await blocked(change(r=>{r.value.data[1]='jsonParsed'}),'INVALID_MINT_LAYOUT')
await blocked(change(r=>{r.value.data[0]='!'.repeat(112)}),'INVALID_MINT_DATA')
await blocked(change(r=>{r.value.data[0]=Buffer.alloc(83).toString('base64')}),'INVALID_MINT_DATA')

const tlv=(id,value)=>Buffer.concat([Buffer.from([id,0,value.length&255,value.length>>8]),value])
const identity=Buffer.concat([Buffer.alloc(32),Buffer.from(bs58.decode(synthetic))])
const pointer=tlv(18,identity),metadata=tlv(19,Buffer.concat([identity,Buffer.alloc(16)]))
const modern=(records=[],edit=()=>{})=>change(r=>{
 const a=r.value
 a.owner=token2022
 const b=Buffer.concat([Buffer.from(a.data[0],'base64'),...(records.length?[Buffer.alloc(83),Buffer.of(1),...records]:[])])
 edit(b);a.space=b.length;a.data[0]=b.toString('base64')
})
for(const entries of [[],[pointer,metadata],[metadata,pointer]]){
 const report=await fixture(modern(entries))
 assert.equal(report.status,'REVIEW_REQUIRED')
 assert.equal(report.tokenProgram,token2022)
 assert.equal(report.extensions.length,entries.length)
}
for(const id of [1,3,4,6,7,9,12,14,26,255])
 await blocked(modern([pointer,metadata,tlv(id,Buffer.alloc(1))]),'UNSUPPORTED_TOKEN_2022_EXTENSION')
for(const records of [[pointer],[metadata],[pointer,pointer],[pointer,metadata.subarray(0,-1)],[pointer,metadata,Buffer.of(1)]])
 await blocked(modern(records),'INVALID_TOKEN_2022_LAYOUT')
for(const pos of [82,165,202,270,300])
 await blocked(modern([pointer,metadata],b=>b[pos]^=1),'INVALID_TOKEN_2022_LAYOUT')
await blocked(modern([pointer,metadata],b=>b[46]=1),'ACTIVE_FREEZE_AUTHORITY')
await blocked({mint:token2022},'EXPECTED_PUBLIC_MINT',0)

// No arguments or a disallowed http endpoint must stop before any opportunity to connect.
const cli=fileURLToPath(new URL('../scripts/check-mint.mjs',import.meta.url))
for(const args of [[],[synthetic],[marker,'extra']]){
 const result=spawnSync(process.execPath,[cli,...args],{env:{BOWLANA_RPC_URL:'http://rpc.invalid/'+marker},encoding:'utf8'})
 assert.equal(result.status,1)
 assert.equal(JSON.parse(result.stdout).status,'BLOCK')
 assert.ok(!result.stdout.includes(marker))
 assert.equal(result.stderr,'')
}
console.log(cases,'offline inspections and 3 CLI rejection checks passed. No RPC requests sent.')
