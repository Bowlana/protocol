import assetConfig from '../lib/ranked-asset.json' with {type:'json'}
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
const {escrowPlan,rankedAsset,token22,courts}=await import('data:text/javascript;base64,'+Buffer.from(mod.outputFiles[0].text+'\n//# sourceURL=planner.mjs').toString('base64'))
const signers=await Promise.all(Array.from({length:11},()=>generateKeyPairSigner()))
const keys=signers.map(s=>s.address)
const mint=rankedAsset.mint
const [program,otherMint,sponsor]=keys,players=keys.slice(3,5),referees=keys.slice(5,8),destinations=keys.slice(8)
const cfg={program,mint,sponsor,players,referees,destinations,openingYear:2026,openingBurn:0n,maxLock:500,
 id:Buffer.alloc(32,7),acceptBy:100n,refundAt:500n,decimals:6,tokenProgram:token22,lane:22}
const digest=Buffer.alloc(32,8)
const key=a=>Buffer.from(getAddressEncoder().encode(a))
assert.equal(mint,assetConfig.mint)
assert.equal(rankedAsset.name,assetConfig.name)
assert.equal(rankedAsset.symbol,assetConfig.symbol)
for(const change of [{mint:otherMint},{tokenProgram:TOKEN_PROGRAM_ADDRESS},{decimals:9},{players:[sponsor,players[1]]},{tokenProgram:program},{lane:99},{id:Buffer.alloc(32)},{decimals:2}]){
 await assert.rejects(escrowPlan({...cfg,...change}))
}
let cases=0
for(const epoch of [1,5])for(const {lane,entry} of courts){
 const tokenProgram=token22
 const p=await escrowPlan({...cfg,lane,tokenProgram})
 const raw=Buffer.concat([Buffer.from('BOWLGATE'),Buffer.alloc(9)])
 const gate={address:p.gate,programAddress:program,data:raw,executable:false}
 raw[16]=1
 assert.equal(p.initGate().data[0],6)
 assert.equal(p.resume(gate,referees[0],referees[1]).data[0],8)
 assert.throws(()=>p.resume(gate,referees[0],referees[0]))
 await assert.rejects(p.prepare(90n,2026,'rehearsal',gate))
 raw[16]=0;raw[8]=epoch
 assert.equal(p.pause(gate,sponsor).data[0],7)
 assert.throws(()=>p.pause(gate,players[0]))
 await assert.rejects(p.prepare(90n,2026,'paused',gate))
 await assert.rejects(p.prepare(90n,2026,'rehearsal',{...gate,address:p.vault}))
 if(lane===22){
  const bundle=await p.fundingPacket(90n,2026,gate,program)
  assert.equal(bundle.asset.mint,mint)
  assert.equal(bundle.entry,BigInt(entry)*1000000n)
  const original=bundle.packet()
  assert.equal(original[0],3)
  assert(original.length<=1232)
  const sign=async i=>{
   const signer=signers[i],msg=original.slice(193),copy=original.slice()
   const pos=[0,1,2].find(j=>key(signer.address).equals(Buffer.from(msg.subarray(4+32*j,36+32*j))))
   copy.set(new Uint8Array(await crypto.subtle.sign('Ed25519',signer.keyPair.privateKey,msg)),1+64*pos)
   return copy
  }
  assert.throws(()=>bundle.complete())
  const a=await sign(3),b=await sign(4),sp=await sign(2)
  assert.throws(()=>bundle.accept(sponsor,sp))
  assert.throws(()=>bundle.accept(players[0],b))
  const bad=a.slice();bad[bad.length-1]^=1
  assert.throws(()=>bundle.accept(players[0],bad))
  bundle.accept(players[0],a)
  assert.throws(()=>bundle.accept(players[0],a))
  bundle.accept(players[1],b)
  bundle.accept(sponsor,sp)
  assert.deepEqual(bundle.complete().slice(193),original.slice(193))
  raw[8]=epoch+2
  const fresh=await p.fundingPacket(90n,2026,gate,program)
  assert.throws(()=>fresh.accept(players[0],a))
 }
 await assert.rejects(p.prepare(101n,2026,'rehearsal',gate))
 const {fund}=await p.prepare(90n,2026,'rehearsal',gate)
 assert.deepEqual(fund.accounts.map(a=>a.role),[1,1,0,2,1,2,1,3,0,0,0,0])
 assert.equal(fund.accounts[9].address,tokenProgram)
 const bytes=Buffer.from(fund.data)
 assert.equal(bytes.length,367)
 assert.equal(bytes.readBigUInt64LE(335),BigInt(entry)*1000000n)
 const prefix=Buffer.concat([Buffer.from('BOWLMA02'),cfg.id,...players.map(key),bytes.subarray(33,359)])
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
  const proof=Buffer.from(data)
  const work=Buffer.from(data)
  work.fill(0,n)
  const requests=new Set()
  const transport={
   read:async()=>({receipt:{...snap,data:work},slot:status===4?510n:150n,year:2026,commitment:'finalized'}),
   submitOnce:async(id,ix)=>{
    assert(!requests.has(id));requests.add(id)
    if(ix.data[0]===4)work[n+89]|=1<<ix.data[1]
    else {assert.equal(ix.data[0],status===4?3:2);proof.copy(work)}
    return 'confirmed'
   },
   reconcile:async()=>work[n+89]===credits.reduce((mask,x,i)=>x?mask|(1<<i):mask,0)
  }
  await assert.rejects(p.settle({...transport,read:async()=>({...await transport.read(),commitment:'processed'})},result))
  assert.equal(await p.settle({...transport,submitOnce:async()=> 'pending'},result),'pending')
  assert.equal(await p.settle(transport,result),'reconciled')
  assert.equal(requests.size,1+pending.length)
  assert.equal(await p.settle(transport,result),'reconciled')
  assert.equal(await p.settle({...transport,reconcile:async()=>false},result),'review')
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
console.log(cases,'offline receipt scenarios passed on 20 arenas, two gate epochs, both winners, void and timeout')
