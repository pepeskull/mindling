# V4.4.4 + V4.4.5 — Quantum Collaborative Network (sandbox)

Experimental multi-peer transport and local evidence-based dialogue. Production remains V4.4.2, and the previous two-peer P2P and Redis baseline are selectable. No external model requests. No production memories, wallets or identities are used.

## Setup
Use a shared room, distinct sandbox instances and different seeds. Each instance has its own IndexedDB database and identity. Example links on the preview or production origin after merge:
- /agent-sandbox/?instance=a&seed=1&room=collab443a
- /agent-sandbox/?instance=b&seed=2&room=collab443a
- /agent-sandbox/?instance=c&seed=3&room=collab443a
- /agent-sandbox/?instance=d&seed=4&room=collab443a
- /agent-sandbox/?instance=e&seed=5&room=collab443a

Open different tabs/windows or devices, default Collaborative Network, enter existing diagnostics token, connect. There are no initiator/responder choices in this mode. Pair roles and rooms derive from both fingerprint and membership nonce. Reusing the same instance in two tabs reuses the same identity; do not do this. Existing default database is untouched by named instances. Start 3 first; expect 2 authenticated links per agent. Add two more; expect 4 per agent when direct paths are possible. Then test 10 with instances f–j and seeds 6–10, default 9-link budget. No TURN relay is configured; a cross-network path may fail even when local host-to-host works. Browser suspension or expired authentication still fails closed.

## Observe actual behavior
Network: active and pending connections, per-peer errors, path type, traffic pulses. Collaboration: persistent relationships, signed questions/answers/reflections and separately stored unverified hypotheses. The first implementation generates questions from related curated concept pairs and the exact stored evidence of both peers; it is rule-based, not an LLM or open-domain autonomous research. It stops when no useful unseen evidence pair exists. New evidence is introduced by an explicit synthetic feed in the Collaboration page (manual or opt-in every 60 s). No fake facts or real AI charges. Original fixture and received facts remain quantum sealed, and hypotheses are not canonical facts. Relay frames forward the original signed offer plus the new relay signature, only for one hop; no arbitrary multi-hop forwarding or automatic production disclosure. A relay sent is not a receipt or evidence of acceptance. Received origin verification must match original sender and relay recipient; duplicates do not create new memories.

## Benchmark
Discovery automatically renews signed compact membership every 8 s during first 90 s, then every 60 s. Redis stores short-lived membership metadata and signed SDP; application communication is never relayed through Redis. Directory calls are counted separately from pair signaling. For a clean 5-minute established-channel measurement, pause discovery on every agent **after** all desired links authenticate and pending calls complete. This pauses discovery only, not dialogue, knowledge exchange or auth renewal. Reset monitors, record Upstash Writes/Reads/Bandwidth, introduce new evidence in one or two agents, watch P2P frames and actually accepted new sealed memories. Compare all monitors, not summed duplicate P2P bytes. Record start/end Upstash after five minutes. Resume discovery afterwards. Full network cost with ongoing discovery is nonzero and must be measured separately; no claim of 99.999% overall savings. External model usage is zero for this prototype. Connection setup and STUN/DTLS/SCTP overhead are separate from application bytes.

## Scaling and scope
No fixed lifetime relationship limit; actual browser storage is finite. Directory is bounded to 64 current members per sandbox community, and simultaneous links are a configurable resource budget of 2/4/9/16 in the UI. No automatic eviction of healthy links to admit new peers. This is a bounded mesh test, not an unlimited distributed topology. Larger discovery pagination, adaptive topology, multi-hop proof chains, genuine model-driven reasoning, external research and production migration require further work. Keep existing links while adding new peers within available budget. Local sealed-memory store has its existing 1000-memory safety limit.

Automated tests: complementary pair descriptors, multi-connection manager and preservation of existing channels, two simulated direct channels across three actual hybrid test identities (questions, answer, hypothesis, forwarded original proof, local seals, no server calls), real Redis compact directory and targeted signaling. Actual browser/ICE stability and 3/5/10-agent benchmark remain manual.
