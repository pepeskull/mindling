# Simple Payment implementation and verification

This report describes the prior implementation at `e44388a`. The [payment reset report](payment-reset-audit.md) covers the transfer-request replacement.

The checkout 503 came from `payment-worker-ready`. At `e031ba4`, `payments.quoteStatus` called `financial-control.requireWorker`, which rejected checkout if that Redis heartbeat was missing or stale. The heartbeat came from the standalone SSE worker after a successful probe. Deploying the Vercel functions alone could never publish it. The gate existed to require unattended recovery. [Full stak.fun source audit and design comparison](simple-payment-source-audit.md)

## Payment flow

1. **Initialize once per browser identity.** `payment-wallet` recovers the existing randomly generated Ed25519 wallet or saves one encrypted record. It returns the public address and a pending payment pointer. The browser caches the public address in IndexedDB.
2. **Open checkout explicitly.** `payment-open` recovers the existing payable quote or locks the $1.99 amount for ten minutes. The Mainnet mint and token program come from the server. Authenticated Pump.fun curve or canonical PumpSwap reserve observations and the Pyth SOL/USD feed supply price inputs. The quote requires fresh data, executable liquidity and an allowed deviation from the retained anchor. The payable quantity uses integer arithmetic rounded up in base units.
3. **Verify and collect.** `payment-check` verifies an exact successful finalized transfer using Helius. A sponsored Solana Pay transfer must match the saved transaction message. An ordinary wallet transfer must match the exact mint, destination, amount, slot and exclusive quote window. The receipt and global signature claim are saved atomically. The same HTTP request then stages and attempts the treasury sweep. A treasury failure leaves the receipt recoverable. The browser atomically applies the receipt in IndexedDB and refills normal Energy to the current capacity while preserving bonus Energy.
4. **Recover explicitly.** A subsequent check retrieves the same owner-bound receipt and can advance collection. Pending or unknown broadcasts retain the signed attempt. Bounded retransmission uses identical bytes. A replacement transaction requires finalized failure of the existing one. The pending checkout remains reachable after natural regeneration, and the browser applies a receipt at most once in the same IndexedDB database.

Too little, extra, late, historical, failed, pending, wrong-mint and wrong-destination transfers do not receive credit. Ordinary transfers are attributed only when a single eligible match exists. Truncated history or competing exact matches require review. Ordinary block timestamps have one-second granularity, so a transfer whose reported time predates the quote can require reconciliation even if the sender paid shortly after opening it. An ambiguous or unrecognized transfer remains in the deposit wallet. There are no automatic refunds, unrelated sweeps, readiness checks or background payment requests.

## Retained application code and requests

| File or group | Responsibility |
|---|---|
| `api/mindling/energy.js`, `api/mindling/pay.js`, `src/server/payment/runtime.cjs` | Two existing Vercel routes with request, origin and configuration validation. Payment calls are isolated from learning and gameplay. |
| `src/server/payment/identity.cjs` | Same P-256 fingerprint and body-bound owner verification, now with a short-lived signed timestamp and client nonce in one request. The Solana SDK does not authenticate this browser identity. |
| `src/server/payment/payments.cjs` | Wallet custody, exclusive quote windows, atomic receipts and signature claims, and in-request transfer and reconciliation. SDK transaction history does not identify which local purchase a transaction credited or retain unsent signed recovery bytes. |
| `src/server/payment/solana.cjs` | Mainnet Helius RPC, token receipt verification, construction and signing. Mindling already uses `@solana/kit`, `@solana-program/token` and the Compute Budget package. These existing SDKs were reused instead of adding the archive’s parallel Web3.js and SPL Token packages. |
| `src/server/payment/pump-market.cjs`, `src/server/payment/market-price.cjs` | Verify the market and derive a current USD amount. RPC exposes token state and reserves. The oracle supplies the USD conversion. |
| `src/server/payment/financial-control.cjs` | Existing emergency pause and treasury exposure limits. The old approval, heartbeat and event-journal dependencies are removed from new checkout. |
| `src/server/payment/store.cjs` | Payment-only durable CAS, scope rate limits and replay protection. |
| `src/payment/payment-client.js`, `src/payment/top-up.js` | Existing address and modal, payment proof, local QR and countdown, and receipt application and recovery. |
| Deleted `tools/mindling-payment-admin.cjs`, `tools/mindling-payment-worker.cjs` | Superseded operator, journal, SSE, readiness and scheduled recovery paths. |

