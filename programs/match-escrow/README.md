# Bowlana SPL match escrow

The [Rust program](src/lib.rs) defines match deposits, prize claims and refunds. **Funding is disabled.** Bowlana has no approved mint or deployed escrow program. The [automated checks](../../.github/workflows/release.yml) run the Rust tests on a host machine. They do not execute the program on a Solana validator or provide an independent audit.

This crate does not convert an existing game balance into a token deposit. The program accepts only the policy returned by [approved_policy](src/lib.rs), currently `None`. No wallet credentials, program ID or release key are included.

## Agreement and custody

- A reviewed build must pin the legacy SPL mint and precision, sponsor, three independent referees, three destination wallets, maximum lock in slots, opening UTC year and already consumed burn allowance in base units. Funding and journal creation both require this policy. A change requires a separate review and a revised disabled-policy test.
- Only a fully initialized, fixed-supply legacy SPL mint with no freeze or mint authority is supported. Wrapped SOL, Token-2022, transfer-fee extensions and unsupported decimals are rejected. The [mint inspection policy](../../docs/MINT.md) requires 3 through 9 decimal places for exact eighths across all 20 prices and annual cap boundaries. The Rust calculation also exercises lower precisions and rejects inexact splits.
- All amounts are base units of the approved mint. The sponsor funds rent for permanent records. The transaction fee payer and account creation costs need separate wallet disclosure. Neither entries nor awards use SOL.
- Each match ID is a unique nonzero 32-byte identifier. Both players and the rent sponsor sign one transaction with the same exact terms. A partial failure rolls back both deposits. The program accepts direct instructions only. The client must independently verify every instruction, account, network, amount and fee before signing. It must not add unrelated instructions to a signing request.
- Two different authorized referees attest the outcome and a nonzero 32-byte digest of the agreed transcript. This design trusts their decision. It does not replay the physics on chain or prove that the off-chain match was fair. A dishonest quorum or an upgrade authority is a trust risk.
- The program records the winner and exact credits atomically with the burn. Each credit is independently claimable by anyone to the fixed beneficiary’s canonical associated token account (ATA). A relayer should submit and verify claims, then reconcile receipts. A credit records an entitlement. Confirm its transfer separately. No shared signer or browser flag may mark a credit paid.
- Before expiry the quorum may void a match. At or after expiry anyone may finalize a full refund without referees, sponsor, annual journal, or current funding policy. No escrow fee applies to either refund path. Claims still require a valid destination and a transaction fee payer.
- A closed beneficiary ATA can be recreated with the official idempotent instruction. An ATA reassigned to a different owner will block that credit. Other recipients may claim independently. The program has no privileged rerouting path. Review this liveness issue and the claim relayer before deployment.
- A 2% fee capped at 5,000 whole tokens divides into five eighths for operations, two eighths for rewards and one eighth for burn. The share beyond 20 million burned per UTC calendar year goes to the reserve. Each annual journal is unique to this program ID and mint. Other burn paths are not included. Reconcile any earlier or parallel allocations and prevent parallel program IDs from exceeding the aggregate limit. A new journal requires the sponsor at the turn of the year. Until opened, resolution is unavailable but timeout refunds remain available.
- Permanent, rent-backed match receipts and journals prevent duplicate initialization. The vault ATA can close only after all nonzero credits have been paid. Extra tokens sent to the vault go only to the reserve. Closing the vault returns its SOL rent to the sponsor. Unsolicited SOL sent directly to permanent records has no withdrawal path.

## Interface

The Rust types define the Borsh wire format. Heights are slots, timestamps for annual rollover are from the Solana clock. Asset and wallet identities come from the signed policy and explicit accounts. In the table, W means writable and S means required signer. Unmarked accounts are read-only.

| Action | Ordered accounts | Purpose |
| --- | --- | --- |
| OpenYear | journal W, sponsor WS, System Program | Initialize this mint’s current UTC year once |
| Fund | receipt W, vault ATA W, mint, first S, first ATA W, second S, second ATA W, sponsor WS, System Program, legacy Token Program, journal | Deposit both exact entries in one transaction |
| Resolve | receipt W, vault ATA W, mint W, journal W, referee S, referee S, legacy Token Program | Record First, Second or Void, with evidence |
| Timeout | receipt W | Establish fee-free refunds on expiry |
| Claim | receipt W, vault ATA W, mint, recipient ATA W, legacy Token Program | Pay index 0 or 1 for the players, 2 for operations, 3 for rewards and 4 for the reserve |
| CloseVault | receipt W, vault ATA W, mint, reserve ATA W, sponsor W, legacy Token Program | Drain only unsolicited token surplus and close the ATA |

Derive the receipt PDA with the UTF-8 bytes of `bowlana:match:v1` and the match ID. Its canonical legacy ATA holds both deposits. Create this ATA idempotently before funding with off-curve ownership enabled. Derive the journal PDA with the UTF-8 bytes of `bowlana:burn:v1`, mint bytes and two little-endian bytes of the UTC year. Both use the canonical bump and the reviewed program ID.

## What the tests cover

Run these commands from the repository root after installing the Node dependencies. All three work offline.

```sh
node programs/match-escrow/tests/model.mjs
node tests/token-rail.mjs
node tests/check-mint.mjs
```

| Check | What it exercises |
| --- | --- |
| [Accounting model](tests/model.mjs) | Checks the 20-entry schedule in the Rust source and compares 1,188 integer examples with the [payout rules](../../lib/match-plan.ts). It also checks duplicate and misdirected claims in the model. |
| [Token transfers](../../tests/token-rail.mjs) | Runs a [separate SPL multisig adapter](../../lib/token-rail.ts) with temporary identities and balances inside LiteSVM. The adapter uses two separate deposits. The Rust program requires both deposits in a single transaction. |
| [Mint checks](../../tests/check-mint.mjs) | Exercises the read-only inspector with fabricated RPC responses. No mint address or wallet is needed. |

The Node suites do not execute the Rust program. To run the [host unit tests](src/tests.rs) from this crate directory, install Rust and Cargo, then run the following. First-time dependency resolution may require network access.

```sh
cargo test
```

Before a release, review and retain Cargo.lock and record the precise SDK, compiler and build image. Repeat a locked SBF build in two independent clean environments and compare the resulting binaries. Record the source commit, binary digest, program ID and upgrade authority before making any claim about deployed bytecode.

## Release blockers

1. Confirm asset, authorities, treasury custody, approved entries and deadlines. Treat old in-game balances as entirely separate. Review geographic eligibility, age restrictions and applicable rules before any value-bearing match.
2. Review dependencies, rerun the Rust tests and build for SBF. Exercise the resulting binary in a local validator with a disposable fixture mint. The policy must remain disabled in production. Record fixture approval separately and never ship fixture keys or addresses.
3. Exercise wrong mint, wrong token program, frozen accounts, substituted accounts, delegates, missing signatures, stale offers, interrupted deposits, failed burns, simultaneous outcomes, duplicate claims, compromised beneficiaries, donation handling, expiry and UTC rollover. Measure compute and transaction size. Verify atomic rollback, claim liveness and post-settlement reconciliation.
4. Implement and independently review signing UX, match-result evidence, referee independence, journal bootstrap, monitoring, recovery, upgrade controls and operational pause. No production client, signer service or activation switch is included here.
5. Obtain a qualified external review of the exact source, policy and release artifact. Record remediation, retest and explicit launch authorization separately. Publish the independent review and any unresolved findings alongside the release.
