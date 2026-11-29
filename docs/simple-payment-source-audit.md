# Simple Payment source audit

Input: the supplied `bundler-main.zip`, extracted to a separate temporary directory. The archive was read as data. Its application, endpoints and scripts were never executed or called. This audit was completed before editing payment code.

## Complete archive inventory

21 files discovered and inspected. Sixteen are text source, documentation or configuration. All five binary assets were opened as image files and classified below. They supply presentation, so there was no source logic to review in them. No hidden files, lockfile, local dependency tree, `.env`, deployment manifest, scheduled job or worker was present. CDN libraries and Vercel configuration outside the archive were unavailable for inspection.

```text
bundler-main/
├── README.md
├── api/
│   ├── create-payment.js
│   ├── dev-bypass.js
│   ├── new-address.js
│   ├── send-tx.js
│   ├── sol-balance.js
│   ├── token-balance.js
│   ├── token-supply.js
│   ├── ultra-execute.js
│   ├── ultra-order.js
│   ├── verify-access.js
│   └── verify-payment.js
├── app.js
├── assets/
│   ├── chart.gif
│   ├── fav.png
│   ├── og.png
│   ├── tokenimage.jpg
│   └── twitter.png
├── index.html
├── package.json
└── styles.css
```

| Archive file | Inspection result |
|---|---|
| `README.md` | Describes a Vercel bundle-trading UI and client-side custody of the user's *trading* keys. Its “relay only” description omits the payment handlers, which generate and store separate server-custodied keys. The README mentions SortableJS and sequential signing. Actual script references and implementation govern this audit. |
| `package.json:4–15` | ESM and Node 20, with Web3.js, SPL Token, Upstash REST SDK, node-fetch, bs58 and tweetnacl. |
| `index.html:1–31,52–84,86–225,245–248` | Metadata/icons, initial payment canvas and controls, bundle UI, top-up dialog and CDN builds of Web3.js, tweetnacl and QRCode plus the local application. |
| `styles.css` | All 1,414 lines inspected, including wallet/trade layout, modal, mobile media queries, access timer, payment button states, QR and address styles. No imports or external URL references. |
| `app.js:1–108,263–669,760–960` | DOM bootstrap, trading key import/derivation, wallet balances, token metadata/decimals/supply, Jupiter quotes and signed swaps, buy/sell previews, sequentially staggered callbacks, transaction modal, clipboard, wallet list, chart and Bubblemaps. Wallet key arrays live in JavaScript memory. |
| `api/create-payment.js:6–35` | Generates an Ed25519 keypair and a random UUID. Writes the public key, plaintext secret bytes and a false done flag. |
| `api/verify-payment.js:22–160` | Uses configured RPC at confirmed commitment, checks the deposit's current SOL balance, estimates fee, transfers SOL, swaps part of it and burns tokens before setting done. |
| `api/verify-access.js:1–9` | Checks a static authorization literal. No browser call to this route was found. |
| `api/dev-bypass.js:1–17` | Compares the submitted value to `BY_PASS`. The browser helper can simulate access (app.js:858–875). |
| `api/new-address.js:4–55` | Validates mint as PublicKey and queries SolanaTracker token metadata using `SOLANATRACKER_API_KEY`. No RPC or Redis. |
| `api/sol-balance.js:3–27` | Validates PublicKey and invokes `Connection.getBalance` through `SOLANA_RPC`. |
| `api/token-balance.js:14–37` | Uses `Connection.getParsedTokenAccountsByOwner` for owner and mint and sums UI amounts. |
| `api/token-supply.js:14–34` | Uses `Connection.getTokenSupply` and returns UI supply. |
| `api/send-tx.js:16–37` | Base64-decodes and relays a signed transaction via `Connection.sendRawTransaction` with confirmed preflight. No call from the archived browser application was found. |
| `api/ultra-order.js:9–69` and `api/ultra-execute.js:9–43` | Jupiter proxies with `JUPITER_ULTRA_API_KEY`. Order forwards mint/amount and optional routing parameters, and execute forwards serialized signed transaction and request ID. No RPC or Redis in these endpoints. |
| `assets/chart.gif` | 800×600, 75 GIF frames. No source reference found. |
| `assets/fav.png`, `assets/og.png`, `assets/twitter.png` | 600×600 favicon and 1200×628 Open Graph/Twitter previews, referenced at index.html:8, 19 and 28. |
| `assets/tokenimage.jpg` | 1200×1200 token-image fallback (index.html:105, app.js:557, 575). |

## Payment lifecycle and storage

