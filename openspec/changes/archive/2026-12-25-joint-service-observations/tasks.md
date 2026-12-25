# Tasks: joint-service-observations (torrent-tv/meta#263, parent #185)

Branch `feat/ttv-263-joint-observations`. Pass/fail command: `npm test` in the
proxy, in CI. One test file locally:
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`.
Nothing here starts a torrent: plain values and the existing fakes only.

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-1 | The two-track example of design section 9, given as cuts and observations, yields exactly 4.21 s and 5.2 s with probability 1/2 each through `predictPlaybackReadiness`; no completion of mixed windows appears. Windows are cut and merged as the first requirement says. | unit, `test/no-torrent/completion-support.test.js`: scenarios of requirements 1 and 2 |
| AC-2 | Positive support: p/T weighted median. All zero: 0. Mixed: immediate probability and no point. | unit, same file: scenarios of requirement 3; `completionPointUnderRelativeLoss` keeps its tests in `playback-readiness.test.js` |
| AC-3 | A service without a matching sample or a shared window is named with its resource, track or source, and reason; no number. | unit, same file: scenarios of requirement 4; the list of services of design section 3 in `playback-readiness.test.js`, `firstServed` in `resource-schedule.test.js` |
| AC-4 | The answer has the support count, every completion with its window and the uncertainty; no completed wait is an input of the function; `ready`, `delaySeconds` and `reason` are unchanged; the implementation is published. | unit, same file; the existing forecast tests unchanged in CI; the npm version and the add-on release that carries it |
| AC-L | The log says the support or the unsupported services; the page's answer does not change and the request does not wait for a scenario; one support at a time; each scenario has its own turn and stops after the first required fragments; an action's next support runs only with at least twice the windows of its last one; an error in it is said and harms nothing. | unit with the `ViewerRequests` fakes, `test/no-torrent/readiness-completion-support.test.js`: scenarios of requirement 5 |
| AC-F | On the Home Assistant host, with the released version: open a film with a separate soundtrack, wait for the picture, seek forward once. Each of the two actions with a fresh forecast has a `completion support` line with either a support whose windows and probabilities are stated or a non-empty `unsupported` list, and no line says the support failed. The result states how many lines had a point from joint windows, how many were immediate (0), how many named each unsupported service, and the scenarios' count and time. | field, skill `ha-field-check`, sound muted; logs attached to the issue |

## Tasks

1. [x] Test writer: the test plan here, tests for AC-1 to AC-4 and AC-L marked
       `todo`, each shown failing for its reason.
2. [x] Implementer:
   1. `resource-schedule.js`: `scheduleResources` returns `firstServed` (design 3);
      a live run's remaining opening is noted when its chain comes to it.
      `link-schedule.js`: a transfer says `enteredPageAt` and `pageOrder`.
   2. `playback-readiness.js`: `scheduleProduction` passes it on by track;
      `predictPlaybackContinuity` notes the first download of a near piece and
      the planned arrivals and returns `firstRequiredServices`, made with the
      first stages right after the link schedule and ended at the entry of the
      last first required fragment; `stopAfter` returns there (design 5.1);
      the held test places a tail piece when it looks at it;
      `RateTrend.readings()`.
   3. `Viewer.js`: `bufferCaptureReceivedAt`. `ViewerPlaybackState.js`:
      `noteReport` and the cuts of a measurement state, the readings of a source.
   4. `completion-support.js`: `jointWindowsOf`, `completionOf` (support to
      answer) and `completionSupportOf` (design 4 to 6), with `stopAfter` in
      each scenario's input and `due` asked before the first. No clock and no log.
   5. `ViewerRequests.js`: note the cut, hand the observations, start the
      support after a fresh `predict` without awaiting it, decide by the
      windows of the action's last support whether scenarios run (design 7),
      the log, the deletions;
      `trackRateReadings` returns its `readings`. `wire-outputs.js`: hand the
      function in with the event-loop turn.
   6. Docs: `first-frame-wait-model.md` section 7 item 4 (the sentence that no
      forecast supplies the support), `playback-start-forecast.md` (the joint
      window, the event and what it excludes, where a scenario stops and what
      it costs), `logs.md` (the line), `layout.md` (the module).
   7. Changeset; archive this change in the commit.
3. [ ] Review: parity of `ready`, `delaySeconds` and `reason`; the cases of
       design 3 against the schedule; no unknown read as 0.
4. [ ] Merge, release, add-on update; AC-F.

## Test plan

### 1. Scope and risk

| Source | Tests |
|---|---|
| `services/viewer/completion-support.js` (new) | `test/no-torrent/completion-support.test.js` |
| `services/viewer/playback-readiness.js` (`firstRequiredServices`, `RateTrend.readings()`) | `playback-readiness.test.js`, the last block |
| `services/viewer/resource-schedule.js` (`firstServed`) | `resource-schedule.test.js`, the last block |
| `services/viewer/link-schedule.js` (`enteredPageAt`, `pageOrder`) | `link-schedule.test.js` |
| `services/viewer/ViewerPlaybackState.js` (`noteReport`) | `completion-support.test.js` |
| `services/viewer/Viewer.js`, `services/server/ViewerRequests.js`, `wire-outputs.js` | `readiness-completion-support.test.js` |

Shared fixture: `support/completion-scene.js`, the worked example of design section 9. Not tested here: the torrent worker,
encoder runs, HLS delivery, signalling and disk, which this change does not touch; the docs; publishing (AC-4) and AC-F.

Depth: high for the window cutting and the unsupported cases (a wrong one gives a number nobody observed) and for the
request's turns (the event loop); low for the log text.

### 2. Levels and commands

Unit and integration only, one file at a time:
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`. AC-1, AC-2: unit.
AC-3: unit (`completion-support`, `playback-readiness`, `resource-schedule`). AC-4: unit and the composed manager.
AC-L: the composed manager of `support/forecast-state-scene.js` with the forecast counted by
`support/predict-recorder.cjs`; source statistics, encoder readings and page reports are plain values.

