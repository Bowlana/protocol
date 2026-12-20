// Financial portions of the server handler. Inputs ending in 'row' or 'game'
// must be authoritative server records. These functions are not HTTP endpoints.
import {potLedger,type D1Database,type Match} from './pot-server'
import {courtFor,offerMs} from './progression'
import {InputError} from './league-server'
import type {Activity} from './economy'

const nonce=()=>crypto.randomUUID().replaceAll('-','')
type Offer=Match&{updated:number,testPot:number}
type Confirmation={id:string,lane:number,preview:number,testPot:boolean}
type RecordedMatch=Match&{mode:string,version:string,testPot:number}
type RecordedResult={winner:0|1|-1|null,reason:string,shots:readonly unknown[]}

export async function monthlyActivity(db:D1Database,now:number,offset=0):Promise<Activity>{
  const sql=(q:string,...args:(string|number|null)[])=>db.prepare(q).bind(...args)
   if(!Number.isInteger(offset)||offset<0||offset>11)throw new InputError('Invalid month.')
   const date=new Date(now)
   const start=Date.UTC(date.getUTCFullYear(),date.getUTCMonth()-offset,1)
   const end=Date.UTC(date.getUTCFullYear(),date.getUTCMonth()-offset+1,1)
   const stop=Math.min(end,now+1)
   const [rows,test]=await Promise.all([
    sql(`SELECT lane,count(*) AS games FROM matches
     WHERE mode='ranked' AND testPot=0 AND done=1 AND updated>=? AND updated<?
     AND json_extract(state,'$.reason')='score' AND json_extract(state,'$.winner') IN (0,1)
     GROUP BY lane`,start,stop).all<{lane:number,games:number}>(),
    sql(`SELECT lane,sum(status='settled') AS settled,
      sum(CASE WHEN status='settled' THEN 2*entry ELSE 0 END) AS volume,
      sum(payout) AS prizes,sum(fee) AS fees,sum(burn8)/8.0 AS burns,
      sum(status='refunded') AS refunds,
      sum(CASE WHEN status='refunded' THEN entry*(1+(funded=3)) ELSE 0 END) AS returned
     FROM match_pots WHERE status IN ('settled','refunded') AND at>=? AND at<? GROUP BY lane`,
     start,stop).all<import('./economy').Activity['test'][number]>()
   ])
   return {month:new Date(start).toISOString().slice(0,7),
    lanes:rows.results.filter(r=>courtFor(r.lane)),test:test.results.filter(r=>courtFor(r.lane))}
}

// The application first looks up a match by the authenticated participant.
// This excerpt keeps a local membership check in place of that route.
export function offerActions(db:D1Database,w:string,now:number,row:Offer){
  if(w!==row.a&&w!==row.b)throw new InputError('This match is unavailable.')
  if(!row.testPot||!courtFor(row.lane))throw new InputError('Unknown pot.')
  const pots=potLedger(db,w,now),room=row.id,seat=row.a===w?0:1
  const sql=(q:string,...args:(string|number|null)[])=>db.prepare(q).bind(...args)
  async function cancel(){
    await db.batch([
     sql("UPDATE matches SET mode='cancelled',done=1 WHERE id=? AND mode='offer'",room),
     sql("UPDATE players SET room=NULL WHERE room=? AND EXISTS(SELECT 1 FROM matches WHERE id=? AND mode='cancelled')",room,room),
     ...(row.testPot?[pots.release(room,now-row.updated>=offerMs?'expired':'cancelled')]:[])
    ])
  }
  async function confirm(body:Confirmation){
    if(now-row.updated>=offerMs)return cancel()
    if(body.id!==room||body.lane!==row.lane||body.preview!==courtFor(row.lane)?.entry||!!row.testPot!==(body.testPot===true))throw new InputError('Review the arena and entry again.',409)
    const changes=await db.batch([...(row.testPot?[pots.reserve(row,seat)]:[]),
     sql(`UPDATE matches SET state=json_set(state,'$.accepted[${seat}]',1),
     mode=CASE WHEN json_extract(state,'$.accepted[${1-seat}]')=1 THEN 'ranked' ELSE mode END,
     updated=CASE WHEN json_extract(state,'$.accepted[${1-seat}]')=1 THEN ? ELSE updated END,
     version=? WHERE id=? AND mode='offer' AND updated>? AND
     (testPot=0 OR EXISTS (SELECT 1 FROM match_pots pot WHERE pot.id=matches.id AND pot.status='locked' AND (pot.funded & ${1<<seat})!=0 AND
      (json_extract(state,'$.accepted[${1-seat}]')<>1 OR pot.funded=3)))`,now,nonce(),room,now-offerMs)])
    // The full server also refreshes the match to handle completed requests.
    return Boolean(changes.at(-1)?.meta.changes)
  }
  return {cancel,confirm}
}

// A trusted server-side replay check is required. The callback replaces the
// game's private validator. No client-provided winner or boolean is trusted.
// This excerpt batches the match version and money changes without profile updates.
export async function finishMatch(
  db:D1Database,w:string,now:number,row:RecordedMatch,game:RecordedResult,
  checkGame:(lane:number,game:RecordedResult)=>boolean,
){
  if(!row.testPot||row.mode!=='ranked'||game.winner===null||
    ![-1,0,1].includes(game.winner)||!['score','timeout','forfeit'].includes(game.reason)||
    (w!==row.a&&w!==row.b))throw new InputError('Expected a final ranked match.')
  const room=row.id,pots=potLedger(db,w,now)
  const sql=(q:string,...args:(string|number|null)[])=>db.prepare(q).bind(...args)
   const won=game.winner,version=nonce()
   const review=!!row.testPot&&won!==null&&!checkGame(row.lane,game)
   const refund=!!row.testPot&&won!==null&&!review&&game.reason==='timeout'&&!game.shots.length
   if(review||refund){game.winner=-1;game.reason=review?'review':'cancelled'}
   const changes=[sql('UPDATE matches SET state=?,version=?,updated=?,done=?,mode=? WHERE id=? AND version=? AND done=0',JSON.stringify(game),version,now,won===null?0:1,review?'review':refund?'void':row.mode,room,row.version)]
   if(won!==null&&row.testPot)changes.push(await pots.finish(row,version,review?'hold':refund||won===-1?'refund':won===0?0:1,game.reason))
   return db.batch(changes)
}
