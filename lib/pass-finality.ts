import type {PassOrder} from './pass-contracts'
import {ed25519} from '@noble/curves/ed25519.js'
import bs58 from 'bs58'
import {unsignedPassTransaction,type PassTransfer} from './pass-transfer'
import {passProduct} from './pass-offer'

export type {PassOrder}
export type DevOrder=PassOrder
export const mainnetUrl='https://api.mainnet-beta.solana.com'
const mainnetGenesis='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
const devnetUrl='https://api.devnet.solana.com'
const devnetGenesis='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
const amount=passProduct.lamports
const integer=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0
export function signatureFor(order:PassOrder,signed:string){
 if((order.chain!=='solana:devnet'&&order.chain!=='solana:mainnet')||order.sku!==passProduct.sku||order.amount!==amount||
     typeof signed!=='string'||signed.length>1700)return
 try{
  const expected=unsignedPassTransaction(order)
  const raw=atob(signed)
  if(raw.length!==expected.length||btoa(raw)!==signed||raw.charCodeAt(0)!==1)return
  const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0))
  const message=bytes.subarray(65),signature=bytes.subarray(1,65)
  if(!message.every((b,i)=>expected[65+i]===b))return
  if(!ed25519.verify(signature,message,bs58.decode(order.payer),{zip215:false}))return
  return bs58.encode(signature)
 }catch{return}
}

type ChainRecord={transaction:[string,string],meta:{err:unknown,fee:number,preBalances:number[],postBalances:number[]}}
type Decision={state:'confirming'|'expired'|'review'}|{state:'verified',fee:number}