### 3. Names and shapes the tests fix

1. `completion-support.js` exports:
   1. `jointWindowsOf(cuts, services)`: `cuts` are `{ clockEpoch, sentAt, receivedAt }`, oldest first; `services` are
      `{ clock: "page" | "proxy", finishedAt: number[] }`. Returns
      `{ clockEpoch, sentFrom, sentTo, receivedFrom, receivedTo }` per window, in any order.
   2. `completionOf(support)`: `support` is `[{ window, completionSeconds, probability }]`; returns the answer of design
      section 6 with that `support` and `unsupported: []`.
   3. `completionSupportOf({ input, predicted, observations, predict, turn, due, current })`, async. `predicted` is the
      fresh `predict(input)`; `turn()` is awaited before each scenario; `predict(scenarioInput)` runs it. `due(windows)`
      (optional) is asked once with the number of windows, before the first turn; `false` ends with `null` and no
      scenario. It is not asked where no scenario is needed. `current` (optional) is asked after each turn; `false` ends
      with `null` and no further scenario.
   4. A scenario's input has `stopAfter: "first-required-fragments"` beside the fields of design section 5.
2. `observations`: `cuts` (as above); `tracks`: `Map<track.id, readings>`, the `readings` of `trackRateReadings`;
   `sources`: `Map<source.serviceKey ?? source.id, { delivered, free }>`, each `RateTrend.readings()`; `link`: the link
   trend's `readings()`, `{ at, value, capture: { clockEpoch, completedAt } }`.
3. Answer: design section 6. A support `window` has `clockEpoch`, `sentFrom`, `sentTo` only. A service entry and an
   unsupported entry omit the fields they do not have (no `undefined`, no `null`). `unsupported` holds only the entries
   without support.
4. A forecast with no answer: one unsupported entry `{ reason, unavailableRun | unavailableResource |
   unavailableSource | unavailableDemand }`, the field the forecast gave, and no `service`.