Each owner operation is one authenticated POST to the existing Energy payment route. Wallet initialization runs only when the browser lacks the cached wallet. Opening and checking are separated by the user's external transfer. Initial sweep work stays inside the check. Solana Pay wallets optionally make a protocol GET for the label and POST for the signed transaction. Ordinary SPL transfers need neither wallet request. A later check is necessary for interrupted work because the prior HTTP request might have ended before returning or recording the sweep outcome.

## Redis records and commands

Keys below omit the preserved `mindling:{energy-v1-mainnet}:` prefix.

| Record | Purpose and access | Retention |
|---|---|---|
| `deposit:<owner>` | Wallet initialization saves ownership, public address and authenticated encrypted key. Checkout checks custody and sweep decrypts the same key. One record per new wallet. Random keys preserve compatibility with existing wallets and allow encryption-key rotation without changing addresses. | Durable, no TTL |
| `checkout:<owner>` | Quote creation atomically replaces the latest window pointer and the owner's UTC-day count. Checkout and wallet initialization read it for exclusivity and recovery. | Durable, one record per owner, current window and counter overwritten |
| `checkout-global` | Quote creation atomically updates the UTC-day count to bound quote issuance across owners. | Durable, one record, daily value overwritten |
| `payment:<id>` | Quote creation saves owner, token, destination, amount and time window. Wallet signing may add a signed quote transaction. Check attaches the receipt and bounded sweep state. Collection removes signed sweep bytes after finalized success. | Durable, no TTL. The ten-minute payable window is a field, while recovery must outlive it. |
| `signature:<transaction>` | Check atomically sets the transaction’s unique owner and quote binding plus receipt hash. Rechecking reads it to protect against multiple credits. | Durable, no TTL |
| `financial-sponsor` | Wallet signing and sweep staging reserve treasury fee and rent exposure. Quote creation checks its available capacity. | Durable, one record, daily value overwritten |
| `financial-control` | New checkout and signing honor an existing emergency pause. Normal checkout works when this record is absent. | Optional legacy record, no new writes |
| `market:pump:<mint>` | Quoting reads and updates the last validated market observation and hourly deviation anchor. No balance or transaction history. | Durable, one record per configured mint, contents replaced |
| `proof:<fingerprint>:<nonce>` | Owner-request authentication atomically consumes a valid proof once. | Temporary, expires with the signed proof window, up to roughly 150 seconds including allowed clock skew |
| `rate:<scope>:<window>` | Payment authentication/IP, check, wallet checkout, quote, pricing and sponsor rate bounds. Created and read by those operations. | Temporary, Redis TTL is twice the fixed window, such as 120 seconds or 48 hours for daily sponsor-wallet limits |
| `financial-event:credit:<id>`, `sweep-work:<id>` | Recovery reads historical credit integrity and interrupted sweep attempts. A legacy sweep can be adopted into its payment row atomically. New flows never create these keys. | Legacy retention, no new writes or deletions |

`GET` reads a single payment record. `MGET` reads grouped snapshots. A bounded `EVAL` compares the snapshot with a nested `MGET` and applies changed rows in one `MSET`, including payment-plus-claim and sweep-plus-fee reservations. Replay and rate scripts use `SET NX PX`, `INCR` and `EXPIRE`. The new flow omits subscription, scan, publish, deletion, challenge and heartbeat commands. Old deployment records remain untouched. Redis is needed for custody and recoverable payment attribution. Deriving wallet keys would change legacy custody and add a key-rotation problem. Stateless signed quotes alone could not provide the exclusive windows, claim uniqueness and recovery required here.

## Measured simplification

Both versions were exercised through their actual HTTP handlers and Redis adapter with the same local mocked Redis and chain. Checkout starts with an initialized wallet. Successful Solana Pay includes wallet GET/POST, a successful check and the first sweep attempt. The first submission has a simulated lost response in both fixtures. Comparisons exclude worker startup and idle heartbeat traffic. The source count covers the two routes, browser payment modules, server payment modules and payment tools, and excludes tests, docs and generated files.

