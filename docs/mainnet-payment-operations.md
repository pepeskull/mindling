# Mainnet deposit payments

Mindling uses browser-local Energy. An authenticated, verified payment receipt is the only input from payments to Energy.

## Server configuration

| Variable | Purpose |
|---|---|
| `HELIUS_API_KEY` | Mainnet account data, finalized transaction history, fee quotes and transaction submission. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Legacy custody, exclusive quote windows, unique signature claims and interrupted payment operations. |
| `MIND_TOKEN_MINT` | Exact Mainnet SPL or supported Token-2022 mint. Keep the original mint configuration for unresolved transfers. |
| `WALLET_PRIVATE_KEY` | Treasury signer and fee payer for necessary associated token account creation and treasury sweeps. |
| `ENCRYPTION_KEY` | Existing 32-byte hexadecimal key or versioned JSON keyring. A single value means `v1`. Retain all versions used by legacy deposit wallets. |

The approved public commitment to the permanent `v1` wallet derivation root belongs in `ROOT_COMMITMENT` in `src/server/payment/derivation.cjs`. It is intentionally unset in this local implementation. An absent or mismatched commitment blocks new deterministic wallet initialization and signed quote issuance. It does not unlock automatically by accepting the first key it sees. There is no seventh environment variable.

Before a production release, verify an independently restorable backup of the exact `v1` bytes and record the public commitment from a trusted operator environment. With the existing variable already provided securely, this command prints only the commitment:

```sh
node -e 'const {rootCommitment}=require("./src/server/payment/derivation.cjs"); const material=process.env.ENCRYPTION_KEY; const v1=material?.startsWith("{")?JSON.parse(material).v1:material; if(!/^[0-9a-f]{64}$/i.test(v1||""))throw Error("Invalid v1"); console.log(rootCommitment(Buffer.from(v1,"hex")));'
```

Lock that fingerprint into the release and verify it independently against the backed-up key. Retain `v1` as-is across routine encryption keyring rotation. If `v1` is missing or mismatched, recover it from backup, never repin a different root over existing derived wallets. A lost root jeopardizes all derived deposits. Do not replace the treasury key, mint, or existing encryption versions while legacy transactions are unresolved.

## Checkout and recovery

New quotes use the configured mint's USD price from GeckoTerminal's public Solana token-price endpoint. The endpoint supplies an exact decimal string without a price timestamp. Mindling rounds the $1.99 amount up in on-chain token units and locks it for ten minutes. A valid quote is reused without another price request. If GeckoTerminal is unavailable or rate-limits the request, checkout can recover a saved quote and reports the existing pricing error when a new quote is needed. [Public API documentation](https://api.geckoterminal.com/docs/v2/swagger.json)

The client builds a Solana Pay Transfer Request for the permanent deposit address, configured mint, exact amount and one quote reference. The sending wallet signs the incoming transfer and pays its network fee. The platform only pays for a missing token account or a treasury sweep. Checkout reuses a valid recipient account without a fee reservation or treasury balance requirement. If ATA creation is not yet finalized, the modal offers **Try again**. A payable QR is displayed once the account is validated.

After sending, use **Check payment** on the original Mindling. The dashboard retains pending payments across reloads and natural Energy regeneration. The server verifies finalized evidence, atomically records one receipt and attempts the sweep in the same request. A later check recovers the same receipt, checks the original sweep signature, and advances collection when safe. Unknown outcomes can require manual reconciliation of the signature. There are no automatic refunds.

Before accepting live MIND, confirm Helius historical coverage, real wallet QR compatibility, valid token program and price, required treasury SOL, the 100-attempt UTC-day limit for platform-funded ATA staging, Redis acknowledged-write durability and restore, and timeouts for the selected Vercel plan. Reconcile legacy signed and unresolved orders under their old configuration. Stop any old payment writer sharing the Redis namespace before cutover. Keep old encrypted records and signatures. The removed transaction-request route intentionally returns HTTP 410. Already issued signed transactions can still be verified by the owner’s check. Previously opened legacy orders may be recovered without a new payable QR. [Audit and local verification](payment-reset-audit.md)
