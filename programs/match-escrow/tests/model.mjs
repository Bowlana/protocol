// Integer reference model, NOT execution of the Rust program. No signing or RPC.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {build} from 'esbuild'
import {fileURLToPath} from 'node:url'
const code=readFileSync(new URL('../src/lib.rs',import.meta.url),'utf8')
assert.match(code,/fn approved_policy\(\) -> Option<Policy> \{\s*None\s*\}/,
  'No approved live token mint is allowed in this candidate')
assert.match(code,/const FEE_CAP: u64 = 5_000;/)
assert.match(code,/const ANNUAL_CAP: u64 = 20_000_000;/)
const courtSource=code.split('const COURTS:')[1].split('];')[0]
const courts=Array.from(courtSource.matchAll(/\((\d+),\s*(\d+)\)/g),m=>[+m[1],+m[2]])
assert.equal(courts.length,20)
assert.equal(new Set(courts.map(m=>m[0])).size,20)
// The public repository supplies its own fee rules and entry schedule.
// Fail the test if those files are missing instead of silently skipping comparisons.
const root=fileURLToPath(new URL('../../../',import.meta.url))
const bundle=await build({stdin:{resolveDir:root,contents:
  "export {matchPlan} from './lib/match-plan';export {courts} from './lib/progression'"},
  platform:'node',bundle:true,format:'esm',write:false})
const rules=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
assert.deepEqual(courts,rules.courts.map(c=>[c.lane,c.entry]))
function settle(entry,unit,prior,winner){
  const cap=20_000_000n*unit
  assert(prior>=0n&&prior<=cap)
  const pot=entry*2n*unit,fee=pot/50n<5000n*unit?pot/50n:5000n*unit
  assert.equal(fee%8n,0n)
  if(winner==='refund')return [pot/2n,pot/2n,0n,0n,0n,0n]
  assert([0,1].includes(winner))
  const eighth=fee/8n,burn=eighth<cap-prior?eighth:cap-prior
  return [winner===0?pot-fee:0n,winner===1?pot-fee:0n,5n*eighth,2n*eighth,eighth-burn,burn]
}
function withdraw(credits,owners){
  const pending=new Set(credits.map((v,i)=>v?i:-1).filter(i=>i>=0))
  return {claim(i,dest){
      assert(pending.has(i)&&owners[i]===dest)
      pending.delete(i)
      return credits[i]
    },close(){assert.equal(pending.size,0)}}
}
const owners=['a','b','operations','rewards','reserve']
let cases=0,comparisons=0
for(const [id,entry] of courts){
  for(const decimals of [0,1,3,6,9]){
    const unit=10n**BigInt(decimals),cap=20_000_000n*unit
    if(decimals===0&&entry===1500){
      assert.throws(()=>settle(BigInt(entry),unit,0n,0))
      continue
    }
    const last=unit%8n===0n?unit/8n:unit
    for(const prior of [0n,cap-1000n*unit,cap-last,cap]){
      for(const outcome of [0,1,'refund']){
        const values=settle(BigInt(entry),unit,prior,outcome),burn=values[5]
        assert.equal(values.reduce((a,b)=>a+b),2n*BigInt(entry)*unit)
        assert(prior+burn<=cap)
        const q=rules.matchPlan(id,outcome,[true,true],Number(prior*8n/unit)/8,entry)
        const amounts=[outcome===0?q.payout:q.refunds[0],outcome===1?q.payout:q.refunds[1],
          q.operations,q.rewards,q.unallocated,q.burn]
        assert.deepEqual(values,amounts.map(n=>BigInt(n*8)*unit/8n))
        comparisons++
        const {claim,close}=withdraw(values.slice(0,5),owners)
        assert.throws(close)
        for(const i of [1,3,0,4,2]){
          assert.throws(()=>claim(i,'unknown-owner'))
          if(values[i])assert.equal(claim(i,owners[i]),values[i])
          assert.throws(()=>claim(i,owners[i]))
        }
        close()
        cases++
      }
    }
  }
}
assert.throws(()=>settle(1000n,100n,2_000_000_001n,0))
assert.equal(cases,1188)
assert.equal(comparisons,cases)
console.log('PASS',cases,'model cases and',comparisons,'payout comparisons. No Rust execution or chain calls.')
