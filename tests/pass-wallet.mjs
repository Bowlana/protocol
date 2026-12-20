import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {ed25519} from '@noble/curves/ed25519.js'
import bs58 from 'bs58'

const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
  export {getWallets} from '@wallet-standard/app'
  export {directWallets} from './lib/pass-wallet'
  export {unsignedPassTransaction} from './lib/pass-transfer'
`},write:false,bundle:true,platform:'node',format:'esm'})
const {directWallets,getWallets,unsignedPassTransaction}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
const holder=ed25519.keygen(),other=ed25519.keygen(),payer=bs58.encode(holder.publicKey)
const randomKey=()=>bs58.encode(ed25519.keygen().publicKey)
const request={payer,recipient:randomKey(),reference:randomKey(),blockhash:randomKey()}
const original=unsignedPassTransaction(request)
const registry=getWallets()
const chain='solana:devnet',feature='solana:signTransaction'
const account=({publicKey},network=chain)=>({address:bs58.encode(publicKey),publicKey,chains:[network],features:[feature]})
function fixture(name='Phantom',network=chain){
 const active=account(holder,network)
 const f={calls:[],active,modify:()=>{},after:()=>{},key:holder.secretKey}
 const wallet={name,chains:[network],accounts:[active],features:{
  'standard:connect':{async connect(){
    f.calls.push('connect')
    wallet.accounts=[active]
    return {accounts:wallet.accounts}
  }},
  [feature]:{supportedTransactionVersions:['legacy',0],async signTransaction(input){
    f.calls.push('sign')
    assert.equal(input.account,active)
    assert.equal(input.chain,network)
    assert.deepEqual(input.transaction,new Uint8Array(original))
    const bytes=input.transaction
    f.modify(bytes)
    bytes.set(ed25519.sign(bytes.subarray(65),f.key),1)
    f.after()
    return [{signedTransaction:bytes}]
  }},
  'solana:signAndSendTransaction':{signAndSendTransaction(){assert.fail('Unexpected broadcast')}}
 }}
 f.wallet=wallet
 return f
}
const phantom=fixture(),solflare=fixture('Solflare'),main=fixture('Mainnet only'),noSign=fixture('No sign'),login=fixture('Login only')
main.wallet.chains=['solana:mainnet']
delete noSign.wallet.features[feature]
login.wallet.features={'solana:signMessage':{},'standard:connect':{}}
solflare.wallet.accounts=[]
const unregister=registry.register(phantom.wallet,main.wallet,noSign.wallet,login.wallet,solflare.wallet,fixture().wallet)
const choices=directWallets(payer)
assert.deepEqual(choices.map(c=>c.name),['Phantom','Solflare'])
assert.deepEqual(solflare.calls,[])
for(const signer of choices){
 const encoded=await signer.sign(request)
 const signed=Buffer.from(encoded,'base64')
 assert.equal(signed[0],1)
 assert.deepEqual(signed.subarray(65),Buffer.from(original.subarray(65)))
 assert.ok(ed25519.verify(signed.subarray(1,65),signed.subarray(65),holder.publicKey))
}
assert.deepEqual(phantom.calls,['sign'])
assert.deepEqual(solflare.calls,['connect','sign'])
unregister()
assert.deepEqual(directWallets(payer),[])
await assert.rejects(choices[0].sign(request),/Reconnect/)
async function reject(configure,pattern,calls=[]){
 const f=fixture(),unregister=registry.register(f.wallet)
 const choice=directWallets(payer)[0]
 const input={...request}
 configure(f,input)
 await assert.rejects(choice.sign(input),pattern)
 assert.deepEqual(f.calls,calls)
 unregister()
}
await reject((f,t)=>t.payer=randomKey(),/Reconnect/)
await reject(f=>f.wallet.accounts=[account(other)],/linked wallet/)
await reject(f=>f.active.publicKey=other.publicKey,/linked wallet/)
await reject(f=>f.active.chains=['solana:mainnet'],/Devnet/)
await reject(f=>f.active.features=['solana:signMessage'],/Devnet/)
await reject(f=>f.wallet.chains=['solana:mainnet'],/Reconnect/)
await reject(f=>f.wallet.features[feature].supportedTransactionVersions=[],/cannot sign/)
await reject(f=>f.after=()=>f.wallet.accounts=[account(other)],/changed during/,['sign'])
await reject(f=>f.key=other.secretKey,/signature/,['sign'])
await reject(f=>f.modify=bytes=>bytes[0]=2,/changed the transfer/,['sign'])
await reject(f=>f.modify=bytes=>bytes[bytes.length-1]^=1,/changed the transfer/,['sign'])
await reject(f=>f.wallet.features[feature].signTransaction=async()=>[],/invalid transfer/)
await reject(f=>f.wallet.features[feature].signTransaction=async()=>[{signedTransaction:original}],/signature/)
await reject(f=>f.wallet.features[feature].signTransaction=async()=>{throw Error('Cancelled')},/Cancelled/)
const mainnet='solana:mainnet'
const devOnly=fixture('Devnet')
const mainPhantom=fixture('Phantom',mainnet),mainSolflare=fixture('Solflare',mainnet)
mainSolflare.wallet.accounts=[]
const unregisterMain=registry.register(devOnly.wallet,mainPhantom.wallet,mainSolflare.wallet)
assert.deepEqual(directWallets(payer).map(w=>w.name),['Devnet'])
assert.deepEqual(directWallets(payer,'solana:testnet'),[])
const liveChoices=directWallets(payer,mainnet)
assert.deepEqual(liveChoices.map(w=>w.name),['Phantom','Solflare'])
for(const signer of liveChoices){
 assert.equal(signer.chain,mainnet)
 const tx=Buffer.from(await signer.sign(request),'base64')
 assert.deepEqual(tx.subarray(65),Buffer.from(original.subarray(65)))
 assert.ok(ed25519.verify(tx.subarray(1,65),tx.subarray(65),holder.publicKey))
}
assert.deepEqual(devOnly.calls,[])
assert.deepEqual(mainSolflare.calls,['connect','sign'])
mainSolflare.wallet.accounts=[account(holder)]
await assert.rejects(liveChoices[1].sign(request),/Mainnet/)
mainPhantom.after=()=>mainPhantom.wallet.chains=[chain]
await assert.rejects(liveChoices[0].sign(request),/changed during/)
mainPhantom.wallet.chains=[mainnet]
mainPhantom.after=()=>mainPhantom.wallet.accounts=[account(other,mainnet)]
await assert.rejects(liveChoices[0].sign(request),/changed during/)
mainPhantom.wallet.accounts=[mainPhantom.active]
mainPhantom.after=()=>{}
mainPhantom.modify=bytes=>bytes[bytes.length-1]^=1
await assert.rejects(liveChoices[0].sign(request),/changed the transfer/)
unregisterMain()
console.log('Direct Devnet and Mainnet wallet tests passed with simulated Phantom and Solflare, reconnects, chain and payer restrictions, signature checks and changed transfer rejection.')
