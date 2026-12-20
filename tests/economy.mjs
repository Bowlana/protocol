import {strict as assert} from 'node:assert'
import {build} from 'esbuild'
const bundle=await build({stdin:{contents:"export * from './lib/economy';export * from './lib/progression'",resolveDir:process.cwd()},platform:'node',bundle:true,format:'esm',write:false})
const {quote,courts,annualCap,model,distribute}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
assert.deepEqual(courts.map(c=>quote(c.entry).payout),[1960,2940,3920,5880,7840,11760,15680,23520,31360,47040,62720,88200,127400,176400,245000,345000,495000,695000,995000,995000])
for(const c of courts){
 const q=quote(c.entry)
 assert.equal(q.operations+q.rewards+q.burn+q.payout,c.pot)
 assert.equal(q.net,c.entry-q.fee)
 for(const reason of ['cancelled','refunded']){
  const cancelled=quote(c.entry,reason)
  assert.equal(cancelled.fee+cancelled.burn+cancelled.payout,0)
 }
}
assert.deepEqual(distribute(100000),[40000,25000,20000,10000,5000])
for(let n=0;n<1000;n++)assert.equal(distribute(n).reduce((a,b)=>a+b),n)
assert.equal(model(10000,1000).burned*365,18250000)
assert.equal(model(10000,0,1000,1000).burned,500)
assert.equal(model(10000,0,1000,0,annualCap-80).unburned,220)
assert.equal(model(500000,1000,0,0,annualCap).burned,0)
assert.equal(model(500000,1).operations,3125)
console.log('All '+courts.length+' payouts, fee splits, refunds, weekly pool rounding and shared burn cap passed.')

// Monthly reporting separates free games, simulated pots and real token activity.
const {fixture,monthlyActivity,activityCSV,testTotals}=await import('./pot-helpers.mjs')
const {db,d1}=fixture()
const now=Date.UTC(2026,11,20,12)
const lane=courts[1].lane
const insert=db.prepare("INSERT INTO matches(id,a,b,lane,updated,version,state,done,testPot) VALUES(?,'a','b',?,?,'1',?,1,?)")
for(const test of [0,1])insert.run('match'+test,lane,now,JSON.stringify({winner:0,reason:'score'}),test)
const pot=db.prepare("INSERT INTO match_pots(id,a,b,lane,entry,funded,opened,at,status,reason,payout,fee,burn8) VALUES(?,'a','b',?,1500,?,?,?,?,'score',?,?,?)")
pot.run('match1',lane,3,now,now,'settled',2940,60,60)
for(const mask of [1,2,3])pot.run('refund'+mask,lane,mask,now,now,'refunded',0,0,0)
for(const state of ['locked','held'])pot.run(state,lane,3,now,now,state,0,0,0)
const prev=Date.UTC(2026,11,1)-1
pot.run('last',lane,3,prev,prev,'settled',2940,60,8)
const report=offset=>monthlyActivity(d1,now,offset)
const activity=await report(0)
await assert.rejects(report(12),/Invalid month/);await assert.rejects(report(-1),/Invalid month/)
assert.deepEqual(activity.lanes.map(r=>({...r})),[{lane,games:1}])
const totals={settled:1,volume:3000,prizes:2940,fees:60,burns:7.5,refunds:3,returned:6000}
assert.deepEqual(activity.test.map(r=>({...r})),[{lane,...totals}])
assert.deepEqual(testTotals(activity.test),totals)
assert.equal(testTotals((await report(1)).test).burns,1)
const csv=activityCSV(activity,courts.map(c=>({lane:c.lane,name:'Arena '+c.index}))).split('\r\n')
assert.equal(csv.length,courts.length+1)
assert.equal(courts.at(-1).lane,23)
assert.ok(csv[0].includes('In-game $BOWLANA volume')&&csv[0].endsWith('In-game $BOWLANA returned'))
assert.equal(csv[2],'2026-12,"Arena 1",1,0,0,0,0,1,3000,60,2940,7.5,3,6000')
assert.ok(csv[1].endsWith(',0,0,0,0,0,0,0,0,0,0,0,0'))
db.close()
console.log('Public month totals and all '+courts.length+' CSV rows isolate test payouts, refunds and capped burns from real and free activity.')
