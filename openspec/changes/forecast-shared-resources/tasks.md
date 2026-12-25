# Tasks: forecast-shared-resources (torrent-tv/meta#257)

Branch `feat/ttv-257-forecast-resources`; round 3 (field fixes) on
`feat/ttv-257-field-fixes` from proxy main fa8e6a4d. No check on this Mac starts a real
torrent: `predictPlaybackReadiness` and `scheduleResources` take plain values;
`EncodeCost` is built as in `test/no-torrent/encode-cost.test.js`;
`EncodeInputs` gets a fake `resolve`, reads, clock and `reserve` as in
`test/no-torrent/input-copy-while-open.test.js`; `ViewerRequests` gets a fake
host as in `test/no-torrent/viewer-requests-admission.test.js`.

## Pass/fail command

Only the test files of this change and of the files it touches, never the
whole `npm test`:

```
npm run lint && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/resource-schedule.test.js \
  test/no-torrent/forecast-resources.test.js \
  test/no-torrent/encode-cost.test.js \
  test/no-torrent/copy-admitted-on-an-idle-machine.test.js \
  test/no-torrent/encode-inputs-admission-of.test.js \
  test/no-torrent/memory-ledger.test.js \
  test/no-torrent/original-input-sharing.test.js \
  test/no-torrent/original-input.test.js \
  test/no-torrent/admitted-input.test.js \
  test/no-torrent/encode-inputs.test.js \
  test/no-torrent/input-copy-while-open.test.js \
  test/no-torrent/speed-readings.test.js \
  test/no-torrent/encode-orchestrator.test.js \
  test/no-torrent/encoder-projection-capture.test.js \
  test/no-torrent/run-admission-forecast.test.js \
  test/no-torrent/playback-readiness.test.js \
  test/no-torrent/playback-readiness-demand.test.js \
  test/no-torrent/forecast-tail.test.js \
  test/no-torrent/audio-buffer-continuity.test.js \
  test/no-torrent/playback-start-regressions.test.js \
  test/no-torrent/source-service.test.js \
  test/no-torrent/viewer-requests-admission.test.js \
  test/no-torrent/viewer-requests-wait-estimate.test.js \
  test/no-torrent/viewer-requests-request-demand.test.js \
  test/no-torrent/viewer-forecast-parity.test.js \
  test/no-torrent/composition-root-states-no-facts.test.js \
  test/no-torrent/speed-reading-scope.test.js \
  test/no-torrent/manager-surface.test.js \
  test/no-torrent/readiness-browser-processing.test.js \
  test/no-torrent/speculative-hold.test.js \
  test/no-torrent/source-arrivals.test.js \
  test/no-torrent/run-copy-split-forecast.test.js \
  test/no-torrent/processor-budget.test.js
```

