export type EarningsRange='day'|'week'|'all'
export type PotStatus='locked'|'settled'|'refunded'|'held'
export type MatchReceipt={
 id:string, lane:number, opponent:string, at:number, opened:number, status:PotStatus,
 reason:string, result:'win'|'loss'|'void'|'pending', score:[number,number],
 // Final sudden-death pins, in the same [you, opponent] order as the regulation score.
 tiebreak?:[number,number],
 entry:number, pot:number, fee:number, payout:number, refund:number, net:number,
 operations:number, rewards:number, burn:number, unallocated:number, verified:boolean
}
export type EarningsData={
 range:EarningsRange, now:number, since:number, unit:'$BOWLANA', balance:number, locked:number,
 // The following performance stats count all ranked games in range, including free games.
 wins:number, losses:number, draws:number, bestStreak:number,
 // Tokens only. payout is prize earnings before subtracting entries, net includes losses.
 payout:number, net:number, entries:number, refunds:number, biggestWin:number,
 chart:{at:number,net:number}[], // cumulative token net within the selected period
 receipts:MatchReceipt[], before:number|null // cursor for next page
}
export const testCredit=1_000_000
