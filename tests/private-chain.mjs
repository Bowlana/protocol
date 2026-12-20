// Isolated SPL Token program execution. No RPC, external wallets, stored keys,
// on-chain funds or mutation of the game's database.
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {LiteSVM,TransactionMetadata} from 'litesvm'
import {
 appendTransactionMessageInstructions,createTransactionMessage,generateKeyPairSigner,createSignableMessage,
 getSignatureFromTransaction,getTransactionEncoder,lamports,pipe,
 setTransactionMessageFeePayerSigner,signTransactionMessageWithSigners
} from '@solana/kit'
import {getCreateAccountInstruction} from '@solana-program/system'
import {
 TOKEN_PROGRAM_ADDRESS as token,decodeMint,decodeToken,findAssociatedTokenPda,
 getCreateAssociatedTokenInstruction,getInitializeMint2Instruction,
 getInitializeMultisig2Instruction,getMintSize,getMintToCheckedInstruction,
 getMultisigSize,getTokenSize,AuthorityType,getSetAuthorityInstruction
} from '@solana-program/token'

const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
 export * from './lib/token-rail'
 export {matchPlan} from './lib/match-plan'
 export {courts} from './lib/progression'
 export {annualCap} from './lib/economy'
`},write:false,bundle:true,platform:'node',format:'esm',plugins:[{
 name:'solana-libraries',
 setup(build){build.onResolve({filter:/^@solana/},({path})=>({path:import.meta.resolve(path),external:true}))}
}]})
const mod=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text+'\n//# sourceURL=bowlana-private.mjs').toString('base64'))
const {privateTable}=mod
export const {matchPlan,courts,annualCap}=mod

export async function privateChain(){
 const vm=new LiteSVM().withDefaultPrograms().withTransactionHistory(50n)
 const [sponsor,mintPair,msPair,p1,p2,ops,pool,overflow,a,b,c,other]=await Promise.all(
  Array.from({length:12},()=>generateKeyPairSigner()))
 const seats=[p1,p2],guardians=[a,b,c].map(g=>g.address)
 const mint=mintPair.address,decimals=6,unit=10n**BigInt(decimals)
 const units=n=>BigInt(n*1e6)
 const rent=space=>vm.minimumBalanceForRentExemption(BigInt(space))
 const read=addr=>vm.getAccount(addr)
 const balance=addr=>read(addr).exists?decodeToken(read(addr)).data.amount:0n
 const supply=()=>decodeMint(read(mint)).data.supply
 const create=(newAccount,space)=>getCreateAccountInstruction({
  payer:sponsor,newAccount,space,lamports:rent(space),programAddress:token
 })
 async function sign(instructions){
  const msg=pipe(createTransactionMessage({version:'legacy'}),
   m=>setTransactionMessageFeePayerSigner(sponsor,m),
   m=>vm.setTransactionMessageLifetimeUsingLatestBlockhash(m),
   m=>appendTransactionMessageInstructions(instructions,m))
  const signed=await signTransactionMessageWithSigners(msg)
  assert.ok(getTransactionEncoder().encode(signed).length<=1232)
  return signed
 }
 let txCount=0
 async function send(instructions,success=true){
  const signed=await sign(instructions),report=vm.sendTransaction(signed)
  assert.equal(report instanceof TransactionMetadata,success,report.toString())
  if(success){
   txCount++
   assert.ok(vm.getTransaction(getSignatureFromTransaction(signed)) instanceof TransactionMetadata)
  }
  return signed
 }
 assert.ok(vm.airdrop(sponsor.address,lamports(1_000_000_000n)) instanceof TransactionMetadata)
 await send([
  create(mintPair,getMintSize()),
  getInitializeMint2Instruction({mint,mintAuthority:sponsor.address,decimals}),
  create(msPair,getMultisigSize()),
  getInitializeMultisig2Instruction({multisig:msPair.address,m:2,signers:guardians})
 ])
 const wallets=[]
 for(const {address:owner} of [p1,p2,ops,pool,overflow]){
  const [ata]=await findAssociatedTokenPda({owner,tokenProgram:token,mint})
  await send([getCreateAssociatedTokenInstruction({payer:sponsor,ata,owner,mint})])
  wallets.push(ata)
 }
 const issue=(to,amount)=>getMintToCheckedInstruction({mint,token:to,amount,decimals,mintAuthority:sponsor})
 await send([
  issue(wallets[0],500_000_000n*unit),issue(wallets[1],500_000_000n*unit),
  getSetAuthorityInstruction({owned:mint,owner:sponsor,authorityType:AuthorityType.MintTokens,newAuthority:null})
 ])
 assert.equal(decodeMint(read(mint)).data.mintAuthority.__option,'None')
 assert.equal(supply(),1_000_000_000n*unit)
 const snapshot=()=>[...wallets.map(balance),supply()]

 const players=Object.freeze(seats.map(s=>s.address))
 const ids=new Set()
 async function open(id,lane,order=players){
  assert.ok(order.length===2&&new Set(order).size===2&&order.every(w=>players.includes(w)))
  if(ids.has(id))throw Error('Match already opened')
  ids.add(id)
  const orderIndex=order.map(w=>players.indexOf(w))
  const fresh=await generateKeyPairSigner()
  const cfg={id,lane,players:order,mint,decimals,sponsor,multisig:msPair.address,guardians,
   operations:ops.address,rewards:pool.address,reserve:overflow.address,rent:rent(getTokenSize()),vault:fresh.address}
  const table=await privateTable(cfg)
  await send(table.open(fresh))
  assert.deepEqual(table.funding(read),[false,false])
  const deposit=i=>table.deposit(i,seats[orderIndex[i]])
  async function fund(i){
   const expected=table.funding(read)
   const source=wallets[orderIndex[i]]
   const before=balance(source),pot=balance(table.vault)
   const tx=await send(deposit(i))
   assert.deepEqual(Object.keys(tx.signatures).sort(),[sponsor.address,order[i]].sort())
   assert.equal(before-balance(source),units(table.entry))
   assert.equal(balance(table.vault)-pot,units(table.entry))
   expected[i]=true
   assert.deepEqual(table.funding(read),expected)
   return getSignatureFromTransaction(tx)
  }
  async function settle(result,priorBurn=0,signers=[a,b]){
   const before=snapshot()
   const {plan,instructions}=table.settle(read,result,priorBurn,signers)
   const signature=instructions.length?getSignatureFromTransaction(await send(instructions)):null
   const credits=[0,0]
   for(const i of [0,1])credits[orderIndex[i]]=plan.winner===i?plan.payout:plan.refunds[i]
   const deltas=[...credits,plan.operations,plan.rewards,plan.unallocated,-plan.burn]
   assert.deepEqual(snapshot(),before.map((amount,i)=>amount+units(deltas[i])))
   if(result==='hold')assert.equal(balance(table.vault),units(plan.held))
   else assert.equal(read(table.vault).exists,false)
   return {plan,signature}
  }
  return {id,lane,vault:table.vault,fund,settle,table,deposit,cfg}
 }
 return {
  players,open,
  async sign(i,bytes){
   const [dict]=await seats[i].signMessages([createSignableMessage(bytes)])
   return dict[players[i]]
  },
  // Private-only fixture handles for negative-path program tests.
  fixture:{a,b,c,other,sponsor,vm,read,mint,msPair,sign,send,snapshot,privateTable,
   seats,wallets,decimals,balance,issue,txCount:()=>txCount}
 }
}
