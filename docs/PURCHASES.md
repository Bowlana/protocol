# Battle Pass payments

The Season 1 Battle Pass costs **0.1 SOL** (100,000,000 lamports) plus a network fee. Each purchase sends SOL directly to the configured recipient for one season. There is no renewal. Match escrow and $BOWLANA payouts have separate code paths. The source describes checkout behavior and contains no live merchant address or deployment settings.

## Follow one purchase

1. [Sign in](WALLET.md) and open [checkout](../lib/pass-checkout.ts). The server binds the review to the authenticated wallet. It supplies the [product](../lib/pass-offer.ts), network, availability and any existing order.
2. On an explicit request to start, the [order service](../lib/pass-orders.ts) obtains a blockhash and quotes the exact transfer on the configured network. It checks the payer’s available SOL, rent reserve and network fee. On mainnet it also checks the recipient and requires a quoted fee of 1 through 50,000 lamports. The quote lasts up to 45 seconds. New mainnet purchases close five minutes before season end.
3. Before approval, check the selected network, paying wallet, recipient, price and quoted fee. The [transaction builder](../lib/pass-transfer.ts) constructs one legacy System Program transfer. Its extra read-only account binds a unique reference to the order. The [wallet adapter](../lib/pass-wallet.ts) requests a signature from the linked Wallet Standard account, checks the returned message byte for byte and verifies the payer signature. A sign-in alone never initiates payment.
4. The client submits only the order reference and signed bytes alongside the action. The [server](../lib/pass-handler.ts) reconstructs the authorized payment, checks its signature and current blockhash, and conditionally records the signature before broadcasting. Only the request that wins this database update can relay. The [receipt table](../db/pass-transfers.sql) enforces unique active order slots and unique signatures. It stores neither private keys nor signed transaction bytes.
5. The [receipt verifier](../lib/pass-finality.ts) checks the selected cluster’s genesis hash and requests a finalized transaction. It requires the exact signed message, a successful transaction, the expected debit and credit, and unchanged read-only balances. On mainnet the fee must match the quote. The order service commits the verified receipt and Premium entitlement together in a D1 batch.

## Recovery

Reopen checkout with the same account after losing a response. While an order is confirming or under review, check its receipt before attempting any further payment. A local timer expiring does not establish that a transfer failed. After broadcast, an absent transaction can expire only after the finalized block height exceeds its validity window and a historical signature check finds no record.

[Mainnet settings](../lib/pass-mainnet.ts) allow the operator to pause new checkouts while preserving receipt recovery. [Devnet](../lib/pass-sandbox.ts) is restricted to a configured tester and never grants Premium. Both modes are disabled when configuration is absent or ambiguous.

## Scope of this extraction

The wallet, transfer, order, network and finality modules preserve the payment behavior. [Server contracts](../lib/pass-contracts.ts) replace private schema and environment imports. A host must authenticate the session, supply a server-side season summary and maintain the current player row with its JSON entitlement field. The payment handler consumes those interfaces. The standalone checkout controller extracts review validation, approval, cancellation, submission and polling from the game screen. The host supplies the interface and closes the controller when the wallet changes or the view is dismissed.

The source alone cannot establish the active deployment, recipient ownership, RPC integrity or actual transfer history. Never use a repository example as transfer instructions.

## Offline checks

Run these commands from the repository root with its locked dependencies installed.

```sh
node tests/pass-payments.mjs
node tests/pass-checkout.mjs
node tests/pass-wallet.mjs
node tests/pass-finality.mjs
node tests/pass-mainnet.mjs
node tests/pass-sandbox.mjs
node tests/pass-worker.mjs
```

The suites use ephemeral accounts, simulated wallet prompts, local SQL, LiteSVM and stubbed RPC responses. The [host fixture](../tests/pass-fixture.mjs) exercises the signed login code and supplies minimal season data for entitlement and concurrent-update checks. The Worker test directs outbound requests to a local service stub. No live balances or RPC credentials are needed.
