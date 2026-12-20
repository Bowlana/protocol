import bs58 from 'bs58'
import {ed25519} from '@noble/curves/ed25519.js'

const utf8=new TextEncoder()
export function publicAddress(raw:string){
 if(!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(raw))return false
 try{
  const key=bs58.decode(raw)
  return key.length===32&&!ed25519.Point.fromBytes(key).isSmallOrder()
 }catch{return false}
}
export function checkProof(wallet:string,prompt:string,signature:string){
 if(!publicAddress(wallet)||typeof signature!=='string'||!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature))return false
 try{
  const bytes=bs58.decode(signature)
  return bytes.length===64&&ed25519.verify(bytes,utf8.encode(prompt),bs58.decode(wallet),{zip215:false})
 }catch{return false}
}
