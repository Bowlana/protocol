import {strict as assert} from 'node:assert'
import {
 fixture,courts,testCredit,potLedger,offerActions,finishMatch,offerMs,annualCap,matchPlan
} from './pot-helpers.mjs'

const now=Date.UTC(2026,11,20,12)
const confirm=(db,w,at,row,entry)=>offerActions(db,w,at,row).confirm({
 id:row.id,lane:row.lane,preview:entry,testPot:true
})
async function fund(f,id,c,at=now){
 const row=f.offer(id,c.lane,at)
 for(const w of ['b','a'])assert.equal(await confirm(f.d1,w,at,row,c.entry),true)
 assert.equal(f.pot(id).funded,3)
 assert.equal(f.read(id).mode,'ranked')
 return f.read(id)
}

// Tests inject approved server results. No game engine or public RPC is used.
const decision=(winner=0)=>({winner,reason:'score',totals:[30,30],
 decider:winner===0?[10,8]:[8,10],shots:[{}]})
const approve=()=>true
const funds=async ledger=>({...await ledger.funds()})
const entries=[1000,1500,2000,3000,4000,6000,8000,12000,16000,24000,32000,45000,65000,90000,125000,175000,250000,350000,500000,500000]
assert.deepEqual(courts.map(c=>c.entry),entries)
assert.deepEqual(courts.map(c=>c.lane),[22,21,14,16,7,8,6,20,11,5,3,10,9,18,17,19,4,12,13,23])
assert.equal(annualCap,20_000_000)
assert.equal(testCredit,1_000_000)

for(const c of courts){
 const {index,entry}=c
 const f=fixture(),{db,d1,offer,read,pot}=f
 const winner=index%2
 const id='match',row=offer(id,c.lane,now),at=now+1000
 const accounts=['a','b'].map(w=>potLedger(d1,w,at))
 assert.throws(()=>offerActions(d1,'other',now,row))
 await assert.rejects(confirm(d1,'a',now,row,entry+1))
 assert.equal(pot(id),undefined)
 assert.equal(await confirm(d1,'a',now,row,entry),true)
 assert.equal(pot(id).funded,1)
 await confirm(d1,'a',now,row,entry)
 assert.deepEqual(await funds(accounts[0]),{balance:testCredit-entry,locked:entry})
 assert.deepEqual(await funds(accounts[1]),{balance:testCredit,locked:0})
 await assert.rejects(accounts[0].finish(row,'1',0,'score'),/Missing funded/)
 assert.equal(await confirm(d1,'b',now,row,entry),true)
 const current=read(id)
 assert.equal(current.mode,'ranked')
 assert.equal(pot(id).funded,3)
 // A stale event cannot settle a newer match version.
 await finishMatch(d1,'a',at,{...current,version:'stale'},decision(winner),approve)
 assert.equal(pot(id).status,'locked')
 await finishMatch(d1,'a',at,current,decision(winner),approve)
 await finishMatch(d1,'b',at,current,decision(1-winner),approve)
 assert.equal(pot(id).winner,winner)
 const gross=2*entry,fee=Math.min(5000,gross/50),prize=gross-fee
 let sum=0
 for(const [seat,account] of accounts.entries()){
  const payout=seat===winner?prize:0,net=payout-entry
  const receipt=await account.one(id)
  assert.equal(receipt.id,id)
  assert.equal(receipt.opponent,seat?'Left':'Right')
  assert.equal(receipt.status,'settled')
  assert.equal(receipt.entry,entry)
  assert.equal(receipt.fee,fee)
  assert.equal(receipt.pot,gross)
  assert.equal(receipt.payout,payout)
  assert.equal(receipt.net,net)
  assert.equal(receipt.operations,fee*5/8)
  assert.equal(receipt.rewards,fee*2/8)
  assert.equal(receipt.burn,fee/8)
  assert.equal(receipt.unallocated,0)
  assert.deepEqual(receipt.tiebreak,seat===winner?[10,8]:[8,10])
  assert.deepEqual(await funds(account),{balance:testCredit+net,locked:0})
  for(const period of ['day','week','all']){
   const report=await account.report(period)
   assert.equal(report.entries,entry)
   assert.equal(report.payout,payout)
   assert.equal(report.net,net)
   assert.equal(report.chart.at(-1).net,net)
   assert.equal(report.wins,Number(seat===winner))
   assert.deepEqual(report.receipts,[receipt])
  }
  sum+=net
 }
 assert.equal(sum,-fee)
 assert.equal(await potLedger(d1,'outside',at).one(id),undefined)
 db.close()
}

