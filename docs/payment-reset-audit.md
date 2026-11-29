# Payment reset source audit and custody decision

This audit covers the supplied `bundler-main.zip` and Mindling `e44388a` on `feat/mindling-payment-v1`. I independently extracted the archive to a separate temporary directory and verified its integrity. Its SHA-256 is `0c03859c3a06858e8afd2c93890dc91a9021f1356ed94bf8f00a4eb75eb7bf68`. The three supplied copies in the workspace had the same hash. The archive was inspected statically and its app and endpoints were never run.

## Complete Bundler inventory

There are 21 files in the archive. I inspected 16 text sources and identified and decoded five image assets, including all 75 frames of the GIF. The images have no source code to inspect. The tree has no hidden entries, deployment manifests, lockfiles, generated bundles, or vendored dependencies.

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

| File | Role and source observations |
|---|---|
| `README.md` | Documents a Node/Vercel transaction relay, client-side trading keys, Jupiter bundling, and the access timer. The private-key and relay descriptions omit the separate server-side deposit flow. See lines 1–68 and 106–149. |
| `api/create-payment.js` | Lines 11–29 use Web3.js `Keypair.generate` and Node `randomUUID`, write the public key and raw private key to Redis, and return the public key and UUID. |
| `api/dev-bypass.js` | Lines 1–17 implement a POST bypass using the server's `BY_PASS` environment variable. |
| `api/new-address.js` | Lines 4–49 validate a mint with Web3.js `PublicKey` and proxy SolanaTracker token metadata using `SOLANATRACKER_API_KEY`. |
| `api/send-tx.js` | Lines 4–32 build a confirmed Web3.js `Connection` from `SOLANA_RPC`, decode a base64 transaction, and submit it with preflight. The current browser bundle action uses Jupiter Execute. |
| `api/sol-balance.js` | Lines 1–25 use a confirmed `Connection`, validate the owner as a `PublicKey`, and return lamports from `getBalance`. |
| `api/token-balance.js` | Lines 1–33 use a confirmed `Connection`, validate owner and mint as public keys, and call `getParsedTokenAccountsByOwner`. |
| `api/token-supply.js` | Lines 1–30 validate the mint, call `getTokenSupply` on a confirmed connection, and return supply and decimals. |
| `api/ultra-execute.js` | Lines 3–41 forward a signed swap transaction and request ID to Jupiter Ultra using `JUPITER_ULTRA_API_KEY`. |
| `api/ultra-order.js` | Lines 3–67 proxy Jupiter Ultra GET orders with the configured API key, including optional account and routing parameters. |
| `api/verify-access.js` | Lines 1–9 compare the authorization header to the literal success marker. The archive's browser checks its localStorage access marker directly. |
| `api/verify-payment.js` | Lines 22–62 configure the RPC and check the deposit's SOL balance. Lines 67–94 sweep SOL. Lines 99–151 submit a Jupiter swap and burn received SPL tokens. Lines 154–158 update Redis and return the access marker. |
| `app.js` | Lines 123–188 gate access and run the timer. Lines 220–260 request a deposit and check it. Lines 263–386 parse trading keys, look up balances and quotes, and locally sign swaps. Remaining sections handle mint metadata, the trade cards, chart, ordering, bundle execution, copy actions, top-ups, and developer bypass. |
| `assets/chart.gif` | Animated chart asset, 800×600, 75 frames. No current source reference was found. |
| `assets/fav.png` | 600×600 site icon, referenced in `index.html:8`. |
| `assets/og.png` | 1200×628 Open Graph image, referenced in `index.html:19`. |
| `assets/tokenimage.jpg` | 1200×1200 token placeholder, referenced in `index.html:105` and `app.js:556,576`. |
| `assets/twitter.png` | 1200×628 social image, referenced in `index.html:28`. |
| `index.html` | The access screen, bundle page, wallet list, trade execution and top-up modals, along with the CDN Web3.js, tweetnacl and QR libraries at lines 245–248. |
| `package.json` | Lines 1–16 declare ESM, Node 20 and Web3.js, SPL Token, Upstash, node-fetch, bs58 and tweetnacl. |
| `styles.css` | Styles the entry screen, bundle and wallet cards, trade controls, modal, animation and responsive layouts. No payment verification or storage logic. |

