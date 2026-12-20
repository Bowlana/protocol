// Private-validator adapter for the same payout plan as the game ledger.
// No RPC transport, secret material or live cluster selection. This is a
// trusted 2-of-3 SPL multisig, not a program that adjudicates scores on-chain.
// Independent signers must verify the score and cumulative burn journal.
import {
 address,createAddressWithSeed,getBase58Decoder,isAddress,type Address,type Instruction,
 type MaybeEncodedAccount,type TransactionSigner
} from '@solana/kit'
import {getCreateAccountInstruction,getCreateAccountWithSeedInstruction} from '@solana-program/system'
import {
 TOKEN_PROGRAM_ADDRESS as token,findAssociatedTokenPda,getTokenSize,
 decodeMint,decodeMultisig,decodeToken,getInitializeAccount3Instruction,
 getCreateAssociatedTokenIdempotentInstruction,getTransferCheckedInstruction,
 getBurnCheckedInstruction,getCloseAccountInstruction
} from '@solana-program/token'
import {matchPlan,type MatchResult,type Funding} from './match-plan'

type Signer=TransactionSigner
type ReadAccount=(a:Address)=>MaybeEncodedAccount
type PrivateTable={
 id:string,lane:number,players:readonly [Address,Address],mint:Address,decimals:number,
 sponsor:Signer,multisig:Address,guardians:readonly [Address,Address,Address],
 operations:Address,rewards:Address,reserve:Address,
 rent:bigint,vault:Address
}
const memo=address('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')
const seats=[0,1] as const
const space=getTokenSize()
const eighths=BigInt(8)

