# Bowlana · Verify browser files

This repository publishes Bowlana's declared browser file hashes. It contains two small verification scripts, offline tests and release workflows. The game's source and build system stay private. Anyone can compare the declared release with files served by the site without connecting a wallet.

## Check the current build

1. Open [Bowlana Verify](https://bowlana.xyz/verify) and [the file list in this repository](./verify-manifest.json).
2. Paste the 64-character `root` from the file list into **Compare a release**.
3. Select **Check live files**. If the references differ or the check is incomplete, stop before signing anything.

For a separate check outside your browser, download this repository, inspect the scripts and run the following command from its root using Node 24.

```sh
node scripts/verify-release.mjs verify-manifest.json https://bowlana.xyz
```

The main branch contains a publisher declaration. For signed evidence, check [Releases](https://github.com/Bowlana/bowlana-verify/releases) and verify the attestation as described below. If there is no attested release, treat the file list as unsigned. Scheduled comparisons start only after an approved release has been configured.

A [GitHub attestation](https://docs.github.com/en/actions/concepts/security/artifact-attestations) identifies the workflow that signed the **publisher's manifest** in this public repository. It cannot prove which private source code produced those files, how the game server operates, or whether the software is safe.

## Before connecting a wallet

Open the [wallet and build checks](https://bowlana.xyz/verify) without connecting. Sign-in asks for one message with this site's origin, your wallet, a unique nonce and a three-minute validity window. Reject any transfer, token approval or transaction requested during sign-in. Never enter a seed phrase or private key.

Ranked entries and awards are currently nonredeemable in-game balances. No official $BOWLANA mint or match escrow has been announced here. The optional Season 1 Battle Pass has a separate 0.1 SOL payment plus network fee when offered. Check the recipient, amount and network before approving any purchase.

## Check a release yourself

Use Bash, Node 24 and a recent [GitHub CLI](https://cli.github.com/manual/gh_attestation_verify). Confirm the publisher's repository, approved release tag and full 40-character **public proof commit** through a trusted channel independent of the website. Review the verifier at that commit before running it.

Set `REPO` to the verified owner and repository, `TAG` to the approved release tag, `SHA` to the public proof commit and `ORIGIN` to the official HTTPS origin without a trailing slash. GitHub CLI may need a read-only authenticated session. Never provide wallet keys to a verifier.

```bash
set -euo pipefail
: "${REPO:?set trusted owner/bowlana-verify}" "${TAG:?set release tag}"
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

The inventory covers listed static JavaScript, CSS, WebAssembly if present and the service worker. Each file has a path, SHA-256 digest of its uncompressed bytes and byte count. The root is lowercase SHA-256 of UTF-8 `JSON.stringify(files)`, sorted by path with keys ordered `path`, `sha256`, `bytes`. You can compare this authenticated root on the site's verification page.

A site could still serve older files while loading different code, or serve different content to different visitors. The check cannot establish which scripts your browser ran, detect every extra script or verify dynamic HTML, server behavior, recipients, balances or on-chain programs. Always inspect the exact wallet prompt. No check here certifies an audit.

## Publisher workflow

1. Keep this repository separate from the private game. Review all seven files before the first push, including both hidden workflow files. Never copy a private working tree or Git history. Restrict changes to main and release workflows. Configure restricted creation, deletion and modification of `v*` tags and require independent review.
2. Copy only the approved release's generated `verify-manifest.json` into the repository root. Do not fetch it from the live site. Run `node scripts/release-manifest.mjs` and `node tests/release-verification.mjs`. Submit and review the manifest update.
3. Tag the reviewed public commit with a protected version such as `v1.0.0`. The **Publisher manifest** workflow checks the file set and schema. On a protected tag it signs and publishes only `verify-manifest.json` as a GitHub Release. This workflow never deploys the game.
4. Configure Actions variables `BOWLANA_RELEASE_TAG`, `BOWLANA_RELEASE_SHA` and `BOWLANA_ORIGIN` to the approved tag, exact public commit and active origin. The verifier accepts `https://bowlana.xyz` or `https://bowlana.fun`. Update all three settings on every production release or rollback.
5. Run **Compare production browser assets** manually on the default branch. It verifies the release attestation and checks every listed file. Scheduled checks request runs at minutes 17 and 47 each hour UTC. Runs can be delayed. Subscribe to failures and check the last completed run, timestamp, origin and commit.
