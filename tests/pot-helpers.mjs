// SQL boundary only. Ephemeral synthetic identities and minimal match state.
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {build} from 'esbuild'

const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
 export * from './lib/pot-server'
 export * from './lib/payouts'
 export * from './lib/progression'
 export * from './lib/match-plan'
 export * from './lib/earnings'
 export * from './lib/economy'
`},write:false,bundle:true,platform:'node',format:'esm'})
export const {
 potLedger,offerActions,finishMatch,monthlyActivity,courts,offerMs,matchPlan,
 testCredit,annualCap,activityCSV,testTotals,
}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

export function fixture(){
 const db=new DatabaseSync(':memory:')
 db.exec(`
  CREATE TABLE players(wallet TEXT PRIMARY KEY, name TEXT NOT NULL, room TEXT);
  INSERT INTO players(wallet,name) VALUES ('a','Left'),('b','Right');
  CREATE TABLE matches(
    id TEXT PRIMARY KEY, a TEXT NOT NULL, b TEXT NOT NULL, lane INTEGER NOT NULL,
    mode TEXT NOT NULL DEFAULT 'ranked',updated INTEGER NOT NULL, version TEXT NOT NULL,
    state TEXT NOT NULL,done INTEGER NOT NULL DEFAULT 0,testPot INTEGER NOT NULL DEFAULT 1
  );
 `)
 db.exec(readFileSync(new URL('../db/match-pots.sql',import.meta.url),'utf8'))
 const d1={
  prepare(text){
   const stmt=db.prepare(text)
   return {bind(...args){
    return {
     first:()=>stmt.get(...args)??null,
     all:()=>({results:stmt.all(...args)}),
     run:()=>stmt.columns().length?{results:stmt.all(...args)}:{results:[],meta:stmt.run(...args)}
    }
   }}
  },
  batch(queries){
   db.exec('BEGIN')
   try{
    const rows=queries.map(q=>q.run())
    db.exec('COMMIT')
    return rows
   }catch(error){db.exec('ROLLBACK');throw error}
  }
 }
 const read=id=>db.prepare('SELECT * FROM matches WHERE id=?').get(id)
 const pot=id=>db.prepare('SELECT * FROM match_pots WHERE id=?').get(id)
 function offer(id,lane,at){
  db.prepare("INSERT INTO matches(id,a,b,lane,updated,mode,state,version) VALUES(?,'a','b',?,?,'offer',?,'0')")
   .run(id,lane,at,JSON.stringify({accepted:[0,0],totals:[0,0]}))
  return read(id)
 }
 return {db,d1,offer,read,pot}
}