export async function privateTable(cfg:PrivateTable){
 const {id,lane,mint,decimals,sponsor,multisig,operations,rewards,reserve,rent,vault}=cfg
 const guardians=[...cfg.guardians],players=[...cfg.players]
 if(!/^[A-Za-z0-9_-]{1,64}$/.test(id)||players.length!==2||guardians.length!==3)throw Error('Invalid match configuration')
 const identities=[mint,sponsor.address,multisig,...guardians,...players,operations,rewards,reserve,vault]
 if(!identities.every(a=>isAddress(a))||new Set(identities).size!==identities.length)throw Error('Use distinct accounts')
 if(!Number.isInteger(decimals)||decimals<0||decimals>9||rent<=BigInt(0))throw Error('Invalid mint precision or rent')
 const entry=matchPlan(lane,'hold').entry
 const raw=(amount:number)=>{
  if(!Number.isSafeInteger(amount*8)||amount<0)throw Error('Invalid coin amount')
  const scaled=BigInt(amount*8)*(BigInt(10)**BigInt(decimals))
  if(scaled%eighths!==BigInt(0))throw Error('Unrepresentable token amount')
  return scaled/eighths
 }
 // Check precision before authorizing a deposit.
 raw(matchPlan(lane,0).burn)
 const ata=async(owner:Address)=>(await findAssociatedTokenPda({owner,tokenProgram:token,mint}))[0]
 const wallets=await Promise.all(players.map(ata))
 const destinations=[operations,rewards,reserve]
 const treasury=await Promise.all(destinations.map(ata))
 const label=(step:string):Instruction=>({programAddress:memo,data:new TextEncoder().encode('Bowlana:'+id+':'+lane+':'+step)})
 // One fresh vault signer per immutable order, never shared across rematches.
 // A seat marker must be CREATED with the entry. A second transaction with a
 // different blockhash cannot debit the same seat while that marker exists.
 // Bind both markers to the exact order. Changing a player, court, mint,
 // treasury address or match ID cannot re-purpose a funded pot.
 const terms=new TextEncoder().encode(JSON.stringify(['Bowlana-v1',id,lane,entry,decimals,...identities]))
 const commitment=getBase58Decoder().decode(new Uint8Array(await crypto.subtle.digest('SHA-256',terms)))
 const seeds=seats.map(seat=>commitment.slice(0,30)+':'+seat)
 const marks=await Promise.all(seeds.map(seed=>createAddressWithSeed({baseAddress:sponsor.address,programAddress:token,seed})))
 function open(freshVault:Signer):Instruction[]{
  if(freshVault.address!==vault)throw Error('Wrong vault signer')
  return [
   getCreateAccountInstruction({payer:sponsor,newAccount:freshVault,lamports:rent,space,programAddress:token}),
   getInitializeAccount3Instruction({account:vault,mint,owner:multisig}),
   label('open')
  ]
 }
 function deposit(seat:0|1,wallet:Signer):Instruction[]{
  if(!seats.includes(seat)||players[seat]!==wallet.address)throw Error('Wrong funding wallet')
  return [
   getCreateAccountWithSeedInstruction({payer:sponsor,newAccount:marks[seat],base:sponsor.address,
    baseAccount:sponsor,seed:seeds[seat],amount:rent,space,programAddress:token}),
   getInitializeAccount3Instruction({account:marks[seat],mint,owner:multisig}),
   getTransferCheckedInstruction({source:wallets[seat],mint,destination:vault,authority:wallet,amount:raw(entry),decimals}),
   label('entry:'+seat)
  ]
 }
 // Validate a single consistent snapshot from the private validator. Funding
 // never comes from a browser flag. Fail closed if funds and markers disagree.
 function funding(read:ReadAccount):Funding{
  const check=(addr:Address)=>{
   const a=read(addr)
   if(!a.exists||a.address!==addr||a.programAddress!==token||a.executable)throw Error('Unexpected SPL account')
   return a
  }
  const m=decodeMint(check(mint)).data
  if(!m.isInitialized||m.decimals!==decimals)throw Error('Unexpected mint')
  const ms=decodeMultisig(check(multisig)).data
  if(!ms.isInitialized||ms.m!==2||ms.n!==3||guardians.some((g,i)=>ms.signers[i]!==g))throw Error('Unexpected signing authority')
  const amount=(addr:Address)=>{
   const t=decodeToken(check(addr)).data
   if(t.state!==1||t.mint!==mint||t.owner!==multisig||t.delegate.__option!=='None'||t.closeAuthority.__option!=='None')
    throw Error('Unexpected escrow owner or state')
   return t.amount
  }
  const funded:[boolean,boolean]=[false,false]
  for(const seat of seats)if(read(marks[seat]).exists){
   if(amount(marks[seat])!==BigInt(0))throw Error('Unexpected marker balance')
   funded[seat]=true
  }
  if(amount(vault)!==raw(matchPlan(lane,'hold',funded).funded))throw Error('Deposits do not reconcile')
  return funded
 }
 function settle(read:ReadAccount,result:MatchResult,priorBurn:number,signers:readonly Signer[]){
  const funded=funding(read),plan=matchPlan(lane,result,funded,priorBurn)
  const instructions:Instruction[]=[]
  if(plan.status==='held')return {plan,instructions}
  if(signers.length!==2||signers[0].address===signers[1].address||
    signers.some(s=>!guardians.includes(s.address)))throw Error('Two different authorized signers required')
  const multiSigners=[...signers]
  // Recover an associated account if a recipient closed it between entry
  // and payout. These creations are idempotent and in the settlement itself.
  function pay(owner:Address,destination:Address,amount:number){
   if(!amount)return
   instructions.push(
    getCreateAssociatedTokenIdempotentInstruction({payer:sponsor,owner,ata:destination,mint}),
    getTransferCheckedInstruction({
     source:vault,mint,destination,authority:multisig,multiSigners,amount:raw(amount),decimals
    })
   )
  }
  for(const seat of seats)pay(players[seat],wallets[seat],plan.winner===seat?plan.payout:plan.refunds[seat])
  const shares=[plan.operations,plan.rewards,plan.unallocated]
  destinations.forEach((owner,i)=>pay(owner,treasury[i],shares[i]))
  if(plan.burn)instructions.push(getBurnCheckedInstruction({
   account:vault,mint,authority:multisig,multiSigners,amount:raw(plan.burn),decimals
  }))
  // One atomic transaction: a crossed cancellation and second deposit cannot
  // silently take one player's coins. The close fails on any nonzero residue.
  // After closure a delayed entry targeting the spent vault also fails.
  const close=(account:Address)=>getCloseAccountInstruction({
   account,destination:sponsor.address,owner:multisig,multiSigners
  })
  for(const seat of seats)if(funded[seat])instructions.push(close(marks[seat]))
  instructions.push(close(vault),label(plan.winner===null?'refund':'award:'+plan.winner))
  return {plan,instructions}
 }
 return {vault,entry,open,deposit,funding,settle}
}
