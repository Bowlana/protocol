// Financial excerpt. Timekeeping and the private game replay validator are excluded.
import {matchPlan,type MatchResult} from './match-plan'
import {annualCap} from './economy'
import {offerMs,courtFor} from './progression'
import {weekStart} from './weekly'
import {testCredit,type MatchReceipt,type EarningsData,type PotStatus} from './earnings'
export type Match={id:string,a:string,b:string,lane:number}
type Statement={
 first<T>():Promise<T|null>
 all<T>():Promise<{results:T[]}>
 run():Promise<unknown>
}
export type D1Database={
 prepare(query:string):{bind(...values:(string|number|null)[]):Statement}
 batch(queries:Statement[]):Promise<{results:unknown[],meta:{changes:number}}[]>
}
type Pot={id:string,a:string,b:string,lane:number,entry:number,opened:number,at:number,
 status:PotStatus,reason:string,funded:number,winner:number|null,payout:number,fee:number,burn8:number}
type PotLine=Pot&{cursor:number,totals:string,nameA:string,nameB:string,tieA:number|null,tieB:number|null}
const msDay=86400000
// Test coins have no external redemption path. Each verified account receives
// the same initial credit exactly once. Spendable balance is derived from pots,
// so retries, reversed holds and payouts cannot cause duplicate balance writes.
const myPots=`SELECT *, CASE WHEN a=? THEN 0 ELSE 1 END AS seat FROM match_pots
 WHERE (a=? AND (funded & 1)=1) OR (b=? AND (funded & 2)=2)`
const fundsSQL=`SELECT ${testCredit}+coalesce(sum(CASE WHEN status='refunded' THEN 0
 WHEN winner=seat AND status='settled' THEN payout-entry ELSE -entry END),0) AS balance,
 coalesce(sum(CASE WHEN status IN('locked','held') THEN entry ELSE 0 END),0) AS locked FROM (${myPots})`
