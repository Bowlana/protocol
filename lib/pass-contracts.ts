// Server boundaries used by the extracted checkout. See db/pass-transfers.sql.
export type {D1Database} from '@cloudflare/workers-types'
export type PassEnvironment={
 PASS_MAINNET_MODE?:string
 PASS_MAINNET_RECIPIENT?:string
 PASS_MAINNET_RPC?:string
 PASS_TEST_MODE?:string
 PASS_TEST_WALLET?:string
 PASS_TEST_RECIPIENT?:string
}

export type PassOrder={
 reference:string,slot:string|null,sku:string,chain:string,payer:string,recipient:string,
 amount:number,blockhash:string,lastHeight:number,created:number,expires:number,state:string,
 signature:string|null,checked:number,fee:number|null,confirmed:number|null
}

// Only the authenticated host can supply these fields. Reward calculation stays in the game.
export type PassSeason={premium:boolean,tier:number,paidRewardsDue:number}
