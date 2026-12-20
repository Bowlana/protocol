import {
  AccountRole,address,appendTransactionMessageInstruction,blockhash,compileTransaction,
  createNoopSigner,createTransactionMessage,getTransactionEncoder,
  setTransactionMessageFeePayer,setTransactionMessageLifetimeUsingBlockhash
} from '@solana/kit'
import {getTransferSolInstruction,SYSTEM_PROGRAM_ADDRESS} from '@solana-program/system'
import {passProduct} from './pass-offer'

export type PassTransfer={payer:string,recipient:string,reference:string,blockhash:string}

// A single, fixed-price native transfer. The random order reference is a
// read-only, non-signer account following the two transfer accounts.
export function unsignedPassTransaction(input:PassTransfer):Uint8Array {
  const payer=address(input.payer),recipient=address(input.recipient),reference=address(input.reference)
  if(new Set([payer,recipient,reference,SYSTEM_PROGRAM_ADDRESS]).size!==4)throw Error('Invalid pass transfer')
  const transfer=getTransferSolInstruction({
    source:createNoopSigner(payer),destination:recipient,amount:passProduct.lamports
  })
  const ix={...transfer,accounts:[...transfer.accounts,{address:reference,role:AccountRole.READONLY}]}
  const msg=setTransactionMessageFeePayer(payer,createTransactionMessage({version:'legacy'}))
  // Only the blockhash goes on the wire. The server independently checks its
  // validity on the selected network before relaying the signed bytes.
  const lifetime={blockhash:blockhash(input.blockhash),lastValidBlockHeight:BigInt(0)}
  const tx=compileTransaction(appendTransactionMessageInstruction(ix,
    setTransactionMessageLifetimeUsingBlockhash(lifetime,msg)))
  return new Uint8Array(getTransactionEncoder().encode(tx))
}