### stak.fun payment lifecycle

1. `app.js:174–188,876–892` inspects the browser's access marker on startup. If access is unavailable, `createPayment` calls `/api/create-payment`, keeps its UUID in page memory, and generates a local `solana:<pubkey>?amount=0.05` QR. The top-up button makes the same call. The address belongs to that payment UUID. [Earlier line-indexed trace of the identical archive](simple-payment-source-audit.md)
2. `api/create-payment.js:13–29` generates a new random wallet for each request. Its only Redis operation is `SET payment:<uuid>` with `EX 1800`. The value contains the plaintext secret-key byte array, public key, and `done:false`.
3. `app.js:235–260,710–760` submits the UUID on a deliberate check. `api/verify-payment.js:45–62` does `GET payment:<uuid>`, rejects absent or completed entries, reconstructs the wallet and checks `getBalance` at confirmed commitment against 0.05 SOL. The endpoint performs no inbound transaction lookup, source/owner binding, finality check, or atomic duplicate claim.
4. `api/verify-payment.js:67–94` estimates fees and sends the SOL balance less fees to the platform wallet in the same request, using the deposit key as authority and fee payer. Lines 99–151 then swap half the net SOL via Jupiter and burn the SPL balance from the platform ATA. If a stage throws, the response says `paid:false`, even if an earlier transfer completed. No recoverable signed attempt is recorded.
5. `api/verify-payment.js:154–158` marks the same key `done:true` with a second `SET … EX 1800`. There are no Redis deletes, permanent wallet records, or additional Redis usages anywhere in the archive. The access screen saves `accessToken` and `accessGrantedAt` in localStorage when verification returns success. The separate top-up path updates the browser timestamp. There is no archived worker, heartbeat, or server-side scheduler. The README names Vercel, and the static root plus `api/` layout is consistent with Vercel functions.
6. The archive reads `SOLANA_RPC` for its confirmed Web3.js connections in verification, SOL balance, token balance, token supply and raw transaction relay. Its code does not identify the live RPC vendor as Helius. The verification endpoint also reads the platform wallet address, private key and burn mint from server environment variables. The browser separately uses Web3.js, tweetnacl and Jupiter for user-held trading wallets. The reset should take the deposit QR, explicit check and in-request sweep from this design and keep custody, finalized transfer verification, and durable duplicate prevention in Mindling.

## Confirmed cause of the existing checkout error

`open` invokes `reserveSponsor(tally, await chain.sponsorEstimate(), now())` before returning either a new or existing payable quote. The estimate reserves space for a sponsored incoming transaction and assumes rent. `reserveSponsor` throws HTTP 503 `SPONSOR_BUDGET_UNAVAILABLE` if today's total plus estimated fee/rent exceeds 250,000,000 lamports, or the treasury balance is below the 10,000,000 lamport reserve plus current and prior-day reservations and the estimate. The handler forwards the code and the browser maps it to “Sponsored fees are temporarily unavailable. No payment transaction was issued.” The platform balance and ledger data for the production incident are unavailable in this review. A synthetic Node reproduction confirmed that both an exhausted tally with a funded treasury and low treasury reserve reach the identical 503. [Quote gate](https://github.com/pepeskull/mindling/blob/e44388a/src/server/payment/payments.cjs#L102-L120) · [Guard](https://github.com/pepeskull/mindling/blob/e44388a/src/server/payment/financial-control.cjs#L15-L25) · [HTTP response](https://github.com/pepeskull/mindling/blob/e44388a/src/server/payment/runtime.cjs#L78-L86) · [Error copy](https://github.com/pepeskull/mindling/blob/e44388a/src/payment/payment-client.js#L36)

