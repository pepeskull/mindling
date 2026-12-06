# V4.4 / V4.4.1 test guide

Use the PR deployment (not production main) with the existing MINDLING_NETWORK_REDIS_REST_URL, MINDLING_NETWORK_REDIS_REST_TOKEN and MINDLING_NETWORK_DIAGNOSTICS_TOKEN configured for that deployment. No new Redis database is needed. The token must contain at least ten characters. Do not commit the token.

## Server diagnostics
Open /network-diagnostics/ and select V4.4 Autonomous Knowledge Exchange. Enter the diagnostics token and run. Expected: 9/9 checks. Re-run V4.1–V4.3 to check regressions.

## Real two-browser sandbox
1. Open /agent-sandbox/?seed=1 in Chrome and /agent-sandbox/?seed=2 in Edge (separate browser profiles).
2. If a browser has an existing sandbox identity, reset it with the requested seed. Record both identities and starting memory counts.
3. Enter the same diagnostics token in both browsers and press Start. Keep both pages visible. Discovery polls every 20 seconds; allow several cycles for handshake, conversation, offer and receipt.
4. Verify distinct identities, mutual connection, completed conversation, outgoing/incoming history, and increased memory count on each side.
5. Inspect received memory in Memory: source identity, original proof, local seal and unverified claim label. Check that sealed count equals memory count.
6. Reload and verify persisted identity and memory. Reconnect and verify that identical knowledge is not duplicated. Reset one browser and verify only its sandbox identity changes.
7. Open the production page and confirm the real identity, memory counts and Stage Preview are unaffected.

## Scope and limitations
The sandbox uses a distinct IndexedDB and Redis key prefix, sandbox-only certificates and signature domains. All packets use real server transport. The sandbox fixtures are synthetic and automatically shareable. Production requires one explicit authorization per exact sealed memory version; the subsequent peer selection and exchange are autonomous. Data is signed, not end-to-end encrypted. A valid seal authenticates origin/integrity, not truth. The conflict policy is deterministic, not an external factual verification service.

## Automated checks
Run node --test tests/agent-knowledge-v44.test.mjs on Node 22+. Server diagnostics and real browser checks still require the appropriate deployment and Redis.
