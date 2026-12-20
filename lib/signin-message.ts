export function sessionPrompt(origin:string,wallet:string,nonce:string,expires:number){
 const url=new URL(origin)
 const now=expires-180000
 return url.host+' wants you to sign in with your Solana account:\n'+wallet+'\n\nSign in to Bowlana. No transaction or spending permission.\n\nURI: '+url.origin+'\nVersion: 1\nChain ID: solana:mainnet\nNonce: '+nonce+'\nIssued At: '+new Date(now).toISOString()+'\nExpiration Time: '+new Date(expires).toISOString()
}

// Validate the entire challenge locally before opening any signature request.
// The server remains authoritative for expiry and one-time use.
export function checkSignIn(origin:string,wallet:string,message:unknown,expires:unknown,now=Date.now()){
 if(typeof message!=='string'||typeof expires!=='number'||!Number.isSafeInteger(expires)
  ||expires<=now||expires>now+210000||!(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/).test(wallet))return false
 const nonce=message.match(/^Nonce: ([0-9a-f]{32})$/m)?.[1]
 return !!nonce&&message===sessionPrompt(origin,wallet,nonce,expires)
}
