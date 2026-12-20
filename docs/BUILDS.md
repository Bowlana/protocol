# Source boundaries and release checks

The public release is a reviewed snapshot. Changes to the private game require a new export and review. A scheduled comparison detects changes to listed browser files. It does not publish private commits.

## How the code relates to the game

- The device wallet, wallet routing, sign-in message and proof verifier, SOL transaction builder and wallet approval, economy and earnings, match plan, settlement, SPL simulation, mint inspector, and Rust program and its host tests are copied from the game source.
- The browser client, wallet handlers, checkout and payout handlers, types, database excerpts and entry schedule isolate the financial code from the private UI, game server and replay engine. Test fixtures supply synthetic accounts and outcomes. See the [wallet](WALLET.md), [checkout](PURCHASES.md) and [payout](PAYOUTS.md) guides for individual paths.
- The server determines the winner. The public modules show the validation boundary, payout math, transaction checks and ledger writes. They cannot prove the live server's configuration or which result it selected.

The release attestation binds the publisher's browser inventory to a public commit and workflow. You cannot rebuild the complete game from this repository. There is no deployed Bowlana escrow binary to check.
## Check a release yourself

Use Bash, Node 24 and a recent [GitHub CLI](https://cli.github.com/manual/gh_attestation_verify). Confirm the publisher's repository, approved release tag and full 40-character **public commit** through a trusted channel independent of the website. Review the verifier at that commit before running it.

Set `REPO` to the verified owner and repository, `TAG` to the approved release tag, `SHA` to the public commit and `ORIGIN` to the official HTTPS origin without a trailing slash. GitHub CLI may need a read-only authenticated session. Never provide wallet keys to a verifier.

```bash
set -euo pipefail
: "${REPO:?set trusted Bowlana/protocol}" "${TAG:?set release tag}"
: "${SHA:?set full public commit}" "${ORIGIN:?set official origin}"
git clone --branch "$TAG" --depth=1 "https://github.com/$REPO.git" bowlana-review
cd bowlana-review
test "$(git rev-parse HEAD)" = "$SHA"
evidence=$(mktemp -d)
gh release download "$TAG" --repo "$REPO" --dir "$evidence" --pattern verify-manifest.json
gh attestation verify "$evidence/verify-manifest.json" --repo "$REPO" \
  --source-ref "refs/tags/$TAG" --source-digest "$SHA" --deny-self-hosted-runners \
  --signer-workflow "$REPO/.github/workflows/release.yml"
cmp verify-manifest.json "$evidence/verify-manifest.json"
node scripts/release-manifest.mjs
node scripts/verify-release.mjs "$evidence/verify-manifest.json" "$ORIGIN"
```

Stop if authentication fails or the commit differs. Without independent evidence, the site's own manifest is only a claim. The verifier checks the site's declared root and downloads every path from the trusted list without credentials, redirects or wallet access.

| Result | Exit | Meaning |
| --- | --- | --- |
| MATCH | 0 | All listed files and the declared root matched from this location at this time. |
| MISMATCH | 1 | At least one file or the declared release differed. |
| INCOMPLETE | 2 | Evidence was unavailable, malformed, or a request failed without a confirmed mismatch. |

If results differ, avoid signing and report the public tag, timestamp, file path and status to the project. Exclude personal data and wallet details.

## What is compared

The inventory covers listed static JavaScript, CSS, WebAssembly if present and the service worker. Each file has a path, SHA-256 digest of its uncompressed bytes and byte count. The root is lowercase SHA-256 of UTF-8 `JSON.stringify(files)`, sorted by path with keys ordered `path`, `sha256`, `bytes`.

A site could still serve older files while loading different code, or serve different content to different visitors. The check cannot establish which scripts your browser ran, detect every extra script or verify dynamic HTML, server behavior, recipients, balances or on-chain programs. Always inspect the exact wallet prompt. No check here certifies an audit.

## Release monitoring

[Publisher manifest](../.github/workflows/release.yml) validates the source and inventory before attesting the file list for a protected release tag. [Compare production browser assets](../.github/workflows/verify-live.yml) authenticates the release against the configured tag, exact commit and repository. It requests comparisons at minutes 17 and 47 each hour UTC. Runs can be delayed. [Check the latest result](https://github.com/Bowlana/protocol/actions/workflows/verify-live.yml) for the time, origin and outcome.