1. On load the browser checks localStorage `accessToken` and `accessGrantedAt` (`app.js:123–189,876–892`). With no valid access it calls `createPayment` (`app.js:220–233`), which requests a new wallet and creates a local `solana:<address>?amount=0.05` QR. Top-up calls the same function (`app.js:727–737`). The displayed price is a fixed SOL amount and does not use Jupiter or USD conversion.
2. `api/create-payment.js:13–25` calls `Keypair.generate` and `crypto.randomUUID`. The two Redis-using handlers instantiate the Upstash SDK using `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. Creation runs one `SET payment:<UUID>` with a 1,800-second expiry. The browser receives only the UUID and public key. Its payment tokens are in JavaScript variables (`app.js:68–69`), so the archive has no token restoration after reload.
3. `verifyPaymentOnce` (`app.js:235–260`) sends the token on a click. `api/verify-payment.js:47–63` runs one Redis GET, rejects missing or done records and recovers the plaintext deposit key with `Keypair.fromSecretKey`. `Connection.getBalance` at confirmed commitment is compared with 0.05 SOL. There is no finalized incoming-signature check, per-transaction attribution, time-window check or atomic replay claim. Two checks can race before the done flag.
4. `api/verify-payment.js:65–151` calls `getLatestBlockhash` and `getFeeForMessage`, falls back to 5,000 lamports, and sends a `SystemProgram.transfer` of balance minus fee. The deposit is the signer and fee payer. Then it calls Jupiter's v1 quote/swap directly, deserializes/signs a versioned swap with the treasury key and sends raw bytes. `getAccountInfo` selects SPL versus Token-2022, then `getAssociatedTokenAddress`, `getTokenAccountBalance` and `createBurnInstruction` drive a treasury-signed burn. These Jupiter/burn steps are separate from incoming payment verification.
5. At `api/verify-payment.js:154–158` the handler writes the same Redis row with `done=true` and another 1,800-second expiry, and returns an access flag. The browser sets localStorage access keys and starts a client countdown (`app.js:710–759`). The countdown removes the two keys on expiry. Errors return a generic unpaid response (`verify-payment.js:160–163`); if the sweep succeeds before a later failure, neither a durable receipt nor a saved sweep signature is present. The archive has no permanent Redis records, Redis DELs, scans, separate expiration calls or other Redis access paths.

## RPC, SDK and deployment conclusion

The archived code names the RPC variable `SOLANA_RPC`. It constructs Web3.js `Connection` instances using confirmed commitment in the five RPC files identified above. The actual live RPC vendor is unspecified by the archived executable code. A sample provider URL in the README is not live configuration. The payment service also reads `MAIN_WALLET_ADDRESS`, `MAIN_WALLET_PRIVATE` and `SPL_MINT`. Browser bundling invokes Web3.js key import, public key derivation, versioned deserialization and signing (`app.js:283–353,372–388,821–850`). The API relay uses a signed-transaction payload. No archived process requires an external worker, activation record, scheduled recovery or heartbeat. README documents Vercel API routes, and the full file tree contains no additional deployment configuration.

## Mindling baseline and decision

At `e031ba4`, `src/server/payment/payments.cjs` called `requireWorker` through `quoteStatus` for quote creation, recovery of a payable quote and signing. `src/server/payment/financial-control.cjs:17–20` rejected a missing or stale `payment-worker-ready` Redis value with `PAYMENT_RECOVERY_UNAVAILABLE`. Only the external SSE worker in `tools/mindling-payment-worker.cjs` supplied it after a probe. Vercel's request handlers never started that process. The previous design used it to ensure unattended sweeping and verification, a guarantee the current requirements expressly replace with on-demand recovery. stak.fun has no corresponding gate. Mindling also uses an authentication challenge round trip, a journal head, immutable events and two separate work queues. These supplement a verified payment and are removable from new flows if interrupted payments retain one atomic signature claim, a receipt and the signed sweep attempt.

The smallest compatible course is to retain the existing audited Pump.fun/PumpSwap pricing, the installed Solana Kit/token SDK and the encrypted random deposit wallet. Each wallet retains one stable reusable key. Deterministic derivation would complicate key rotation and still require durable attribution, receipts and interrupted-sweep state. Sign payment requests with the existing P-256 identity, a fresh timestamp and a one-use Redis nonce so a server challenge request is unnecessary. Reserve one immutable, non-overlapping quote window per wallet, then verify the exact finalized transaction against the signed Solana Pay checkout or a bounded scan of the canonical token account for an ordinary transfer. Record the signature claim and receipt atomically. Attempt the treasury transfer within Check payment. Retain signed sweep bytes only while their outcome is unresolved. Subsequent explicit requests can recover the same bytes. Keep the legacy journal and work data readable only for old receipts and unknown sweeps. No archived trading code, access gate, plaintext keys, balance-only verification, Jupiter or burn is reused.
