import assetConfig from './ranked-asset.json'
// Server-side unsigned instruction planner. No browser input, RPC, signer or
// live payment switch. Use only independently verified finalized snapshots.
import {ed25519} from '@noble/curves/ed25519.js'
import {createNoopSigner,appendTransactionMessageInstruction,blockhash,compileTransaction,
 createTransactionMessage,getTransactionEncoder,setTransactionMessageFeePayer,
 setTransactionMessageLifetimeUsingBlockhash,address,getAddressEncoder,getProgramDerivedAddress,isOffCurveAddress,
 type Address,type Instruction,type AccountRole} from '@solana/kit'
import {getCreateAssociatedTokenIdempotentInstruction,TOKEN_PROGRAM_ADDRESS,findAssociatedTokenPda} from '@solana-program/token'
import {courtFor} from './progression'
import {annualCap} from './economy'
import {matchPlan} from './match-plan'

export const token22=address('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')
export const rankedAsset=Object.freeze({
 ...assetConfig,mint:address(assetConfig.mint),tokenProgram:token22,decimals:6
})
const system=address('11111111111111111111111111111111')
type Triple=readonly [Address,Address,Address]
type Config={
 program:Address,mint:Address,tokenProgram:Address,decimals:number,sponsor:Address,
 referees:Triple,destinations:Triple,openingYear:number,openingBurn:bigint,maxLock:number,
 players:readonly [Address,Address],lane:number,id:Uint8Array,acceptBy:bigint,refundAt:bigint
}
type Result={outcome:0|1|'refund',digest:Uint8Array,referees:readonly [Address,Address]}
type Snapshot={address:Address,programAddress:Address,data:Uint8Array,executable:boolean}
const zero=BigInt(0)
function check(ok:unknown):asserts ok {if(!ok)throw Error('Escrow terms or receipt mismatch')}
function u64(n:bigint){
 check(typeof n==='bigint'&&n>=zero&&n<BigInt(2)**BigInt(64))
 const out=new Uint8Array(8)
 new DataView(out.buffer).setBigUint64(0,n,true)
 return out
}
function u16(n:number){
 check(Number.isInteger(n)&&n>=0&&n<=65535)
 return Uint8Array.of(n&255,n>>8)
}
const key=(a:Address)=>new Uint8Array(getAddressEncoder().encode(address(a)))
const text=(s:string)=>new TextEncoder().encode(s)
const join=(...parts:Uint8Array[])=>Uint8Array.from(parts.flatMap(p=>Array.from(p)))
const same=(a:Uint8Array,b:Uint8Array)=>a.length===b.length&&a.every((v,i)=>v===b[i])
const digest=(a:Uint8Array)=>a instanceof Uint8Array&&a.length===32&&a.some(Boolean)
const meta=(address:Address,role:AccountRole=0)=>({address,role})
const writable=(a:Address)=>meta(a,1)
const signer=(a:Address)=>meta(a,2)

