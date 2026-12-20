import assert from 'node:assert/strict'
import {build} from 'esbuild'
const bundle=await build({entryPoints:['lib/pass-offer.ts'],write:false,bundle:true,platform:'node',format:'esm'})
const {passProduct,passOffer,lastOrderAt}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
const {startsAt:start,endsAt:end}=passProduct
const now=start+3600000,season={premium:false,tier:1,paidRewardsDue:1}
assert.equal(passProduct.price,'0.1 SOL')
assert.equal(passProduct.lamports,100_000_000)
assert.equal(start,Date.UTC(2026,11,19))
assert.equal(end,Date.UTC(2027,0,18))
assert.equal(lastOrderAt,end-300000)
assert.equal(passProduct.tiers,30)
assert.equal(passProduct.extra,3)
for(const [date,phase] of [[start-1,'upcoming'],[start,'preview'],[end-1,'preview'],[end,'ended']]){
 const offer=passOffer(season,date)
 assert.equal(offer.phase,phase)
 assert.equal(offer.canPay,false)
 assert.equal(offer.chargeLamports,0)
 assert.equal(offer.due,phase==='preview'?1:0)
}
assert.equal(passOffer(season,now,true).chargeLamports,passProduct.lamports)
assert.equal(passOffer({...season,premium:true},now,true).chargeLamports,0)
assert.equal(passOffer({...season,tier:30,paidRewardsDue:33},now).due,33)
assert.equal(passOffer({...season,tier:30,premium:true,paidRewardsDue:30},now).due,30)
console.log('Fixed pass offer, summary fields, purchase locks and season dates passed.')