{
 const f=fixture(),{db,d1}=f,c=courts.at(-1)
 for(const [i,mode] of ['cancelled','expired'].entries()){
  const row=f.offer(mode,c.lane,now)
  await confirm(d1,'b',now,row,c.entry)
  if(i)await confirm(d1,'a',now+offerMs,row,c.entry)
  else await offerActions(d1,'b',now,row).cancel()
  assert.equal(f.pot(mode).reason,mode)
  const receipt=await potLedger(d1,'b',now+offerMs).one(mode)
  assert.equal(receipt.refund,c.entry)
  assert.equal(receipt.fee,0)
  assert.equal(await potLedger(d1,'a',now+offerMs).one(mode),undefined)
 }
 const row=await fund(f,'unplayed',c)
 await finishMatch(d1,'b',now,row,{winner:1,reason:'timeout',totals:[0,0],shots:[]},approve)
 assert.equal(f.pot(row.id).status,'refunded')
 const held=await fund(f,'review',c)
 await finishMatch(d1,'a',now,held,decision(),()=>false)
 assert.equal(f.pot(held.id).status,'held')
 await potLedger(d1,'b',now+3_599_999).releaseReviews()
 assert.equal(f.pot(held.id).status,'held')
 await potLedger(d1,'a',now+3_600_000).releaseReviews()
 assert.equal(f.pot(held.id).status,'refunded')
 for(const w of ['a','b'])assert.deepEqual(await funds(potLedger(d1,w,now+3_600_000)),{balance:testCredit,locked:0})
 db.close()
}
{
 const f=fixture(),c=courts.at(-1)
 await fund(f,'one',c)
 await fund(f,'two',c)
 const extra=f.offer('extra',c.lane,now)
 assert.equal(await confirm(f.d1,'b',now,extra,c.entry),false)
 assert.equal(f.pot(extra.id),undefined)
 f.db.close()
}
{
 const f=fixture(),{db,d1}=f,c=courts[0]
 // Seed only the cumulative burn amount to exercise the UTC cap boundary.
 db.prepare(`INSERT INTO match_pots(id,a,b,lane,entry,funded,opened,at,status,reason,burn8)
 VALUES('prior','x','y',?,1,3,?,?,'settled','score',?)`).run(c.lane,now,now,annualCap*8-1)
 const first=await fund(f,'first',c)
 const second=await fund(f,'second',c)
 await Promise.all([first,second].map(row=>finishMatch(d1,'a',now,row,decision(),approve)))
 assert.equal(f.pot(first.id).burn8+f.pot(second.id).burn8,1)
 for(const row of [first,second]){
  const receipt=await potLedger(d1,'a',now).one(row.id)
  assert.equal(receipt.burn+receipt.unallocated,receipt.fee/8)
 }
 const jan=Date.UTC(2027,0,1)
 const next=await fund(f,'new-year',c,jan)
 await finishMatch(d1,'a',jan,next,decision(),approve)
 assert.equal(f.pot(next.id).burn8,40)
 assert.equal((await potLedger(d1,'a',jan).report('day')).entries,c.entry)
 db.close()
}
{
 const f=fixture(),c=courts[0]
 const perPage=12
 for(let i=0;i<perPage+1;i++){
  const row=await fund(f,'p'+i,c)
  await finishMatch(f.d1,'a',now,row,decision(),approve)
 }
 const ledger=potLedger(f.d1,'b',now)
 const a=await ledger.report('all'),b=await ledger.report('all',a.before)
 assert.equal(a.receipts.length,perPage)
 assert.equal(b.receipts.length,1)
 assert.equal(b.before,null)
 assert.equal(new Set([...a.receipts,...b.receipts].map(r=>r.id)).size,perPage+1)
 assert.equal(a.net,b.net)
 f.db.close()
}
assert.equal(matchPlan(courts[0].lane,0,[true,true],0,1500).entry,1500)
console.log('Payout ledger passed for 20 lanes, two seats, retries, refunds, reviews, cap, rollover and receipt pages.')
