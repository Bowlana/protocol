import {annualCap,quote} from './economy'
import {courtFor} from './progression'

export type MatchResult=0|1|'refund'|'hold'
export type Funding=readonly [boolean,boolean]
export type MatchPlan={
 entry:number,pot:number,funded:number,payout:number,fee:number,
 operations:number,rewards:number,burn:number,unallocated:number,
 refunds:[number,number],held:number,winner:0|1|null,
 status:'settled'|'refunded'|'held'
}

// Common economics for the game ledger and isolated SPL transaction tests.
// Display coins here. Arena fees are whole coins and the 5:2:1 split is
// exact in eighths. The capped remainder stays separate from operating fees.
export function matchPlan(lane:number,result:MatchResult,funded:Funding=[true,true],priorBurn=0,confirmedEntry?:number):MatchPlan{
 const court=courtFor(lane)
 if(!court)throw Error('Unknown arena')
 if(!Array.isArray(funded)||funded.length!==2||typeof funded[0]!=='boolean'||typeof funded[1]!=='boolean')throw Error('Invalid entries')
 if(!Number.isSafeInteger(priorBurn*8)||priorBurn<0||priorBurn>annualCap)throw Error('Invalid annual burn')
 if(result!==0&&result!==1&&result!=='refund'&&result!=='hold')throw Error('Invalid decision')
 const winner=result===0||result===1?result:null
 // A future arena price change must not alter an already funded pot.
 const entry=confirmedEntry??court.entry
 if(!Number.isSafeInteger(entry)||entry<=0||entry%25!==0||entry>500_000)throw Error('Invalid entry')
 const amount=entry*(Number(funded[0])+Number(funded[1]))
 const paid=winner!==null
 if(paid&&amount!==entry*2)throw Error('Both entries required for payout')
 const terms=quote(entry,paid?'completed':'refunded')
 const {pot,payout,fee,operations,rewards}=terms
 const burn=Math.min(terms.burn,annualCap-priorBurn)
 const unallocated=terms.burn-burn
 const refunds:[number,number]=[
  result==='refund'&&funded[0]?entry:0,
  result==='refund'&&funded[1]?entry:0
 ]
 const held=result==='hold'?amount:0
 if(payout+fee+held+refunds[0]+refunds[1]!==amount||operations+rewards+burn+unallocated!==fee)
  throw Error('Match distribution does not balance')
 return {entry,pot,funded:amount,payout,fee,operations,rewards,burn,unallocated,refunds,held,winner,
  status:paid?'settled':result==='hold'?'held':'refunded'}
}
