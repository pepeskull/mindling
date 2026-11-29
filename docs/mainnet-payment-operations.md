# Mainnet payments

Mindling runs on browser-local Energy. Payment services are optional. A verified payment receipt is the only input from the payment service to Energy.

## Server configuration

| Variable | Purpose |
|---|---|
| `HELIUS_API_KEY` | Mainnet RPC for finalized transactions and account state, fee estimates, and transaction submission. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Durable encrypted deposit-wallet records, payment receipts, signature claims, and sweep recovery. |
| `MIND_TOKEN_MINT` | The exact Mainnet SPL or supported Token-2022 mint. |
| `WALLET_PRIVATE_KEY` | The treasury keypair. Its public address is derived server-side. The treasury pays applicable fees and associated-token-account rent. |
| `ENCRYPTION_KEY` | A 32-byte hexadecimal key or versioned keyring. Retain every version needed by existing wallets. |

Quote creation requires recoverable custody, reliable pricing and sufficient treasury sponsorship. The server locks the exact MIND amount for $1.99 for ten minutes. Use the QR for a sponsored Solana Pay request or send the exact amount to a new checkout's displayed deposit address. Solana Pay does not require a wallet connection in the Mindling application.

## Verification and recovery

**Check payment** verifies the finalized transfer and atomically stores its receipt and signature claim. The same request attempts the treasury transfer and waits for the submission result. If the attempt fails or times out, the **Check pending payment** control lets the owner recover the receipt and advance collection even after their Energy has regenerated. Pending collection depends on a subsequent request. The service performs no automatic refunds.

If an attempt's outcome remains ambiguous, keep the signed transaction and check its finalized status before taking further action. Keep unmatched, late, partial or excess transfers available for reconciliation under the original configuration. Check all old work before changing the mint or treasury. If an old payment worker is running, stop it before enabling the replacement routes to avoid concurrent ownership of existing sweep jobs. Preserve the existing Redis namespace, encrypted keys, receipts and legacy records. A pre-existing emergency pause still blocks new checkout and sponsorship.

Before accepting payments, verify acknowledged-write durability and restore in the configured Redis topology, verify the exact Mainnet mint and its active market, validate treasury funding and wallet support, and run a separately authorized end-to-end payment and interrupted-recovery test. [Technical verification and storage inventory](simple-payment-verification.md)
