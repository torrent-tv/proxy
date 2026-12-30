# Proxy and shared contract test plan

The [deterministic replay schema and native lane pairing clarification](https://github.com/torrent-tv/meta/issues/600#issuecomment-8228423602) defines the tested result fields and joins.

## Scope and risk

- `test/no-torrent/delivery-trace.test.js`: shared contract ingress
  (`contract/actual-trace.js`, `contract/delivery-trace.js`,
  `contract/envelope.js` and package exports); high risk: immutable ownership,
  closed vocabulary and privacy, counters, exact ranges and cap/loss handling.
- `test/no-torrent/delivery-trace-replay.test.js`: shared reducer
  (`contract/delivery-trace-replay.js` and export), offline paired-log reader
  (`scripts/replay-delivery-trace.mjs`); high risk: clocks, exact causal
  prefixes, lifecycle, duplicate/counter corruption and useful versus
  physical work, required unknowns and current track ranges.
- `test/no-torrent/delivery-trace-producers.test.js`: run actual allocation,
  file and transport entry points. Covers `utils/wait-trace.js`,
  `routes/api/transcode-sessions/post.js`, `routes/transcode/`,
  `services/server/{ViewerRequests,SegmentServing,transcode-session-files}`,
  the output owners `OutputOpening`, `Renditions`, the file store, viewer
  store/report/demand intake and transport `data-channel-handler.js` /
  `loopback-forward.js`. High risk: capture at accepted ownership, release
  provenance, local work versus link work, replacement/cancellation, and
  enablement without changed decisions. Composition passes the existing opt-in
  port only; guard it at the externally reachable fake owner path, never by
  booting the composition root.
- Browser loader, pinned hls.js, MSE, browser selection and the real live-seek
  release are outside proxy producer tests; use their independently owned
  typed inputs in reducer fixtures, not guessed proxy states. The old B4
  allocation POST is absent. Forecast inputs, #591 route/scheduling
  optimization, #597/#598 historical replay and product playback decisions are
  controls, not features to change. Documentation and release metadata have
  no test-only behavior.

## Levels and exact commands

- Contract unit and offline replay/reader (AC-1 through AC-5):
  `timeout 30s node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/delivery-trace.test.js test/no-torrent/delivery-trace-replay.test.js`.
- Proxy integration, with fake torrent, encoding, clock and native channel
  boundaries and actual request handlers and output owners (AC-1, AC-2,
  AC-5, with shared AC-3/4 projections above):
  `timeout 30s node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/delivery-trace-producers.test.js`.
- Existing arithmetic/trace controls:
  `timeout 30s node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/link-schedule.test.js test/no-torrent/playback-readiness-demand.test.js test/no-torrent/browser-processing.test.js test/no-torrent/opening-trace-replay.test.js test/no-torrent/shared-work-trace.test.js`.
- AC-5 end to end is the paired field protocol in the approved issue
  acceptance plan, not a Mac test. At matched installed revisions, open the
  authorized cold separate-audio fixture on the Home Assistant proxy and seek
  outside present track ranges in both OFF/ON legs. Compare track readiness,
  current action times, route, decisions, stalls/drops and measured overhead
  under comparable observed conditions. Replay the paired ON logs at the
  actual open and seek cuts; require exact current item paths or named
  terminals, accurate gaps, separate opaque internals and test cleanup.
  No manufactured waits or earlier playback.

## Cases

- AC-1: Real POST to ViewerRequests with owner-placed adopted seeks, new and
  existing answers, audio representations, delayed claim across same-file
  seek replacement and pre-claim refusal; exact request, output lifetime and
  consumed position. Compare product answers with tracing off. Distinguish
  provisional master capability check from served playlist body. Never create
  a second seek request. Validate separate browser-only row vocabulary without
  claiming those producer edges ran in this repository.
- AC-2: Real SegmentServing route with video and separate audio output, held
  init on proxy, disk init, shared first-piece derive and missing init size;
  generic notifications may lead to a recheck, precise publication alone can
  prove the release. Observe real file handoff and no trace-induced reads.
  Use fake deferred response/read and native channel sends (true, false,
  low water, abort, retry and missing EOF) and distinct control/replica lane
  ownership; in-process, loopback and direct HTTP are not RTC delivery.
  Independent fake frame bytes and owners, not the trace's own arithmetic,
  are the source of asserted facts. In replay compare cumulative observed
  app/payload layers vs actual eligible body, cancelled/late old bytes,
  retryable failure and duplicate logical B2/C2 accounting. Proxy-retained
  and page-retained are independent.
- AC-3: Accepted audio with zero remaining link bytes while matching picture
  clock is unsatisfied. A wrong clock or availability alone does not wake.
  Later actual wake/parse, append queued, exact acknowledged buffer range,
  old/wrong selection/buffer/chunk and partial ranges distinguish the cuts.
  Opaque processing residual is never a numeric zero. These are reducer
  evidence cases; browser owner entry points are covered in the server.
- AC-4: Historical + independent arithmetic: #259 audio [1,2] s and video
  [10,11] s on the shared path complete at 11 s; #260 serial Link [0,2] s and
  Page [2,3] s and overlap compare appropriate unions; #262 original logged
  parse/append envelopes sum to 72.7 ms and union 45.6 ms to 0.1 ms, not CPU.
  Counter zero/equal, increasing/regressing, new epoch, maximum safe integer
  and one past it, missing marks and cap loss; each relevant layer/direction
  independently varied. Exact reordering/duplicates do not change projections. The shared package
  manifest carries both source modules so validation and replay can ship.
- AC-5: Select exact open and seek from paired evidence. Cut boundaries are
  changed independently of page/action/revision/consumer/generation/seek,
  operation, owner incarnation, request/wire/association/lane,
  item/output/player/selection/part/chunk and track buffer. Remove, truncate,
  conflict or replace decisive records to prove observable gaps; vary remote
  offset, future same-owner reports and mismatched ranges. Codec/parse bounds,
  native internals and contention remain separate; loss is not inferred as
  absence. Validate opt-in and off with identical fake route, bodies,
  placement and decision ordering. Private route text, addresses, headers
  and payloads must not appear in evidence.

## Rules and exit

Run the repository's static torrent guard first, manually check fake
boundaries before guarded tests, and use no real peer, torrent worker, entry
point or external network. Deferred callbacks/events, not real sleeps, create
the cuts; per-test and shell bounds are backstops. A red TODO must fail on
missing or invalid evidence for its named AC, not a syntax or import error.
Pin existing behavior independently before checking additional evidence.
A fresh independent test writer checks mutations after implementation.
The single complete pass/fail command is `npm test` in required project CI;
a targeted safe local run is not a substitute.

Round-two protected acceptance checks: [shared contract and replay](tasks-contract-replay-r2.md) and [actual proxy producer boundaries](tasks-producers-r2.md). Their disjoint test files form the single consolidated first test commit.

- [Round 3 producer verification](tasks-producers-r3.md)
- [Round 3 replay proof verification](tasks-contract-replay-r3.md)

- [Frozen review acceptance](review-closure-plan.md) and [exact shared ABI amendment](review-closure-plan-proxy-amendment.md).
- [Shared replay review tests](tasks-replay-r4.md) and [proxy producer review tests](tasks-producers-r4.md).

- [Paired producer/replay acceptance](review-closure-r5-paired-tape.md), [producer guards](tasks-producers-r5.md), [shared replay guards](tasks-replay-r5.md).

- [Exact terminal outcome and actual owner-proof test closure](tasks-final-owner-r6.md).

- [Exact package export preservation checks](tasks-packaging-ci.md).
