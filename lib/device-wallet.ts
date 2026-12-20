import bs58 from 'bs58'
import {auth,type Signer} from './client'
import {sessionPrompt} from './signin-message'

// A sign-in-only, non-exportable signing key for this origin and browser.
// There is no seed phrase, private key serialization or transaction API.
function openVault(){
 return new Promise<IDBDatabase>((resolve,reject)=>{
  const request=indexedDB.open('bowlana-player',1)
  request.onupgradeneeded=()=>request.result.createObjectStore('signers')
  request.onsuccess=()=>resolve(request.result)
  request.onerror=()=>reject(request.error)
 })
}
function access(db:IDBDatabase){
 return new Promise<CryptoKeyPair|undefined>((resolve,reject)=>{
  const tx=db.transaction('signers','readonly')
  const store=tx.objectStore('signers')
  const query=store.get('device')
  tx.oncomplete=()=>resolve(query.result)
  tx.onabort=()=>reject(tx.error)
 })
}
async function load(){
 if(indexedDB.databases&&!(await indexedDB.databases()).some(db=>db.name==='bowlana-player'))return
 const db=await openVault()
 try{
  const pair=await access(db)
  if(!pair)return
  if(pair.privateKey.extractable||pair.privateKey.algorithm.name!=='Ed25519')throw Error('Invalid device key')
  const address=bs58.encode(new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey)))
  return {address,pair}
 }finally{db.close()}
}
export async function deviceAddress(){return (await load())?.address}
export function deviceSigner():Signer{
 return {kind:'device',name:'Device wallet',async sign(){
  const local=await load().catch(()=>{throw Error('This browser cannot open the saved profile.')})
  if(!local)throw Error('This device wallet is no longer available. Reopen Connect Wallet to choose another sign-in method.')
  await auth(local.address,async bytes=>{
   const text=new TextDecoder().decode(bytes)
   const nonce=text.match(/^Nonce: ([0-9a-f]{32})$/m)?.[1]
   const expiry=Date.parse(text.split('Expiration Time: ')[1])
   if(!nonce||!Number.isFinite(expiry)||text!==sessionPrompt(location.origin,local.address,nonce,expiry))throw Error('Unrecognized sign-in message.')
   const signature=await crypto.subtle.sign('Ed25519',local.pair.privateKey,bytes)
   if(!await crypto.subtle.verify('Ed25519',local.pair.publicKey,signature,bytes))throw Error('This device could not verify its signature.')
   return new Uint8Array(signature)
  })
 }}
}
