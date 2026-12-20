import {getWallets} from '@wallet-standard/app'
import type {Wallet,WalletAccount} from '@wallet-standard/base'
import {ed25519} from '@noble/curves/ed25519.js'
import bs58 from 'bs58'
import {unsignedPassTransaction,type PassTransfer} from './pass-transfer'

type PassChain='solana:devnet'|'solana:mainnet'
const feature='solana:signTransaction'
type Connect={connect:()=>Promise<{accounts:readonly WalletAccount[]}>}
type Sign={
  supportedTransactionVersions?:readonly ('legacy'|number)[]
  signTransaction:(input:{account:WalletAccount,transaction:Uint8Array,chain:PassChain})=>
    Promise<readonly {signedTransaction:Uint8Array}[]>
}
type DirectWallet={name:string,chain:PassChain,sign:(request:PassTransfer)=>Promise<string>}

function linked(accounts:readonly WalletAccount[],payer:string,chain:PassChain){
  return accounts.find(a=>a.address===payer&&a.chains.includes(chain)&&a.features.includes(feature)&&
    a.publicKey.length===32&&bs58.encode(Uint8Array.from(a.publicKey))===payer)
}
function available(wallet:Wallet,chain:PassChain){
  return getWallets().get().includes(wallet)&&wallet.chains.includes(chain)
}

// Wallets only sign. The server independently checks the order, signature and
// selected network’s blockhash before any broadcast. Login-only keys cannot make payments.
export function directWallets(payer:string,chain:PassChain='solana:devnet'):DirectWallet[]{
  if(chain!=='solana:devnet'&&chain!=='solana:mainnet')return []
  const network=chain==='solana:mainnet'?'Mainnet':'Devnet'
  const choices:DirectWallet[]=[]
  for(const wallet of getWallets().get()){
    const connection=wallet.features['standard:connect'] as Connect|undefined
    const signer=wallet.features[feature] as Sign|undefined
    if(!wallet.chains.includes(chain)||typeof signer?.signTransaction!=='function'||
      typeof connection?.connect!=='function'||choices.some(c=>c.name===wallet.name))continue
    choices.push({name:wallet.name,chain,async sign(request){
      if(request.payer!==payer||!available(wallet,chain))throw Error('Reconnect the wallet linked to this account.')
      const original=unsignedPassTransaction(request)
      if(original[0]!==1||original.length<=65||original.length>1232)throw Error('Invalid pass transfer.')
      const version=original[65]&128?original[65]&127:'legacy'
      if(signer.supportedTransactionVersions&&!signer.supportedTransactionVersions.includes(version))
        throw Error('This wallet cannot sign this transfer.')
      if(!wallet.accounts.length){
        const {accounts}=await connection.connect()
        if(!linked(accounts,payer,chain))throw Error('Select your linked wallet on Solana '+network+'.')
      }
      const account=linked(wallet.accounts,payer,chain)
      if(!available(wallet,chain)||!account)throw Error('Select your linked wallet on Solana '+network+'.')
      // Retain a separate copy even when the wallet signs in place.
      const outputs=await signer.signTransaction({account,chain,transaction:new Uint8Array(original)})
      if(!available(wallet,chain)||!linked(wallet.accounts,payer,chain))throw Error('Wallet changed during approval.')
      const bytes=outputs?.[0]?.signedTransaction
      if(outputs?.length!==1||!(bytes instanceof Uint8Array)||bytes.length!==original.length)
        throw Error('The wallet returned an invalid transfer.')
      const signed=new Uint8Array(bytes)
      if(signed[0]!==1||!original.subarray(65).every((b,i)=>b===signed[i+65]))
        throw Error('The wallet changed the transfer. Nothing was submitted.')
      if(!ed25519.verify(signed.subarray(1,65),signed.subarray(65),bs58.decode(payer),{zip215:false}))
        throw Error('Could not verify the wallet signature.')
      return btoa(String.fromCharCode(...signed))
    }})
  }
  return choices
}
