# V4.4.7.1 — Connection & Discovery Fix

The V4.4.7 four-browser test recorded 562 Redis REST calls, including 481 pair-signaling calls, and incomplete connectivity. This patch targets the observed failure modes; it does not claim that a real-browser fix is proven yet.

- Independent sandbox databases use independent lifecycle locks. Same-instance mutations/signing still share a lock. Production retains its original lock.
- Intelligent mode uses a signed per-recipient/per-membership signaling mailbox. Only the deterministic offerer starts a child. Offer and answer writes are authenticated and targeted; the recipient starts its child upon the signed offer. One discovery cycle retrieves all queued packets atomically, removing them from Redis. No per-pair Redis read-offer/read-answer polling. Legacy test modes keep their previous protocol.
- A mailbox is bounded to 32 packets and 120-second Redis key TTL; proofs still have their original 120-second validity. A lost drain response or unavailable endpoint can require a new attempt. Retry cooldown grows from 30 seconds to five minutes. Healthy links are preserved.
- Redis auto-pauses only after at least 45 seconds of bootstrap, at least two scans, the current available peer target is reached and no negotiation is pending; normal quiet or 90-second bootstrap policy still applies. Unresolved visible peers enter Recovering; discovery scans while negotiating approximately every 10 seconds, with longer cooldown scans when applicable. When isolated, backoff remains bounded. A fresh group can still wait for the next reserve rendezvous. No guarantee of zero Redis during setup, recovery or reserve scans.
- Network shows available peer target, pending attempts and connection recovery details. Performance identifies Redis mailbox setup versus P2P introductions. No production transport changes.

## Retest
1. Keep the four existing sandbox instances (no identity reset), use a fresh shared room e.g. v4471-test, hard-refresh each tab and connect.
2. On Network wait for 3 authenticated connections, target 3, 0 pending, Auto-paused on all four. Copy Performance reports and any Connection recovery errors. Do not manually pause.
3. When all four show Auto-paused, reset Performance counters and record the Upstash baseline. Add one fresh fact in Test Settings; check accepted transfers and unchanged Redis for about four minutes (before reserve checks). Compare startup cost separately with the previous test.
4. Browser and cross-network ICE tests are still required; automated tests substitute the RTC channel for the six-link negotiation test while exercising actual signed packets and a real isolated Redis server.
