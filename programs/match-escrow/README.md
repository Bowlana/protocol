# Bowlana SPL match escrow

**Funding is disabled. The selected asset is [ew (qqwe)](https://solscan.io/token/6vzVRhxbXWH7zVn4CZNqdRam4ow32ThUqhLHLFs6pump), Token-2022 with six decimals. The funding policy is unset. No program is deployed. The v2 format requires validator checks and independent review.** This crate is separate from the running game. It never turns an existing balance into a token deposit. No network selection, wallet credentials, recovery data, program ID or release key is included.

## Agreement and custody

- A reviewed build must pin the SPL token program, mint and precision, sponsor, three independent referees, three destination wallets, maximum lock in slots, opening UTC year and already consumed burn allowance in base units. The current policy returns None and rejects new funding and journal creation. Replacing it requires a separate private review and a revised disabled-policy test.
- Only a fully initialized, fixed-supply SPL mint with no freeze or mint authority is supported. The program accepts legacy SPL or a restricted Token-2022 layout. Mint extensions are limited to the metadata pointer and embedded metadata pair. Token accounts may have only ImmutableOwner. Validate the self-pointer at onboarding. Claims do not rely on mutable metadata content. Reject any other extensions including transfer fees and transfer hooks. The mint must represent every intended split exactly. Zero decimals cannot represent the 1,500-token arena split. Check all 20 prices before activation.
- All amounts are base units of the approved mint. The sponsor funds rent for permanent records. The transaction fee payer and account creation costs need separate wallet disclosure. Neither entries nor awards use SOL.
- Each match ID is a unique nonzero 32-byte identifier. Both players and the rent sponsor sign one transaction with the same exact terms. A partial failure rolls back both deposits. The program accepts direct instructions only. The client must independently verify every instruction, account, network, amount and fee before signing. It must not add unrelated instructions to a signing request.
- Two different authorized referees attest the outcome and a nonzero 32-byte digest of the agreed transcript. This design trusts their decision. It does not replay the physics on chain or prove that the off-chain match was fair. A dishonest quorum or an upgrade authority is a trust risk.
- The program records the winner and exact credits atomically with the burn. Each credit is independently claimable by anyone to the fixed beneficiary’s canonical associated token account (ATA). A relayer should submit and verify claims, then reconcile receipts. Recording a credit is **not** payment confirmation. No shared signer or browser flag may mark a credit paid.
- Before expiry the quorum may void a match. At or after expiry anyone may finalize a full refund without referees, sponsor, annual journal, or current funding policy. No escrow fee applies to either refund path. Claims still require a valid destination and a transaction fee payer.
- A closed beneficiary ATA can be recreated with the official idempotent instruction. An ATA reassigned to a different owner will block that credit. Other recipients may claim independently. The program has no privileged rerouting path. Review this liveness issue and the claim relayer before deployment.
- A 2% fee capped at 5,000 whole tokens divides into five eighths for operations, two eighths for rewards and one eighth for burn. The share beyond 20 million burned per UTC calendar year goes to the reserve. Each annual journal is unique to this program ID and mint. Other burn paths are not included. Reconcile any earlier or parallel allocations and prevent parallel program IDs from exceeding the aggregate limit. A new journal requires the sponsor at the turn of the year. Until opened, resolution is unavailable but timeout refunds remain available.
- Permanent, rent-backed match receipts and journals prevent duplicate initialization. The vault ATA can close only after all nonzero credits have been paid. Extra tokens sent to the vault go only to the reserve. Closing the vault returns its SOL rent to the sponsor. Unsolicited SOL sent directly to permanent records has no withdrawal path.

## Interface

The Rust types define the Borsh wire format. Heights are slots, timestamps for annual rollover are from the Solana clock. Asset and wallet identities come from the signed policy and explicit accounts. In the table, W means writable and S means required signer. Unmarked accounts are read-only.

| Action | Ordered accounts | Purpose |
| --- | --- | --- |
| InitGate | gate W, sponsor WS, System Program | Initialize in paused state |
| Pause | gate W, sponsor or referee S | Stop new deposits |
| Resume | gate W, two distinct referees S | Reopen deposits after review |
| OpenYear | journal W, sponsor WS, System Program | Initialize this mint’s current UTC year once |
| Fund | receipt W, vault ATA W, mint, first S, first ATA W, second S, second ATA W, sponsor WS, System Program, pinned Token Program, journal, gate | Deposit both exact entries in one transaction |
| Resolve | receipt W, vault ATA W, mint W, journal W, referee S, referee S, pinned Token Program | Record First, Second or Void, with evidence |
| Timeout | receipt W | Establish fee-free refunds on expiry |
| Claim | receipt W, vault ATA W, mint, recipient ATA W, pinned Token Program | Pay index 0 or 1 for the players, 2 for operations, 3 for rewards and 4 for the reserve |
| CloseVault | receipt W, vault ATA W, mint, reserve ATA W, sponsor W, pinned Token Program | Drain only unsolicited token surplus and close the ATA |

Derive the receipt PDA with the UTF-8 bytes of `bowlana:match:v2` and the match ID. Its canonical ATA derived with the pinned Token Program holds both deposits. Create this ATA idempotently before funding with off-curve ownership enabled. Derive the journal PDA with the UTF-8 bytes of `bowlana:burn:v1`, mint bytes and two little-endian bytes of the UTC year. Both use the canonical bump and the reviewed program ID.

The v2 receipt discriminator is `BOWLMA02`. The policy binds the 32-byte token program immediately after the mint. V1 and v2 receipts are incompatible. Never upgrade an active v1 deployment in place.

## Deposit approval and recovery

Derive the gate PDA with `bowlana:gate:v1` and the mint bytes. It stores `BOWLGATE`, a little-endian u64 counter and a paused flag. Fund appends the counter to its terms on the wire. Pause and Resume require the current counter and increment it on success. A pre-pause packet cannot be replayed after reopening. Resolution, refunds, claims and vault cleanup are independent of this gate. Changing the gate requires an approved policy.

Run `node tests/escrow-plan.mjs` to exercise the [instruction planner](../../lib/escrow-plan.ts) against synthetic receipts. Confirm wallet terms independently. Both players sign the same single-instruction transaction before the sponsor. Recheck blockhash validity and the active gate before submission. The settlement loop requires a trusted finalized reader, durable idempotent submission and independent transfer reconciliation. No mainnet transport or production signer is connected.

## Offline review path

From the repository root with Node dependencies installed, run the model and compare the schedule and payouts to the game.

```sh
node programs/match-escrow/tests/model.mjs
```

Outside the game checkout this script exercises its model only and reports zero game comparisons. This is separate from the Rust tests. No chain access is needed.

In a clean private build environment with a supported Rust toolchain and Solana SBF tools, run the following from the crate directory. The first dependency resolution and tool installation can require a network connection. Review and retain the generated Cargo.lock and capture all compiler, SDK and build-image versions before treating any build as reproducible.

```sh
rustc --version
cargo --version
cargo build-sbf --version
cargo generate-lockfile
cargo test --locked
cargo build-sbf -- --locked
```

No Cargo.lock was generated here. Repeat the locked build in a second clean environment and compare the binaries before any release decision. A verifier still needs access to a reviewed source snapshot. Keeping the repository private limits independent public rebuilds.

## Release blockers

1. Confirm asset, authorities, treasury custody, approved entries and deadlines. Treat old in-game balances as entirely separate. Review geographic eligibility, age restrictions and applicable rules before any value-bearing match.
2. Review dependencies, compile and run the Rust tests, then exercise the actual SBF binary in a local validator with a disposable fixture mint. The policy must remain disabled in production. Record fixture approval separately and never ship fixture keys or addresses.
3. Exercise wrong mint, wrong token program, frozen accounts, substituted accounts, delegates, missing signatures, stale offers, interrupted deposits, failed burns, simultaneous outcomes, duplicate claims, compromised beneficiaries, donation handling, expiry and UTC rollover. Measure compute and transaction size. Verify atomic rollback, claim liveness and post-settlement reconciliation.
4. Implement and independently review signing UX, match-result evidence, referee independence, journal bootstrap, monitoring, recovery, upgrade controls and operational pause. No production client, signer service or activation switch is included here.
5. Obtain a qualified external review of the exact source, policy and release artifact. Record remediation, retest and explicit launch authorization separately. This package is neither an audit report nor a deployment.
