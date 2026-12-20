// Published financial schedule. Arena IDs and credit entries retain production order.
// These are off-chain units. A token mint and on-chain entry policy require separate approval.
export const arenaOrder=[22,21,14,16,7,8,6,20,11,5,3,10,9,18,17,19,4,12,13,23]
const entries=[1000, 1500, 2000, 3000, 4000, 6000, 8000, 12000, 16000, 24000, 32000, 45000, 65000, 90000, 125000, 175000, 250000, 350000, 500000, 500000]
export const courts=arenaOrder.map((lane,index)=>{
 const entry=entries[index]
 return {lane,index,entry,pot:entry*2}
})
export const courtFor=(lane:number)=>courts.find(c=>c.lane===lane)
export const offerMs=30000
