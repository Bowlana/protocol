import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {generateKeyPairSigner,getAddressEncoder} from '@solana/kit'
import {TOKEN_PROGRAM_ADDRESS} from '@solana-program/token'
const mod=await build({stdin:{resolveDir:process.cwd(),contents:`
 export * from './lib/escrow-plan'
 export {courts} from './lib/progression'
`},write:false,bundle:true,platform:'node',format:'esm',plugins:[{
 name:'solana',setup(b){b.onResolve({filter:/^@solana/},({path})=>({path:import.meta.resolve(path),external:true}))}
}]})
const {escrowPlan,token22,courts}=await import('data:text/javascript;base64,'+Buffer.from(mod.outputFiles[0].text+'\n//# sourceURL=planner.mjs').toString('base64'))
const keys=await Promise.all(Array.from({length:11},async()=>(await generateKeyPairSigner()).address))
const [program,mint,sponsor]=keys,players=keys.slice(3,5),referees=keys.slice(5,8),destinations=keys.slice(8)
const cfg={program,mint,sponsor,players,referees,destinations,openingYear:2026,openingBurn:0n,maxLock:500,
 id:Buffer.alloc(32,7),acceptBy:100n,refundAt:500n,decimals:6,tokenProgram:token22,lane:22}
const digest=Buffer.alloc(32,8)
const key=a=>Buffer.from(getAddressEncoder().encode(a))
for(const change of [{players:[sponsor,players[1]]},{tokenProgram:program},{lane:99},{id:Buffer.alloc(32)},{decimals:2}]){
 await assert.rejects(escrowPlan({...cfg,...change}))
}
let cases=0
for(const tokenProgram of [token22,TOKEN_PROGRAM_ADDRESS])for(const {lane,entry} of courts){
 const p=await escrowPlan({...cfg,lane,tokenProgram})
 await assert.rejects(p.prepare(90n,2026,'paused'))
 await assert.rejects(p.prepare(101n,2026,'rehearsal'))
 const {fund}=await p.prepare(90n,2026,'rehearsal')
 assert.deepEqual(fund.accounts.map(a=>a.role),[1,1,0,2,1,2,1,3,0,0,0])
 assert.equal(fund.accounts[9].address,tokenProgram)
 const bytes=Buffer.from(fund.data)
 assert.equal(bytes.length,359)
 assert.equal(bytes.readBigUInt64LE(335),BigInt(entry)*1000000n)
 const prefix=Buffer.concat([Buffer.from('BOWLMA02'),cfg.id,...players.map(key),bytes.subarray(33)])
 const data=Buffer.concat([prefix,Buffer.alloc(90)]),n=prefix.length
 const snap={address:p.state,programAddress:program,data,executable:false}
 assert.equal((await p.next(snap,110n,2026)).stage,'funded')
 assert.equal((await p.next(snap,500n,2027)).stage,'timeout')
 await assert.rejects(p.next({...snap,address:p.vault},120n,2026))
 await assert.rejects(p.next(snap,120n,2026,{outcome:0,digest,referees:[referees[0],referees[0]]}))
 for(const status of [1,2,3,4]){
  data.fill(0,n)
  const result={outcome:status>2?'refund':status-1,digest,referees:referees.slice(0,2)}
  const resolution=await p.next(snap,120n,2026,result)
  assert.deepEqual([...resolution.instructions[0].data],[2,Math.min(2,status-1),...digest])
  data[n]=status
  if(status!==4)digest.copy(data,n+1)
  data.writeBigUInt64LE(status===4?500n:120n,n+33)
  const amount=BigInt(entry)*1000000n,fee=BigInt(Math.min(5000,entry*2/50))*1000000n
  const winner=2n*amount-fee,part=fee/8n
  const burn=status===1?part:0n
  const credits=status>2?[amount,amount,0n,0n,0n]:[status===1?winner:0n,status===2?winner:0n,5n*part,2n*part,part-burn]
  credits.forEach((v,i)=>data.writeBigUInt64LE(v,n+41+i*8))
  data.writeBigUInt64LE(burn,n+81)
  const next=()=>p.next(snap,510n,2027,result)
  data[n+41]^=1;await assert.rejects(next());data[n+41]^=1
  data[n+89]=128;await assert.rejects(next());data[n+89]=0
  const pending=(await next()).instructions
  assert.equal(pending.length,credits.filter(Boolean).length)
  for(const ix of pending){
   assert.equal(ix.data[0],4)
   const bit=1<<ix.data[1]
   assert.equal(data[n+89]&bit,0)
   data[n+89]|=bit
   assert(!(await next()).instructions.some(j=>j.data[1]===ix.data[1]))
  }
  assert.equal((await next()).stage,'claimed')
  cases++
 }
}
console.log(cases,'offline receipt scenarios passed on 20 arenas, both programs, both winners, void and timeout')
