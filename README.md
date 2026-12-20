# Bowlana

[Play Bowlana](https://bowlana.xyz) · [Player guide](https://bowlana-docs.gitbook.io/bowlana-docs-docs/) · [Releases](https://github.com/Bowlana/protocol/releases) · [Report a security issue](SECURITY.md)

Follow a wallet signature, trace a Battle Pass payment or check the math behind a ranked prize. You can run all three checks without connecting a wallet.

**Signing in is free.** Expect a message that names your wallet and the site, with a three-minute expiry. Reject a transaction or spending approval during sign-in. Never enter a seed phrase or private key.

## Follow the money

| Action | What happens | Start here |
| --- | --- | --- |
| Connect a wallet | The browser checks the login message. The server verifies the signature and consumes the challenge once. | [Wallet guide](docs/WALLET.md) · [Client](lib/client.ts) · [Server](lib/wallet-server.ts) |
| Buy a Season 1 Battle Pass | Checkout requires a separate approval for a one-time transfer of 0.1 SOL plus the network fee. | [Checkout guide](docs/PURCHASES.md) · [Transaction](lib/pass-transfer.ts) · [Receipt checks](lib/pass-finality.ts) |
| Play ranked | Both players reserve the same entry in non-redeemable game credits. The server settles a validated result or handles a refund. | [Prize examples](docs/PAYOUTS.md) · [Payouts](lib/payouts.ts) · [Ledger](lib/pot-server.ts) |
| Inspect SPL escrow | **Funding is disabled.** There is no approved $BOWLANA mint or deployed Bowlana escrow program. | [Mint policy](docs/MINT.md) · [Rust program](programs/match-escrow/) · [Simulation](lib/token-rail.ts) |

### Where the pot goes

Two players entering for 1,000 credits each create a 2,000-credit pot. The fee is 40. The winner receives 1,960, a net gain of 960. The fee is 2% of the pot, capped at 5,000. Refunds carry no fee.

```mermaid
flowchart TD
  A[Both entries reserved] --> B{Server decision}
  B -->|Validated winner| C[Credit prize and record fee]
  B -->|Draw or refund| D[Return both entries]
  B -->|Unresolved result| E[Hold for review]
  E -->|Eligible refund request after one hour| D
```

[All 20 entry amounts](lib/progression.ts) · [Fee split and burn limits](lib/economy.ts) · [Settlement plan](lib/match-plan.ts) · [Database tables](db/)

## Run the checks

Use Node.js 24 and npm. The Rust host tests also require Cargo. Installation and the initial Rust build download dependencies. The suites use local fixtures and simulations. They require no funded accounts.

```sh
npm ci --include=dev --ignore-scripts
npm run typecheck
npm test
cargo test --manifest-path programs/match-escrow/Cargo.toml
```

## What you can verify

Each release includes the wallet, payment, escrow and payout code for that version. The game, matchmaking, replay engine, media and production configuration remain private. The public payout handler requires the private server's result validator. Passing the tests cannot establish the winner of a real match.

See [source boundaries and release checks](docs/BUILDS.md) to compare the listed browser files with a signed release. The checks cover those files only. The escrow code has no independent audit or on-chain deployment.

© Bowlana. All rights reserved. This repository is available for inspection. No open-source license is granted. Third-party components retain their own licenses.
