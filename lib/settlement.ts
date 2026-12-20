import {annualCap,feeCap} from './economy'
import {courtFor} from './progression'

// This is an in-memory rehearsal, scoped to one simulated burn year.
// Receipts describe hypothetical outcomes only. No signing, custody or RPC.
export type Scenario='win'|'loss'|'draw'|'cancel'|'partial'|'timeout'|'forfeit'|'dispute'
type Seat=0|1
type Terms={id:string,lane:number,players:readonly [string,string]}
type Decision=
 | {reason:'score',winner:Seat,totals:readonly number[],decider?:readonly number[]}
 | {reason:'draw',winner:-1,totals:readonly number[]}
 | {reason:'cancel'|'expired'|'timeout'|'forfeit'|'dispute'}

type Receipt=Readonly<{
 simulation:true, id:string, lane:number, decimals:number, reason:Decision['reason'],
 status:'settled'|'refunded'|'held', winner:Seat|null,
 funded:bigint, payout:bigint, fee:bigint, operations:bigint, rewards:bigint,
 burn:bigint, unallocated:bigint, refunds:readonly [bigint,bigint], held:bigint
}>
type Trial={
 lane:number, players:readonly [string,string], entry:bigint, fee:bigint,
 proofs:[string|null,string|null], final?:{key:string,receipt:Receipt}
}
const zero=BigInt(0),two=BigInt(2),eight=BigInt(8)
function validId(id:string){return typeof id==='string'&&id.length>0&&id===id.trim()}
function pair(values:readonly number[],max:number){
 return Array.isArray(values)&&values.length===2&&[0,1].every(i=>
   Number.isInteger(values[i])&&values[i]>=0&&values[i]<=max)
}

// A frame scores 0–9, 12 (spare) or 15 (strike). Above 39 only
// two strikes and a spare or a perfect game are attainable.
function frameTotals(totals:readonly number[]){
 return pair(totals,45)&&totals.every(n=>n<=39||n===42||n===45)
}

// Ranked ties go to sudden death. A tied scoreboard alone never authorizes
// a payout. The separate draw scenario models a match explicitly voided as tied.
function decisionKey(d:Decision){
 switch(d.reason){
  case 'score': {
   if(!frameTotals(d.totals))throw Error('Invalid frame totals')
   const tied=d.totals[0]===d.totals[1]
   if(!tied&&d.decider!==undefined)throw Error('Unexpected tiebreak')
   const scores=tied?d.decider:d.totals
   if(!scores||!pair(scores,tied?10:45)||scores[0]===scores[1]||d.winner!==(scores[0]>scores[1]?0:1))
    throw Error('Score and winner do not agree')
   return JSON.stringify([d.reason,d.winner,d.totals,d.decider])
  }
  case 'draw':
   if(!frameTotals(d.totals)||'decider' in d||d.totals[0]!==d.totals[1]||d.winner!==-1)throw Error('Invalid draw')
   return JSON.stringify([d.reason,d.totals])
  case 'cancel':case 'expired':case 'timeout':case 'forfeit':case 'dispute':
   return d.reason
  default:throw Error('Unrecognized result')
 }
}