export function potLedger(db:D1Database,w:string,now:number){
 const sql=(q:string,...args:(string|number|null)[])=>db.prepare(q).bind(...args)
 const funds=()=>sql(fundsSQL,w,w,w).first<{balance:number,locked:number}>()
 function reserve(row:Match,seat:number){
  const mask=1<<seat,entry=courtFor(row.lane)!.entry
  return sql(`INSERT INTO match_pots(id,a,b,lane,entry,funded,opened,at,status,reason)
    SELECT id,a,b,lane,?,?,?,?,'locked','confirmed' FROM matches
    WHERE id=? AND testPot=1 AND mode='offer' AND done=0 AND updated>? AND ${seat?'b':'a'}=?
    AND (SELECT balance FROM (${fundsSQL}))>=?
    ON CONFLICT(id) DO UPDATE SET funded=match_pots.funded | excluded.funded
    WHERE match_pots.status='locked' AND match_pots.entry=excluded.entry
    AND (match_pots.funded & excluded.funded)=0`,
    entry,mask,now,now,row.id,now-offerMs,w,w,w,w,entry)
 }
 function release(id:string,reason:string){
  return sql(`UPDATE match_pots SET at=?,status='refunded',reason=?
   WHERE id=? AND status='locked' AND EXISTS(SELECT 1 FROM matches WHERE id=? AND mode='cancelled' AND done=1)`,now,reason,id,id)
 }
 // No adjudicator in test mode. Void disputed games after one hour without
 // awarding XP or paying a winner. Either player's next visit releases both entries.
 const releaseReviews=()=>sql(`UPDATE match_pots SET at=?,status='refunded',reason='unverified'
  WHERE status='held' AND (a=? OR b=?) AND at<=?`,now,w,w,now-3600000).run()
 async function finish(row:Match,version:string,result:MatchResult,reason:string){
  const confirmed=await sql('SELECT entry FROM match_pots WHERE id=? AND a=? AND b=? AND lane=? AND funded=3',
   row.id,row.a,row.b,row.lane).first<{entry:number}>()
  if(!confirmed)throw Error('Missing funded match')
  const plan=matchPlan(row.lane,result,[true,true],0,confirmed.entry)
  const year=Date.UTC(new Date(now).getUTCFullYear(),0,1)
  // Recorded in eighths of a coin. Cap in the same write as finalization so
  // parallel completions in separate matches cannot exceed the annual limit.
  return sql(`UPDATE match_pots SET status=?,reason=?,at=?,winner=?,payout=?,fee=?,
    burn8=min(?,max(0,?-(SELECT coalesce(sum(burn8),0) FROM match_pots WHERE status='settled' AND at>=? AND at<?)))
    WHERE id=? AND funded=3 AND status='locked' AND entry=? AND a=? AND b=? AND lane=?
    AND EXISTS(SELECT 1 FROM matches WHERE id=? AND version=? AND done=1)`,
    plan.status,reason,now,plan.winner,plan.payout,plan.fee,plan.burn*8,annualCap*8,year,Date.UTC(new Date(now).getUTCFullYear()+1,0,1),
    row.id,plan.entry,row.a,row.b,row.lane,row.id,version)
 }
 const detail=`SELECT p.*,p.rowid AS cursor,json_extract(m.state,'$.totals') totals,
    json_extract(m.state,'$.decider[0]') tieA,json_extract(m.state,'$.decider[1]') tieB,
    x.name nameA,y.name nameB FROM match_pots p JOIN matches m ON m.id=p.id
    JOIN players x ON x.wallet=p.a JOIN players y ON y.wallet=p.b
    WHERE ((p.a=? AND (p.funded & 1)=1) OR (p.b=? AND (p.funded & 2)=2))`
 function receipt(p:PotLine):MatchReceipt{
  const me=p.a===w?0:1,settled=p.status==='settled',returned=p.status==='refunded'
  const payout=settled&&me===p.winner?p.payout:0,refund=returned?p.entry:0
  const score=JSON.parse(p.totals)
  // Read the stored final roll for historical receipts too. A level score alone
  // can also result from a timeout, resignation or refund.
  const {tieA,tieB}=p
  const tiebreak:MatchReceipt['tiebreak']=settled&&p.reason==='score'&&score[0]===score[1]&&
   tieA!=null&&tieB!=null&&tieA!==tieB&&[tieA,tieB].every(n=>Number.isInteger(n)&&n>=0&&n<=10)&&
   p.winner===(tieA>tieB?0:1)?(me?[tieB,tieA]:[tieA,tieB]):undefined
  return {id:p.id,lane:p.lane,opponent:me?p.nameA:p.nameB,at:p.at,opened:p.opened,
   tiebreak,
   status:p.status,reason:p.reason,result:settled?(me===p.winner?'win':'loss'):returned?'void':'pending',
   score:[score[me],score[1-me]],entry:p.entry,pot:p.entry*(p.funded===3?2:1),fee:p.fee,payout,refund,
   net:settled?payout-p.entry:0,operations:p.fee*5/8,rewards:p.fee/4,burn:p.burn8/8,
   unallocated:(p.fee-p.burn8)/8,verified:settled||returned}
 }
 async function one(id:string){
  const p=await sql(detail+' AND p.id=?',w,w,id).first<PotLine>()
  return p?receipt(p):undefined
 }
 async function report(range:EarningsData['range'],before?:number):Promise<EarningsData>{
  const since=range==='day'?Math.floor(now/msDay)*msDay:range==='week'?weekStart(now):0
  const [fundsRow,summary,stats,lines]=await db.batch([
   sql(fundsSQL,w,w,w),
   sql(`SELECT at,entry,status,CASE WHEN winner=seat THEN payout ELSE 0 END AS paid
    FROM (${myPots}) WHERE at>=? AND at<=? ORDER BY at`,w,w,w,since,now),
   sql(`WITH games AS (
    SELECT updated,id,CASE WHEN a=? THEN 0 ELSE 1 END seat,json_extract(state,'$.winner') winner
    FROM matches WHERE (a=? OR b=?) AND done=1 AND mode='ranked' AND updated BETWEEN ? AND ?
    ), runs AS (SELECT *,sum(winner<>seat) OVER (ORDER BY updated,id) grp FROM games)
    SELECT count(*) n,coalesce(sum(winner=seat),0) wins,coalesce(sum(winner=-1),0) draws,
     coalesce((SELECT max(streak) FROM (SELECT count(*) streak FROM runs WHERE winner=seat GROUP BY grp)),0) bestStreak FROM games`,w,w,w,since,now),
   sql(detail+' AND p.at BETWEEN ? AND ? AND p.rowid<? ORDER BY p.rowid DESC LIMIT 13',w,w,since,now,before??Number.MAX_SAFE_INTEGER)
  ])
  const {balance,locked}=fundsRow.results[0] as {balance:number,locked:number}
  const {n,wins,draws,bestStreak}=stats.results[0] as {n:number,wins:number,draws:number,bestStreak:number}
  const entriesRows=summary.results as {at:number,entry:number,status:PotStatus,paid:number}[]
  const from=since||Math.floor((entriesRows[0]?.at??now)/msDay)*msDay
  const step=range==='day'?3600000:range==='week'?msDay:Math.max(1,Math.ceil((now-from)/(30*msDay)))*msDay
  const chart=Array.from({length:Math.floor((now-from)/step)+1},(_,i)=>({at:from+i*step,net:0}))
  let payout=0,net=0,entries=0,refunds=0,biggestWin=0
  for(const r of entriesRows){
   if(r.status==='refunded')refunds+=r.entry
   if(r.status!=='settled')continue
   entries+=r.entry;payout+=r.paid;net+=r.paid-r.entry
   biggestWin=Math.max(biggestWin,r.paid)
   chart[Math.floor((r.at-from)/step)].net+=r.paid-r.entry
  }
  for(let i=1;i<chart.length;i++)chart[i].net+=chart[i-1].net
  const rows=lines.results as PotLine[]
  return {range,now,since,unit:'$BOWLANA',balance,locked,wins,losses:n-wins-draws,draws,bestStreak,
   payout,net,entries,refunds,biggestWin,chart,receipts:rows.slice(0,12).map(receipt),before:rows.length>12?rows[11].cursor:null}
 }
 return {funds,reserve,release,releaseReviews,finish,report,one}
}
