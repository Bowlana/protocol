# Inspect a proposed Bowlana mint

The [read-only inspector](../scripts/check-mint.mjs) checks one public mint against Bowlana’s launch criteria. No mint is currently approved. The command cannot select a mint for [the escrow program](../programs/match-escrow/), change the game, sign a transaction or move funds.

## Run locally

From the repository root with dependencies installed, run the offline suite first. It uses synthetic account bytes and never contacts an RPC provider.

```sh
node tests/check-mint.mjs
```

For a live inspection later, supply the independently obtained **public mint address** as the only argument. Keep private keys, recovery phrases and signing credentials out of this tool.

```sh
node scripts/check-mint.mjs "$PUBLIC_MINT"
```

The default endpoint is Solana’s public mainnet RPC. To use a different trusted provider, set `BOWLANA_RPC_URL` to its HTTPS URL in the process environment. Keep provider credentials out of arguments, logs and version control. The provider can see the requested public address and network origin. The tool rejects redirects, fragments and URL user information. It reads no wallet files.

## Interpret the report

- **BLOCK** returns exit code 1. Treat missing data, network failures, invalid responses and policy mismatches as unresolved. An unexpected process failure or missing report also blocks review.
- **REVIEW_REQUIRED** returns exit code 0 for a completed inspection with no detected policy mismatches. Human review remains mandatory. Never use the exit code to activate trading, staking, transfers or paid matches.
- Supply values are exact decimal strings of the smallest token units. The reported slot belongs to the provider’s finalized account response. The report omits URLs, raw provider errors and authority addresses.

## Inspection policy

The only RPC methods are [getGenesisHash](https://solana.com/docs/rpc/http/getgenesishash) and [getAccountInfo](https://solana.com/docs/rpc/http/getaccountinfo). The checker requires the pinned Solana mainnet genesis hash, then requests a finalized base64 account. It checks the original SPL Token program owner, an initialized non-executable [82-byte mint](https://docs.rs/spl-token-interface/latest/src/spl_token_interface/state.rs.html), a positive lamport balance and valid option tags. Wrapped SOL, Token-2022 and extensions are outside this policy.

The following are Bowlana’s launch review criteria.

- Both [mint and freeze authorities](https://solana.com/docs/tokens/basics/create-mint) must be disabled. An active authority always blocks this review.
- The observed supply must equal the launch supply in `lib/economy.ts`, currently 1,000,000,000 whole tokens. A burn before inspection can cause a mismatch. Investigate it against issuance and burn history independently.
- Precision must fit the current rail’s nine-decimal maximum and represent one eighth exactly, yielding 3 through 9 decimals. A lower precision can round a partial burn at the annual cap even if an ordinary match appears to balance.
- The checker reads the [entry schedule](../lib/progression.ts), [fee rules](../lib/economy.ts) and [payout plan](../lib/match-plan.ts) in this repository. For each of 20 distinct arenas it checks entry, pot, payout, the capped 2% fee, the 5/8 operations, 2/8 rewards and 1/8 burn split, and the unallocated remainder at all seven fractional eighths near the annual cap. Calculations use exact base units with unsigned 64-bit bounds.

## Independent review

Anyone can create an unrelated mint with compatible supply and permissions. Obtain the proposed address through independent authenticated project channels. Compare the full address and account state through a second trusted provider and check the recorded slots for freshness. A single RPC provider can return stale or fabricated data, including the reported cluster identity. The checker cannot establish issuer identity, brand affiliation, ownership, historical issuance, distribution, account freezes, liquidity, custody, payout safety or legal eligibility. Review those separately before any release decision. Never send funds to investigate a mismatch.
