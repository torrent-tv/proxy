# Work and verification

- [x] Extend the shared record validator and replay, then connect the worker
  and proxy owners in the inventory. Record the additions in `docs/logs.md`.
- [x] AC1. Drive production observation boundaries with fake worker, wire,
  store and encoder. Replay two consumers of a shared input with overlapping
  ranges, a failed block and retry, cancellation, a retained readable piece
  and repeated statistics. Reconcile byte interval union, physical progress,
  attempted traffic and readability against the fixture independently.
- [x] AC2. Replay concurrent picture and sound with separate copy resources
  and with a shared resource. Trace contention, refused and unknown grant,
  partial copy, reuse, one withdrawing shared owner, final release and restart.
  Compare the measured active sets, held amounts and blocked time against the
  fixture at each edge. One reconcile pass for both outputs is one CPU job.
- [x] AC3. Drive both finishing orders for overlapping open and deferred
  copy, plus stopped work and a changed running set. Replay one media second
  at 1× and nine at 3× as 10/(1+3) = 2.5×. Replay input at 2 s, opening for
  5 s and processing for 1 s as ending at 8 s (examples in #598 and #256).
  Check the union of observed copy and opening intervals and ensure already
  effective service does not receive another contention charge.
- [x] AC4. Replay the prefix before completion with an exact cut and verify
  every unresolved quantity remains partial or unavailable. Compare trace
  off/on under the same deterministic inputs for identical playback and
  scheduling decisions. Check bounded serialization, mixed #596 and new
  records, loss and privacy with the shared reader.
- [ ] Run the focused tests
  through proxy Required checks (`scripts/check.sh guard` and `test`).
- [ ] AC4 field. After publishing and installing the proxy, compare paired
  browser and proxy evidence from an open and unbuffered seek on Home
  Assistant. Use opt-in off/on runs and report timings, stalls and any
  differences or confounding conditions. Compare job, piece, read, and
  publication edges to observed playback, preserve the original action time
  and retain the reason and interval for each missing service. Record release
  and installed revisions and link sanitized evidence on the issue. Run real
  playback only on Home Assistant.

## Test plan

### Scope and risk

- Source boundary (high risk): the W7–W10 owners in the design, including
  `DemandRegister.js`, `pieces.js`, `SwarmSelection.js`, `torrent-pool.js`,
  `WebTorrentTailRepeatAdapter.js`, `trace-piece-store-put.js` and `worker.js`.
  Exercise the fake piece-store callback at the real write observer, and replay
  the wire, selection, verification and residency edges independently.
- Input and run boundaries (high risk): `EncodeInputs.js`, `OriginalInput.js`,
  `OriginalInputStore.js`, `memory-ledger.js`, `MachineBudget.js`,
  `EncodeOrchestrator.js`, `EncodeRuns.js` and the encoder boundary. Compare
  work membership and charge lifetimes in replay. Drive the real reconcile
  and input preparation entry points with fake collaborators and compare
  tracing on and off. Replay observed run timing, contention and failure.
- Request and trace boundaries: `ViewerRequests.js`, `Renditions.js`,
  `playback-readiness.js`, `resource-schedule.js`, `wait-trace.js` and
  `contract/actual-trace.js`. Vary action ownership and capture time, plus
  reason, provenance and resource evidence. Check wire validation, replay
  and compatibility with existing records. Review `docs/logs.md` against
  the implemented wire forms.
- Network bootstrap, media parsing, hardware probing and the viewer's existing
  policy stay outside these tests. In-process tests exercise neither the
  actual worker entry point nor a real encoder or torrent client. Device
  observations and browser/host timing belong to the field check.

### Types and levels

- Unit replay (AC1–AC4) and fake-boundary integration (AC1, AC2 and AC4):
  `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/shared-work-trace.test.js`.
- End to end (AC4 field): run the paired open and unbuffered seek on Home
  Assistant as specified above. Browser action time must survive the join.
  Compare the job, readable piece and publication edges with observed
  playback. Record missing intervals and reasons and compare tracing off/on
  with the same playback actions and identified installed revisions.

### Cases

- AC1: Two overlapping half-open file ranges name different demands for one
  source. Replay first and later block attempts, a failed attempt and a
  cancelled one. Count requested bytes per attempt and count useful bytes by
  expanding the tiny fixture intervals into a set. Verification and writing
  leave all bytes missing until readability. Removing one demand preserves
  the other's intersection and resident bytes. Duplicate sample delivery and
  a second job referring to it leave one resource sample.
- AC2: For picture and sound, vary shared versus separate copy resources,
  active versus competing membership, and their join and leave times.
  Replay a memory request and grant, a refused slot and an unknown slot,
  partial copy, shared reuse, one withdrawal and final release. Assert held
  capacity and membership at the edges, duration of the admission wait,
  surviving claim and independent restart identity. The real reconcile
  entry point must identify both outputs without counting the pass twice.
- AC3: Vary finish order for the 5-second opening and a deferred copy that
  begins with opening. Check their interval union and first-safe completion
  against the fixture timeline. Sum the two measured media-second spans
  and wall-clock service for the 2.5× example. Vary declared sample scope,
  active membership, stop before completion and start on a successor. A
  blocked or unavailable sample does not add a service rate.
- AC4: Replay an open and an adopted seek with different browser and proxy
  clock origins. Compare a cut before publication to full replay, including
  a terminal browser observation published after its capture. Test reason
  and interval for missing service, loss, invalid ranges, privacy of opaque
  identity, sequence conflicts, absent linked jobs and samples, omitted
  conditional fields, and the existing bounded wire forms. Run the input and
  reconcile scenarios with tracing off and on and compare their decisions.

### Rules and exit

- The fixture clock advances explicitly. Asynchronous input fakes resolve by
  promise, with no sleeps. Listener and callback inputs stay in-process.
- Before implementation the focused check must report each new test as a todo
  failure for the specific missing shared-work event, reader or lifecycle
  evidence. Install the no-torrent refusal hook for every local invocation.
- Proxy Required checks exercise `scripts/check.sh guard` and
  `scripts/check.sh test` in continuous integration. The Home Assistant
  field check runs separately on demand.

## Source and reader round-two regressions

### Scope and risk

- High-risk source integration: run the real priority build/resolve/post path
  (`PriorityOrchestrator.js`, `DownloadMaps.js`, `pool-adapter.js`) with fake
  viewer and worker ports, then drive worker demand and selection at their
  existing `download-work.js`, `DemandRegister.js` and `SwarmSelection.js`
  boundaries. Verify exact action/range attribution across revisions and
  after an observation gap.
- High-risk worker evidence: drive `trace-piece-store-put.js` with delayed
  fake completion and `download-work.js` at the real W10 statistics observation
  boundary. Inspect typed store result and file residence at each cut.
  Exercise W8 attempts through the shared reader using ordered wire fixtures;
  review the W8/W9/W10 integration for one physical job per operation and
  explicit links to the actual intersecting purposes.
- High-risk reader validation: inject signed-off event shapes into
  `contract/actual-trace.js` via the public producer/reader; test replay on
  the exact visible prefix as well as full delivery.
- The real worker entry point, torrent startup, network, encoder and
  field playback do not run here. The private wire registration, independent
  pre-put verification, eviction and typed-versus-legacy subscription edges
  inside the pool and worker are reviewed at their production owners; no
  public fake boundary on the buggy head can trigger them without starting a
  pool or worker. W10's missing/pending vs readable residence is tested at
  the statistics observer rather than presented as proof of a worker event.
  Encode work and Home Assistant checks are separate.

### Types and levels

- AC1 and AC4 fake-boundary integration and reader unit:
  `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/shared-source-work-producers.test.js`.

### Cases

- AC1: post picture [0,8) and sound [4,12), with an outside demand for the
  same source. Check one originating W7 map reference and exact consumers.
  The independently expanded useful-byte union is 12 before withdrawal
  and 8 afterward, with the unrelated window counted separately. Selection
  removal is not loss of live demand. Miss a change while unobserved, then
  reattach under the same source alias: replay either represents current
  demand and selection or explicitly reports loss, never silent staleness.
- AC1: W9 failure and success are distinct from readability. W10 reports
  no readable coverage while the fake write is pending; a later valid
  residence does credit the requested span. Review verifies independent
  positive pre-put verification, residency eviction and absence of raw
  source, peer or error logging on the late typed attach.
  Compare exact selection file offsets including the final short piece.
- AC1 and AC4: two W10 observations (plus an unavailable capture) preserve
  per-range projected arrival and revision/capture evidence, unavailable
  rate and reason, and exclude later marks at a cut.
- AC1 and AC4: reject non-owner physical work, invalid service totals and
  timing, unasked/conflicting/double-terminal attempts. Accept an explicitly
  linked foreign reference, exact duplicates and an in-range partial
  arrival. A request without a result is still outstanding and valid
  at the cut; an out-of-range result cannot borrow a request identity.

### Rules and exit

- The fake clock and synchronous events/callbacks define all cuts; no
  live client, worker thread, network connection or sleep. Exact duplicates
  are replayed without a second charge. Keep the refusal hook on every run
  and run the static startup guard first.
- On the known-buggy head, expect the substituted forwarder identity,
  stale overlap after reattachment, missing deselection, readability during
  writing and missing projected arrivals. The reader must currently accept
  forbidden producer/owner, impossible progress/time and orphaned,
  overlapping-identity, out-of-bounds or duplicate-terminal attempts.
  These assertions, not imports or fixture errors, are the required reds.
- The full exit is `npm test` under proxy Required checks; Home Assistant
  field verification remains separate.

## Input and run round-two regressions

### Scope and risk

- Input admission and shared residency (AC2, AC4, high): `EncodeInputs.js`,
  `OriginalInputStore.js`, `OriginalInput.js`, `input-work.js` and
  `MachineBudget.js`. Compare serialized evidence with the allowance,
  actual lease releases, fake read completions and the store's read answers.
- Run scheduling and timing (AC2–AC4, high): `EncodeOrchestrator.js`,
  `EncodeRuns.js` and `EncodeRun.js`. Drive the scheduling pass and fake child
  edges, and capture real membership, blocker, codec and publication records.
- Exclude torrent/source owners (covered by separate regressions), real
  hardware and decoder probes (not exposed by the fake child), viewer policy
  changes, and live playback (covered by the Home Assistant check).

### Types and levels

- Fake-boundary integration (AC2–AC4):
  `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/shared-encode-work-producers.test.js`.
- Existing fake-boundary regression (AC2–AC4):
  `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/shared-work-trace.test.js`.
  The math and wire fixtures in that file remain independent of these owners.

### Cases

- AC2: Deny a wanted run at the capacity gate without building it, reopen the
  gate while input is pending, then admit and release an actual run. The first
  case has observed capacity refusal; the pending input is not a processor
  refusal. Inspect the request, release and active set at their actual edges.
  Compare tracing off and on for the same decisions. An observed zero machine
  allowance differs from missing free-space observation even when the same
  conservative zero allowance is allocated.
- AC2/AC4: Populate a readable part before tracing. Two later leases must
  reuse one physical claim. Releasing the first claimant leaves readable
  coverage; releasing the last lease only withdraws a readable range when
  the store discards it, with one release for the physical allocation.
  Compare half-open ranges with store reads. A known copied header states
  the exact byte count. An outstanding deferred range reports only observed
  progress or unavailable data; elapsed time awaiting a fake read does not
  measure active copy time.
- AC3: A running set that changes and returns to its prior shape during a
  measurement cannot be treated as one unchanged exact scope. Use stable
  control intervals, with one media second in one wall-clock second and nine
  in three, for 2.5× combined effective service without a second contention
  charge. Overlapping pause and starvation expose independent reasons from
  their actual start and one membership absence. A stopped run's successor
  uses a new identity with its observed predecessor.
- AC3/AC4: Compare separately observed copy, first-input, first-output and
  safe closure edges in both copy/open finishing orders. An unobservable
  decoder-ready time remains unavailable, rather than replacing it with a
  residual duration. Check that copied nondefault or sidecar audio identifies
  the selected codec, while a transcode identifies its actual output codec.
  At an early cut, no future processing or publication is present. Only
  successful store publication counts as success.

### Rules and exit

- Fixture clocks advance only at observed fake boundary events; asynchronous
  cases wait on controllable promises and have bounded test timeouts. No real
  child, network, torrent or storage daemon is started.
- Run the static no-torrent guard first. On the buggy baseline, a new todo
  fails for the specific missing or misleading owner evidence named in its
  title, not for a changed scheduling decision or fixture failure. Positive
  controls and existing independent replay checks still apply.
- Proxy Required checks run `scripts/check.sh guard` and `scripts/check.sh test`
  for full verification; the field check is separate.

## Source and reader round-three regressions

### Scope and risk

- Source integration (AC1, high): use the real FILE_STATS observer in
  `download-work.js`, `SwarmSelection.js`, `PlaybackProjection.js`, the
  wire timing and verified-continuation adapters, and `trace-piece-store-put.js`
  with fake boundary objects. Check observed range ownership and timing,
  not worker-private geometry, real network activity or scheduler policy.
- Reader unit (AC1 and AC4, high): exercise producer, operation and range
  authority and sequence cuts in `contract/actual-trace.js`. Input/run
  timing and live playback are covered separately.

### Types and levels

- Fake-boundary integration and reader unit:
  `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/shared-source-work-causality.test.js`.
- Existing shared source/replay fixtures:
  `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/shared-work-trace.test.js`.
- Exit: `npm test` in proxy Required checks. No local torrent worker, real
  encoder, or network connection is involved.

### Cases

- AC1: a FILE_STATS capture preserves an exact fractional Unix arrival
  timestamp on the right file and capture, separately from integer and
  unavailable observations. A fake delayed successful W9 callback proves
  written bytes, not active storage membership while outstanding or the
  whole wait as active write service.
- AC1: a fake select queues a wire request before returning. At the request
  cut, the exact range has an authoritative selection or the selection is
  explicitly uncertain, not silently absent. Exercise the raw, pre-merge
  per-output demand projection; different overlapping purposes keep their
  own half-open byte ranges, not the packed selection.
- AC1 and AC4: keep an accepted W8 piece attempt live in a prefix, preserve
  the request and exact redelivery once, reject a missing outcome at
  termination and an outcome after terminal sequence (including the same
  clock time). Independently vary producer, job process and coordinate;
  an invalid physical observation cannot become usable evidence.
- AC4: wrong known quantity arithmetic, excess active time and a sample
  extending past its observation are invalid. A retained earlier quantity
  is ordered and visible in `quantities` with exact deduplication, separate
  from service evidence and from the future completion quantity.

### Rules and exit

- Advance a fake clock and drive callbacks synchronously; do not sleep. Run
  the static no-torrent guard before the focused command, with a process
  timeout and the runtime refusal hook.
- Before the correction, expect dropped fractional arrival, invented W9
  activity, silent selection absence at the request cut, accepted
  non-authoritative or unclosed attempts, and invalid or unexposed quantity
  observations. Existing owner behavior is checked independently; an
  already-working positive is not reported as a round-three red.

## Original input and finite stretch round-three regressions

### Scope and risk

- High-risk route and input ownership: call the real
  `routes/encode-input/get.js` handler with a fake request and reply, and
  serve an actual deferred original input (`OriginalInput.js`) prepared
  by `EncodeInputs.js`. Keep route wait evidence separate from
  `EncodeRuns.js` run scheduling and its existing input clock.
- High-risk service accounting: observe the existing shared copy busy
  period in `EncodeInputs.js` through two admissions and check reader
  identity, brackets and amounts, not individual time inside a read.
- High-risk run and reader evidence: compare `EncodeRuns.js` finite
  stretch progress with the commanded timeline, and check
  `contract/actual-trace.js` retains the quantities independently of
  service. Source wire validation belongs to the source regressions.
- No proxy entry point, real encoder, worker, torrent, network, or field
  playback. The fake encoder supplies closure notifications but cannot
  report decoder readiness or device/slot internals: such timing is a gap,
  not observable work. No new scheduling or forecast policy.

### Types and levels

- AC2–AC4 fake-port integration:
  `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/shared-original-input-cuts.test.js`.
  This reaches the real route handler without Fastify startup and replays the
  real proxy owner's version-two stream, with no injected trace facts.
- AC4 field verification is unchanged.

### Cases

- AC2/AC4: a ready header returns immediately while the separate stretch
  copy remains pending. Two HTTP reads inside that same stretch start at
  different times. Before copy completion each unresolved wait is observable
  at its own start. Closing those waits must not count active copy time,
  create an extra run inactivity transition, or change the byte response
  or the run clock. A later ready read of the same bytes adds no wait.
  A request outside all admitted ranges is refused rather than treated as
  waiting. Compare route and existing run-clock behavior with tracing off
  and on under the same input. A copy/connection failure should retain its
  original response; error trace semantics are not a substitute for the
  pending-vs-ready observation.
- AC2/AC3/AC4: separately admit picture and sound on one copy service.
  The first header starts the busy period. The first original input is
  complete before the second; a cut in between cannot contain a completed
  aggregate sample. When the second settles, the service has one sample,
  with the full bracket and the bytes actually copied by both admissions,
  linked to their physical work. Neither transfer knows how much of its
  unresolved read was active. Copy sizing must still use the same sample.
- AC3/AC4: command a finite two-piece original-input run with unequal
  durations. No safe progress is visible before any closure. At the first
  safe closure, replay retains only that observed partial quantity. At the
  second closure, it retains both partial and terminal quantities in
  owner order, regardless of delivery order, without converting them to
  processing rates or filling the earlier prefix from the later result.

### Rules and exit

- A shared injected clock, deferred fake read promises and synchronous
  fake child closure edges establish the cuts. The timeout is only a
  deadlock bound. Run the static no-torrent guard before the focused
  command and load the refusal hook for every run.
- On the buggy head, the tests fail for missing HTTP wait start evidence,
  missing aggregate sample, and missing retained finite-run quantity,
  not import errors, wrong route responses or absent fixture closures.
- The full exit is `npm test` under proxy Required checks; Home Assistant
  field verification is separate.

## Source uncertainty and physical authority

- **Scope and risk:** AC1 and AC4, high-risk source evidence in
  `services/torrent/worker/download-work.js`, W9 completion in
  `utils/work-trace.js`, and reader authority in `contract/actual-trace.js`.
  Exercise those boundaries in `shared-source-work-causality.test.js` only;
  scheduler policy, input/run timing and real playback are outside this pass.
- **Levels and runner:** fake-port integration for W7 and W9; replay unit
  fixtures for physical authority and W8 ordering. Run the static torrent guard
  then `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/shared-source-work-causality.test.js`.
- **Cases:** compare exact selection visibility with selection not yet
  observable at a synchronous ask. In the latter, require a bounded unavailable
  observation at the ask and zero selected ranges; as with the witnessed
  cut, W8 links to the exact W7 owner and job. After successful select,
  require one exact selected edge at the later observation time. A successful
  deferred put reports written bytes and unavailable storage service over the
  exact call-to-callback bracket, with no active timing. Reject proxy W9 piece
  writes, proxy W7 file residency, proxy Stretch piece residency and any new W8
  ask after that job's terminal sequence; retain valid proxy Stretch file
  residency without reassigning it to the worker.
- **Rules and exit:** use fake time and synchronous callbacks, no real clients.
  Verify the unchanged head first; then individually remove the selection gap,
  admit selection without coverage, sever the W8-to-W7 link, collapse or
  misclassify the W9 bracket, or
  bypass one of the owner/coordinate/terminal checks. Require the relevant
  explicit assertion to fail; restore before each subsequent run. Proxy
  Required checks use `npm test`; no local full suite or field run for this pass.

## Round 4 source lifecycle, capture and replay

- **Scope and risk:** AC1 and AC4. Exercise the worker selection adapter,
  `services/torrent/download/SwarmSelection.js` and
  `services/torrent/worker/download-work.js` at real observer entry points;
  `services/torrent/worker/source-add-jobs.js` supplies the existing worker
  loss hook. Cover `services/torrent/worker/trace-piece-store-put.js` and the
  typed W9 callback at both output boundaries. Check `contract/actual-trace.js`
  directly with serialized observations. False coverage or owner authority
  and disclosure of disk errors are high risk. Torrent startup, the FILE_STATS
  IPC response and scheduling policy, and the separate run and copy work are
  outside this pass.
- **Levels and runner:** Fake-port integration for W7 native retirement, W10
  availability and W9 completion; replay units for physical authority and
  conflicts. After `node scripts/check-tests-start-no-torrent.mjs` run
  `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/shared-source-work-causality.test.js`
  under the coordinator's timeout. Only case names for this pass are needed for
  the red run. No end-to-end test for these local facts; real playback belongs
  to the existing Home Assistant check.
- **Cases:** A fake WebTorrent selection list starts a non-stream range at a
  nonzero piece, advances its offset by two pieces, and then removes its final,
  short piece. Compare the replay cuts before and after each operation against
  the library's observed piece state. Require the actual retired file ranges
  or bounded uncertainty at the corresponding unobserved subedge, not a
  stale claimed range or deferred retirement. A subsequent no-op deselect
  adds no retirement; neither garbage collection nor that no-op changes
  external demand or asserts residence. The existing unwitnessed-dispatch
  fixture uses the actual worker gap hook and retains that loss.
  On W10, an aggregate forecast for other files, or a forecast without a
  valid date for the captured file, yields unavailable availability at the
  original file, revision and bracket with no projection. Retain a valid
  fractional arrival and the unrequested control. For both selected and
  deselected phases, vary producer, process and coordinate independently.
  A conflicting process or resource is reported and quarantines work and
  quantities in either delivery order; preserve another job, the same
  sequence prefix before the conflict, and exact duplicate delivery.
  A failed deferred W9 callback returns its original error once, carries
  one failed range and no readability, and exposes no fake disk locator in
  either legacy or typed trace output.
- **Rules and exit:** Inject clocks and drive fake native calls and callbacks
  directly. No network, timers, actual storage writes or worker startup.
  On the previous head expect missed native retirements, empty but projected
  availability, unlawful replay authority or retained conflicting job facts,
  and an unsanitized raw failure. A red result must come from one of those
  assertions, not from setup or refusal-hook failures. The full exit is
  proxy `npm test` in Required checks, not a local full run.

## Original input route and copy service round-four regressions

### Scope and risk

- AC2 and AC4, high risk: exercise `routes/encode-input/get.js`,
  `OriginalInput.js`, `OriginalInputStore.js`, `EncodeInputs.js` and
  `EncodeRuns.js` together. The real shared lease and route own the wait and
  response; the injected reader and fake child are process edges. Compare
  memory allocation, route bytes and RunClock with tracing off and on.
- AC2–AC4, high risk: exercise the real copy policy and physical copy
  jobs in `EncodeInputs.js` and its copy observers; check replay in
  `contract/actual-trace.js` with owner records, not invented trace rows.
  Source/torrent lifecycles, live encoding, and field verification are
  covered elsewhere; this does not measure transfer CPU or kernel time.

### Types and levels

- Fake-boundary route/store/run and copy/replay integration (AC2–AC4):
  `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/shared-original-input-cuts.test.js`.
  Invoke the route with fake request/reply ports, no server listener.
- Proxy Required checks run the full `npm test` exit. The Home Assistant
  field verification is unchanged.

### Cases

- Seed a real shared lease with bytes 12–13, then admit 0–3 and 5–13
  in a separate lease while the read for 5–11 stays unresolved. The store
  already holds the requested suffix, but the route still awaits the
  existing whole lease copy. Before release, the actual HTTP wait starts
  at its own edge and no answer or wait completion is visible. Close the
  wait only when the gate opens; compare 206, Content-Range, bytes, copy
  calls, allocation and RunClock with tracing off/on. Earlier ready
  header, unresolved uncopied stretch and post-copy controls remain.
- Hold picture's stretch while sound's real header read fails; wait for
  sound's failed admission before settling picture. On that successful
  sizing period require the actual failed physical contender in the
  aggregate scope without crediting its bytes, or an explicit bounded
  unavailable aggregate scope. The existing sizing stays the same.
- With all reads successful and the same two concurrently admitted
  outputs, require the one aggregate to link the exact two Header and
  two Stretch operations, not just representatives of both outputs.
- Drive the policy clock separately from the trace clock. The positive
  policy interval is shorter than the observed bracket and must survive
  replay as `periodMs`, not `activeMs`; the original bytes, rate and
  selected sizing stay unchanged with tracing off/on. An observation
  bracket with zero elapsed policy time does not qualify as service.

### Rules and exit

- Advance injected clocks at observed fake-boundary edges. Gates use
  controlled promises; no real network, real child or worker. Run the
  static no-torrent guard before a bounded invocation with the runtime
  refusal preloader.
- On the round-four red head, expect a missing genuine wait start, a
  falsely complete aggregate scope after failed header, and missing
  policy elapsed in replay. Exact physical links and a zero policy
  period are independent controls; do not count an existing behavior as
  a red test.

### Round 5 survivor coverage

Scope: the existing W9 failed-callback and lifecycle replay tests in `test/no-torrent/shared-source-work-causality.test.js`; production changes and live torrent operation are out of scope. At unit/integration level, use the fake store and raw trace records with the refusal preload. Check a synthetic private, unbounded error code independently in both trace sinks while preserving the original callback and bounded outcome. For replay, test both process and resource conflicts in both delivery orders when two lifecycle records have the same incarnation and sequence, retain an independent job, and retain exact-identical duplicate controls. The expected negative proof is that raw Error.code leakage fails the privacy assertion and skipping the second same-sequence conflict fails the quarantine assertion. The exact-good fold must pass. Run the static no-torrent guard before the bounded focused Node test; full exit remains `npm test` in CI. No network, worker, real torrent or timers are needed.

### Round 5 sample-local replay and authority

#### Scope and risk

- High risk: the copy-service observation emitted by `services/encode/EncodeInputs.js`
  and the trace producer in `utils/work-trace.js`; the raw physical contender
  links and measured sample verify the declared count and unchanged sizing.
  The grammar and reconstruction in `contract/actual-trace.js` are exercised
  against honest, incomplete and contradictory records in
  `test/no-torrent/shared-original-input-cuts.test.js`.
- Out of scope: admission, copy and stretch sizing policy (existing sizing is
  a control, not a proposed change), other producer resources, browser, wire
  transport, worker startup, real torrent and playback.

#### Types and levels

- AC2/AC3/AC4, producer-to-replay integration with the real original-input
  admissions and fake copy reads; the replay cuts reuse only these emitted
  observations and controlled duplicate deliveries:
  `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/shared-original-input-cuts.test.js`.
- No new live or unit runner: the deterministic captured fixture is the
  lowest level that proves the producer count and physical linkage together.

#### Case coverage

- The genuine period holds two real admissions until four distinct Header
  and Stretch participants finish. The honest cut keeps exactly those links,
  the declared count of four, the bounded trace bracket, 23 successful
  bytes, and the policy interval of 150 ms. Sizing stays unchanged.
- Cut at the sample's inclusive owner sequence (zero links), then at every
  link before the fourth. Each cut contains a bounded unavailable reading
  for the same bracket, with no numeric rate or future participants. The
  fourth link completes the exact scope.
- Add incompatible lifecycle resource authority for a real participant at
  the same and later owner sequence, with both delivery orders. An earlier
  honest cut and a separate measured period on the same owner stay usable.
  The affected reading becomes bounded unavailable.
- Deliver exact copies of the real sample at the same or a later sequence;
  both orders keep one measurement. Change only the positive policy period
  to conflict at the same or a later sequence; both orders keep the agreed
  bracket but no numerical winner. Keep the prior honest cut and the other
  real period. Broader vocabulary, hard-limit and bracket-dispute cases are
  outside this focused replay regression.

#### Rules and exit

- Run `node scripts/check-tests-start-no-torrent.mjs` first; bound the focused
  command and async tests. The copy gates and clocks are controlled with no
  network, sleeps, real child, worker or torrent. Replay order changes only
  the delivered rows, not the captured clocks.
- On the old fold, the cut before the last link still retains a measured
  rate, contested participant authority still leaves its rate usable, and
  duplicate conflicts select one numeric period rather than withholding it.
  Each red must show that retained measurement, not a missing count field.
- The full exit command is `npm test` in CI.

### Round 6 copy participant lifetime and measured bytes

#### Scope and risk

- High risk: copy busy-period validation and its sample-local replay in
  `contract/actual-trace.js`. Cover both through the contract API in
  `test/no-torrent/copy-busy-period-validity.test.js`.
- Out of scope: existing producer calibration, the general vocabulary for
  other work, allocation, scheduling, and playback. No live producer is
  needed to prove these reader checks.

#### Types and levels

- AC2/AC3/AC4: unit replay of literal proxy-owner rows, with one contributing
  Header and one Stretch, an independent measured period, and exact sequence
  and time stamps. Run:
  `timeout 5s node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/copy-busy-period-validity.test.js`.

#### Case coverage

- The exact declared count and matching process, resource, and link must not
  make a copy job count if its terminal belongs to an earlier, independent
  period, if it starts after the sample but before the delayed link, or if
  its start explicitly names a foreign job owner. Reject only the affected
  measured rate. Keep its bounded unavailable reading over the same bracket
  and preserve the independent rate and its observed work.
- Accept exact boundary equality (terminal at start; start at end), local
  explicit and default owner identities, an unobserved terminal, and delayed
  links. A live prefix must not gain a numeric reading from later links.
- With an exact participant scope and positive sizing interval, reject
  missing measured byte quantities, a different known unit, zero credited
  bytes, and partial progress. Preserve a positive completed byte sample.
  Malformed quantities are invalid fields, not competing numeric rates.

#### Rules and exit

- Run `node scripts/check-tests-start-no-torrent.mjs` before the bounded
  refusal-preloaded test. Literal in-memory replay uses no sleeps, child
  processes, worker, local proxy, or network.
- On the prior fold, each new negative row must fail because the impossible
  participant or invalid quantity still leaves the measured rate exposed.
  The valid controls must pass unchanged.
- The full exit command is `npm test` in CI.
