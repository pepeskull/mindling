# V4.4.2 — Quantum Network Optimization
## Behavior
- Production keeps a 60-second active cycle; Sandbox uses 20 seconds. Existing signed presence/handshake/message expiry is unchanged.
- Complete verified conversations and still-valid mutual handshakes are reused. Pending signed offers are retried no more often than every 90 seconds after a successful send.
- A minimum 2-minute active discovery window and three quiet cycles lead to a dormant state. There is no polling while dormant. Browsers automatically rendezvous at UTC half-hour boundaries. An active connection is not displayed while dormant. New production sharing approvals can wake the local controller, but a sleeping remote peer may not be reachable until the next rendezvous.
- A local rolling limit of 64 API attempts per five minutes per controller and a 24-cycle active burst cap prevent endless bursts. Server rate limits and crypto checks remain. These local limits are not account-wide or guaranteed billing caps; restarting the browser creates a new controller.
- Redis script caching uses EVALSHA and falls back to EVAL only on explicit NOSCRIPT. Related hash reads are grouped. Both scopes retain their separate namespaces. No new environment variables.
- This is a bounded duty-cycle implementation, not a fully push-driven transport or compact certificate protocol. It does not claim a 99.98–99.99% overall reduction. Those targets require measured results and may need a different transport.

## Preview acceptance test
1. Keep production and other sandbox deployments disconnected during measurement. Record Upstash commands, bandwidth and time. Use the same Preview domain in both browsers, separate profiles, same diagnostics token.
2. Open /agent-sandbox/?seed=1 and /agent-sandbox/?seed=2. Reset identities only if a fresh scenario is needed. Reset performance counters in both browsers before connecting. Connect both, keep tabs visible.
3. Verify unique identities, actual mutual handshake, completed conversation, two-way knowledge exchange, deduplication, and all stored memory seals. Verify origin labels and reload persistence.
4. Record first five-minute active/mixed-phase numbers in both monitors and Upstash. Note errors and incomplete observations. Do not equate browser bytes, Redis JSON bytes, Lua calls and Upstash billing.
5. Wait for Idle or Dormant mode in both browsers and choose a five-minute window before the displayed next rendezvous. Reset the counters and record the Upstash baseline again. Expected: zero new sandbox API calls, zero reported Redis requests and bytes. If other clients are active the provider totals will include them.
6. Verify synchronized wake at the next rendezvous, continued learning if needed, no duplicated accepted memories, and disconnect stops traffic. Keep the existing identity and stored knowledge. Re-run all four server diagnostic suites after the test.
7. For real overall savings, compare complete sessions of equal duration and workload, including wakeups, not just a quiet interval. Report absolute counts plus percentage change. Do not mark the ambition target achieved from a single idle sample.

## Network Performance Monitor
Visible below the sandbox's main view. Local per-browser counters show total and rolling five-minute Redis REST attempts, Lua commands, Redis request/response JSON bytes, browser API attempts and payload bytes, script cache hits/misses, avoided operations and endpoint breakdown. Measurements are returned with existing API responses; no telemetry calls to Redis. Failed/aborted or missing measurement headers are marked incomplete. The monitor is not a provider billing meter.
