// Changes to the public source boundary require explicit review.
import {execFileSync} from 'node:child_process'
import {deepStrictEqual} from 'node:assert/strict'
const approved = `.github/workflows/release.yml
.github/workflows/verify-live.yml
.gitignore
README.md
SECURITY.md
db/match-pots.sql
db/pass-transfers.sql
docs/BUILDS.md
docs/MINT.md
docs/PAYOUTS.md
docs/PURCHASES.md
docs/WALLET.md
lib/client.ts
lib/device-wallet.ts
lib/earnings.ts
lib/economy.ts
lib/escrow-plan.ts
lib/league-server.ts
lib/login-proof.ts
lib/match-plan.ts
lib/pass-checkout.ts
lib/pass-contracts.ts
lib/pass-finality.ts
lib/pass-handler.ts
lib/pass-mainnet.ts
lib/pass-offer.ts
lib/pass-orders.ts
lib/pass-sandbox.ts
lib/pass-transfer.ts
lib/pass-wallet.ts
lib/payouts.ts
lib/pot-server.ts
lib/progression.ts
lib/settlement.ts
lib/signin-message.ts
lib/token-rail.ts
lib/wallet-route.ts
lib/wallet-server.ts
lib/weekly.ts
package-lock.json
package.json
programs/match-escrow/Cargo.toml
programs/match-escrow/README.md
programs/match-escrow/src/lib.rs
programs/match-escrow/src/tests.rs
programs/match-escrow/tests/model.mjs
scripts/check-mint.mjs
scripts/check-source.mjs
scripts/release-manifest.mjs
scripts/test.mjs
scripts/verify-release.mjs
tests/check-mint.mjs
tests/economy.mjs
tests/escrow-plan.mjs
tests/pass-checkout.mjs
tests/pass-finality.mjs
tests/pass-fixture.mjs
tests/pass-mainnet.mjs
tests/pass-payments.mjs
tests/pass-sandbox.mjs
tests/pass-wallet.mjs
tests/pass-worker.mjs
tests/pot-helpers.mjs
tests/pot-matches.mjs
tests/private-chain.mjs
tests/release-verification.mjs
tests/settlement.mjs
tests/token-rail.mjs
tests/wallet.mjs
tsconfig.json
verify-manifest.json`.split('\n')
const tracked = execFileSync('git',['ls-files','--stage','-z'],{encoding:'utf8'}).split('\0').filter(Boolean)
const paths = tracked.map(line=>{
  if (!/^100644 [a-f0-9]+ 0\t/.test(line)) throw Error('Expected regular files')
  return line.split('\t')[1]
})
deepStrictEqual(paths.sort(),approved)
console.log('Public source paths checked:', approved.length)
