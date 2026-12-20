import {strict as assert} from 'node:assert'
import {build} from 'esbuild'
const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
 export * from './lib/settlement'
 export {quote,annualCap} from './lib/economy'
 export {courts} from './lib/progression'
`},write:false,bundle:true,platform:'node',format:'esm'})
const {simulateSettlement,SettlementRehearsal,quote,annualCap,courts}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

assert.equal(courts.length,20)
for(const {entry,lane} of courts){
 const q=quote(entry)
 for(const scenario of ['win','loss','draw','cancel','partial','timeout','forfeit','dispute']){
  const r=simulateSettlement(lane,scenario)
  assert.equal(r.simulation,true)
  assert.doesNotThrow(()=>JSON.stringify(r))
  assert.equal(r.funded,scenario==='partial'?entry:entry*2)
  assert.equal(r.funded,r.held+r.payout+r.fee+r.refunds[0]+r.refunds[1])
  assert.equal(r.fee,r.operations+r.rewards+r.burn+r.unallocated)
  if(['win','loss'].includes(scenario)){
   assert.equal(r.status,'settled')
   assert.equal(r.winner,scenario==='win'?0:1)
   for(const k of ['fee','payout','operations','rewards','burn'])assert.equal(r[k],q[k])
  }else{
   assert.equal(r.winner,null)
   assert.equal(r.fee+r.payout,0)
   if(['draw','cancel','partial'].includes(scenario)){
    assert.equal(r.status,'refunded')
    assert.deepEqual(r.refunds,[entry,scenario==='partial'?0:entry])
   }else{
    assert.equal(r.status,'held')
    assert.equal(r.held,r.funded)
   }
  }
 }
 for(const decimals of [1,6,9]){
  const unit=10n**BigInt(decimals)
  const book=new SettlementRehearsal(decimals,BigInt(annualCap)*unit-1n)
  for(const id of ['first','next']){
   const terms={id,lane,players:['one','two']}
   const amount=book.open(terms)
   assert.equal(amount,BigInt(entry)*unit)
   assert.equal(book.deposit(terms,'one',amount,id+'-one'),true)
   assert.equal(book.deposit(terms,'two',amount,id+'-two'),true)
   const result={reason:'score',winner:1,totals:[30,30],decider:[9,10]}
   const receipt=book.resolve(terms,result)
   assert.equal(receipt.burn,id==='first'?1n:0n)
   assert.equal(receipt.unallocated,BigInt(q.burn*2)*unit/2n-receipt.burn)
   assert.equal(receipt.payout,BigInt(q.payout)*unit)
   assert.equal(receipt.funded,2n*amount)
   assert.equal(book.remaining,0n)
   assert.strictEqual(book.resolve(terms,result),receipt)
   assert.ok(Object.isFrozen(receipt)&&Object.isFrozen(receipt.refunds))
   assert.throws(()=>book.resolve(terms,{...result,decider:[8,10]}))
   assert.throws(()=>book.resolve(terms,{reason:'cancel'}))
   assert.equal(book.remaining,0n)
  }
 }
}
const lane=courts[0].lane
const book=new SettlementRehearsal(6,0n)
const first={lane,id:'first',players:['left','right']}
const second={...first,id:'second'}
const entry=book.open(first)
book.open(second)
for(const invalid of [-1,NaN,1.3,10])assert.throws(()=>new SettlementRehearsal(invalid,0n))
for(const invalid of [-1n,BigInt(annualCap)+1n,0])assert.throws(()=>new SettlementRehearsal(0,invalid))
assert.throws(()=>new SettlementRehearsal(0,0n).open({...first,lane:courts[1].lane}))
assert.throws(()=>book.open(first))
assert.throws(()=>book.open({...first,id:'other',players:['left','left']}))
assert.throws(()=>simulateSettlement(-1,'win'))
assert.throws(()=>simulateSettlement(lane,'unknown'))
assert.throws(()=>simulateSettlement(lane,'win',annualCap+1))
assert.throws(()=>book.deposit(first,'other',entry,'X'))
assert.throws(()=>book.deposit(first,'left',entry-1n,'X'))
assert.throws(()=>book.deposit(first,'left',entry+1n,'X'))
assert.throws(()=>book.deposit(first,'left',Number(entry),'X'))
assert.throws(()=>book.deposit(first,'left',entry,''))
assert.equal(book.deposit(first,'right',entry,'X'),true)
assert.equal(book.deposit(first,'right',entry,'X'),false)
assert.throws(()=>book.deposit(first,'left',entry,'X'))
assert.throws(()=>book.deposit(first,'right',entry,'Y'))
assert.throws(()=>book.deposit(second,'left',entry,'X'))
const win={reason:'score',winner:0,totals:[38,29]}
assert.throws(()=>book.resolve(first,win))
const expired=book.resolve(first,{reason:'expired'})
assert.deepEqual(expired.refunds,[0n,entry])
assert.throws(()=>book.deposit(first,'left',entry,'Y'))
assert.throws(()=>book.resolve(first,win))
book.deposit(second,'left',entry,'Y')
book.deposit(second,'right',entry,'Z')
assert.throws(()=>book.resolve({...second,lane:courts[1].lane},win))
assert.throws(()=>book.resolve({...second,players:['right','left']},win))
for(const decision of [
 {reason:'expired'},{reason:'bogus'},{...win,winner:1},{...win,totals:[-1,31]},
 {...win,totals:[46,32]},{...win,totals:[43,32]},{...win,totals:[39,39]},{...win,decider:[5,4]},
 {...win,totals:[39,39],decider:[10,10]},{...win,totals:[39,39],decider:[11,10]},
 {reason:'draw',winner:-1,totals:[15,14]}
])assert.throws(()=>book.resolve(second,decision))
assert.equal(book.remaining,BigInt(annualCap)*book.unit)
const settled=book.resolve(second,win)
assert.equal(book.remaining,BigInt(annualCap)*book.unit-settled.burn)
assert.strictEqual(book.resolve(second,win),settled)
assert.equal(book.remaining,BigInt(annualCap)*book.unit-settled.burn)
const blocked={...first,id:'review'}
book.open(blocked)
book.deposit(blocked,'left',entry,'D1')
book.deposit(blocked,'right',entry,'D2')
const hold=book.resolve(blocked,{reason:'dispute'})
assert.equal(hold.held,entry*2n)
assert.equal(hold.payout+hold.fee,0n)
assert.strictEqual(book.resolve(blocked,{reason:'dispute'}),hold)
assert.throws(()=>book.resolve(blocked,win))
assert.throws(()=>book.resolve(blocked,{reason:'cancel'}))
assert.equal(book.remaining,BigInt(annualCap)*book.unit-settled.burn)
const unfunded={...first,id:'unfunded'}
book.open(unfunded)
const empty=book.resolve(unfunded,{reason:'cancel'})
assert.equal(empty.funded,0n)
assert.deepEqual(empty.refunds,[0n,0n])
assert.throws(()=>book.deposit(unfunded,'right',entry,'late'))
console.log('Offline settlement passed for all '+courts.length+' arenas, '+courts.length*8+' scenarios, exact units, cap, duplicate events, tiebreaks and invalid results.')
