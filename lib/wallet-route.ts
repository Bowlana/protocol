import type {Signer} from './client'
export const supported=['Phantom','Solflare'] as const
export type NamedWallet=typeof supported[number]
export type ReturnTo='earnings'|'community'|'friends'|'cups'|'pass'|'entry'|'history'|'profile'
export function brandFor(name:string){
 const key=name.trim().toLowerCase()
 return supported.find(n=>key===n.toLowerCase()||key===n.toLowerCase()+' wallet')
}
export function findSigner(list:Signer[],name:NamedWallet){
 return list.find(item=>brandFor(item.name)===name)
}
export function onMobile(agent:string,touch:number){
 return /iPhone|iPad|Android|iPod|Mobile/i.test(agent)||(/Macintosh/i.test(agent)&&touch>1)
}
export function walletRoute(name:NamedWallet,mobile:boolean,origin:string,lane:number,returnTo:ReturnTo){
 if(!mobile)return name==='Phantom'?'https://phantom.com/download':'https://solflare.com/download'
 const target=new URL('/',origin)
 target.searchParams.set('arena',String(lane))
 target.searchParams.set('wallet',name.toLowerCase())
 target.searchParams.set('return',returnTo)
 if(returnTo==='friends'&&typeof location!=='undefined'){
  const code=new URLSearchParams(location.search).get('invite')
  if(code&&/^[a-f0-9]{12}$/.test(code))target.searchParams.set('invite',code)
 }
 if(returnTo==='community'&&typeof location!=='undefined'){
  const ref=new URLSearchParams(location.search).get('ref')
  if(ref&&/^[a-f0-9]{20}$/.test(ref))target.searchParams.set('ref',ref)
 }
 const base=name==='Phantom'?'https://phantom.com/ul/browse/':'https://solflare.com/ul/v1/browse/'
 return base+encodeURIComponent(target.href)+'?ref='+encodeURIComponent(target.origin)
}
export function walletArrival(query:string){
 const params=new URLSearchParams(query)
 const name=brandFor(params.get('wallet')||'')
 if(!name)return null
 const next=params.get('return')
 const dest:ReturnTo=next==='community'||next==='earnings'||next==='friends'||next==='cups'||next==='pass'||next==='entry'||next==='history'?next:'profile'
 return {name,dest}
}
