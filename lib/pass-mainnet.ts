import type {D1Database,PassEnvironment} from './pass-contracts'
import {publicAddress} from './login-proof'
import {lastOrderAt,passProduct} from './pass-offer'
import {passRpc} from './pass-finality'
import {quotePass,runOrder,type Submission} from './pass-orders'
import type {PassCheckout} from './client'
import {InputError} from './league-server'

const chain='solana:mainnet'
export type MainnetConfig={chain:typeof chain,recipient:string,live:boolean,rpcUrl?:string,probeWallet?:string}
export type Background=(work:Promise<void>)=>void

// The recipient and RPC are supplied by the deployment, never by a browser.
// Pausing disables new approvals but leaves previous receipts recoverable.
export function mainnetConfig(env:PassEnvironment):MainnetConfig|undefined{
 const {PASS_MAINNET_RECIPIENT:recipient,PASS_MAINNET_MODE:mode,PASS_MAINNET_RPC:rpcUrl}=env
 if((mode!=='live'&&mode!=='paused')||env.PASS_TEST_MODE||
    typeof recipient!=='string'||!publicAddress(recipient))return
 if(rpcUrl){
  try{
   const url=new URL(rpcUrl)
   if(url.protocol!=='https:'||url.username||url.password||url.hash)return
  }catch{return}
 }
 const probeWallet=mode==='paused'?env.PASS_TEST_WALLET:undefined
 return {chain,recipient,live:mode==='live',rpcUrl:rpcUrl||undefined,probeWallet}
}

// Available only while paused to the configured wallet after sign-in. No database or signing path.
export async function probePass(c:MainnetConfig|undefined,payer:string,send:typeof fetch){
 if(!c||c.live||!c.rpcUrl||!c.probeWallet||payer!==c.probeWallet||payer===c.recipient)
  throw new InputError('Checkout check unavailable.',403)
 const rpc=passRpc(chain,c.rpcUrl)
 const {funds,blockhash}=await quotePass({...c,payer},send,rpc)
 const [valid]=await Promise.all([rpc.validBlock(send,{blockhash}),rpc.checkReceiptLookup(send)])
 if(!valid)throw Error('Could not check block')
 return {chain,recipient:c.recipient,price:passProduct.lamports,fee:funds.fee,reserve:funds.reserve,
  unfunded:!funds.enough,receiptLookup:true,helius:new URL(c.rpcUrl).hostname==='mainnet.helius-rpc.com'}
}

// Leave time for finality before the season closes. Existing orders can still settle.
export function onSale(c:MainnetConfig|undefined,now:number){
 return !!c?.live&&now>=passProduct.startsAt&&now<lastOrderAt
}

export async function mainnetPass(db:D1Database,c:MainnetConfig,payer:string,premium:boolean,
 action:string,now:number,send:typeof fetch,submission?:Submission,background?:Background):Promise<PassCheckout|undefined>{
 const eligible=onSale(c,now)&&!premium&&payer!==c.recipient
 if(!eligible&&(action==='passStart'||action==='passSubmit'))throw new InputError('Checkout is closed for this account.',403)
 const options={chain,payer,recipient:c.recipient,rpcUrl:c.rpcUrl} as const
 let relayed=false
 const view=await runOrder(db,options,action,now,send,submission,()=>{relayed=true})
 if(view.state==='ready'&&!eligible)return
 const canStart=eligible&&['pending','ready','expired','unfunded'].includes(view.state)
 // Continue on the Worker if the buyer closes the sheet or loses connection.
 // Other checks share a database lock. These reads cannot initiate a transfer.
 if(background&&relayed&&view.state==='confirming'){
  background((async()=>{
   for(const pause of [10_000,6500,5000]){
    await new Promise(resolve=>setTimeout(resolve,pause))
    try{
     const check=await runOrder(db,options,'passCheck',Date.now(),send)
     if(check.state!=='confirming')return
    }catch{/* Receipt can also be recovered on the next visit. */}
   }
  })())
 }
 if(!canStart&&view.state==='pending')return
 return {...view,chain,canStart}
}
