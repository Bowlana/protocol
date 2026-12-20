# What a Bowlana sign-in asks you to sign

A login uses a **message signature**. Check the site address and the selected Solana account before signing. The message includes the sentence “Sign in to Bowlana. No transaction or spending permission.” It also includes the URI, version, chain ID, nonce, issue time and expiry. Reject a transaction request during login. Purchases have a separate approval flow.

## Follow one sign-in

1. [The client](../lib/client.ts) finds Wallet Standard providers or injected browser wallets. It selects a Solana account and sends its public address to the same origin at `/api/bowl` with action `challenge`. [Mobile routing](../lib/wallet-route.ts) constructs links for Phantom and Solflare.
2. [The server](../lib/wallet-server.ts) checks the request origin, JSON content type and wallet address. It creates a three-minute challenge. An opaque cookie identifies the request. The server stores its SHA-256 digest alongside the message, wallet and expiry.
3. [The prompt validator](../lib/signin-message.ts) reconstructs the complete message from the current origin, selected account, nonce and time fields. The client calls the wallet's message signer only if the prompt matches and the expiry falls within its clock window.
4. The client returns the signature and address using `verify`. [The verifier](../lib/login-proof.ts) checks the Ed25519 signature against the server's stored message. Successful verification consumes the active challenge, rotates the identifier and sets a 24-hour session cookie. Both cookies use `HttpOnly` and `SameSite=Lax`, with `Secure` on HTTPS.
5. The session authenticates requests until expiry or logout. The logout handler deletes the session and expires the cookie. Treat the signed-in browser as trusted while the session is active.

[Device sign-in](../lib/device-wallet.ts) can use a previously saved, non-exportable Ed25519 key in the browser's IndexedDB. This module does not provision new keys. It checks the full message again and verifies the signature locally before returning it. Access depends on the original browser data and site origin.

## Run the checks

Use Node.js 24 and run these commands from the repository root.

```sh
npm ci
node tests/wallet.mjs
```

[The test](../tests/wallet.mjs) substitutes local wallet providers, a cookie jar, in-memory SQLite and simulated IndexedDB. It signs fresh challenges, checks expiry and replay rejection, exercises logout and verifies refusal of an unexpected prompt before a signer is called. No wallet extension, funds, RPC endpoint or live account is required. Browser cookie enforcement and deployed infrastructure are outside this test.

## Source boundaries

The login proof, prompt, device and mobile routing modules retain their original file contents. The client excerpt keeps wallet discovery, the request helper, authentication and checkout types. Its response type includes only the relevant fields.

The server excerpt comes from the authentication and logout branches of `lib/server.ts` with the input error class from `lib/league-server.ts`. It keeps the wallet queries and signature checks, narrows the player projection to the wallet address and provides a minimal database interface. The local `me` response exposes only the account identifier. Other application endpoints and deployment configuration are omitted. These tests establish the behavior of this source in isolation. They do not attest to the code running on a live server.