// Only server configuration selects a cluster. Do not mix endpoints within an order.
export function passRpc(chain:'solana:devnet'|'solana:mainnet',override?:string){
 const real=chain==='solana:mainnet'
 const rpcUrl=real?(override??mainnetUrl):devnetUrl
 const genesis=real?mainnetGenesis:devnetGenesis
 async function rpc<T>(send:typeof fetch,method:string,params:unknown[]){
  // Only log fixed method names and status codes, never payer details,
  // raw RPC responses, signed bytes, or the configured endpoint.
  // Workers support manual redirects. Reject every 3xx without following it.
  let stage='transport'
  try{
   const res=await send(rpcUrl,{method:'POST',headers:{'Content-Type':'application/json'},
    redirect:'manual',signal:AbortSignal.timeout(4650),body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})})
   stage='http-'+res.status
   if(!res.ok)throw Error('RPC unavailable')
   stage='json'
   const response=await res.json() as {jsonrpc:string,id:number,error?:{code?:number},result:T}
   stage=Number.isInteger(response?.error?.code)?'rpc-'+response.error!.code:'format'
   if(response?.jsonrpc!=='2.0'||response.id!==1||'error' in response||!('result' in response))throw Error('RPC query failed')
   return response.result
  }catch(e){
   console.error('Battle Pass RPC',method,stage)
   throw e
  }
 }

 async function network(send:typeof fetch){
  if(await rpc<string>(send,'getGenesisHash',[])!==genesis)throw Error('Wrong Solana network')
 }
 async function freshBlock(send:typeof fetch){
  const [,result]=await Promise.all([network(send),rpc<{value:{blockhash:string,lastValidBlockHeight:number}}>(
   send,'getLatestBlockhash',[{commitment:'confirmed'}])])
  const {blockhash,lastValidBlockHeight}=result.value
  if(typeof blockhash!=='string'||blockhash.length>44||bs58.decode(blockhash).length!==32||
     !integer(lastValidBlockHeight)||!lastValidBlockHeight)throw Error('Missing block')
  return {blockhash,lastHeight:lastValidBlockHeight}
 }

 async function checkFunds(send:typeof fetch,transfer:PassTransfer){
  const message=unsignedPassTransaction(transfer).subarray(65)
  const [{value:balance},{value:fee},reserve]=await Promise.all([
   rpc<{value:number}>(send,'getBalance',[transfer.payer,{commitment:'confirmed'}]),
   rpc<{value:number}>(send,'getFeeForMessage',[btoa(String.fromCharCode(...message)),{commitment:'confirmed'}]),
   rpc<number>(send,'getMinimumBalanceForRentExemption',[0,{commitment:'confirmed'}])
  ])
  if(!integer(balance)||!integer(fee)||!integer(reserve)||!integer(amount+fee+reserve))
   throw Error('Could not quote the transfer')
  const remaining=balance-amount-fee
  return {balance,fee,reserve,enough:remaining===0||remaining>=reserve}
 }

 async function validBlock(send:typeof fetch,order:Pick<PassOrder,'blockhash'>){
  const [,check]=await Promise.all([network(send),rpc<{value:boolean}>(send,'isBlockhashValid',
   [order.blockhash,{commitment:'confirmed'}])])
  if(typeof check?.value!=='boolean')throw Error('Could not check block')
  return check.value
 }

 // A transport error is ambiguous. Never build another charge on that basis.
 // The signature is saved before this call, so a reconnect can recover it.
 async function relay(send:typeof fetch,signed:string,signature:string){
  const id=await rpc<string>(send,'sendTransaction',[signed,{
   encoding:'base64',skipPreflight:false,preflightCommitment:'confirmed',maxRetries:3
  }])
  if(id!==signature)throw Error('Unexpected transaction signature')
 }

 async function checkRecipient(send:typeof fetch,key:string){
  const {value}=await rpc<{value:null|{executable:boolean,owner:string,space?:number,data:[string,string],lamports:number}}>(
   send,'getAccountInfo',[key,{commitment:'finalized',encoding:'base64',dataSlice:{offset:0,length:0}}])
  if(!value||value.owner!=='11111111111111111111111111111111'||value.executable!==false||
    !integer(value.lamports)||value.lamports===0||value.space!==0)
   throw Error('Receiving wallet unavailable')
 }
 // The release check uses a fresh, nonexistent signature. No transaction is signed or broadcast.
 async function checkReceiptLookup(send:typeof fetch){
  const signature=bs58.encode(crypto.getRandomValues(new Uint8Array(64)))
  const result=await rpc<ChainRecord|null>(send,'getTransaction',
   [signature,{encoding:'base64',commitment:'finalized',maxSupportedTransactionVersion:0}])
  if(result!==null)throw Error('Unexpected receipt')
 }
 async function verify(order:PassOrder,send:typeof fetch):Promise<Decision>{
  const review={state:'review'} as const,waiting={state:'confirming'} as const
  if(!order.signature||order.chain!==chain)return review
  const [,tx]=await Promise.all([network(send),rpc<ChainRecord|null>(send,'getTransaction',
   [order.signature,{encoding:'base64',commitment:'finalized',maxSupportedTransactionVersion:0}])])
  if(tx===null){
   // A signature can be in flight after the UI's approval timer runs out.
   // Only release the order after finalized expiry and a historical status check.
   const height=await rpc<number>(send,'getBlockHeight',[{commitment:'finalized'}])
   if(!integer(height)||height<=order.lastHeight)return waiting
   const statuses=await rpc<{value:unknown[]}>(send,'getSignatureStatuses',[[order.signature],{searchTransactionHistory:true}])
   if(Array.isArray(statuses?.value)&&statuses.value.length===1&&statuses.value[0]===null)return {state:'expired'}
   return waiting
  }
  if(!Array.isArray(tx.transaction)||tx.transaction[1]!=='base64'||
     signatureFor(order,tx.transaction[0])!==order.signature)return review
  const meta=tx.meta
  if(!meta||meta.err!==null)return review
  const {fee,preBalances:pre,postBalances:post}=meta
  // The only two writable accounts in the canonical message are the fee
  // payer and the treasury, in that order. The other accounts are read only.
  if(!integer(fee)||(real&&fee!==order.fee)||!integer(amount+fee)||!Array.isArray(pre)||!Array.isArray(post)||pre.length!==4||post.length!==4||
     !pre.every(integer)||!post.every(integer)||pre[0]-post[0]!==amount+fee||post[1]-pre[1]!==amount||
     pre[2]!==post[2]||pre[3]!==post[3])return review
  return {state:'verified',fee}
 }
 return {freshBlock,checkFunds,validBlock,relay,verify,checkRecipient,checkReceiptLookup}
}

export const {freshBlock,checkFunds,validBlock,relay,verify:verifyDevnetTransfer}=passRpc('solana:devnet')
