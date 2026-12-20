import type {D1Database,PassEnvironment} from './pass-contracts'
import {publicAddress} from './login-proof'
import {runOrder,type Submission} from './pass-orders'

export type SandboxConfig={tester:string,recipient:string}
export function devnetConfig(env:PassEnvironment):SandboxConfig|undefined{
 const {PASS_TEST_WALLET:tester,PASS_TEST_RECIPIENT:recipient}=env
 if(env.PASS_MAINNET_MODE||env.PASS_TEST_MODE!=='devnet'||typeof tester!=='string'||typeof recipient!=='string'||
    tester===recipient||!publicAddress(tester)||!publicAddress(recipient))return
 return {tester,recipient}
}

export function testPass(db:D1Database,c:SandboxConfig,action:string,now:number,send:typeof fetch,submission?:Submission){
 return runOrder(db,{chain:'solana:devnet',payer:c.tester,recipient:c.recipient},
  action.replace('passTest','pass'),now,send,submission)
}
