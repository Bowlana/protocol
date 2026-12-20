import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {ed25519} from '@noble/curves/ed25519.js'
import bs58 from 'bs58'
const files=await build({stdin:{resolveDir:process.cwd(),contents:`
 export * from './lib/pass-finality'
 export * from './lib/pass-transfer'`},platform:'node',bundle:true,format:'esm',write:false})
const {unsignedPassTransaction,signatureFor,verifyDevnetTransfer}=await import('data:text/javascript;base64,'+Buffer.from(files.outputFiles[0].contents).toString('base64'))
const account=ed25519.keygen(),fresh=()=>bs58.encode(ed25519.keygen().publicKey)
const order={payer:bs58.encode(account.publicKey),recipient:fresh(),reference:fresh(),blockhash:fresh(),sku:'frozen-fortune-01',
 chain:'solana:devnet',amount:100000000,lastHeight:120}
const wire=unsignedPassTransaction(order)
wire.set(ed25519.sign(wire.subarray(65),account.secretKey),1)
const signed=Buffer.from(wire).toString('base64')
order.signature=bs58.encode(wire.subarray(1,65))
assert.equal(signatureFor(order,signed),order.signature)
for(const field of ['payer','recipient','reference','blockhash','sku','chain','amount']){
 assert.equal(signatureFor({...order,[field]:fresh()},signed),undefined)
}
for(const pos of [0,1,65,112,wire.length-1]){
 const copy=wire.slice();copy[pos]^=1
 assert.equal(signatureFor(order,Buffer.from(copy).toString('base64')),undefined)
}
const receipt={transaction:[signed,'base64'],meta:{err:null,fee:5000,
 preBalances:[300000000,1000,1,0],postBalances:[199995000,100001000,1,0]}}
async function verify(tx){
 const send=async(url,input)=>{
  assert.equal(url,'https://api.devnet.solana.com')
  assert.equal(input.redirect,'manual')
  const {method,id}=JSON.parse(input.body)
  const result=method==='getGenesisHash'?'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG':tx
  return Response.json({jsonrpc:'2.0',id,result})
 }
 return verifyDevnetTransfer(order,send)
}
assert.deepEqual(await verify(receipt),{state:'verified',fee:5000})
for(const edit of [tx=>tx.meta.err='failed',tx=>tx.meta=null,tx=>tx.transaction[1]='base58',
 tx=>tx.transaction[0]='',tx=>tx.meta.fee++,tx=>tx.meta.preBalances[0]++,tx=>tx.meta.postBalances[1]--,
 tx=>tx.meta.postBalances[1]++,tx=>tx.meta.postBalances[3]++,tx=>tx.meta.preBalances.push(0),
 tx=>tx.meta.postBalances[2]=Number.MAX_SAFE_INTEGER+1]){
 const tx=structuredClone(receipt)
 edit(tx)
 assert.deepEqual(await verify(tx),{state:'review'})
}
await assert.rejects(verifyDevnetTransfer(order,async()=>new Response(null,{status:503})))
console.log('Finalized receipt tests passed. Exact signer, order, network, recipient, transfer, balance changes and fee required.')
