import type {PassSeason} from './pass-contracts'
// Frozen Fortune window and counts from the season catalog. No inventory or gameplay data.
const start=Date.UTC(2026,11,19),end=start+30*86400000

// The server explicitly opts in for an eligible real order. All other views are read-only.
const lamports=100_000_000
export const passProduct=Object.freeze({
 sku:'frozen-fortune-01',name:'Frozen Fortune',currency:'SOL',lamports,
 price:(lamports/1_000_000_000)+' SOL',startsAt:start,endsAt:end,
 tiers:30,extra:3
})
export const lastOrderAt=passProduct.endsAt-300_000
export function passOffer(season:PassSeason,now:number,eligible=false){
 const phase=now<start?'upcoming':now>=end?'ended':season.premium?'owned':'preview'
 const canPay=eligible&&phase==='preview'
 const due=phase==='ended'||phase==='upcoming'?0:season.paidRewardsDue
 return {
  ...passProduct,phase,tier:season.tier,due,checkedAt:now,
  canPay,chargeLamports:canPay?lamports:0
 }
}
export type PassOffer=ReturnType<typeof passOffer>