5. `RateTrend.readings()`: the readings held, oldest first, `{ at, value, capture }`.
6. `ViewerPlaybackState.noteReport(state, { clockEpoch, sentAt, receivedAt })`; the cuts are `state.cuts`, oldest first.
   The look-ahead is the one `rateState` was given.
7. `trackRateReadings(...)` also returns `readings`: the measured readings it summarized, `[]` with a seed.
8. `netReport.bufferCaptureReceivedAt`.
9. `predictPlaybackReadiness(...).firstRequiredServices`, in any order. With `stopAfter: "first-required-fragments"` in
   the input the forecast answers `{ reason, firstRequiredSegmentsSeconds, firstRequiredServices }`, without
   `delaySeconds`, `ready` and `tail`; a refusal before the link is as without it.
10. `scheduleResources(...).firstServed`: `{ chains: Map<chainId, { effective, intrinsic, delay }>, copy }`, seconds from
    the snapshot, `null` for never.
11. `ViewerRequests` receives `completionSupportOf` and `eventLoopTurn` (`setImmediate` of `node:timers/promises`) in the
    host's `playbackReadiness`, beside `predict`, which runs the scenarios too; `wire-outputs.js` hands them in.
12. The log line is `completion support <session id> consumer=<id>: <n> scenarios in <ms>ms <the answer as JSON>`; of an
    error, `completion support failed <session id> consumer=<id>: <message>`. `readiness parts` and `playback readiness`
    are as before.
13. The request does not wait for a scenario: a test waits for the support through the turns it hands in and never
    through the answer. Where no scenario runs the line can be there before the answer.
14. `scheduleLink(...).transfers[]` have `enteredPageAt`, in seconds, and `pageOrder`, a whole number that grows in the
    order the page takes them; an unmeasured transfer has both.

Choices the specification does not state, fixed by a test: a forecast that answers `client-buffer-covers-end` returns
before any service is named, and its support is the held one (one entry, null window, 0).

### 4. Cases

1. Windows and cuts: each scenario of requirement 1; the boundary at a report's moment on both clocks; observations
   outside the cuts; no and one report; older intervals that make no window; a fragment loaded twice; a link reading
   placed by the page time and not by `at`; the look-ahead; a new page clock; the receipt time of a stale capture.
2. Scenarios: the worked example; fragments held, the whole film held; the replaced fields and nothing else; download
   summaries, delivered or unheld.
3. Point: positive, weighted by p/T, only immediate, mixed, one window.
4. Unsupported: each scenario of requirement 4; no sample at all; a link of another page clock; encoder and download
   never observed; intrinsic price, run opening, input copy and planned arrival; only one scenario; a scenario with no
   finite completion.
5. Services: each row of design section 3, the empty list, the unmeasured required and unrequired track, an arrival
   after the completion, two tracks without repeats; a fragment behind, ahead of and beside the last required one in the
   page's queue; a price that begins at, before and after its entry; an opening that ends while its run waits.
6. Log and turns: each scenario of requirement 5; a kept result; an unsupported service; a viewer who leaves; the line
   written on a change of the action and of the list alone; the windows of successive supports (1, 2, 3, 4; the same
   again after a line, an error and a refusal; one after a new action); a turn that never comes; two fresh
   forecasts during one support; a scenario that throws; parity of `ready`, `delaySeconds`, `reason`.
7. Stop: the whole forecast and the stopped one give the same completion and services over the worked example with a
   tail, a tail that starts before the completion, a tail fragment ahead in the page's queue, two tracks where one ends
   first, runs, copies and tight memory; no tail, stock or constraint in the stopped answer; a stock that does not fit
   the room.

Not covered: that no completed wait enters the function, which its parameters show (review).

### 5. Red run and exit

Every new test is `todo` with its AC and fails before the code: the module tests because `completion-support.js` does not
exist (their assertions state values, windows and entries, so a module that answers otherwise fails them); `noteReport`
and `readings` are not functions; `firstServed`, `firstRequiredServices`, `readings`, the receipt time and
`completion` are absent; the composed tests see one forecast run where three are asked for. Exit: `npm test` in CI.
