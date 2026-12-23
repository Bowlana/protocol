// Public, read-only candidate inspection. No application configuration is changed.
import {fileURLToPath,pathToFileURL} from 'node:url'
import {build} from 'esbuild'
import bs58 from 'bs58'
import {getMintDecoder,getMintSize,TOKEN_PROGRAM_ADDRESS} from '@solana-program/token'

export const token2022='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const mainnet='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
const nativeMint='So11111111111111111111111111111111111111112'
const defaultEndpoint='https://api.mainnet-beta.solana.com'
const limit=16384
const maximum=(1n<<64n)-1n
class Block extends Error{}
function requireFact(condition,reason){
 if(!condition)throw new Block(reason)
}
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)
const positive=n=>Number.isSafeInteger(n)&&n>0

function validateCandidate(mint){
 const error='EXPECTED_PUBLIC_MINT'
 requireFact(typeof mint==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint),error)
 const bytes=bs58.decode(mint)
 requireFact(bytes.length===32&&bytes.some(Boolean)&&bs58.encode(bytes)===mint,error)
 requireFact(mint!==nativeMint,'NATIVE_MINT')
 requireFact(mint!==TOKEN_PROGRAM_ADDRESS&&mint!==token2022&&mint!==mainnet,error)
}
function endpoint(value=defaultEndpoint){
 const reason='INVALID_HTTPS_RPC_URL'
 requireFact(typeof value==='string'&&/^https:\/\//.test(value)&&!/[\s#\\]/.test(value)&&URL.canParse(value),reason)
 const url=new URL(value)
 requireFact(url.protocol==='https:'&&url.hostname&&!url.username&&!url.password,reason)
 return url
}
async function request(fetchImpl,url,id,method,params){
 const response=await fetchImpl(url,{
  method:'POST',redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(10000),
  headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id,method,params})
 })
 requireFact(response.status===200&&!response.redirected&&response.body,'RPC_HTTP_FAILURE')
 const decoder=new TextDecoder('utf-8',{fatal:true})
 let size=0,body=''
 for await(const part of response.body){
  size+=part.byteLength
  requireFact(size<=limit,'RPC_RESPONSE_TOO_LARGE')
  body+=decoder.decode(part,{stream:true})
 }
 const data=JSON.parse(body+decoder.decode())
 requireFact(object(data)&&data.jsonrpc==='2.0'&&data.id===id&&!('error' in data)&&Object.hasOwn(data,'result'),'INVALID_RPC_RESPONSE')
 return data.result
}
// Token-2022 base mint + padding, account type and little-endian TLV records.
// Only inert metadata is allowed. Never fetch the URI or trust the ticker.
function extensions(raw,address){
 if(raw.length===82)return []
 const bad='INVALID_TOKEN_2022_LAYOUT'
 requireFact(raw.length>166&&raw.length!==355&&raw[165]===1&&!raw.subarray(82,165).some(Boolean),bad)
 const seen=new Set(),key=Buffer.from(bs58.decode(address))
 for(let i=166;i<raw.length;){
  requireFact(i+4<=raw.length,bad)
  const id=raw.readUInt16LE(i),size=raw.readUInt16LE(i+2)
  i+=4
  requireFact(!seen.has(id)&&i+size<=raw.length,bad)
  requireFact(id===18||id===19,'UNSUPPORTED_TOKEN_2022_EXTENSION')
  const v=raw.subarray(i,i+size)
  requireFact(v.subarray(32,64).equals(key),bad)
  if(id===18)requireFact(size===64,bad)
  else {
   let j=64
   const word=()=>{requireFact(j+4<=size,bad);j+=4;return v.readUInt32LE(j-4)}
   const str=()=>{
    const len=word()
    requireFact(j+len<=size,bad)
    try{new TextDecoder('utf-8',{fatal:true}).decode(v.subarray(j,j+len))}catch{throw new Block(bad)}
    j+=len
   }
   str();str();str()
   const count=word()
   requireFact(count<=(size-j)/8,bad)
   for(let n=0;n<count;n++){str();str()}
   requireFact(j===size,bad)
  }
  seen.add(id);i+=size
 }
 requireFact(seen.size===2,bad)
 return ['MetadataPointer','TokenMetadata']
}
function parseAccount(result,address){
 requireFact(object(result)&&positive(result.context?.slot),'INVALID_FINALIZED_CONTEXT')
 const account=result.value
 requireFact(object(account)&&account.executable===false&&positive(account.lamports),'MISSING_OR_INVALID_ACCOUNT')
 const modern=account.owner===token2022
 requireFact(modern||account.owner===TOKEN_PROGRAM_ADDRESS,'UNSUPPORTED_TOKEN_PROGRAM')
 const data=account.data
 requireFact((account.space===82||(modern&&positive(account.space)&&account.space>166&&account.space<=10240))&&getMintSize()===82&&Array.isArray(data)&&data.length===2&&
  data[1]==='base64'&&typeof data[0]==='string'&&data[0].length===4*Math.ceil(account.space/3),'INVALID_MINT_LAYOUT')
 const raw=Buffer.from(data[0],'base64')
 requireFact(raw.length===account.space&&raw.toString('base64')===data[0],'INVALID_MINT_DATA')
 // Some decoders coerce invalid discriminants to booleans. Reject them before decoding.
 requireFact(raw.readUInt32LE(0)<=1&&raw.readUInt32LE(46)<=1,'INVALID_AUTHORITY_TAG')
 requireFact(raw[45]===1,'MINT_NOT_INITIALIZED')
 const enabled=modern?extensions(raw,address):[]
 const mint=getMintDecoder().decode(raw.subarray(0,82))
 requireFact(mint.isInitialized,'MINT_NOT_INITIALIZED')
 return {...mint,enabled}
}

