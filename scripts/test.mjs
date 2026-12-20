// Each suite has a fresh runtime. Wallet keys and chain state exist only in the fixtures.
import {spawnSync} from 'node:child_process'
import {readdirSync} from 'node:fs'
const fixtures = new Set(['pot-helpers.mjs','pass-fixture.mjs','private-chain.mjs'])
const suites = readdirSync('tests').filter(f=>f.endsWith('.mjs')&&!fixtures.has(f)).sort().map(f=>'tests/'+f)
suites.push('programs/match-escrow/tests/model.mjs')
for (const path of suites) {
  console.log('\n'+path)
  const result=spawnSync(process.execPath,[path],{stdio:'inherit'})
  if (result.status!==0) process.exit(result.status ?? 1)
}
console.log('\nPassed all '+suites.length+' offline suites.')
