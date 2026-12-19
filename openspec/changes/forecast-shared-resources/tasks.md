# Tasks: forecast-shared-resources (torrent-tv/meta#257)

Branch `feat/ttv-257-forecast-resources`. No check on this Mac starts a real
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
  test/no-torrent/composition-root-states-no-facts.test.js
```

The first two files are new; the rest are the existing tests of the touched
modules and every file that calls `predictPlaybackReadiness`
(`grep -l "predictPlaybackReadiness\|predictWithReleasedDemand" test/no-torrent`).
CI runs the full no-torrent suite.

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-1 | Two jobs on a shared resource never receive more than its capacity; independent resources keep their overlap. | Spec scenarios of "Jobs on one resource never receive more than its capacity": the two-encode, penalty, background and two-copy cases in `resource-schedule.test.js` (scheduler alone) and the overlap, two-copy and tail cases in `forecast-resources.test.js` (through `predictPlaybackReadiness`). |
| AC-2 | Completion releases capacity and changes remaining completion times; admission respects actual memory reservations. | Spec scenarios of "Completion releases capacity and memory admits runs" in `resource-schedule.test.js` and `forecast-resources.test.js`; `EncodeInputs.admissionOf` states `heldBytes` and `minimumBytes` and `memoryOf()` the allowance and holdings (`encode-inputs-admission-of.test.js`); `ViewerRequests` sends `resources.memory` and each live run's `heldBytes` (`viewer-requests-admission.test.js`). |
| AC-3 | Already-contended service is not penalized twice; tests distinguish intrinsic and effective measurements with explicit scopes. | Spec scenarios of "An effective rate is used only in its own scope": the measured-together case in `forecast-resources.test.js`; the soundtrack's own cost in `encode-cost.test.js`; readings of one scope in `viewer-requests-admission.test.js` (`trackRateReadings`); a reading's `scopeOutputs` kept by `SpeedReadings` (`speed-readings.test.js`) and set or null by `EncodeRuns` with `EncodeOrchestrator.runningOutputs` (`encode-orchestrator.test.js`); busy-period copy capacity in `input-copy-while-open.test.js`. |
| AC-4 | Missing per-job cost or resource identity produces a named unavailable term. | Spec scenarios of "A missing cost, capacity, identity or release is named" in `resource-schedule.test.js` and `forecast-resources.test.js`. |
| AC-L | The holding line says the processor service and memory wait of the held piece. | `viewer-requests-wait-estimate.test.js` with a recording logger: `; processor intrinsic 2.00x with 1 running` and `; memory admission waited 1.00s` for the admission scenario's figures. |
| AC-P | Implementation and documentation are published. | Pass/fail command exits 0; CI `Required checks` green; `docs/playback-start-forecast.md` and `playback-readiness.js:1–20`, `:607–620` describe the shared resources (review); a `patch` changeset; no use of `encode-rate-unavailable` left in any repository beside meta (`grep -rn`); released by the release App (meta `AGENTS.md` Process rule 10). |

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
4. [ ] Reviewer: one reviewer, every lens; design §4 against the diff; no new
   dependency expected (A03).
5. [ ] Merge, release (rule 10 of meta `AGENTS.md`), Home Assistant field
   check of design §4.8, result on the issue.

## Test plan

Written by the test writer (skill `writing-tests`).