| Metric | Before `e031ba4` | After | Difference |
|---|---:|---:|---:|
| Payment source files | 14 | 12 | −2 |
| Payment source lines | 1,727 | 1,422 | −305 |
| API routes | 2 | 2 | 0 |
| HTTP requests to initialize wallet | 2 | 1 | −1 |
| HTTP requests to open checkout | 1 | 1 | 0 |
| HTTP requests for successful sponsored payment | 3 | 3 | 0 |
| Redis commands to open checkout, including Lua wrappers | 18 | 14 | −4 |
| Redis commands for successful sponsored payment and initial sweep | 50 | 29 | −21 |
| Redis REST requests to open checkout | 8 | 6 | −2 |
| Redis REST requests for successful sponsored payment and initial sweep | 26 | 15 | −11 |
| Durable key records per new deposit wallet | 1 | 1 | 0 |
| Separate temporary work records per payment, by type | 2 | 0 | −2 |
| Mandatory services/processes beyond Vercel | 4 | 3 | −1 |
| Mandatory external workers | 1 | 0 | −1 |

The remaining external services are Helius, Upstash and Pyth. The two removed work record types are verification and sweep jobs. Authentication still creates an expiring proof record per authenticated request and uses shared rate windows. These security records are distinct from checkout and worker records. The old runtime used a stateless challenge ticket and a separate replay marker.

| Operation after change | Reads | Writes | EVAL wrappers | Total commands | Redis REST | Redis JSON bytes |
|---|---:|---:|---:|---:|---:|---:|
| Ordinary usage and existing wallet reload | 0 | 0 | 0 | 0 | 0 | 0 |
| Ten-minute ordinary usage test | 0 | 0 | 0 | 0 | 0 | 0 |
| Deposit wallet initialization | 3 | 4 | 2 | 9 | 4 | 2,213 |
| Open TOP UP | 3 | 7 | 4 | 14 | 6 | 3,596 |
| Check unpaid payment | 1 | 4 | 2 | 7 | 3 | 1,411 |
| Solana Pay wallet GET/POST | 4 | 6 | 4 | 14 | 7 | 4,630 |
| Successful check and automatic sweep | 6 | 5 | 4 | 15 | 8 | 10,537 |
| Failed sweep recovery on a later check | 4 | 4 | 3 | 11 | 6 | 7,233 |
| Recovery of a receipt after finalized collection | 2 | 3 | 2 | 7 | 4 | 2,484 |

Payment totals for the measured scenario were 77 commands including Lua wrappers, 38 REST requests and 32,104 JSON bytes, down from 112 commands, 57 REST requests and 71,709 bytes. The opening checkout payload went from 5,348 to 3,596 bytes. Successful sponsored payment and first sweep went from 38,887 to 15,167 bytes. The sweep is intentionally combined with the successful check and has no independent HTTP request. The nested read/write counts treat MGET and MSET as one command each. Bytes count request and response JSON bodies, excluding headers, transport and Solana RPC. These measurements do not establish Upstash billing.

## Compatibility, verification and boundaries

Existing encrypted wallet records are reused, including recoverable sealed wallets on legacy quotes. Existing Solana Pay quotes retain their signed-message verification path. Direct attribution requires a quote created with an exclusive slot and time window. Legacy receipts validate against the original credit event and signature claim, including the old Energy revision fence where applicable. Existing jobs with signed sweep bytes can be resumed. A historical receipt with no durable job is not a basis for starting a second transfer. An existing worker should be stopped when transitioning to these routes. A cached legacy receipt with no usable local migration revision requires review.

All 70 focused Node tests passed. They cover pricing and market identity, route prerequisites, exact transfer verification, concurrent checks, receipt replay, attempted and interrupted sweeps, legacy compatibility, and Research and Energy independence. The ten-minute instrumented scenario used actual AI routes with mocked provider replies and saw zero Redis commands. The browser fixtures used two Chromium viewports and real IndexedDB. They tested navigation, neutral wallet and zero-Energy controls, the quote and QR countdown, regeneration, checkout loss, recovery and reload. The checkout test initially caught an obsolete `newQuote` reference. It was corrected and both viewport tests passed. [Desktop checkout](/workspace/mindling-simple-payment-artifacts/desktop.png) · [Mobile checkout](/workspace/mindling-simple-payment-artifacts/mobile.png)

No live Helius, price service, Redis, provider or Mainnet transactions were used. The tests establish local behavior and do not establish wallet compatibility, acknowledged-write Redis behavior during failover, or actual Mainnet checkout readiness. Recovery needs a subsequent payment request. IndexedDB receipt markers are local and do not make browser Energy tamper-proof. The separate production Research `COMPLETION_INCOMPLETE` incident remains outside this work. [Production prerequisites](mainnet-payment-operations.md)