The first two files and `memory-ledger.test.js` are new; the rest are the
existing tests of the touched modules (the last three since review round 1:
`OriginalInputStore`, `admitOriginalInput` and `admitInput` gain hold ids) and every file that calls `predictPlaybackReadiness`
(`grep -l "predictPlaybackReadiness\|predictWithReleasedDemand" test/no-torrent`).
Round 3 adds `processor-budget.test.js` (`ProcessorBudget.leftKnown`, design
§4.11).
CI runs the full no-torrent suite.

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-1 | Two jobs on a shared resource never receive more than its capacity; independent resources keep their overlap. | Spec scenarios of "Jobs on one resource never receive more than its capacity": the two-encode, penalty, background and two-copy cases in `resource-schedule.test.js` (scheduler alone) and the overlap, two-copy and tail cases in `forecast-resources.test.js` (through `predictPlaybackReadiness`); "Two runs of one output are alive" and "Background is only other outputs' runs" through `ViewerRequests` in `run-admission-forecast.test.js` (round 3: background is other outputs' runs only; each live run that makes a window piece is a chain of its track), the two-run times and "A handoff of the picture does not hold the soundtrack's tail" in `forecast-resources.test.js`. |
| AC-2 | Completion releases capacity and changes remaining completion times; admission respects actual memory reservations. | Spec scenarios of "Completion releases capacity and memory admits runs" in `resource-schedule.test.js` (scheduler with a stub memory rule) and `forecast-resources.test.js` (with the real ledger rule), the header-held, two-owner and prepared-packets cases included; spec scenarios of "Encoder-input memory has one owner": the ledger rule in `memory-ledger.test.js`, `claimOf`, `memoryOf()` and the parity with the real admission in `encode-inputs-admission-of.test.js`, hold ids in `original-input-sharing.test.js` and `admitted-input.test.js`; `ViewerRequests` sends `resources.memory` and each live run's `hold` and `heldInputs` (`run-admission-forecast.test.js`). |
| AC-3 | Already-contended service is not penalized twice; tests distinguish intrinsic and effective measurements with explicit scopes. | Spec scenarios of "An effective rate is used only in its own scope": the measured-together case in `forecast-resources.test.js`; the soundtrack's own cost in `encode-cost.test.js`; readings of one scope in `viewer-requests-admission.test.js` (`trackRateReadings`); readings of no scope keeping the run's measured progress in `run-admission-forecast.test.js`; a reading's `scopeOutputs` kept by `SpeedReadings` (`speed-readings.test.js`) and set or null by `EncodeRuns` with `EncodeOrchestrator.runningOutputs` (`encode-orchestrator.test.js`); busy-period copy capacity in `input-copy-while-open.test.js`. |
| AC-4 | Missing per-job cost or resource identity produces a named unavailable term. | Spec scenarios of "A missing cost, capacity, identity or release is named" in `resource-schedule.test.js` and `forecast-resources.test.js` (unknown memory after a release in the scheduler); the claim that cannot be stated in `forecast-resources.test.js`; round 3: "An unknown share of the machine is named" in `processor-budget.test.js` (`leftKnown`), `forecast-resources.test.js` (reason, term, the effective case) and `run-admission-forecast.test.js` (`capacityShare` null from `ViewerRequests`). |
| AC-L | The holding line says the processor service and memory wait of the held piece; round 3: it says whether the window or the tail holds, a tail hold gives the tail's processing stage, and the readiness line states the background, reading scopes and seconds per model. | `viewer-requests-wait-estimate.test.js` with a recording logger: `; processor intrinsic 2.00x with 1 running` and `; memory admission waited 1.00s` for the admission scenario's figures; round 3: "A tail hold names the tail" (`holdingBy`, `holdingTail` in `forecast-resources.test.js`, the exact line in `run-admission-forecast.test.js` with a recording logger) and "The readiness line states what the processor model rests on" (`resource-schedule.test.js` for the seconds, `run-admission-forecast.test.js` for the line's fields). |
| AC-P | Implementation and documentation are published. | Pass/fail command exits 0; CI `Required checks` green; `docs/playback-start-forecast.md` and `playback-readiness.js:1–20`, `:607–620` describe the shared resources (review); `resource-schedule.js` `SAME_TIME` is marked as chosen (review); a `patch` changeset; released by the release App (meta `AGENTS.md` Process rule 10); the server change of "Server: viewer text of the forecast's reasons" merged after the add-on release that carries this proxy, and then no use of `encode-rate-unavailable` left in any repository beside meta outside changelogs (`grep -rn --exclude=CHANGELOG.md`); round 3: the Home Assistant field check of design §4.8 item 3 reported on the issue with its log lines. |

## Tasks

1. [x] Planner: this change (proposal, design, spec, tasks).
2. [ ] Test writer (skill `writing-tests`): the test plan below; new tests
   marked `{ todo: '<AC id>' }`, each shown to fail for its AC's reason at the
   planner's commit. Existing fixtures gain `resources` and `readingScope`:
   the shared helpers (`test/no-torrent/support/request-demand.js`,
   `support/run-facts.js`, `support/whole-film-forecast.js`,
   `support/viewer-forecast.js`) give, where a fixture states none, capacity
   share 1, penalty 1 for every count, no background, a large memory
   allowance, copy resource `torrent-thread-reads`, and each track's readings
   the scope of every track of the fixture that has readings (what those
   fixtures meant: measured with the viewer's tracks running and nothing
   else). A fixture whose tracks then end at different times needs costs; the
   test writer gives each such fixture the costs its figures imply and lists
   them in the test plan. Commit
   `test(forecast): AC-1 AC-2 AC-3 AC-4 AC-L shared processor, copy and memory #ttv-257`.
3. [ ] Implementer, worktree from the test commit
   (`git worktree add ../proxy-ttv-257-impl <test-sha>`): design §5 A3 check
   first, then §4.1–§4.9 in order, one commit per step, each passing the
   pass/fail command; removes each `todo` it makes pass.
4. [x] Reviewer: one reviewer, every lens; design §4 against the diff; no new
   dependency expected (A03). Round 1 on head de76421b: request changes
   (torrent-tv/proxy#115).
5. [x] Planner: amendment after review round 1 (design §4.2.3, §4.4.1,
   §4.4.4, §4.6 stages 3–5, §4.7.4.2–5, §4.9, §5 A6, §6 L5; the scenarios
   added to the spec; the server section below).
6. [ ] Test writer, round 2 (skill `writing-tests`): tests for the scenarios
   the amendment added or changed, marked `{ todo: '<AC id>' }` and shown to
   fail at the PR head for their AC's reason; the fixtures that state
   `heldBytes`, `heldInputs` bytes or `resources.memory.{allowedBytes, heldBytes}`
   (`support/request-demand.js` `withResourceFacts`, `support/run-facts.js`,
   `helpers/admitted-input.js`, `support/viewer-forecast.js`) state a ledger and
   holds instead, with the same figures; scheduler tests give a stub memory
   rule; `support/whole-film-forecast.js:322`, `:342` still name
   `encode-rate-unavailable` and follow the forecast. The test plan gains the
   rows of the new scenarios, and its rows that name `heldBytes` are restated
   with holds. Commit
   `test(forecast): AC-1 AC-2 AC-3 AC-4 one owner of encoder-input memory #ttv-257`.
7. [ ] Implementer, round 2, on `ttv-257-pr` from the round-2 test commit:
   design §4.2.3 (ledger, hold ids, `claimOf`, the store on the ledger's
   functions), then §4.4 items 1, 3, 4, §4.6 stages 3–5 and item 5
   (`SAME_TIME`), §4.7.4 items 2–5, §4.9; one commit per step, each passing
   the pass/fail command.
8. [ ] Reviewer, round 2: the round-1 findings against the new head.
9. [ ] Merge, release (rule 10 of meta `AGENTS.md`), Home Assistant field
   check of design §4.8, result on the issue.
10. [ ] Server: viewer text of the forecast's reasons (section below), after
    the add-on release that carries this proxy.

### Round 3: the field check of 2026-12-19 (design §1.3, §4.10)

11. [x] Planner: design §1.3, §2 item 2, §3, §4.4.4, §4.6 item 6, §4.7.6,
    §4.7.8, §4.7.9, §4.8, §4.10, §4.11, §5 A4, §6 L6; the spec's round-3
    scenarios; this section and test plan section 6.
12. [x] Test writer, round 3 (skill `writing-tests`), on
    `feat/ttv-257-field-fixes` from the planner's commit: test plan section 6
    filled; a test per round-3 scenario, marked `{ todo: '<AC id>' }` and shown
    to fail at the planner's commit for its AC's reason; the round-2 test of
    "Two runs of one output are alive" (1 s) restated with the new figures;
    fixtures that give `resources.processor.background` with an output of a
    forecast track, or `capacityShare` from `left()`, follow design §4.4.4 and
    §4.11. Commit
    `test(forecast): AC-1 AC-4 AC-L a live run is its track's work, tail holds named #ttv-257`.
13. [ ] Implementer, round 3, worktree from the round-3 test commit
    (`git worktree add ../proxy-ttv-257-r3-impl <test-sha>`): design §4.10
    steps 1–5 in order, one commit per step, each passing the pass/fail
    command; removes each `todo` it makes pass.
14. [ ] Reviewer, round 3: one reviewer, every lens; design §4.10 against the
    diff; the hand-calculated figures of the round-3 scenarios against the
    tests.
15. [ ] Merge, release (rule 10 of meta `AGENTS.md`), Home Assistant field
    check of design §4.8 item 3, result on the issue.
16. Reported to the coordinator, not in this change: `host-load` readings
    over 100 % of the machine make the availability unknown 22 times in
    15 minutes (design §4.11, last paragraph); `encoder-run-stopped` answered
    during the seek wait (20:46:38.886–20:46:47.840, `client-2.log`
    20:46:39.141).

### Round 3, review round 1 (proxy#120, head 392e8f80)

Branch `feat/ttv-257-field-fixes-r2` from 392e8f80.

17. [x] Planner: design §4.7.8 item 5 (finding 1: a suspended run with a
    window piece), §4.8 item 3.3 (finding 4: "has `<n>` entries"), §4.10
    step 6, §4.12 (finding 2: a tail hold is the wait the encode orchestrator
    is told); the spec's scenarios "A suspended run of a track's output is
    named, not scheduled" and "A tail hold is the wait the encode orchestrator
    is told"; this section and test plan section 7.
18. [x] Test writer (skill `writing-tests`), from the planner's commit: test plan
    section 7 filled; a test per row, in `forecast-resources.test.js` and
    `run-admission-forecast.test.js`. Finding 3 (`holdingTail` in the page's
    answer) is the one row expected to fail at 392e8f80, marked
    `{ todo: 'AC-L' }`. The other rows pass at 392e8f80 and are guards. Commit
    `test(forecast): AC-1 AC-L a suspended run is named, a tail hold is the orchestrator's wait #ttv-257`.
19. [ ] Implementer, from the test commit: design §4.10 step 6, one commit:
    finding 3, `delete forecast.holdingTail` beside `delete forecast.holdingRun`
    (`ViewerRequests.js:1371`); finding 5, the comments at
    `playback-readiness.js:677–678`, `:1861–1863` and `:1968` say a main chain
    per track and one per live run that makes a window piece, as
    `docs/playback-start-forecast.md:259–273`; finding 1, a comment at the
    `encoder-run-stopped` check (`:2123`); finding 2, one sentence in
    `docs/playback-start-forecast.md` and the `patch` changeset: a tail hold
    by production tells the encode orchestrator the tail's first piece not
    made. Removes the `todo` it makes pass.
20. [ ] Reviewer, review round 2: the diff of tasks 18–19 against design §4.7.8
    item 5, §4.10 step 6 and §4.12; the reviewer's observation that run chains
    take `facts.runs` in start order is answered by `liveRunsOf`, sorted by
    `from` (`encode-run-state.js:495–508`).
21. [ ] Merge, release, Home Assistant field check: task 15.

## Server: viewer text of the forecast's reasons

The waiting screen shows `unavailable.get(readinessReason)`, the reason the
proxy's forecast names, or "Required playback measurements are unavailable"
for a reason it does not map (`torrent-tv/server`
`public/domain/waiting-text.js:265–286` at origin/main 69bb619). This change
removes `encode-rate-unavailable` from the proxy (design §4.7.1) and adds
resource reasons, so the server changes with it (meta `AGENTS.md` Process
rule 3). It merges after the add-on release that carries this proxy (Process
rule 3: a server change needing a new proxy answer merges after it).

Reasons the proxy's forecast names after this change that the map does not
map (origin/main 69bb619), with the code that names each (PR head de76421b and
this amendment). The texts are proposed product wording, in the style of the
map's entries; the owner decides them.

| reason | named by | proposed text |
|---|---|---|
| `processor-cost-unavailable` | `resource-schedule.js:302` | This processing configuration has not been measured |
| `processor-allocation-unavailable` | `resource-schedule.js:278` | This proxy's share of the processor has not been measured |
| `copy-resource-unavailable` | `resource-schedule.js:261` | The service that copies source data for processing is not known |
| `copy-service-unavailable` | `resource-schedule.js:270`, `playback-readiness.js:1711`, `:2023`, `:2035`, `:2117` | Copying source data for processing has not been measured |
| `encoder-memory-unavailable` | `resource-schedule.js:115` | The memory this proxy can give to processing is not known |
| `encoder-memory-release-unknown` | `resource-schedule.js:225` | Processing waits for memory that other work holds |
| `encoder-memory-charge-unavailable` | design §4.2.3 item 5 (new) | The memory this track's processing needs is not known yet |
| `encoder-memory-admission-pending` | `playback-readiness.js:2113` | Processing waits for memory, and how much it needs is not known yet |
| `resource-facts-unavailable` | `playback-readiness.js:628` | This proxy's processor and memory state is not available |
| `run-open-unavailable` | `playback-readiness.js:2022`, `:2034`, `:2115` | Starting the media processor has not been measured |
| `encoder-run-stopped` | `playback-readiness.js:2021` | Media processing for this track is paused |
| `encoder-input-path-unknown` | `playback-readiness.js:2114` | How this track's source data is read for processing is not known yet |
| `first-required-media-ranges-unavailable` | `playback-readiness.js:414` | The byte ranges of the first media segments are not available yet |
| (removed 2026-12-21 by `unmapped-tail-delay`, torrent-tv/meta#239: the delay of a tail with no source map is published) | | |
| `request-demand-unavailable` | `request-demand.js:340` | The player's segment requests have not been reported |
| `request-demand-invalid` | `request-demand.js:347–414` | The player's segment requests could not be read |
| `request-demand-inconsistent` | `request-demand.js:452`, `:470`, `:484`, `:537` | The player's segment requests do not match what was sent |
| `request-release-unavailable` | `request-demand.js:389`, `:403`, `:427`, `:433`, `:461` | When the player asks for its next segments is not known yet |
| `playlist-release-unavailable` | `request-demand.js:450` | The size of the player's next playlist is not known yet |
| `init-size-unavailable` | `request-demand.js:478` | The size of a track's initialization segment is not known yet |
| `competing-demand-size-unavailable` | `request-demand.js:535` | The size of other data sent to the player is not known yet |

The request-demand, media-range, tail-address, run and copy-service reasons
are named on proxy main 1fa52423 already; the resource and memory reasons are
new with this change.

1. `public/domain/waiting-text.js`: remove the entry `encode-rate-unavailable`
   (`:272`); add one entry per row above.
2. `test/waiting-text.test.js`: the test at `:5–10` takes
   `processor-cost-unavailable` in place of `encode-rate-unavailable`, with the
   same three assertions; one table-driven test asserts, for every row above,
   that the last line of `formatWaitingText({ readinessReason })` is the row's
   text, and that `encode-rate-unavailable` now gives "Required playback
   measurements are unavailable".
3. A `patch` changeset; one commit
   `fix(server): say the forecast's processor, copy and memory reasons #ttv-257`,
   a pull request approved by the reviewer agent, merged after the add-on
   release that carries this proxy.

Observed, outside this change: `download-schedule-unavailable` (`:274`) is
named nowhere in the proxy's `services/` or `routes/` at main 1fa52423
(`git grep`); the server keeps the entry unless the coordinator adds its
removal here.

## Test plan

Written by the test writer (skill `writing-tests`), from the issue and this change only.

### 1. Scope and risk

Files in scope, with their tests:

| file | tests |
|---|---|
| `services/viewer/resource-schedule.js` (new) | `resource-schedule.test.js` (scheduler alone, plain values and generators) |
| `services/viewer/playback-readiness.js` | `forecast-resources.test.js` (through `predictPlaybackReadiness`); existing `playback-readiness*.test.js`, `forecast-tail.test.js`, `run-admission-forecast.test.js` etc. run on shared fixtures that now carry resource facts |
| `services/encode/quality/EncodeCost.js` | `encode-cost.test.js` |
| `services/encode/EncodeInputs.js` | `encode-inputs-admission-of.test.js` (`copyResource`, `heldBytes`, `minimumBytes`, `memoryOf`), `input-copy-while-open.test.js` (busy-period capacity and `beside <k>`) |
| `services/encode/EncodeOrchestrator.js` `runningOutputs`, `EncodeRuns` scope, `SpeedReadings.note` | `encode-orchestrator.test.js`, `speed-reading-scope.test.js` (real `EncodeRuns`), `speed-readings.test.js` |
| `services/server/ViewerRequests.js` (`trackRateReadings`, resource facts, `unavailableInput`, `#sayHolding`) | `viewer-requests-admission.test.js` (`trackRateReadings`), `run-admission-forecast.test.js` (the real manager: memory, live-run holds, minimum bytes, scope, cost, blocked event, holding line) |
| `services/server/wire-outputs.js` | `composition-root-states-no-facts.test.js` (existing, must stay green) |

Out of scope: the link schedule, source arrivals, the browser's processing and the
continuity constraints (design section 7, not changed; their existing tests run as part
of the pass/fail command); `docs/` and the changeset (review, AC-P); the `ProcessorBudget`
and `contention.js` arithmetic (unchanged, read through `penaltyFor`); the Home Assistant
field check (`design.md` 4.8) and a per-device copy split (L3).

Depth per risk area: the allocation arithmetic (processor sharing, copy sharing, memory
admission, effective against intrinsic) is high risk: every spec scenario, and the
boundaries (exact room, one byte less, zero rate, a cost of 0, negative or NaN, a
missing copy key alone and overlapping, a scope in another order, a different count of
one output). Memory is renewable admission only: high. Plumbing of facts (`ViewerRequests`,
`EncodeInputs.admissionOf`) is medium: the main case and one negative each. Nothing here
starts or touches a torrent (see 2).

### 2. Types and levels, with the runner command

All tests are `node:test` in `test/no-torrent/`, run under the refusing guard. One file:

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js
```

Torrent check (static, before any run): the hook of the agents (`bots/claude-hook.mjs` in `meta`) reads each test before it is written or run.
No test constructs a torrent pool, worker or client; `EncodeRuns` is built by the manager
helper with fakes for resolution and reads and an encoder path that names no program
(`speed-reading-scope.test.js`).

| AC | level | where |
|---|---|---|
| AC-1 | unit (scheduler), integration (forecast) | `resource-schedule.test.js`, `forecast-resources.test.js` |
| AC-2 | unit, integration | the same; `encode-inputs-admission-of.test.js`; `run-admission-forecast.test.js` (memory and holds through `ViewerRequests`) |
| AC-3 | unit and integration | `resource-schedule.test.js`, `forecast-resources.test.js`, `encode-cost.test.js`, `speed-readings.test.js`, `speed-reading-scope.test.js`, `encode-orchestrator.test.js`, `viewer-requests-admission.test.js`, `input-copy-while-open.test.js`, `run-admission-forecast.test.js` |
| AC-4 | unit, integration | `resource-schedule.test.js`, `forecast-resources.test.js`, `run-admission-forecast.test.js` (blocked event) |
| AC-L | integration | `run-admission-forecast.test.js` (recording logger on the real manager, one output and, for the memory wait, two: `pollForecast` option `audio`) |

### 3. Case coverage (one row per spec scenario, then boundaries)

Figures are the spec's; every expected number is hand-calculated in the test's comment.

| AC | spec scenario | tests |
|---|---|---|
| AC-1 | Two encodes at once (both 2 s, `maxMachineShare` 1) | scheduler: two encodes; forecast: picture and soundtrack at once |
| AC-1 | A measured penalty (2.5 s) | scheduler and forecast; forecast also says `penaltyMeasured` true, and false when no penalty was measured |
| AC-1 | A background encoder (2 s) | scheduler and forecast |
| AC-1 | Different resources overlap (1 s; 2 s and 2.5 s) | scheduler and forecast |
| AC-1 | Two copies on one copy service (2 s, 3 s; two keys 1 s, 2 s) | scheduler and forecast, both keys |
| AC-1 | The tail shares the processor (10 s) | scheduler and forecast |
| AC-1 | boundaries | capacity share 0.5 gives 0.5x and use 0.5; `until`, `delay`, `all` add no work |
| AC-2 | The soundtrack ends first (1 s, 2 s) | scheduler and forecast; a job started later is handed the capacity |
| AC-2 | Admission waits for a release (admitted 1 s, starts 2 s, ends 2.5 s) | scheduler (the room at each call), forecast with the soundtrack's live run, and with the same bytes as a prepared stretch; the figures that make the held piece's production hold the start (source arrival 0.5 s, reserve 1 s) give `holdingRun.memoryWaitSeconds` 0.5 (the spec's 1 s needs the picture's only piece to hold by its production, which a delivery of the same instant wins; see report) |
| AC-2 | Memory only a foreign output could free | scheduler and forecast: `encoder-memory-release-unknown` with `{resource, term, trackId}`; `run-admission-forecast.test.js` through `ViewerRequests` |
| AC-2 | A packets run holds the input ahead (pieces 0 and 1 from 0 s, 1 and 2 from 0.5 s, 2 from 1 s; soundtrack admitted at 1 s) | forecast: live packets run of three 4 MB pieces, soundtrack run of 3 MB, allowance 10 MB, snapshot `heldBytes` 8 MB all of it the picture run's own inputs (its live run `heldBytes` 8 MB); a hold of one piece would give 0 s |
| AC-2 | The input ahead does not fit (piece 1's input taken at 0.5 s by the same run, no opening) | forecast: live packets run with `heldInputs` [piece 0, 4 MB], 5 MB held by another output, pieces of 1 s and 4 s so piece 1 holds the start: it ends at 2.5 s, delay 1.5 s (a new run with its opening would give 2 s) |
| AC-2 | boundaries | room exactly the first piece admits at once, one byte less does not; the stretch is the pieces that fit; a request with a stated minimum; room unknown is `encoder-memory-unavailable`; a reservation is not given twice |
| AC-2 | facts | `admissionOf` says `copyResource`, `heldBytes`, `minimumBytes`; `memoryOf()` says allowance and holdings and changes nothing; a live run's `heldBytes` is its own |
| AC-3 | Measured together, used together, then alone (1 s, 1.64 s) | scheduler and forecast, scope order irrelevant, scope of another set not used, scope with a background run, rate 0 is infinity |
| AC-3 | A soundtrack's own cost (0.125) | `encode-cost.test.js`; with no measured penalty 1 / 1.28 less 0.5; a reading beside another encoder is not an alone speed; one alone is |
| AC-3 | Readings of one scope only | `trackRateReadings`: newest scoped reading's scope, order and duplicates, none scoped gives the seed and no scope |
| AC-3 | Busy-period copy capacity (3000 bytes/ms) | `input-copy-while-open.test.js`: overlap, a gap is not copying time, an unfinished period is not kept, `beside <k>`, alone as before |
| AC-3 | scope of a reading | `SpeedReadings` keeps it (array, null, absent, copy); `EncodeOrchestrator.runningOutputs` (one entry per run, parked and leaving excluded); a real `EncodeRuns` run sets it or null when the set changed |
| AC-3 | field | the held piece says `processorModel`, `processorSpeed`, `runningOutputs` |
| AC-4 | Soundtrack cost unknown | scheduler, forecast, and through `ViewerRequests` (one `forecast-blocked` event with the track, piece and reason) |
| AC-4 | Background cost unknown | scheduler and forecast, with `outputs` |
| AC-4 | Copies without identity | scheduler and forecast; one copy alone needs none; a key with no capacity is `copy-service-unavailable` |
| AC-4 | No resource facts | forecast: `resource-facts-unavailable`, term `resources`; scheduler: no processor facts, and a cost of 0, negative or NaN |
| AC-L | holding line | `; processor intrinsic 2.00x with 1 running`; `; memory admission waited 1.00s` in a two-output manager scenario (soundtrack's live run holds 6 MB of 10 MB from the source's arrival at 0.5 s and releases at 1.5 s; the picture's run asks at 0.5 s, admitted at 1.5 s); no `memory admission waited` where there was none |

Not covered, with the reason: the A3 check (design 5) and L1 to L3 are recorded limits, not tests.

### 4. Rules and exit

1. Every new test is marked `todo` with its AC and fails now for its AC's reason. Command:
   the file command above with `--test-reporter=tap`; expected: each `not ok ... # TODO AC-n`
   shows a wrong number from the old per-track model, a missing field
   (`copyResource`, `memoryOf`, `runningOutputs`, `scopeOutputs`, `scope`,
   `resourceAllocation`, `holdingRun.processorModel`), a missing reason, or, for
   `resource-schedule.test.js`, the missing module `services/viewer/resource-schedule.js`.
2. Tests that pass now and must go on passing (alone-speed kept, a lone copy is its own
   rate, an idle gap is not copying time, no memory wait line) carry no `todo`.
3. Deterministic: no timers; `EncodeInputs` has a test clock; the scheduler has no clock.
4. Fixtures changed so that the shared helpers give each fixture the resource facts it
   meant (`support/request-demand.js` `withResourceFacts`; `support/run-facts.js`,
   `helpers/admitted-input.js`, `support/viewer-forecast.js` `priceByProjection`, `liveRun`
   `heldBytes`, `pollForecast` options `scope`, `projected`, `memory`):
   capacity share 1, penalty 1 for every count, no background, memory without bound, copy
   resource `torrent-thread-reads`, each track's readings scoped to every track of the
   fixture that has readings, and a cost of `1 / speed of the readings` (or of the
   stubbed projection) so a track left alone after another ends is made at the speed
   the fixture states. These fixtures meant one rate per track and their answers do not change.
5. Exit: the pass/fail command of this file; `npm test` is run by CI.


### 5. Round 2: the memory ledger and its holds

Written by the test writer after the amendment of design 4.2.3, 4.4, 4.6 and 4.7.4. Every expected figure names the
design rule it follows. Fixtures: `support/memory-facts.js` (ledger, real rule `realMemory`, `sharedClaimOf`; the
stand-in `unboundedMemory` and `fixtureClaimOf` for fixtures that are not about memory); `heldBytes` of runs and prepared stretches became `hold`, a
packets run's `heldInputs` are `{ piece, hold }`; `pollForecast` gains `readingSpeed` and `running`;
`liveRun` takes `hold` and `heldInputs`. `support/whole-film-forecast.js` names `processor-cost-unavailable`.

| AC | scenario | test | rule behind the figures |
|---|---|---|---|
| AC-2 | A release frees only what no one keeps (owned: 0 then 40; not owned: 0 then 60) | `memory-ledger.test.js` | 4.2.3 item 1.3: a part left unpinned is discarded unless common and its file owned |
| AC-2 | A claim is charged only the ranges not held (70, header 0, deferred 70, 90 held) | `memory-ledger.test.js` | item 1.2: charged = bytes no part covers; `copySplitOf` over each file's claim ranges: with 2+ ranges the missing bytes inside the largest range are deferred, the rest read before the answer |
| AC-2 | A claim of one range is read before the answer (60 bytes: header 60, deferred 0) | `memory-ledger.test.js` | item 1.2: `copySplitOf` defers nothing for a one-range claim; a "header 0, deferred N MB" run in a forecast test claims its file's held common range (charged 0) and its N MB media range (the larger, read after the answer), the common bytes added to the allowance, so the stated figures hold |
| AC-2 | A refused whole reservation keeps its trim in the schedule (30 free after the trim, 40 refused, a shared claim of 30 admitted at 0 s) | `resource-schedule.test.js` | 4.6 stage 3: the scheduler keeps the trimmed ledger of a refused whole claim, as `#hold` does |
| AC-2 | Unused shared parts make room only for a whole reservation | `memory-ledger.test.js` | item 1.2 (no trim) against 1.1 (trim until parts fit `allowed - wholes - bytes`); a refused whole keeps the trim |
| AC-2 | Boundaries: exact room, one byte over, capacity, pinned or loading parts, input not written, unknown hold frees 0 | `memory-ledger.test.js` | items 1.1 to 1.3 |
| AC-2 | A file read from disk is not charged; `claimOf` of packets, copy, PCM, no common ranges, no input | `encode-inputs-admission-of.test.js` | 4.2.3 item 3 |
| AC-2 | The ledger answers as the store admits (70 charged and reserved; 85 refused and `needs-memory`); `memoryOf()` shape; hold ids; a prepared stretch names its hold | `encode-inputs-admission-of.test.js` | items 1, 2 |
| AC-2 | Lease and reservation holds on inputs | `original-input-sharing.test.js`, `admitted-input.test.js` | item 2 |
| AC-2 | Scheduler: `fits`, committed ledger, release frees the rule's answer, `releasing` exchange (granted 1 s, waiter 2 s), no claim takes no memory | `resource-schedule.test.js` | 4.6 stages 3 and 4 |
| AC-4 | Unknown memory stays unknown after a release | `resource-schedule.test.js`, `forecast-resources.test.js` | 4.6 stage 4 |
| AC-2 | Second run on a file whose header is held (admitted 0 s, copy 1 s, made 1.5 s) | `forecast-resources.test.js` | 4.2.3 fact 3: 7 MB charged against 8 MB of room; 7 MB / 7 MB/s; 1 s of work at cost 0.5 is 0.5 s |
| AC-2 | Shared ranges with two owners (L1 frees 0 at 1 s; L2 frees S at 2 s; admitted 2 s; made 3.5 s) | `forecast-resources.test.js` | item 1.3: pins; soundtrack 3 s of work at 1x for 1 s then 2 s at 2x |
| AC-2 | Prepared packets input given back with its piece (soundtrack admitted 0.5 s, made 2 s; piece 1 made 3.5 s) | `forecast-resources.test.js` | 4.7.4.3; 1 s of work alone at 2x is 0.5 s; copy 7 MB / 7 MB/s is 1 s |
| AC-2 | Former memory scenarios restated with holds (header-held, input ahead, ahead does not fit, prepared, foreign, exact room, stretch that fits, minimum), a run or packets run that names no hold | `forecast-resources.test.js`, `run-admission-forecast.test.js` | figures unchanged; whole reservations of 6 MB, 4 MB + 4 MB, 5 MB |
| AC-4 | A claim that cannot be stated is named (`pcm-normalization`, `common-ranges`) | `forecast-resources.test.js` | 4.7.4.4 |
| AC-1 | Two runs of one output are alive (1 s, not 0.5 s) | `run-admission-forecast.test.js` | 4.4.4: multiset; speed 1 / (0.5 + 0.5) = 1x |
| AC-3 | Readings of no scope keep the run's measured progress (captures; delay 0, not 0.8333 s) | `viewer-requests-admission.test.js`, `run-admission-forecast.test.js` | 4.4.1: scope chooses only the summary; piece 10 ends at 1 / 1.2 s, before the player needs it |

### 6. Round 3: a live run is its track's work, tail holds named, unknown capacity

Each row names its test files and the rule behind its figures; figures are the
spec's, hand-calculated there and rechecked against the rule named here (lesson
meta#531). A test marked `todo` fails at the planner's commit for the reason in
the last column; the others pass there and guard the behaviour the change keeps.
Command for one file: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`.

Figures of the two scenarios that go through `ViewerRequests` with pieces are
the spec's times 60: the near window is the output geometry's own
`LOOKAHEAD_PAUSE_SECONDS` (120 s, `wire-outputs.js:233`), so a film whose tail
starts after two pieces has pieces of 60 s, the reserve is one piece, and costs,
shares and penalties are not times. At fa8e6a4d the tail-hold fixture gives the
delay 660 s (11 s times 60) held by "audio #1" (the window's last piece), which
confirms the figures.

| AC | scenario | test | rule behind the figures | fails at the planner's commit because |
|---|---|---|---|---|
| AC-1, AC-2 | Two runs of one output are alive (background empty; penalties 0–2; piece 0 at 1.25 s with 2 running, piece 1 at 1.75 s with 1 running) | `forecast-resources.test.js` (the times: delay 1.25 s, `intrinsicSeconds` 1.75); `run-admission-forecast.test.js` (round 2's test restated: `penaltyFor` asked for 0, 1, 2 others, `background` empty, delay 1.25 s) | §4.6 item 1: speed 1 / (p x (Σc + B)) = 1 / (1.25 x 1) = 0.8x for both chains; piece 0 at 1 / 0.8 = 1.25 s; piece 1 has 2 - 1.25 x 0.8 = 1 s left at 1 / 0.5 = 2x: 1.75 s; §4.7.8 items 1–2; §4.4.4 (penalties up to running 2 + tracks 1 - 1) | the second run is background and one chain (delay 0.5 s in the plain forecast, 1.5 s through the viewer; penalties asked for 0 and 1) |
| AC-1 | Background is only other outputs' runs (`["other", "other"]`, 0.5; penalties 0–6) | `run-admission-forecast.test.js` | §4.4.4: running `[video, other, video, audio, other]` less the entries of tracks `video` and `audio`; 0.25 + 0.25 = 0.5; penalties up to 5 + 2 - 1 = 6 | `penaltyFor` asked for 0 to 4 |
| AC-1 | A handoff of the picture does not hold the soundtrack's tail (both tails at 10 s; no tail hold; 14 s and 3 s at fa8e6a4d) | `run-admission-forecast.test.js` (through `ViewerRequests`, pieces of 60 s: the field's defect is the background built there); `forecast-resources.test.js` (plain values, background empty: guard, passes at the planner's commit) | §4.6 item 1: 0.75 / (1.25 x (0.1 + 0.5)) = 1x, both tails 10 s (600 s) end at 10 s; the film leaves 12 - 1 = 11 s (660 s); §4.4.4, §4.7.8 item 4. With the old background `[video]`: 0.75 / (1.5 x 0.7) = 0.7143x, 14 s, hold 3 s (180 s; measured at fa8e6a4d: 179.99999 s) | through the viewer: delay 180 s, the tail holds. Plain values: passes (no chain is built for runs of tail pieces) |
| AC-1, AC-2 | boundaries: a live run ending inside the window releases its hold after its last piece and the main chain does not release it again; a new run after a run chain is admitted when that chain's last piece is made (`after`); a run reaching past the window releases its hold at the main chain's end; one live run alone gives today's times | `forecast-resources.test.js`: two runs of the soundtrack (holds 3 MB each, 10 MB allowance, the picture's run needs 5 MB, 4 free): both end at 1 s at 1 / (1 x (0.5 + 0.5)) = 1x, admitted at 1 s; a run for piece 1 admitted at max(1, 0.5) = 1 s, opening 2 s, made at 3.5 s; the run over all 4 pieces releases at 2 s (the tail's end at 2x), not 1 s; one run, 3 pieces, 0.5 s each | §4.7.8 items 1–3; §4.6 item 4; "no second release by the main chain" has no observable beside the memory times and is not tested alone | run-ending-inside: one chain gives 0.5 s. The other three pass (guards) |
| AC-L | A tail hold names the tail (`holdingBy`, `holdingTail`, no `holdingRun`; the exact line; `segment` null without ` from #`) | `forecast-resources.test.js` (`holdingBy`, `holdingTail`; `segment` null with no `tailSegments`); `run-admission-forecast.test.js` (the exact line, pieces of 60 s: 660, 1440, 840, 720 s) | §4.6 item 1: 0.25 / (1 x 0.5) = 0.5x; tail work 14 - 2 = 12 s from 0 s to 24 s; §4.7.9: segment is the tail's first piece not made (2); delay 24 - (14 - 1) = 11 s | `holdingBy` has no `stage`, names piece 1 (the window's last) |
| AC-L | boundaries: a window hold keeps `; run` and `; processor`; a tail source or delivery hold says the tail form without `; tail work`; a repeated line with another stage is said again | `forecast-resources.test.js` and `run-admission-forecast.test.js`: a window hold (soundtrack piece 1 not made, source at 0.5 s so its production holds) says `stage` window, `; run`, `; processor`, no `tail`. Not tested: the tail source or delivery hold (the fixture's link and sources do not make one hold) and the repeated line with another stage (its key is private to `ViewerRequests`; the reviewer reads it) | §4.7.9; §4.8 item 1 | `stage` missing |
| AC-L | The readiness line states what the processor model rests on (`effectiveSeconds` 1, `intrinsicSeconds` 0.64; `background`; `readingScope`; `readingsByScope`) | `resource-schedule.test.js` (seconds, a copy-only interval adds neither, a zero rate adds nothing); `forecast-resources.test.js` (seconds through the forecast); `run-admission-forecast.test.js` (the line's `background`, `readingScope`, `readingsByScope`, seconds 1 / 1.28 effective) | §4.6 item 6: 1.28 s at 1.28x = 1 s effective, 1.28 s alone at 2x = 0.64 s intrinsic; §4.8 item 2: the newest reading with a scope names it (2x in `{video}`, 1.28x in `{audio, video}`, two of no scope: 1, 1, 2) | the fields are missing |
| AC-4 | An unknown share of the machine is named (`leftKnown` null, `left` 1; `processor-allocation-unavailable`, term `capacity`; effective case answers; known 0.3) | `processor-budget.test.js` (`leftKnown`); `forecast-resources.test.js` (reason, term, the effective case answers: guards, the scheduler already does this); `run-admission-forecast.test.js` (`capacityShare` from `ViewerRequests`; known 0.3 is a guard) | §4.11; §2 item 1: an effective interval needs no capacity. The unavailable answer carries `capacityShare` null or no share (the tests accept both) | `leftKnown` is not a function; the viewer hands the forecast 1 |

Fixtures changed (listed by the test writer):

1. `support/viewer-forecast.js` (`pollForecast`): options `readings`, `availability`
   (the whole machine, known, by default: the viewer now needs a known share),
   `penalties`, `prices`, `penaltyCalls`, `made`, `pieceSeconds`, `audioOpen`;
   `audio.readings`. `SESSION_ID` is exported.
2. `helpers/manager.js`: option `availability` and `WHOLE_MACHINE`, passed by the
   four files that forecast through a manager with no host load
   (`readiness-browser-processing`, `speculative-hold`, `viewer-forecast-parity`,
   `viewer-requests-request-demand`): with `capacityShare` from `leftKnown()` their
   forecasts named an unknown capacity (18 tests of four files, checked by a temporary
   `ViewerRequests` change, restored); their expectations are unchanged.
3. `forecast-resources.test.js`: `trackOf` option `tailFrom` (the track's
   `tailSegments`), `scene` option `resources.count` (penalty entries),
   `capacityKnown` from the share.
4. No fixture states a background with an output of a forecast track: none
   changed for that.

Round 2's test "two runs of one output alive count as the track and one
background run" is replaced by "two runs of one output alive are the picture's
work, not background" (marked `todo`): its premise, the second run as background,
is what round 3 removes.

### 7. Round 3, review round 1: a suspended run, a tail hold's wait, the page's answer

Figures are the spec's; the first row's answer was measured by the planner with
`predictPlaybackReadiness` on plain values at 392e8f80 (design §4.7.8 item 5) and
rechecked by the tests.

| AC | scenario | test | rule behind the figures | fails at 392e8f80 because |
|---|---|---|---|---|
| AC-1 | A suspended run of a track's output is named, not scheduled (`encoder-run-stopped`, video #1; the same with a third piece; run A suspended: #0) | `forecast-resources.test.js`, three tests (pieces [1, 2] and [1, 2, 1], cost 0.5, penalty 1.25 for one other, table of 2 entries) | §4.7.8 item 5: a run chain stops at its first piece to make when its run's state is `"stopped"` (`playback-readiness.js:2123`), before any resource; the table is running 1 + tracks 1 - 1 = 0..1 others, so scheduling run B would need 2 others | it passes: a guard (mutated: the check removed, 5 tests fail) |
| AC-L | A tail hold is the wait the encode orchestrator is told (`{ address: audio, index: 2 }`) | `run-admission-forecast.test.js` (host `noteViewerWaiting` recorded, pieces of 60 s as in section 6) | §4.12; §4.7.9: `segment` is the tail's first piece not made | it passes: a guard (mutated: tail piece - 1, or no tail wait: the test fails). The `index` null case for no mapped piece is not tested here: the manager's geometry always lists the tail's pieces, so the fixture cannot map none; `noteViewerWaiting` reading a non-integer as no wait is `EncodeOrchestrator.js:686–690` |
| AC-L | The same: `holdingTail` and `holdingRun` are not in the page's answer | `run-admission-forecast.test.js` | §4.10 step 6, finding 3; proposal "Impact": no contract with the browser changes | `holdingTail` is in the answer (`ViewerRequests.js:1370–1371` deletes only `holdingRun`); marked `todo` |
