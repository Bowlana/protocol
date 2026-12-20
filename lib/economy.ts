// Economy rules and reporting. This module has no wallet, payment or storage APIs.
export const launchSupply=1_000_000_000
export const annualCap=launchSupply/50
export const feeCap=5000
export const programs=['Weekly leagues','Tournament prizes','Seasonal competitions','Community events','Anti-cheat bounties']
export const weights=[40,25,20,10,5]
function count(value:number){
 if(!Number.isSafeInteger(value)||value<0||value>1e12)throw new RangeError('Invalid projection amount')
 return value
}
export function quote(entry:number,status:'completed'|'cancelled'|'refunded'='completed'){
 const pot=count(entry)*2
 const fee=status==='completed'?Math.min(feeCap,pot/50):0
 const payout=status==='completed'?pot-fee:0
 return {entry,pot,fee,payout,net:status==='completed'?payout-entry:0,operations:fee*5/8,rewards:fee/4,burn:fee/8}
}
// Split a funded whole-coin pool by largest remainder. Never spend beyond it.
export function distribute(pool:number){
 const shares=weights.map(w=>Math.floor(count(pool)*w/100))
 const order=weights.map((w,i)=>({i,f:w*pool%100})).sort((a,b)=>b.f-a.f)
 const left=pool-shares.reduce((a,b)=>a+b,0)
 for(let i=0;i<left;i++)shares[order[i].i]++
 return shares
}
export function model(entry:number,matches:number,cosmetics=0,bundles=0,prior=0){
 const q=quote(entry),n=count(matches)
 if(n>1e6||entry>500000||count(prior)>annualCap)throw new RangeError('Outside model limits')
 const sales=count(cosmetics)*.3+count(bundles)*.2
 const requested=Math.round((q.burn*n+sales)*1000)/1000
 const burned=Math.min(annualCap-prior,requested)
 return {volume:q.pot*n,payouts:q.payout*n,operations:q.operations*n,rewards:q.rewards*n,matchBurn:q.burn*n,sales,burned,unburned:requested-burned,remaining:annualCap-prior-burned}
}
export type TestTotals={settled:number,volume:number,prizes:number,fees:number,burns:number,refunds:number,returned:number}
export type Activity={month:string,lanes:{lane:number,games:number}[],test:(TestTotals & {lane:number})[]}
const empty:TestTotals={settled:0,volume:0,prizes:0,fees:0,burns:0,refunds:0,returned:0}
export function testTotals(rows:Activity['test']){
 return rows.reduce<TestTotals>((s,r)=>({
  settled:s.settled+r.settled,volume:s.volume+r.volume,prizes:s.prizes+r.prizes,fees:s.fees+r.fees,
  burns:s.burns+r.burns,refunds:s.refunds+r.refunds,returned:s.returned+r.returned,
 }),{...empty})
}
// Test settlements never contribute to on-chain volume or supply.
export function activityCSV(data:Activity,courts:{lane:number,name:string}[]){
 const lines=['UTC month,Arena,Scored free ranked matches,Real coin volume,Real fees,Real prizes,Real burns,In-game settled matches,In-game $BOWLANA volume,In-game $BOWLANA fees,In-game $BOWLANA prizes,In-game $BOWLANA burns,In-game refunded matches,In-game $BOWLANA returned']
 for(const c of courts){
  const t=data.test.find(r=>r.lane===c.lane)??empty
  const name='"'+c.name.replaceAll('"','""')+'"'
  lines.push([data.month,name,data.lanes.find(r=>r.lane===c.lane)?.games??0,0,0,0,0,
   t.settled,t.volume,t.fees,t.prizes,t.burns,t.refunds,t.returned].join(','))
 }
 return lines.join('\r\n')
}
