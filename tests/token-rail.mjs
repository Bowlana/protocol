import assert from 'node:assert/strict'
import {getCloseAccountInstruction,getTransferCheckedInstruction} from '@solana-program/token'
import {TransactionMetadata} from 'litesvm'
import {privateChain,courts,matchPlan,annualCap} from './private-chain.mjs'

globalThis.fetch=async()=>assert.fail('Private chain tests must never contact an RPC')
const chain=await privateChain()
const {seats,a,b,c,other,sponsor,vm,read,mint,msPair,sign,send,snapshot,privateTable,wallets,decimals,balance,txCount}=chain.fixture
const lane=courts[0].lane
assert.equal(courts.length,20)
assert.throws(()=>matchPlan(-1,'refund'))
assert.throws(()=>matchPlan(lane,2))
assert.throws(()=>matchPlan(lane,'refund',[0,'1']))
assert.throws(()=>matchPlan(lane,'refund',[],0))
assert.throws(()=>matchPlan(lane,0,[true,true],-1))
assert.throws(()=>matchPlan(lane,0,[true,true],annualCap+1))
assert.throws(()=>matchPlan(lane,1,[false,true]))
assert.deepEqual(matchPlan(lane,'refund',[false,true]).refunds,[0,1000])

// Verify the real withdrawal, mint supply change and each receiving token
// account for every outcome. The second player can be first to fund.
let burns=0
for(const court of courts){
 for(const result of [0,1,'cancel','partial','timeout','dispute']){
  const opening=snapshot()
  const pot=await chain.open(court.index+'-'+result,court.lane)
  const first=court.index%2
  await pot.fund(first)
  if(result!=='partial')await pot.fund(1-first)
  if(result==='dispute'||result==='timeout'){
   const held=await pot.settle('hold')
   assert.equal(held.plan.held,court.entry*2)
   assert.equal(held.signature,null)
  }
  const decision=typeof result==='number'?result:'refund'
  const {plan,signature}=await pot.settle(decision,burns,result==='timeout'?[a,c]:[a,b])
  assert.ok(signature)
  const after=snapshot()
  if(decision==='refund'){
   assert.deepEqual(after,opening)
   assert.equal(plan.fee,0)
   assert.equal(plan.refunds[first],court.entry)
   assert.equal(plan.refunds[1-first],result==='partial'?0:court.entry)
  }else{
   const fee=Math.min(court.entry/25,5000)
   assert.equal(plan.fee,fee)
   assert.equal(after[result]-opening[result],BigInt(court.entry-fee)*1_000_000n)
   assert.equal(after[1-result]-opening[1-result],BigInt(-court.entry)*1_000_000n)
   assert.equal(opening[5]-after[5],BigInt(fee)*125_000n)
   burns+=plan.burn
  }
  assert.equal(after.slice(0,5).reduce((a,b)=>a+b),after[5])
 }
}
assert.equal(1_000_000_000_000_000n-snapshot()[5],BigInt(burns*1e6))

// Isolated reserve accounting for annual cap crossings.
for(const left of [0,0.5,4.875]){
 const p=await chain.open('capped-'+Math.round(left*1000),lane)
 await p.fund(0)
 await p.fund(1)
 const {plan}=await p.settle(0,annualCap-left,[c,b])
 assert.equal(plan.burn,left)
 assert.equal(plan.unallocated,5-left)
}

const initial=await chain.open('empty',lane)
assert.equal((await initial.settle('refund')).plan.funded,0)
await assert.rejects(chain.open('empty',lane),/already opened/)
const pot=await chain.open('guards',lane)
const {cfg,table,deposit}=pot
await assert.rejects(privateTable({...cfg,players:[cfg.players[0],cfg.players[0]]}))
await assert.rejects(privateTable({...cfg,decimals:12}))
await assert.rejects(privateTable({...cfg,lane:courts[1].lane,decimals:0}))
assert.throws(()=>table.open(sponsor))
assert.throws(()=>table.deposit(0,seats[1]))
assert.throws(()=>table.deposit(1,other))
assert.throws(()=>table.deposit(2,seats[1]))
const before=snapshot()
const unsigned=await sign(deposit(0))
const missing={...unsigned,signatures:{...unsigned.signatures,[seats[0].address]:new Uint8Array(64)}}
assert.ok(!(vm.sendTransaction(missing) instanceof TransactionMetadata))
assert.deepEqual(snapshot(),before)
await pot.fund(0)
const one=snapshot()
vm.expireBlockhash()
// Even a fresh transaction funded by the original wallet cannot double-pay.
await send(deposit(0),false)
assert.deepEqual(snapshot(),one)
await assert.rejects(pot.settle(0),/Both entries/)
for(const changed of [{operations:other.address},{id:'different'},{players:[...cfg.players].reverse()},
 {lane:courts[1].lane},{guardians:[...cfg.guardians].reverse()}]){
 const altered=await privateTable({...cfg,...changed})
 assert.throws(()=>altered.funding(read))
}
const raced=table.settle(read,'refund',0,[a,b]).instructions
await pot.fund(1)
const both=snapshot()
// A refund prepared before player two's payment is stale. SPL atomically
// rolls back the first refund when closing a non-empty vault fails.
await send(raced,false)
assert.deepEqual(snapshot(),both)
assert.deepEqual(table.funding(read),[true,true])
for(const signers of [[a],[a,a],[b,other]])assert.throws(()=>table.settle(read,0,0,signers))
// Exercise the SPL multisig itself, independently of adapter validation.
await send([getTransferCheckedInstruction({
 source:pot.vault,destination:wallets[0],authority:msPair.address,mint,decimals,amount:1n,multiSigners:[a]
})],false)
assert.deepEqual(snapshot(),both)
const duplicate=table.settle(read,1,0,[a,b]).instructions
await pot.settle(1)
const settled=snapshot()
vm.expireBlockhash()
await send(duplicate,false)
await send(deposit(0),false)
assert.deepEqual(snapshot(),settled)

// Recovery after a lost response and closed recipient account. Move player
// one's remaining balance to player two, then close the first wallet's ATA.
const retry=await chain.open('recovery',lane)
await retry.fund(0)
await send([
 getTransferCheckedInstruction({source:wallets[0],mint,destination:wallets[1],authority:seats[0],decimals,amount:balance(wallets[0])}),
 getCloseAccountInstruction({account:wallets[0],destination:sponsor.address,owner:seats[0]})
])
assert.equal(read(wallets[0]).exists,false)
const recovered=await privateTable(retry.cfg)
assert.deepEqual(recovered.funding(read),[true,false])
await retry.settle('refund',0,[c,b])
assert.equal(balance(wallets[0]),1_000_000_000n)
const broke=await chain.open('insufficient',courts.at(-1).lane)
await send(broke.deposit(0),false)
assert.deepEqual(broke.table.funding(read),[false,false])
await broke.settle('refund')
console.log('Private SPL passed:',courts.length,'arenas, '+courts.length*6+' outcome runs,',txCount(),'confirmed transactions, recovery, authorization, duplicate and race controls.')
