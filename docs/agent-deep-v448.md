# V4.4.8 — Deep Collaborative Intelligence + anchor-first expansion

## Local investigation engine
- Intelligent sandbox mode reasons from shared evidence, not just the original curated concept pairs. Lexical overlap, same-concept evidence, polarity differences and the existing curated hints rank candidates. This is a bounded deterministic local reasoning engine, **not an LLM or general semantic inference**.
- Six individually hybrid-signed turns: question, analysis, hypothesis, challenge, review, acknowledgement. Reviews are explicitly unverified hypotheses or possible conflicts. No test outcome is fabricated; no reviewed claim is automatically promoted to canonical knowledge.
- Stable thread/turn IDs, durable progress before send, retry on interrupted delivery and resume across reconnects. A reviewed pair can reopen when a genuinely new shared third claim appears, based on the completion snapshot. Maximum 64 threads per relationship, 1000 inventory IDs and 4096 bytes per dialogue payload; new investigations paced, no artificial chatter when evidence is exhausted. An incomplete investigation can archive after 24 hours.
- Deferred, conflicting signed offers may be retained as review-only evidence, separate from the memory ledger. Verified against the original signed offer; available only with its original sender. Maximum 64 review records per sandbox. Production storage/sharing policy unchanged.
- Test Settings has Introduce contrast fixture, deliberately synthetic opposite claims for known fixture facts; no claim of factual truth. Collaboration shows review-only evidence and investigation states.

## Expansion
- Signed presence hints include current authenticated degree, available slots, selected anchor membership. Hints coordinate routing, never replace signature verification. Cold-start behavior remains the proven mailbox bootstrap. A newcomer to an established network selects one anchor, preferring higher degree and available slots. Remaining links wait briefly for introductions. During mesh-only settling Redis polls are deferred; reserve and bounded fallback remain. No automatic guarantee of one bridge under every race or network failure.
- Existing direct connections, hybrid verification, replay protections, receiver binding, canonical seal verification and Redis mailbox fallback are retained. The ideal five-agent case uses one Redis mailbox pair and three P2P-introduced pairs, rather than four Redis mailbox pairs. Redis discovery/initial bridge/recovery still cost commands; established application traffic stays local. Directory TTL remains five minutes; a newcomer can wait for reserve rendezvous. No TURN relay.
- Old V4.4.5 / two-peer / Redis test modes remain. V4.4.7.1 full cold bootstrap tested separately.

## Browser test
1. Keep the existing sandbox instances/identities; use a fresh shared room v448-test. Connect four. Wait for 3 authenticated connections, 0 pending, Auto-paused.
2. Reset Performance counters before the next reserve; record Upstash. In Test Settings on one agent introduce new evidence or a contrast fixture. Inspect Collaboration: Investigation State, Review-only Evidence, Reviews & Hypotheses. Copy Performance. Confirm no new canonical memory for deferred contrast in receivers, no Redis calls for dialogue, and no manual discovery pause.
3. Add a fifth fresh instance in the same room. Leave the other four alone. Observe anchor, P2P settling, then 4 authenticated links each. Record the fifth agent's Expansion paths (ideal 1 mailbox / 3 P2P introduction) and all Performance reports plus Upstash before/after. Reserve may take several minutes; fallback is allowed and must be measured, not hidden.
4. Disconnect/reconnect one agent and verify existing investigations can resume, no duplicate completed hypothesis and no broken seals.
Automated tests use real hybrid signatures and Redis, simulated RTC channels; real browser and cross-network behavior still require verification.