export class SettlementRehearsal{
 readonly simulation=true
 readonly decimals:number
 readonly unit:bigint
 #matches=new Map<string,Trial>()
 #used=new Set<string>()
 #remaining:bigint
 constructor(decimals:number,priorBurn:bigint){
  if(!Number.isInteger(decimals)||decimals<0||decimals>9)throw RangeError('Unsupported simulation precision')
  this.decimals=decimals
  this.unit=BigInt(10)**BigInt(decimals)
  const limit=BigInt(annualCap)*this.unit
  if(typeof priorBurn!=='bigint'||priorBurn<zero||priorBurn>limit)throw RangeError('Invalid annual burn total')
  this.#remaining=limit-priorBurn
 }
 get remaining(){return this.#remaining}
 open({id,lane,players}:Terms){
  const court=courtFor(lane)
  if(!court||!validId(id)||this.#matches.has(id))throw Error('Invalid or duplicate match')
  if(!Array.isArray(players)||players.length!==2||!validId(players[0])||!validId(players[1])||players[0]===players[1])
   throw Error('Two different players required')
  const entry=BigInt(court.entry)*this.unit
  const pot=entry*two,cap=BigInt(feeCap)*this.unit
  const fee=pot>=cap*BigInt(50)?cap:pot/BigInt(50)
  // Do not silently round a fractional fee or change the 5:2:1 split.
  if(pot%BigInt(50)!==zero||fee%eight!==zero)throw Error('Precision cannot represent the fee split')
  this.#matches.set(id,{lane,players:[players[0],players[1]],entry,fee,proofs:[null,null]})
  return entry
 }
 #match({id,lane,players}:Terms){
  const t=this.#matches.get(id)
  if(!t||t.lane!==lane||!Array.isArray(players)||players.length!==2||players[0]!==t.players[0]||players[1]!==t.players[1])
   throw Error('Match terms changed')
  return t
 }
 deposit(match:Terms,player:string,amount:bigint,proof:string){
  const t=this.#match(match),seat=t.players.indexOf(player)
  if(seat<0||amount!==t.entry||!validId(proof))throw Error('Invalid simulated entry')
  if(t.proofs[seat]===proof)return false
  if(t.final||t.proofs[seat]!==null||this.#used.has(proof))throw Error('Duplicate or late entry')
  t.proofs[seat]=proof
  this.#used.add(proof)
  return true
 }
 resolve(match:Terms,d:Decision):Receipt{
  const t=this.#match(match),key=decisionKey(d)
  if(t.final){
   if(t.final.key!==key)throw Error('Conflicting final result')
   return t.final.receipt
  }
  const funded=t.entry*BigInt(t.proofs.filter(Boolean).length)
  const full=funded===two*t.entry
  if(!full&&d.reason!=='expired'&&d.reason!=='cancel'&&d.reason!=='dispute')
   throw Error('Both entries required')
  if(full&&d.reason==='expired')throw Error('Funding was already complete')

  const winner=d.reason==='score'?d.winner:null
  const refund=d.reason==='cancel'||d.reason==='draw'||d.reason==='expired'
  const status=winner!==null?'settled':refund?'refunded':'held'
  const refunds:[bigint,bigint]=[refund&&t.proofs[0]?t.entry:zero,refund&&t.proofs[1]?t.entry:zero]
  const held=status==='held'?funded:zero
  const fee=winner!==null?t.fee:zero,payout=winner!==null?funded-fee:zero
  const share=fee/eight,operations=share*BigInt(5),rewards=share*two
  const burn=share<this.#remaining?share:this.#remaining
  const unallocated=share-burn
  if(operations+rewards+burn+unallocated!==fee||fee+payout+refunds[0]+refunds[1]+held!==funded)
   throw Error('Unbalanced simulation')
  const receipt:Receipt=Object.freeze({
   simulation:true,id:match.id,lane:t.lane,decimals:this.decimals,reason:d.reason,status,winner,
   funded,payout,fee,operations,rewards,burn,unallocated,refunds:Object.freeze(refunds),held
  })
  t.final={key,receipt}
  this.#remaining-=burn
  return receipt
 }
}

// Illustrative precision only. Conversion to display units occurs after
// reconciliation, on a single pot of at most one million coins.
export function simulateSettlement(lane:number,scenario:Scenario,priorBurn=0){
 if(!Number.isSafeInteger(priorBurn))throw RangeError('Enter whole coins')
 const ledger=new SettlementRehearsal(6,BigInt(priorBurn)*BigInt(1_000_000))
 const match:Terms={id:'preview',lane,players:['you','rival']}
 const amount=ledger.open(match)
 ledger.deposit(match,'you',amount,'example-a')
 if(scenario!=='partial')ledger.deposit(match,'rival',amount,'example-b')
 const decisions:Record<Scenario,Decision>={
  win:{reason:'score',winner:0,totals:[36,24]},loss:{reason:'score',winner:1,totals:[24,36]},
  draw:{reason:'draw',winner:-1,totals:[30,30]},cancel:{reason:'cancel'},partial:{reason:'expired'},
  timeout:{reason:'timeout'},forfeit:{reason:'forfeit'},dispute:{reason:'dispute'}
 }
 const r=ledger.resolve(match,decisions[scenario])
 const coins=(n:bigint)=>Number(n)/Number(ledger.unit)
 return {...r,funded:coins(r.funded),payout:coins(r.payout),fee:coins(r.fee),
  operations:coins(r.operations),rewards:coins(r.rewards),burn:coins(r.burn),
  unallocated:coins(r.unallocated),held:coins(r.held),
  refunds:[coins(r.refunds[0]),coins(r.refunds[1])] as [number,number]}
}
