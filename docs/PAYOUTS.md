# How match payouts are calculated

Ranked pots use **non-redeemable game credits**. The server stores the balance history. No wallet deposit, withdrawal or on-chain token burn occurs when these pots settle. The optional Battle Pass purchase uses a separate SOL transaction. The [mint review](MINT.md), private SPL simulation and [SPL escrow program](../programs/match-escrow/) are separate from this ledger.

## Check the numbers

Each player confirms the same entry. For a settled pot the fee is 2% of the combined entries, capped at 5,000 credits. The winner receives the pot less the fee. The winner’s net gain subtracts their own entry once. The loser’s net change is the negative of their entry.

| Entry each | Pot | Fee | Prize | Winner net | Loser net |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 2,000 | 40 | 1,960 | +960 | −1,000 |
| 1,500 | 3,000 | 60 | 2,940 | +1,440 | −1,500 |
| 125,000 | 250,000 | 5,000 | 245,000 | +120,000 | −125,000 |
| 500,000 | 1,000,000 | 5,000 | 995,000 | +495,000 | −500,000 |

The fee allocates five eighths to operations, two eighths to rewards and one eighth to the modeled burn. At the maximum fee, those shares are 3,125, 1,250 and 625. The credit ledger caps the burn at 20,000,000 per UTC calendar year. With 100 left under the cap, 100 counts as burned and 525 remains unallocated. The prize stays the same. The ledger records burn amounts as integers in eighths of a credit, so a fee of 60 can record a burn of 7.5 exactly.

For any decision, prizes plus fees plus refunds plus funds still held must equal the amount actually funded. The fee must equal operations plus rewards plus burn plus the unallocated remainder.

## Follow an entry

1. [Entry schedule](../lib/progression.ts) maps 20 positions to stable lane IDs and amounts. The IDs need not match the positions. The offer expires after 30 seconds. Only the financial fields are exported.
2. [Server actions](../lib/payouts.ts) check the room, lane, displayed entry and credit mode. [The ledger](../lib/pot-server.ts) reserves a seat once, subject to the available balance. Funding masks 1 and 2 represent the two seats. Mask 3 means both seats have funded. An expired or cancelled offer returns only the amount each seat reserved.
3. For an accepted match the private game server determines the result and replays its recorded actions. A result that fails validation goes on hold. Either participant’s next qualifying ledger request after an hour can release both entries as refunds. A timeout before any shot refunds the pot. A validated timeout after play starts or an accepted forfeit can pay the winner. A draw refunds both entries. Refunds carry no match fee.
4. [The distribution plan](../lib/match-plan.ts) uses the confirmed price. The database batch binds the pot update to the completed match version. It applies the annual cap during that write and only updates a locked, fully funded pot. Retrying an old result cannot credit a second prize.
5. The ledger derives available and locked balances from the initial credit and each player’s funded seats. The [receipt and earnings types](../lib/earnings.ts) distinguish gross prizes, entries, net changes and refunds. Performance statistics also include free ranked games. Monthly reporting keeps credit activity separate from real token totals.

## Scope of verification

The public ledger includes the [pot table and indexes](../db/match-pots.sql), monetary SQL, [fee rules and CSV reporting](../lib/economy.ts), and the [integer settlement rehearsal](../lib/settlement.ts). The rehearsal deliberately holds timeout and forfeit cases without an authoritative game result. Its sample precision of six decimals does not select a token mint.

The server action excerpts replace the private replay engine with a required validation callback and omit unrelated HTTP, matchmaking and profile logic. Only an authenticated server should supply the records and verifier. The tests inject synthetic names, accounts and outcomes. They exercise settlement for an accepted decision. They cannot establish that the private engine chose the correct winner, that any specific server runs this code, or that an escrow program is deployed.

## Reproduce locally

After installing the locked dependencies, run these checks from the repository root with Node.js 24.

```sh
node tests/economy.mjs
node tests/settlement.mjs
node tests/pot-matches.mjs
node tests/token-rail.mjs
```

The first three commands cover all 20 prices, 160 settlement scenarios, monthly reports, partial refunds, duplicate attempts, version conflicts, annual rollover and both sides of each receipt. The final command runs [the isolated SPL adapter](../lib/token-rail.ts) against a private virtual machine. It uses disposable accounts and a local mint. No mainnet wallet or RPC access is required.