// The public entry point only accepts the owner-selected mainnet asset.
export async function escrowPlan(cfg:Config){
 check(cfg.mint===rankedAsset.mint&&cfg.tokenProgram===rankedAsset.tokenProgram&&cfg.decimals===rankedAsset.decimals)
 return plan({...cfg,...rankedAsset})
}
async function plan(cfg:Config){
 const {program,mint,tokenProgram,decimals,sponsor,openingYear,openingBurn,maxLock,lane,acceptBy,refundAt}=cfg
 const players=[...cfg.players],destinations=[...cfg.destinations],refs=[...cfg.referees]
 const id=Uint8Array.from(cfg.id)
 const court=courtFor(lane)
 check(court&&digest(id)&&players.length===2&&refs.length===3&&destinations.length===3)
 check(tokenProgram===TOKEN_PROGRAM_ADDRESS||tokenProgram===token22)
 const keys=[program,mint,sponsor,...players,...destinations,...refs,system,TOKEN_PROGRAM_ADDRESS,token22]
 check(new Set(keys).size===keys.length&&[...players,sponsor,...refs].every(a=>!isOffCurveAddress(address(a))))
 check(Number.isInteger(decimals)&&decimals>=3&&decimals<=9&&openingYear>=2026)
 check(refundAt>acceptBy&&refundAt-acceptBy<=BigInt(maxLock))
 const confirmedEntry=court.entry
 const unit=BigInt(10)**BigInt(decimals)
 const raw=(amount:number)=>BigInt(amount*8)*unit/BigInt(8)
 check(openingBurn>=zero&&openingBurn<=raw(annualCap))
 const terms=join(key(mint),key(tokenProgram),Uint8Array.of(decimals),key(sponsor),
  ...refs.map(key),...destinations.map(key),u16(maxLock),u16(openingYear),u64(openingBurn),
  Uint8Array.of(lane),u64(raw(court.entry)),u64(acceptBy),u64(refundAt))
 const prefix=join(text('BOWLMA02'),id,...players.map(key),terms)
 const derive=async(...seeds:Uint8Array[])=>(await getProgramDerivedAddress({programAddress:program,seeds}))[0]
 const state=await derive(text('bowlana:match:v2'),id)
 const gate=await derive(text('bowlana:gate:v1'),key(mint))
 const ata=async(owner:Address)=>(await findAssociatedTokenPda({owner,tokenProgram,mint}))[0]
 const [vault,...targets]=await Promise.all([state,...players,...destinations].map(ata))
 check(!keys.includes(vault)&&!keys.includes(state))
 const journal=(year:number)=>{
  check(year>=openingYear&&year<=2200)
  return derive(text('bowlana:burn:v1'),key(mint),u16(year))
 }
 const ix=(accounts:ReturnType<typeof meta>[],tag:number,...parts:Uint8Array[]):Instruction=>({
  programAddress:program,accounts,data:join(Uint8Array.of(tag),...parts)
 })
 const receipt=writable(state),pot=writable(vault),asset=meta(mint),spl=meta(tokenProgram)
 function gateEpoch(snapshot:Snapshot,paused:boolean){
  const b=snapshot.data
  check(snapshot.address===gate&&snapshot.programAddress===program&&snapshot.executable===false&&
   b.length===17&&same(b.subarray(0,8),text('BOWLGATE'))&&b[16]===Number(paused))
  return new DataView(b.buffer,b.byteOffset,b.byteLength).getBigUint64(8,true)
 }
 const initGate=()=>ix([writable(gate),meta(sponsor,3),meta(system)],6)
 function pause(snapshot:Snapshot,by:Address){
  check(by===sponsor||refs.includes(by))
  return ix([writable(gate),signer(by)],7,u64(gateEpoch(snapshot,false)))
 }
 function resume(snapshot:Snapshot,a:Address,b:Address){
  check(a!==b&&refs.includes(a)&&refs.includes(b))
  return ix([writable(gate),signer(a),signer(b)],8,u64(gateEpoch(snapshot,true)))
 }
 async function prepare(slot:bigint,year:number,mode:'paused'|'rehearsal',snapshot:Snapshot){
  const epoch=gateEpoch(snapshot,false)
  check(mode==='rehearsal'&&typeof slot==='bigint'&&slot>=zero&&slot<=acceptBy&&refundAt-slot<=BigInt(maxLock))
  const book=await journal(year)
  return {openYear:ix([writable(book),meta(sponsor,3),meta(system)],0),
   fund:ix([receipt,pot,asset,signer(players[0]),writable(targets[0]),signer(players[1]),writable(targets[1]),
    meta(sponsor,3),meta(system),spl,meta(book),meta(gate)],1,id,terms,u64(epoch))}
 }
 // Construct a single instruction locally. The two players sign independently.
 // The sponsor sees both validated signatures before paying rent and fees.
 async function fundingPacket(slot:bigint,year:number,snapshot:Snapshot,hash:string){
  const {fund}=await prepare(slot,year,'rehearsal',snapshot)
  const base=setTransactionMessageFeePayer(sponsor,createTransactionMessage({version:'legacy'}))
  const msg=setTransactionMessageLifetimeUsingBlockhash({blockhash:blockhash(hash),lastValidBlockHeight:zero},base)
  const createVault=getCreateAssociatedTokenIdempotentInstruction({payer:createNoopSigner(sponsor),ata:vault,owner:state,mint,tokenProgram})
  const tx=compileTransaction(appendTransactionMessageInstruction(fund,appendTransactionMessageInstruction(createVault,msg)))
  const original=Uint8Array.from(getTransactionEncoder().encode(tx))
  const required=Object.keys(tx.signatures)
  const offset=193
  check(original.length<=1232&&original[0]===3&&required[0]===sponsor&&players.every(a=>required.includes(a)))
  const message=original.slice(offset)
  const collected=new Map<Address,Uint8Array>()
  function accept(who:Address,wire:Uint8Array){
   const index=required.indexOf(who)
   check(index>=0&&wire.length===original.length&&wire[0]===3&&same(message,wire.subarray(offset)))
   check(!collected.has(who)&&(index!==0||players.every(a=>collected.has(a))))
   const sig=Uint8Array.from(wire.subarray(1+64*index,65+64*index))
   check(ed25519.verify(sig,message,key(who),{zip215:false}))
   collected.set(who,sig)
  }
  function packet(){
   const data=original.slice()
   for(const [who,sig] of collected)data.set(sig,1+64*required.indexOf(who))
   return data
  }
  return {asset:rankedAsset,entry:raw(confirmedEntry),packet,accept,complete:()=>{check(collected.size===3);return packet()}}
 }
 // Recompute from the program receipt after every submission, including a
 // dropped response. Never treat a submitted transaction as a paid claim.
 async function next(snap:Snapshot,slot:bigint,year:number,result?:Result){
  const b=Uint8Array.from(snap.data),n=prefix.length
  check(snap.address===state&&snap.programAddress===program&&snap.executable===false&&
   b.length===n+90&&same(b.subarray(0,n),prefix)&&typeof slot==='bigint'&&slot>=zero)
  const status=b[n],proof=b.slice(n+1,n+33),mask=b[n+89]
  const v=new DataView(b.buffer,b.byteOffset,b.byteLength)
  const read=(offset:number)=>v.getBigUint64(n+offset,true)
  const at=read(33),credits=targets.map((_,i)=>read(41+i*8)),burn=read(81)
  if(status===0){
   check(!proof.some(Boolean)&&!mask&&!at&&!burn&&credits.every(x=>!x))
   if(slot>=refundAt)return {stage:'timeout',instructions:[ix([receipt],3)]}
   if(!result)return {stage:'funded',instructions:[]}
   const {outcome,digest:hash,referees:[a,b]}=result
   check(digest(hash)&&refs.includes(a)&&refs.includes(b)&&a!==b&&[0,1,'refund'].includes(outcome))
   return {stage:'resolve',instructions:[ix([receipt,pot,writable(mint),writable(await journal(year)),
    signer(a),signer(b),spl],2,Uint8Array.of(outcome==='refund'?2:outcome),hash)]}
  }
  check(status>=1&&status<=4&&at>zero&&at<=slot)
  const outcome=status===1?0:status===2?1:'refund'
  if(status===4)check(at>=refundAt&&!proof.some(Boolean))
  else check(at<refundAt&&result&&outcome===result.outcome&&digest(proof)&&same(proof,result.digest))
  const plan=matchPlan(lane,outcome)
  check(burn<=raw(plan.burn))
  const expected=[...plan.refunds.map((x,i)=>raw(x+(outcome===i?plan.payout:0))),
   raw(plan.operations),raw(plan.rewards),raw(plan.burn)-burn]
  let validMask=0
  const instructions:Instruction[]=[]
  for(const [i,amount] of expected.entries()){
   check(credits[i]===amount)
   if(!amount)continue
   validMask|=1<<i
   if(!(mask&(1<<i)))instructions.push(ix([receipt,pot,asset,writable(targets[i]),spl],4,Uint8Array.of(i)))
  }
  check((mask&~validMask)===0&&credits.reduce((a,b)=>a+b,burn)===raw(plan.funded))
  if(instructions.length)return {stage:'claims',instructions}
  // Only submit a close if the canonical vault is still open.
  return {stage:'claimed',instructions:[],close:ix([receipt,pot,asset,writable(targets[4]),writable(sponsor),spl],5)}
 }
 // One attempt per finalized snapshot. Transport owns the durable outbox
 // and must retain an ambiguous submission until confirmation or expiry.
 type Observation={receipt:Snapshot,slot:bigint,year:number,commitment:'finalized'}
 type Transport={
  read:(state:Address)=>Promise<Observation>,
  submitOnce:(id:string,instruction:Instruction)=>Promise<'confirmed'|'pending'>,
  reconcile:(state:Address,snapshot:Observation)=>Promise<boolean>
 }
 async function settle(transport:Transport,result?:Result){
  let last=BigInt(-1)
  const sent=new Set<string>()
  for(let round=0;round<7;round++){
   const snapshot=await transport.read(state)
   check(snapshot.commitment==='finalized'&&snapshot.slot>=last)
   last=snapshot.slot
   const plan=await next(snapshot.receipt,last,snapshot.year,result)
   if(plan.stage==='funded')return 'awaiting-result'
   if(plan.stage==='claimed'){
    return await transport.reconcile(state,snapshot)===true?'reconciled':'review'
   }
   const instruction=plan.instructions[0]
   check(instruction?.data)
   const op=instruction.data[0]===4?'claim-'+instruction.data[1]:plan.stage
   const request=program+'/'+state+'/'+op
   if(sent.has(request))return 'pending'
   sent.add(request)
   if(await transport.submitOnce(request,instruction)!=='confirmed')return 'pending'
  }
  return 'review'
 }
 return {state,vault,gate,initGate,pause,resume,prepare,fundingPacket,next,settle}
}
