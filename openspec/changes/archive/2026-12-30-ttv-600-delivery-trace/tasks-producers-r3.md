# Proxy producer exact-boundary cases

Supplement to [the test plan](tasks.md) and
[producer cases](tasks-producers-r2.md). Scope: the 13 non-equivalent gaps in
the second producer mutation round; the other producer cases are unchanged.

## Scope and risk

- High risk, AC-1: ViewerRequests at the allocation route, including the
  accepted request and both observed positions across an in-flight seek.
- High risk, AC-2: SegmentServing and SegmentStore at a shared initialization
  read; the real HTTP route and response hook at a pre-header close; native
  request intake, response dispatch, low-water, reader failure, final handoff,
  and the coalesced viewer-store report.
- Contract validation and replay, browser-owned stages, and real field
  checks retain their separate plans. No local end-to-end playback.

## Levels and commands

Integration uses real route, transport, storage and viewer owners with
Fastify injection, one ephemeral loopback HTTP close, fake native callbacks,
and an injected owner clock. Run
`timeout 15s node scripts/check-tests-start-no-torrent.mjs` before
`timeout --kill-after=2s 7s node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-reporter=spec test/no-torrent/delivery-trace-producers.test.js`.
Run `node_modules/.bin/biome lint test/no-torrent/delivery-trace-producers.test.js`
for the amended file. The complete CI pass/fail command remains `npm test`.

## Cases

- AC-1 (A02b, A04, A23): one allocation enters at A and consumes B after an
  actual change; B1's successful output terminal retains the full accepted A
  locator, while B4 adoption names the exact earlier A position and reports
  the change. A new B4 position follows that B adoption.
- AC-2 (A08): one read supplies three replies, two in generation zero and one
  in generation one. An exact derivation supports the same-generation
  response, whereas the later generation names missing provenance without
  borrowing the older generation's proof.
- AC-2 (A12, A13, A18): the held queue records the interval from the fixture
  clock's start to its empty callback. Reader failure after one body prefix
  records a missing final boundary. A separate real transfer with positive
  native body admission but false native final return records the prior
  dispatch and a non-successful final handoff, never receipt. The existing
  empty-queue case supplies the true-final-return control.
- AC-2 (A14, A19, A22): compare the inbound request's actual encoded length
  and up counter to the successful native admission of the independently
  encoded down HTTP control envelope; a real 503 HTTP response remains
  retryable at native readiness. AC-2 (A21): an actual closed socket that
  sent no HTTP response has no HTTP status in its local terminal.
- AC-2 (A16, A20): one coalesced replica envelope actually crosses the
  authenticated native lane upward. The matching adopted report references
  that exact wire observation; the existing stale and unscoped controls
  still forbid attributing their traffic to the active report.

## Rules and exit

Keep existing TODOs and mark the new final-handoff test AC-2. The old baseline
must reach the real fake edge and fail on missing named delivery evidence, not
on setup, timeout or syntax. All waits use owner events with runner backstops;
no unrelated mutant or new real-network fixture is added. The independent
mutation round checks the 13 changed obligations on the implementation.
