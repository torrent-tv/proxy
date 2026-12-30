# Test plan: actual-only proxy intake after the legacy wait ends

## Scope and risk

- High: `utils/wait-trace.js` request intake must take owned actual-only requests through the native bridge, Fastify hook, current output, and exact publication/read/response observations. Covered through `test/no-torrent/delivery-trace-producers.test.js` using the actual hook, `createDataChannelHandler`, `ViewerRequests`, `SegmentServing`, and `SegmentStore`.
- The route, transport, retention, encoding, and proxy runtime policy stay unchanged. Compare response status and bytes with tracing absent and legacy-only, and reject misleading diagnostic claims without changing their successful wire answer. No live peers, actual encode, package schema changes, timing extrapolation, tracing of arbitrary unrelated requests, HA, or rollout in this test plan.

## Types and levels

- AC-5 / R8-7 integration: a fake native data channel sends a real request event into the actual router and Fastify in-process `inject()`. The test waits for the real serving hold and then publishes a real temporary segment. Exact commands: `node scripts/check-tests-start-no-torrent.mjs` then `timeout --kill-after=2s 15s node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-name-pattern='actual-only native' test/no-torrent/delivery-trace-producers.test.js`.
- A unit mock of the hook could not prove forwarding identity, held route or read evidence; an end-to-end field check remains the coordinator's acceptance, not a local test.

## Cases

- Healthy actual-v2-only native request, generation two, adopted current seek, no legacy wait headers: actual local HTTP, picture fragment held at selected SN1 then exact publication and release, raw bytes and transformed answer, terminal local EOF. Scope and physical request identity agree with the native intake. No invented legacy events.
- Still accept legacy-only headers and preserve their legacy telemetry. No-header counterpart gets the same payload and emits neither actual delivery nor synthetic legacy rows. A stale seek, wrong consumer, mismatched forwarded source/file/generation/route, and ambiguous native identities cannot buy local evidence. Existing bridge tests continue to protect ambiguous lane collisions.
- At first hold there is no positive receipt/read yet; publication closes the same exact operation, no old output credit. Scope/wire negative controls prove the served route does not silently become a current diagnostic owner.

## Rules and exit

- Tests are `todo: AC-5` before implementation. The accepted physical answer and existing diagnostics controls pass on the current base; the exact owned actual-only route evidence fails at the missing witness. Each awaited event has an enclosing test timeout and uses no sleeps. No real torrent starts. Full CI exit is `npm test`; no duplicate full local run for bounded trace-intake correction.

### Completed actual-only traffic beyond the opening ledger bound

High-risk integration, AC-5/R8-7: one adopted viewer, same source/file/generation/output and native lane, 70 sequential uniquely identified actual-only fragment requests for material published independently of those requests. Each fully answered request must still record its own HTTP route/EOF, exact fragment output and actual read/representation, with owner/scope/wire matching the corresponding native intake. The first and later requests must all be independently credited; a completed ordinary request is not an opening-ledger entry and must not displace entries or cause any global `evicted`/`capacity` loss. No synthetic version-1 records, no change to response status or bytes. The established foreign and legacy-only controls above continue to apply. Exact additional command: `timeout --kill-after=2s 15s node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-name-pattern='completed actual-only native' test/no-torrent/delivery-trace-producers.test.js`. RED on the review candidate must identify the real global loss, after all requests have completed and their exact local proofs have been asserted; no ordinary test failures. No real torrent or network.