let economy
async function gameRules(){
 if(economy)return economy
 const bundle=await build({stdin:{resolveDir:fileURLToPath(new URL('../',import.meta.url)),contents:`
  export {annualCap,feeCap,launchSupply,quote} from './lib/economy'
  export {courts} from './lib/progression'
  export {matchPlan} from './lib/match-plan'
 `},platform:'node',bundle:true,format:'esm',write:false,logLevel:'silent'})
 economy=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
 return economy
}

// Check the same tables and payout code the game uses, without constructing a transaction.
export function checkEconomy({annualCap,feeCap,launchSupply,quote,courts,matchPlan},decimals){
 requireFact(Number.isInteger(decimals)&&decimals>=0&&decimals<=9,'UNSUPPORTED_DECIMALS')
 const scale=10n**BigInt(decimals)
 requireFact(scale%8n===0n,'INEXACT_EIGHTHS')
 const check=condition=>requireFact(condition,'INCONSISTENT_GAME_ECONOMY')
 function units(coins){
  check(Number.isSafeInteger(coins*8)&&coins>=0)
  const scaled=BigInt(coins*8)*scale
  check(scaled%8n===0n&&scaled/8n<=maximum)
  return scaled/8n
 }
 check(positive(launchSupply)&&positive(annualCap)&&annualCap<=launchSupply&&positive(feeCap))
 check(courts.length===20&&new Set(courts.map(c=>c.lane)).size===20)
 for(const [index,c] of courts.entries()){
  check(c.index===index&&positive(c.entry)&&positive(c.lane))
  const q=quote(c.entry)
  const entry=units(c.entry),pot=units(c.pot),fee=units(q.fee)
  check(2n*entry===pot&&pot===units(q.pot)&&pot<=units(launchSupply))
  check(fee===units(feeCap)?pot>=fee*50n:fee<units(feeCap)&&pot===fee*50n)
  check(units(q.payout)+fee===pot&&units(q.operations)*8n===5n*fee&&
   units(q.rewards)*8n===2n*fee&&units(q.burn)*8n===fee)
  // Include all seven partial-eighth boundaries at the annual burn cap.
  for(const left of [annualCap,0,.125,.25,.375,.5,.625,.75,.875]){
   const p=matchPlan(c.lane,0,[true,true],annualCap-left)
   const burn=units(Math.min(left,q.burn))
   check(p.entry===c.entry&&p.pot===c.pot&&p.payout===q.payout&&p.fee===q.fee&&
    p.operations===q.operations&&p.rewards===q.rewards&&units(p.burn)===burn&&
    units(p.unallocated)+burn===units(q.burn))
  }
 }
 return {arenas: courts.length,expectedRaw:units(launchSupply).toString()}
}

export async function inspectMint(mint,{rpcUrl,fetchImpl=globalThis.fetch}={}){
 const blockers=[],report={status:'BLOCK',blockers}
 try{
  validateCandidate(mint)
  const url=endpoint(rpcUrl)
  const genesis=await request(fetchImpl,url,1,'getGenesisHash',[])
  requireFact(genesis===mainnet,'WRONG_GENESIS')
  const result=await request(fetchImpl,url,2,'getAccountInfo',[mint,{encoding:'base64',commitment:'finalized'}])
  const m=parseAccount(result,mint)
  report.tokenProgram=result.value.owner
  report.extensions=m.enabled
  const authority=option=>option.__option==='None'?'disabled':'active'
  report.observed={mint,slot:result.context.slot,decimals:m.decimals,supplyRaw:m.supply.toString(),
   mintAuthority:authority(m.mintAuthority),freezeAuthority:authority(m.freezeAuthority)}
  if(report.observed.mintAuthority==='active')blockers.push('ACTIVE_MINT_AUTHORITY')
  if(report.observed.freezeAuthority==='active')blockers.push('ACTIVE_FREEZE_AUTHORITY')
  if(m.supply===0n)blockers.push('ZERO_SUPPLY')
  report.policy=checkEconomy(await gameRules(),m.decimals)
  if(report.policy.expectedRaw!==report.observed.supplyRaw)blockers.push('LAUNCH_SUPPLY_MISMATCH')
  if(!blockers.length)report.status='REVIEW_REQUIRED'
 }catch(error){
  // Never emit endpoint URLs, server messages, input strings, stacks or credentials.
  blockers.push(error instanceof Block?error.message:'INCOMPLETE_INSPECTION')
 }
 return report
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const args=process.argv.slice(2)
 if(args.length===1&&args[0]==='--help'){
  console.log('Usage: node scripts/check-mint.mjs <PUBLIC_MINT>\nOptional HTTPS RPC via BOWLANA_RPC_URL. Read-only. Independent review required.')
 }else{
  const report=await inspectMint(args.length===1?args[0]:undefined,{rpcUrl:process.env.BOWLANA_RPC_URL})
  console.log(JSON.stringify(report,null,2))
  process.exitCode=report.status==='REVIEW_REQUIRED'?0:1
 }
}