The current source consists of 12 dedicated payment files and 1,422 physical lines, including the two handlers. Existing encrypted wallets live under `deposit:<owner>`, with some older payment rows carrying the sealed key. Current new quotes write a payment row and owner/global checkout counters. The separate wallet API serves a Solana Pay Transaction Request and writes a sponsorship tally on signing. The current market source already reads canonical Pump.fun or PumpSwap and the Pyth SOL/USD feed, with a stored price anchor. Current receipt and sweep persistence are independent of IndexedDB Energy. Its detailed key inventory and mock measurements establish a baseline for the replacement. [Source and measurements](simple-payment-verification.md) · [Legacy key recovery](https://github.com/pepeskull/mindling/blob/e44388a/src/server/payment/payments.cjs#L52-L95) · [Wallet signing](https://github.com/pepeskull/mindling/blob/e44388a/src/server/payment/payments.cjs#L140-L167) · [Price anchor](https://github.com/pepeskull/mindling/blob/e44388a/src/server/payment/market-price.cjs#L55-L79)

## Required decision before generating permanent wallets

`ENCRYPTION_KEY` currently accepts a single value or a versioned keyring. Encrypted legacy rows carry the key version and authentication tag, which allow the server to reject bad key material. With deterministic wallets, deriving from the live encryption version would change deposit addresses on rotation. Merely hardcoding the version label `v1` would still permit someone to replace its bytes under the same label. IndexedDB's cached address can detect that mismatch on one existing installation. If local metadata is missing or the identity is imported, the server cannot distinguish a first derivation from an accidental replacement without an independent root commitment. A synthetic HKDF-SHA256 and Ed25519 check reproduced both stable output for identical inputs and a different public key after replacing the root. [Existing keyring and authenticated encryption](https://github.com/pepeskull/mindling/blob/e44388a/src/server/payment/payments.cjs#L21-L44) · [IndexedDB wallet cache](https://github.com/pepeskull/mindling/blob/e44388a/src/payment/payment-client.js#L139-L155)

The proposed custody decision is to designate **an immutable `ENCRYPTION_KEY.v1` as the derivation root**, use HKDF-SHA256 with a Mainnet- and version-specific domain disjoint from AES encryption and quote signing, and feed the 32-byte output to Ed25519. A separate, deployment-pinned public commitment to the wallet derivation root would let the application fail closed when that version is missing or its bytes have changed. A commitment identifies the configured high-entropy key and cannot reconstruct it. It may be carried as nonsecret release configuration, outside the six environment variables and outside Redis. Root provisioning, backup and recovery would need to be verified before any wallet is published. Other keyring entries may be added for routine encryption rotation while the derivation root remains available. The original encryption versions still need to be retained for legacy wallets. Losing the derivation root would jeopardize every derived wallet, so this custody policy must be accepted before implementation. No production key, root commitment or payment data was accessed or generated during this audit.

## Implemented replacement

The permanent-root design was approved before implementation. `derivation.cjs` is the only new dedicated payment source file. It verifies the public commitment, derives an Ed25519 seed with HKDF-SHA256 over a versioned Mainnet domain and the authenticated P-256 owner fingerprint, and derives a separate quote integrity key. The server can reconstruct and sweep the same wallet without storing a wallet address or private key in Redis. IndexedDB stores the public address and derivation kind. An initialized browser reload has zero payment requests. An uninitialized wallet makes one read-only MGET to find a legacy owner and pending quote. It creates zero wallet or authentication records. Existing encrypted wallet rows and sealed historical quote keys take precedence and remain intact. A mismatch with an already cached address stops quote creation. [Derivation](../src/server/payment/derivation.cjs#L8-L48) · [Wallet resolution](../src/server/payment/payments.cjs#L40-L92) · [Browser cache](../src/payment/payment-client.js#L143-L164)

`financial-control.cjs` and the `/api/mindling/pay` handler were deleted. The latter returns HTTP 410 at Vercel. The reset removes issuance of sponsored incoming transactions, the sponsorship budget/treasury reserve checks, the legacy pause dependency, recipient signing rate records for sponsored transactions, global and per-owner issuance counters, and the price-anchor write and historical deviation guard. No legacy financial keys were deleted. Old signed transactions already issued to a wallet can still be verified from the original saved message and finalized token deltas. Existing legacy receipt and sweep recovery remain safe to re-open. [Removed route handling](../vercel.json) · [Legacy signed payment verification](../src/server/payment/solana.cjs#L117-L135) · [Legacy receipt and sweep recovery](../src/server/payment/payments.cjs#L211-L269)

Pricing reads finalized canonical Pump.fun reserve data before graduation and the canonical PumpSwap MIND/wrapped-SOL pool afterwards through Helius Mainnet. The public Pyth Hermes feed supplies SOL/USD. The quote uses the exact configured mint, validated decimals, price inputs younger than 90 seconds, and executable liquidity tested at the $1.99 purchase size. The integer number of MIND base units is rounded up and locked for ten minutes. A quote row binds owner, mint, amount, reference, finalized starting slot and time window. Its HMAC binds the reconstructed deposit address as well. It carries no new per-wallet address record. The old Pump account decoder and SDK remain because they validate canonical market accounts and actual reserves. [Market accounts](../src/server/payment/pump-market.cjs#L103-L140) · [Freshness, liquidity and amount](../src/server/payment/market-price.cjs#L13-L70)

**TOP UP** verifies or creates the deposit ATA using the configured mint's SPL program. The idempotent creation instruction is signed and paid by treasury, with the actual fee and needed rent checked against SOL. A temporary attempt record stores one signed wire transaction through uncertain outcomes. A finalized usable account clears that record. The pay QR is local and includes `amount`, `spl-token` and `reference`. It is a standard transfer request. The external wallet signs and pays for this inbound transfer. After a lost or pending ATA response the modal offers user-initiated **Try again**. No QR or new payment window is issued until the recipient ATA is usable. [ATA creation and validation](../src/server/payment/solana.cjs#L89-L103) · [Local Transfer Request](../src/payment/top-up.js#L20-L24)

**Check payment** requires exact finalized transaction evidence and an exact net token increase at the correct account. Referenced transfers must match their quote reference. Ordinary transfers must uniquely match the exclusive quote window and starting slot. Redis atomically binds one receipt to one signature. The in-request sweep only transfers the verified amount. The deposit signs as authority and the treasury pays the actual fee and rent for a missing treasury ATA. The deposit ATA stays open for future payments. A disconnected client or failed sweep preserves the receipt and the exact signed attempt. Unknown outcomes do not authorize replacement signatures. Known finalized failures can be retried on later checks. IndexedDB applies the receipt once, restores the current stage's normal Energy, and preserves bonus Energy. [Transfer validation and construction](../src/server/payment/solana.cjs#L144-L239) · [Atomic claims and sweep reconciliation](../src/server/payment/payments.cjs#L237-L336) · [Local Energy application](../src/payment/payment-client.js#L74-L89)

### Remaining Redis records

Records keep the existing `mindling:{energy-v1-mainnet}:` prefix. The Lua CAS and durable signature claim remain necessary because multiple requests can run concurrently and Solana does not track which Mindling receipt consumed a transaction.

| Key | Purpose | Lifetime |
|---|---|---|
| `checkout:<owner>` | One current quote pointer and exclusive time window. An optional legacy quote pointer preserves access to a historical sealed deposit key. | Durable, overwritten on a new quote. |
| `payment:<id>` | Signed stored quote and owner binding, then a receipt and any unresolved sweep. Existing formats are read for compatibility. | Durable. The ten-minute quote window is a field. |
| `signature:<tx>` | Unique transaction claim and receipt hash. | Durable. |
| `ata-create:<hash>` | Signed, unresolved ATA creation, attempt count and capped broadcast count. | Retained through unknown outcomes, removed with compare-and-delete only after verifying the ATA. |
| `proof:<fingerprint>:<nonce>` | One-use authentication for explicit quote/check requests. | Remaining signed validity window, up to 150 seconds with allowed skew. |
| `rate:authenticated:<ip-hash>:<window>` | Bounded authenticated quote/check calls. | Two-minute TTL. |
| `rate:payment-ata-create:<window>` | Limits new rent-bearing account creation staging to 100 attempts in a UTC-day window. | 48-hour TTL. |
| `deposit:<owner>`, `financial-event:credit:<id>`, `sweep-work:<id>` | Read-only compatibility for old encrypted keys, old receipt hashes, and interrupted legacy sweep attempts. | Original retention, no new writes. |

### Measured simplification

Counts include MGET/MSET as single Redis commands and count both the Lua wrapper and commands inside it. The comparison uses the checked-in `e44388a` fixture and the replacement fixture, both against the real payment HTTP handlers and Redis adapter with mocked storage, chain, and prices. The separate missing-ATA row includes signed preparation, immediate mocked finalization, and cleanup. Dedicated source counts include blanks and comments and exclude tests, docs, and shared app files.

| Metric | Before `e44388a` | Replacement |
|---|---:|---:|
| Payment source files | 12 | 11 |
| Payment source lines | 1,422 | 1,451 |
| Payment API routes | 2 | 1 |
| Redis commands for new wallet initialization | 9 | 1 |
| Redis wallet records per new wallet | 1 | 0 |
| Redis commands opening TOP UP with existing ATA | 14 | 10 |
| Redis commands opening TOP UP and creating an ATA | No separate operation | 25 |
| Redis commands checking unpaid payment | 7 | 4 |
| Redis commands on successful check with initial sweep | 15 | 12 |
| Redis commands including old Solana Pay signing, successful check and initial sweep | 29 | 12 |
| Redis commands during ordinary use | 0 | 0 |
| External workers | 0 | 0 |
| Sponsorship reservations | Required for signing and sweeping | 0 |

Source lines grew by 29 to implement version-pinned derivation, actual token account creation, and its interruption guard. The replacement separates the real ATA cost from routine checkout, removes the incoming signing API entirely, and uses fewer Redis operations for routine payment. For the comparable existing-ATA checkout row, Redis REST requests fell from 6 to 5. Successful check plus sweep fell from 8 to 6, without the old 7 additional Redis REST requests for Solana Pay signing. JSON bytes were 3,596 → 2,482 for checkout and 10,537 → 8,014 for successful check plus sweep. Results are local adapter measurements and do not establish vendor billing.

### Verification and production boundaries

74 focused Node tests passed. Desktop and mobile mocked Chromium fixtures passed, including the actual Transfer Request QR content, no QR before the mock ATA finalized, no countdown polling, an interrupted response, receipt replay, reload and natural Energy regeneration. The ten-minute ordinary-use mock tripwire measured zero Redis commands for ordinary usage including learning and research. Syntax and diff checks passed. [Desktop screenshot](/workspace/mindling-payment-reset-artifacts/desktop.png) · [Mobile screenshot](/workspace/mindling-payment-reset-artifacts/mobile.png)

The public production root commitment is still unset. Preparing the actual release requires pinning that commitment, custody backup verification, configuration and live Mainnet testing with separate authorization. Real wallet support, price source availability, Redis durability and restore, and Vercel cold-start or execution timeouts remain unverified. The code keeps the earlier bounded finalized history scan and rejects ambiguous, out-of-window and unmatched transfers. A late transfer or ambiguous signature can require manual reconciliation. A new recipient account may need a second user-initiated check after finality. No worker or unattended recovery is supplied. [Production configuration and recovery](mainnet-payment-operations.md)
