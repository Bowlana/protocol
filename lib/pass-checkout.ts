// Framework-independent extraction of the pass review, quote, explicit approval and receipt loop.
// The host renders the quote and asks for a user action before calling Start or Submit.
import {api,SessionExpired,type PassSandbox,type PassCheckout,type PassBlock} from './client'
import {lastOrderAt,passProduct,type PassOffer} from './pass-offer'
import {directWallets} from './pass-wallet'

type ApprovalWallet=ReturnType<typeof directWallets>[number]
type Action='Start'|'Check'|'Submit'
export type Review={account:string,offer:PassOffer,sandbox?:PassSandbox,checkout?:PassCheckout,passBlock?:PassBlock}
// Give an in-flight wallet prompt time to return before the quote expires.
const approvalWindow=5000
const address=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const validAmount=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0

export function reviewFor(data:Awaited<ReturnType<typeof api>>,wallet:string):Review{
 const {account,offer,checkout,sandbox,passBlock}=data
 if(account!==wallet||!offer||offer.sku!==passProduct.sku||offer.lamports!==passProduct.lamports||
    (passBlock&&(checkout||sandbox||offer.canPay||offer.phase!=='preview'))||
    offer.currency!=='SOL'||typeof offer.canPay!=='boolean'||(checkout&&sandbox)||
    (checkout&&(checkout.chain!=='solana:mainnet'||typeof checkout.canStart!=='boolean'))||
    (sandbox&&'chain' in sandbox&&sandbox.chain!=='solana:devnet')||
    (offer.canPay?(!checkout?.canStart||offer.phase!=='preview'||offer.chargeLamports!==passProduct.lamports):offer.chargeLamports!==0))
  throw Error('Review unavailable')
 return {account,offer,checkout,sandbox,passBlock}
}

function eligibility(review:Review,clock:number,failed:boolean){
 const {account:wallet,offer,checkout}=review
 const order=checkout??review.sandbox
 if(!order)return
 const real=!!checkout,chain=real?'solana:mainnet' as const:'solana:devnet' as const
 const {state,recipient,transfer,expires}=order
 const pending=state==='pending',unfunded=state==='unfunded'
 const closesAt=real?lastOrderAt:passProduct.endsAt
 const validUntil=validAmount(expires)?Math.min(expires,closesAt):0
 const seconds=Math.max(0,Math.ceil((validUntil-clock)/1000))
 const validAddress=typeof recipient==='string'&&address.test(recipient)&&recipient!==wallet
 const bound=validAddress&&!!transfer&&transfer.payer===wallet&&transfer.recipient===recipient&&
  address.test(transfer.reference)&&address.test(transfer.blockhash)
 const fee=validAmount(order.fee)&&Number.isSafeInteger(order.fee+passProduct.lamports)?order.fee:undefined
 const current=offer.phase==='preview'&&clock<closesAt&&(!checkout||checkout.canStart&&offer.canPay)
 const ready=state==='ready'||state==='expired'||unfunded
 const canStart=ready&&validAddress&&current&&!failed
 const closing=pending&&validUntil-clock<=approvalWindow
 const canSign=pending&&current&&bound&&!closing&&!failed&&fee!==undefined&&(!real||fee>0&&fee<=50_000)
 return {chain,real,state,recipient,transfer,canStart,canSign,closesAt,seconds,validUntil}
}

export async function openPassCheckout(wallet:string,post:typeof api=api,changed:()=>void=()=>{}){
 let review=reviewFor(await post('passReview'),wallet)
 let alive=true,inFlight=false,failed=false,cancelled=false,polls=0
 let timer:ReturnType<typeof setTimeout>|undefined
 const view=()=>({review,alive,inFlight,failed,cancelled,
  order:alive?eligibility(review,Date.now(),failed):undefined})
 const close=()=>{alive=false;clearTimeout(timer)}
 function schedule(){
  clearTimeout(timer)
  if(!alive||inFlight||failed||polls>=12||view().order?.state!=='confirming')return
  timer=setTimeout(()=>{polls++;void request('Check')},5000)
 }
 async function request(action:Action,provider?:ApprovalWallet){
  const order=view().order
  if(inFlight||!alive||!order)return
  const {real,chain,recipient,transfer,validUntil,canStart,canSign,closesAt}=order
  if(action==='Start'&&(!canStart||Date.now()>=closesAt))return
  if(action==='Submit'&&(!provider||provider.chain!==chain||!canSign||!transfer||Date.now()+approvalWindow>=validUntil))return
  clearTimeout(timer)
  inFlight=true
  cancelled=false
  let awaitingWallet=false
  try{
   let fields={}
   if(action==='Submit'&&provider&&transfer){
    awaitingWallet=true
    const signed=await provider.sign(transfer)
    awaitingWallet=false
    if(!alive||Date.now()>=validUntil)return
    fields={signed,reference:transfer.reference}
   }
   const next=reviewFor(await post((real?'pass':'passTest')+action,fields),wallet)
   if(!alive)return
   const result=real?next.checkout:next.sandbox
   if(!result||result.recipient!==recipient){close();return}
   if(result.state!=='confirming')polls=0
   review=next
   failed=false
  }catch(e){
   if(!alive)return
   if(e instanceof SessionExpired){close();return}
   if(awaitingWallet)cancelled=true
   else failed=true
  }finally{
   inFlight=false
   schedule()
   changed()
  }
 }
 function providers(){
  const order=view().order
  return order?.canSign?directWallets(wallet,order.chain):[]
 }
 schedule()
 return {view,providers,request,close}
}
