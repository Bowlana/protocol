// Test-only host. Restrict mock season data to an entitlement and two claims.
// Use the actual signed login and authenticated session lookup for every payer.
import {readFileSync} from 'node:fs'

export const migrations=[`
 CREATE TABLE sessions(id TEXT PRIMARY KEY,wallet TEXT NOT NULL,challenge TEXT,expires INTEGER NOT NULL);
 CREATE TABLE players(wallet TEXT PRIMARY KEY,name TEXT,balance INTEGER,winter TEXT NOT NULL
  DEFAULT '{"premium":false,"owned":[],"balance":0}');
`,readFileSync(new URL('../db/pass-transfers.sql',import.meta.url),'utf8')]

export function checkoutFixture(walletHandler,handlePass){
 return async(request,db,config,send,background)=>{
  const body=await request.clone().json()
  if(['challenge','verify','me'].includes(body.action))return walletHandler(request,db)
  const authenticatedWallet=async()=>{
   const me=await walletHandler(new Request(request.url,{
    headers:request.headers,method:'POST',body:JSON.stringify({action:'me'})
   }),db)
   return (await me.json()).user?.wallet
  }
  const read=async wallet=>JSON.parse((await db.prepare('SELECT winter FROM players WHERE wallet=?').bind(wallet).first()).winter)
  const readSeason=async wallet=>{
   const record=await read(wallet)
   return {premium:record.premium,tier:1,paidRewardsDue:record.owned.includes('p0')?0:1}
  }
  if(body.action==='season'){
   const reply=(value,status=200)=>Response.json(value,{status,headers:{'cache-control':'private, no-store'}})
   const wallet=await authenticatedWallet()
   if(!wallet)return reply({},401)
   const season=await read(wallet)
   if(body.op){
    const {key}=body
    if(body.op!=='claim'||!['r0','p0'].includes(key)||season.owned.includes(key)||key==='p0'&&!season.premium)
     return reply({},400)
    season.owned.push(key)
    if(key==='r0')season.balance=100
    await db.prepare('UPDATE players SET winter=? WHERE wallet=?').bind(JSON.stringify(season),wallet).run()
   }
   return reply({season})
  }
  return handlePass(request,db,{authenticatedWallet,readSeason},config,send,background)
 }
}
