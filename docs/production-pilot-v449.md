# V4.4.9 — Production Integration pilot

The normal Play Mindling UI, production IndexedDB and Q-DNA memory seal transaction now support an operator-authorized Stage 7 cohort. The production pilot uses an isolated certificate activation and signed protocol scope, an automatic internal rendezvous room, and a separate Redis keyspace. Sandbox and normal player credentials cannot authenticate as pilot peers. Existing normal players continue to use their prior production transport until live validation is complete; general-purpose production P2P admission and cross-Pathway matching are not activated in this PR. All four pilot profiles share Gaming, and use the same tested multi-peer expansion and dialogue core.

## Browser test
1. Open a NEW separate browser profile for each pilot identity (a fresh local database, never delete an existing living Mindling).
2. Open https://mindling.live/?network-pilot=1. Use ordinary onboarding, select any three pathways, and name it mindling1, mindling2, mindling3 or mindling4. At Review enter the pilot token. The optional MINDLING_PRODUCTION_PILOT_TOKEN server environment variable takes precedence; otherwise the existing diagnostics token is used. Do not put the token in the URL or share it. The final pilot preset replaces the draft pathways and traits.
3. Create; a fresh local hybrid identity, Stage 7 and 24 synthetic fixture claims with created seals commit atomically. No XP is awarded and no evolution history is fabricated. Ordinary onboarding (without the explicit pilot URL and server authorization) creates a normal Neural Seed regardless of name.
4. Open all four identities, keep their tabs open. Expect three peers per agent and eventually auto-paused Redis; the name is not a network credential. No manual room selection.
5. Check Dashboard Discovered Minds and the pilot report. Copy network report for each. Check the Knowledge Network: original claims have normal nodes and accepted peer memories have teal rings. Selecting a received memory verifies origin signatures; this is not factual verification.
6. Reopen each profile and check that original identity and memories persist. Review-only claims never appear in the canonical graph. Test another authorized pilot identity in a fresh profile to exercise four external brain rendering.
7. Test on independent networks before enabling general production traffic. TURN is not configured in this build. Background browser suspension may interrupt WebRTC.

The pilot token is scoped to the tab session; it is not stored in gameplay, localStorage, the certificate or a URL. Never share operator credentials. The pilot certificate scope is not a server attestation of real gameplay progress. Production users and the old sandbox remain separate.
