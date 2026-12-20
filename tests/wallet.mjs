import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { ed25519 } from '@noble/curves/ed25519.js'
import bs58 from 'bs58'
import { build } from 'esbuild'
import 'fake-indexeddb/auto'

const bundle = await build({
  stdin: {resolveDir:process.cwd(),contents:[
    "export * from './lib/client'",
    "export * from './lib/device-wallet'",
    "export * from './lib/wallet-route'",
    "export * from './lib/signin-message'",
    "export * from './lib/wallet-server'",
    "export {getWallets} from '@wallet-standard/app'"
  ].join('\n')},
  bundle:true,platform:'node',format:'esm',write:false
})
const {handle,auth,api,wallets,getWallets,walletArrival,walletRoute,deviceSigner,deviceAddress,checkSignIn} =
  await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

// In-memory adapter for the SQL statements exercised by wallet requests.
const sql = new DatabaseSync(':memory:')
sql.exec(`
  CREATE TABLE sessions(id TEXT PRIMARY KEY,wallet TEXT NOT NULL,challenge TEXT,expires INTEGER NOT NULL);
  CREATE TABLE players(wallet TEXT PRIMARY KEY,name TEXT NOT NULL,balance INTEGER NOT NULL,queue INTEGER,online INTEGER);
  CREATE TABLE invites(host TEXT);
`)
const db = {
  prepare:query=>({bind(...values){
    const statement=sql.prepare(query)
    return {first:()=>statement.get(...values)??null,run:()=>({meta:statement.run(...values)})}
  }}),
  batch(items){
    sql.exec('BEGIN')
    try{
      const result=items.map(item=>item.run())
      sql.exec('COMMIT')
      return result
    }catch(error){sql.exec('ROLLBACK');throw error}
  }
}

const origin='https://bowlana.test'
const cookies=new Map()
async function localFetch(url,{method,headers,body}){
  assert.equal(url,'/api/bowl')
  assert.equal(method,'POST')
  const Cookie=Array.from(cookies,([k,v])=>k+'='+v).join('; ')
  const response=await handle(new Request(origin+url,{method,body,headers:{Origin:origin,Cookie,...headers}}),db)
  assert.equal(response.headers.get('Cache-Control'),'private, no-store')
  for(const cookie of response.headers.getSetCookie()){
    assert.match(cookie,/; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/)
    const [key,value]=cookie.split(';')[0].split('=')
    if(value)cookies.set(key,value)
    else cookies.delete(key)
  }
  return response
}

const originalNow=Date.now,originalFetch=globalThis.fetch
let now=Date.now()
Date.now=()=>now
Object.assign(globalThis,{window:new EventTarget(),location:new URL(origin),fetch:localFetch})
try{
  const {secretKey,publicKey}=ed25519.keygen()
  const wallet=bs58.encode(publicKey),other=bs58.encode(ed25519.keygen().publicKey)
  const sign=message=>ed25519.sign(message,secretKey)
  const challenge=()=>api('challenge',{wallet})
  const verify=message=>api('verify',{wallet,signature:bs58.encode(sign(new TextEncoder().encode(message)))})
  const current=async()=> (await api('me')).user?.wallet
  const crossOrigin=await localFetch('/api/bowl',{method:'POST',headers:{Origin:'https://other.test','Content-Type':'application/json'},body:'{}'})
  assert.equal(crossOrigin.status,403)
  await assert.rejects(api('challenge',{wallet:'invalid'}),/Invalid Solana address/)
  const {message,expires}=await challenge()
  assert.equal(expires,now+180000)
  assert.equal(checkSignIn(origin,wallet,message,expires),true)
  assert.equal(checkSignIn(origin,other,message,expires),false)
  assert.equal(checkSignIn('https://other.test',wallet,message,expires),false)
  const token=cookies.get('bowl_challenge')
  assert.match(token,/^[a-f0-9]{64}$/)
  assert.equal(sql.prepare('SELECT id FROM sessions').get().id,bs58.encode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)))))
  await assert.rejects(api('verify',{wallet:other,signature:''}),/expired/)
  await assert.rejects(verify(message+'!'),/Signature rejected/)
  assert.equal(await current(),undefined)
  await verify(message)
  assert.notEqual(cookies.get('bowl_session'),token)
  assert.equal(await current(),wallet)
  await assert.rejects(verify(message),/expired|already used/)
  now+=86400000
  assert.equal(await current(),undefined)
  const expired=await challenge()
  now=expired.expires
  await assert.rejects(verify(expired.message),/expired/)
  assert.equal(checkSignIn(origin,wallet,expired.message,expired.expires),false)

  globalThis.fetch=async()=>Response.json({message:'unexpected',expires:now+180000})
  let requested=false
  await assert.rejects(auth(wallet,async()=>{requested=true}),/confirm the sign-in/)
  assert.equal(requested,false)
  globalThis.fetch=localFetch

  const account={address:wallet,chains:['solana:mainnet']}
  const unregister=getWallets().register({name:'Local Wallet',features:{
    'standard:connect':{connect:async()=>({accounts:[account]})},
    'solana:signMessage':{async signMessage(input){
      assert.equal(input.account,account)
      return [{signedMessage:input.message,signature:sign(input.message)}]
    }}
  }})
  await wallets().find(w=>w.name==='Local Wallet').sign()
  unregister()
  assert.equal(await current(),wallet)
  const session=cookies.get('bowl_session')
  await api('logout')
  assert.equal(cookies.has('bowl_session'),false)
  cookies.set('bowl_session',session)
  assert.equal(await current(),undefined)
  window.phantom={solana:{connect:async()=>({publicKey:wallet}),signMessage:async msg=>({signature:sign(msg)})}}
  await wallets().find(w=>w.name==='Phantom').sign()
  assert.equal(await current(),wallet)
  await api('logout')
  const target=new URL(decodeURIComponent(new URL(walletRoute('Phantom',true,origin,1,'pass')).pathname.split('/').pop()))
  assert.equal(target.origin,origin)
  assert.deepEqual(walletArrival(target.search),{name:'Phantom',dest:'pass'})

  assert.equal(await deviceAddress(),undefined)
  await assert.rejects(deviceSigner().sign(),/no longer available/)
  const pair=await crypto.subtle.generateKey('Ed25519',false,['sign','verify'])
  await new Promise((resolve,reject)=>{
    const req=indexedDB.open('bowlana-player',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('signers')
    req.onerror=()=>reject(req.error)
    req.onsuccess=()=>{
      const tx=req.result.transaction('signers','readwrite')
      tx.objectStore('signers').put(pair,'device')
      tx.oncomplete=()=>{req.result.close();resolve()}
      tx.onabort=()=>reject(tx.error)
    }
  })
  const address=bs58.encode(new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey)))
  assert.equal(await deviceAddress(),address)
  await deviceSigner().sign()
  assert.equal(await current(),address)
  console.log('Wallet checks passed for sign-in, expiry, replay, logout, providers, mobile return and device recovery.')
}finally{
  Date.now=originalNow
  globalThis.fetch=originalFetch
  delete globalThis.window
  delete globalThis.location
  sql.close()
}
