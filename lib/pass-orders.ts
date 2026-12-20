import type {D1Database} from './pass-contracts'
import type {PassSandbox} from './client'
import bs58 from 'bs58'
import {lastOrderAt,passProduct} from './pass-offer'
import {InputError} from './league-server'
import {passRpc,signatureFor,type PassOrder} from './pass-finality'

type Target={chain:'solana:mainnet'|'solana:devnet',payer:string,recipient:string,rpcUrl?:string}
export type Submission={reference:string,signed:string}
const {sku,lamports:amount,startsAt,endsAt}=passProduct

function display(c:Target,row:PassOrder|null,now:number):PassSandbox{
 const recipient=c.recipient
 if(!row)return {state:'ready',recipient}
 if(row.payer!==c.payer||row.recipient!==recipient||row.chain!==c.chain||row.amount!==amount||row.sku!==sku)
  return {state:'review',recipient}
 const {reference,payer,blockhash,signature,expires,state}=row
 if(state==='pending'&&!signature){
  if(now>=expires)return {state:'expired',recipient}
  return {state,recipient,expires,fee:row.fee??undefined,transfer:{reference,payer,recipient,blockhash}}
 }
 if((state==='confirming'||state==='verified')&&signature)return {state,recipient,signature,fee:row.fee??undefined}
 if(state==='expired')return {state,recipient}
 return {state:'review',recipient,signature:signature??undefined}
}

export async function quotePass(c:Target,send:typeof fetch,rpc=passRpc(c.chain,c.rpcUrl)){
 const {payer,recipient}=c,real=c.chain==='solana:mainnet'
 const [{blockhash,lastHeight}]=await Promise.all([rpc.freshBlock(send),real?rpc.checkRecipient(send,recipient):undefined])
 const reference=bs58.encode(crypto.getRandomValues(new Uint8Array(32)))
 const funds=await rpc.checkFunds(send,{reference,payer,recipient,blockhash})
 if(real&&(funds.fee<=0||funds.fee>50_000))throw new InputError('The network fee is outside the checkout limit.',503)
 return {funds,blockhash,lastHeight,reference}
}

export async function runOrder(db:D1Database,c:Target,action:string,now:number,send:typeof fetch,submission?:Submission,onRelay?:()=>void):Promise<PassSandbox>{
 const {payer,chain,recipient}=c
 const real=chain==='solana:mainnet'
 const rpc=passRpc(chain,c.rpcUrl)
 const slot=[chain,sku,payer].join('/')
 const sql=(q:string,...args:(string|number|null)[])=>db.prepare(q).bind(...args)
 const current=()=>sql('SELECT * FROM pass_transfers WHERE slot=?',slot).first<PassOrder>()
 const row=await current()
 const view=display(c,row,now)
 if(action==='passReview')return view
 const refresh=async()=>display(c,await current(),Date.now())
 if(action==='passSubmit'){
  if(!submission||!row||row.reference!==submission.reference)throw new InputError('Refresh the order.',409)
  if(view.state!=='pending')return view
  const signature=signatureFor(row,submission.signed)
  if(!signature)throw new InputError('The signed transaction does not match this order.')
  const [valid]=await Promise.all([rpc.validBlock(send,row),real?rpc.checkRecipient(send,recipient):undefined])
  if(!valid||Date.now()>=row.expires){
   await sql("UPDATE pass_transfers SET state='expired',slot=NULL WHERE reference=? AND state='pending'",row.reference).run()
   return await current()?refresh():{state:'expired',recipient}
  }
  // Acquire the only right to broadcast, persist the signature first, and
  // never store signed transaction bytes or accept a client-selected RPC.
  const acquired=await sql(`UPDATE pass_transfers SET state='confirming',signature=?
    WHERE reference=? AND slot=? AND state='pending' AND signature IS NULL AND expires>?`,
    signature,row.reference,slot,Date.now()).run()
  if(acquired.meta.changes){
   try{await rpc.relay(send,submission.signed,signature)}
   catch{/* Keep confirming until verified or definitively expired. */}
   onRelay?.()
  }
  return refresh()
 }
 if(action==='passCheck'&&row&&view.state==='confirming'){
  const lock=await sql(`UPDATE pass_transfers SET checked=? WHERE reference=? AND checked=? AND state='confirming'
    AND (checked=0 OR checked<=?)`,now,row.reference,row.checked,now-3800).run()
  if(!lock.meta.changes)return refresh()
  const result=await rpc.verify(row,send)
  if(result.state!=='confirming'){
   const verified=result.state==='verified'
   const finish=sql(`UPDATE pass_transfers SET state=?,fee=?,confirmed=?,slot=CASE WHEN ?='expired' THEN NULL ELSE slot END
     WHERE reference=? AND slot=? AND checked=? AND signature=? AND state='confirming'`,result.state,verified?result.fee:null,
     verified?Date.now():null,result.state,row.reference,slot,now,row.signature)
   if(verified&&real){
    // Commit receipt and entitlement in one D1 transaction. Updating a single
    // JSON field preserves concurrently claimed items and earned XP.
    const grant=sql(`UPDATE players SET winter=json_set(winter,'$.premium',json('true'))
     WHERE wallet=? AND EXISTS (SELECT 1 FROM pass_transfers WHERE reference=? AND signature=? AND slot=?
      AND state='verified' AND chain='solana:mainnet' AND payer=? AND recipient=? AND sku=? AND amount=?)`,
     payer,row.reference,row.signature,slot,payer,recipient,sku,amount)
    await db.batch([finish,grant])
   }else{
    const updated=await finish.run()
    if(updated.meta.changes&&result.state==='expired')return {state:'expired',recipient}
   }
  }
  return refresh()
 }
 if(action!=='passStart'||(view.state!=='expired'&&view.state!=='ready'))return view
 if(now<startsAt||now>=endsAt-10000)throw new InputError('This season is closed.',409)
 if(row)await sql("UPDATE pass_transfers SET slot=NULL,state='expired' WHERE reference=? AND state='pending' AND expires<=?",row.reference,now).run()
 const {funds,blockhash,lastHeight,reference}=await quotePass(c,send,rpc)
 if(!funds.enough)return {state:'unfunded',recipient,fee:funds.fee,balance:funds.balance,reserve:funds.reserve}
 const expires=Math.min(now+45000,real?lastOrderAt:endsAt)
 await sql(`INSERT INTO pass_transfers (reference,slot,sku,chain,payer,recipient,amount,blockhash,lastHeight,created,expires,fee,state)
   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'pending') ON CONFLICT(slot) DO NOTHING`,
   reference,slot,sku,chain,payer,recipient,amount,blockhash,lastHeight,now,expires,funds.fee).run()
 return refresh()
}
