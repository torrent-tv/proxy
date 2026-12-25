# Tasks: partly-planned-bytes (torrent-tv/meta#263, parent #185)

Branch `fix/ttv-263-partly-planned-bytes`. Pass/fail command: `npm test` in the proxy, in CI. One test file locally:
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`. Nothing here
starts a torrent: plain values and the existing fakes only.

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-1 | A piece whose range has a planned part and a part with no plan waits for the planned part when it comes last. | unit: spec "The planned part comes last": delay 9, `sourceArrivalSeconds` 10, `sourcePlanned` true. Red on e186f958: delay 1 |
| AC-2 | The forecast does not say ready before the planned part has come. | unit: spec "A start is not stated before the planned part": `ready` false, delay 9. Red on e186f958: `ready` true, delay 0 |
| AC-3 | The plan does not delay the download of the rest. | unit: spec "The rest comes last and does not queue behind the plan": delay 2.5, `sourceArrivalSeconds` 0.5. Green on e186f958; it is 2.75 when the rest starts after the plan |
| AC-4 | The plan of such a range is named, and changing what is not named still leaves the completion. | unit: spec "A piece waits for planned bytes and for bytes with no plan": 4.1 s and 5.1 s, `planned-arrival` and `download` named. Red on e186f958: 6 s, no `planned-arrival`. And the seeded test "no change of the services not named..." also with pieces that read two torrent pieces in one range, the count of inputs with both parts asserted above 0 |
| AC-5 | Without planned bytes every field of the forecast is unchanged. | unit: spec "Nothing is planned" (delay 1, no `partlyPlanned`); the existing tests outside the list below, unchanged, among them the recorded answer `planned-above-the-tail` of `forecast-tail.test.js`; CI |
| AC-6 | The readiness line says how many ranges had both parts and the largest move, and the page's answer does not. | unit: spec "The plan moved the piece" (1 and 9.5) and "The plan moved nothing" (1 and 0) on the pure forecast; "The line has it and the page's answer has not" through one progress request with the fakes of `support/forecast-state-scene.js`. Red on e186f958: no field |
| AC-7 | A plan is named only with a piece that reads its bytes. | unit: spec "The plan of an earlier piece is not named with a later one": 4.1 s, `planned-arrival` named for `other` and not for `late`. Red on 946a54ff: both named |

Scenes: AC-1 to AC-3, AC-5 and AC-6 from `input()` of `playback-readiness.test.js`; AC-4 and AC-7 from `alike`, `lateSource` and
`readsLate` of the same file. For AC-7 the soundtrack is held from 0 to 8 s, the readings have scope `["video"]`, and
`audio` #2 reads a second source with its own `serviceKey`.

## Tasks

1. [x] Test writer: the test plan here; tests for AC-1 to AC-7 marked `todo`, each red one shown failing for its reason, the
       green ones (AC-3, AC-5) said to be green.
2. [x] Implementer (steps 2.1 and 2.2 are replaced by round 2):
   1. `services/viewer/playback-readiness.js`, the arrivals loop of `predictPlaybackContinuity`. For each range, before the
      test of `missing.length`: read `latestArrival` once with a plan record of this range alone (`{ finish: 0 }`), and
      raise the source's `planned.finish` to that record's. With nothing missing, the arrival is used as now.
   2. Same place, after `sourceService.finish = finish`: when the record's `finish` is above 0, count the range, keep the
      largest `max(0, record.finish - sourceArrivalAt)`, then raise `sourceArrivalAt` to `record.finish`. In that order:
      the move is measured before the arrival is raised. The start of the estimate, `downloadStarts` and
      `sourceService.finish` do not change.
   3. Same function, the last `return`: `partlyPlanned: { intervals, largestMoveSeconds }` beside `resourceAllocation`, only
      when `intervals` is above 0.
   4. The comment "Explicit piece arrivals remain authoritative..." says that the piece waits for both parts and that the
      rest is priced beside the plan, with the reason of design section 3 in one sentence.
   5. `services/server/ViewerRequests.js`: `delete forecast.partlyPlanned` beside `delete forecast.holdingTail`, after the
      line is written.
   6. Docs are written with this change: check `docs/playback-start-forecast.md`, `docs/forecast-source-continuity.md` and
      `docs/logs.md` against the code.
   7. Changeset, patch: "The player no longer starts before a part of the film it already knows will come later has
      arrived." Archive this change in the commit.
3. [ ] Review: round 2 below against design sections 2 and 4; no field of an answer without planned bytes changed.
4. [ ] Merge, release, add-on update. On the Home Assistant host, one opening of a film not held: the proxy answers and its
       `playback readiness` lines are read for `partlyPlanned`. A line without it is a valid result.

## Round 2 (review of torrent-tv/proxy#170)

Design section 8. The faults are of 946a54ff.

| id | criterion | check |
|---|---|---|
| AC-8 | Held bytes are never read as planned, whatever time is stated for them. | unit, the scene of AC-1 with bytes 0 to 6 held and bytes 4 to 6 stated 3 ms, then 10 s, after `now`: delay 1, no `partlyPlanned`. Red on 946a54ff: `partlyPlanned` 1 and 0; and delay 9 |
| AC-9 | A held piece with a later time is not named as a plan. | unit, the scene of AC-4 (`audio` #1 reads 2 MB of `late` in one range, 10 MB/s) with the first MB in the residence and stated 3 ms after `now`: completion 6 s, `download` named, `planned-arrival` not. Red on 946a54ff: `planned-arrival` named |
| AC-10 | The same through a progress request. | integration, `waitingViewerScene(t)`; `scene.manager.getSourceStats` wrapped: `scene.clock.offsetMs += 13` before the call; in its answer the residence is bytes 0 to 1,048,576 in memory and the ranges are those bytes at `Date.now()` after the 13 ms and the next 1,048,576 bytes at null. The line has no `partlyPlanned`; the delay equals that of the same scene with no ranges. Red on 946a54ff: `{ intervals: 1, largestMoveSeconds: 0 }` |
| AC-11 | No plan delays another range of the piece. | unit: spec "A range after a partly planned one does not queue behind the plan" (delay 9, `sourceArrivalSeconds` 10, `sourcePlanned` true, `partlyPlanned` 1 and 9; red on 946a54ff: 9.5, 10.5, false, 1 and 9.5) and "A range after one planned whole does not queue behind the plan" (9, 10, true, no field; red: 9.5, 10.5, false) |
| AC-12 | Nor a later piece. | unit: spec "The plan of one piece leaves the queue to the next": `partlyPlanned` 2 and 18.5 (red: 2 and 9.5). And #1 reading 4 to 6, planned at 10 s, and 6 to 8, at 0.5 bytes per second, #2 of 4 s with no `sourceInputs`, a film of 12 s and 12 bytes: delay 9 (red: 14.333) |
| AC-13 | Two partly planned ranges of one piece give one move. | unit, a source of 12 bytes, #1 reading 4 to 8 and 8 to 12, bytes 4 to 6 planned at 10 s and 8 to 10 at 3 s: delay 9, `partlyPlanned` 2 and 9. Red on 946a54ff: 9.5, 2 and 9.5 |
| AC-14 | Nor another source of the same service. | unit: spec "Another source of the same service does not queue behind the plan": 9, `sourceArrivalSeconds` 10 (red: 9.5, 10.5) |
| AC-15 | Nor a torrent piece of the tail. | unit: spec "A torrent piece of the tail does not queue behind the plan": 8, `sourceArrivalSeconds` 20, `sourcePlanned` true (red: 8.5, 20.5, false) |
| AC-16 | A download is named by its own queue, and what is not named does not move the completion. | unit: spec "A download does not queue behind a plan" (5.9 s twice; red: 4.1 s and 5.4 s) and "A download begins at the snapshot whatever is planned"; the seeded test also with two sources that share a service and with pieces that read both sources, the count of each asserted above 0 |

1. [ ] Test writer: AC-7 to AC-16, marked `todo`, each red one shown red for its reason; the changed tests listed below.
2. [ ] Implementer, `services/viewer/playback-readiness.js` only:
   1. Where the stated times become arrivals (`source.downloadForecast.ranges`): a time is taken only for the parts of its
      range that the joined held ranges leave (`numericCoverage` once per source, `uncoveredIntervals`). The comment says
      why: the residence owns what is held; the torrent thread stamps a held piece with a clock read after `now`.
   2. `latestArrival`: its record keeps, beside the latest plan, the latest of the arrivals that are not plans.
   3. The arrivals loop. Per piece: `sourceArrivalAt` (downloads only), the latest plan, the set of services of its plans.
      A range raises the first two from the record of step 2.2. A range with missing bytes and a plan is counted. Every
      estimate, those of `estimatedSourceBytes` too, starts at `service.finish`.
   4. After both loops: `largestMoveSeconds` from the latest plan less `sourceArrivalAt`, if the piece had a counted range;
      `job.sourceArrivalAt` is the larger of the two; `job.sourcePlanned` when a plan is not earlier than the downloads;
      `job.plans` is the piece's own set.
   5. `waitedPlans` goes. `downloadStarts` becomes a set of service keys, named when the last choice is later than 0.
      The comments that say downloads queue behind plans go with them.
   6. `scheduleTailSourceRanges`: the missing bytes start at `service.finish`, which becomes their end; the arrival is the
      larger of that end and `latestArrival`. The branch that raises `service.finish` with nothing missing goes.
3. [ ] Check the docs and both main specifications, written with this round, against the code.

## Round 3 (second review of torrent-tv/proxy#170)

Design section 9. The fault is of 4e4e93a2. Forecast scenes: `partlyPlannedScene` with a reserve of 4 s, `plannedBytes`
and `measuredAt` (`now` unless said) in `downloadForecast`.

| id | criterion | check |
|---|---|---|
| AC-17 | The torrent thread counts the missing bytes of planned pieces once each. | unit, `future-download.test.js`, `state()`: pieces 2 whole and 1 half asked for: `missingBytes` is 32,768 for piece 2 and has no entry for 1; piece 1 with a received first block and its second asked for: 16,384; piece 1 whole on one wire and its first block on a second too: 32,768; a second file (`offset` 6 blocks, `length` 16,484) wanted by another claimant, its piece 3 asked for whole, and piece 1: 32,768 and 16,484. Red: no `missingBytes` |
| AC-18 | The registry states the sum of the plans that stand. | unit, `download-registry.test.js`, `source(t)` with `queueOn`: `plannedBytes` 16,384; 0 read 1 ms after the due time, the piece missing; 16,384 read 5 ms after `measuredAt`, the piece held. Red: undefined |
| AC-19 | Downloads begin after the planned bytes. | unit: spec "The planned bytes are brought before the bytes without a plan": 3, `sourceArrivalSeconds` 1, `sourcePlanned` false, for two ranges and for one. Red: 2.5, 0.5, true |
| AC-20 | Whoever the bytes are for, and from when they were counted. | unit: spec "Bytes planned for another file or viewer take the same capacity": 5 and 3; counted 1 s ago 4 and 2; 3 s ago 3 and 1. Red: 3 and 1 in all |
| AC-21 | Once for the torrent, near window and tail. | unit: spec "Two files of one torrent carry the planned bytes once": 4.5 and 2.5, also when only one of the two sources states them (red: 2.5 and 0.5); "The tail begins after the planned bytes": 36 and 48 (red: 4 and 16) |
| AC-22 | They do not delay their own piece. | unit: spec "Planned bytes do not delay the piece they are planned for": 2.5, 0.5, true. Green before |
| AC-23 | A missing or malformed value charges nothing. | unit, the scene of AC-20 with `plannedBytes` undefined, null, -1, NaN, "8", 1.5, and with 8 and no `measuredAt`: 3 and 1. Green before. With `hasDeliveringPeer` false and 8: `service-not-advancing` |
| AC-24 | The move and the names follow. | unit: spec "The plan moved the piece" with `plannedBytes` 2: 1 and 9 (red: 9.5); "A download does not queue behind a plan" with 1,000,000: 5.8 s, the same names (red: 5.9). The seeded test "no change of the services not named..." with a drawn `plannedBytes` and a `measuredAt` up to 0.5 s back, the count of inputs with planned bytes asserted above 0 |
| AC-25 | Through a progress request. | integration, `progress-forecast-state.test.js`, `waitingViewerScene(t)`, `getSourceStats` wrapped: `downloadForecast` with `global: true`, one range from the end of the file, one `pieceLength` long, at `Date.now() + 1000`, and `plannedBytes` 0, then 10,000,000: the delay is 0.2 s longer (within 1e-6; 50,000,000 bytes per second), the line's source entry has `plannedBytes` 10,000,000 and `plannedPieces` 0. Red: equal delays, no field |

1. [x] Test writer: AC-17 to AC-25, marked `todo`, each red one shown red for its reason; the changed test below;
       `plannedBytes` in the statistics of `support/forecast-state-scene.js`, so that the leaf exists in the real input.
2. [ ] Implementer:
   1. `services/torrent/download/FutureDownload.js`: in the walk over a piece's blocks add the length of each block not
      received (the last one is shorter); keep it for a piece whose time is known and not now. The result gets
      `missingBytes: Map<piece, bytes>` beside `arrivals`.
   2. `services/torrent/download/registry.js`, `downloadForecastOf`: in the loop over arrivals add the piece's
      `missingBytes` unless the piece is overdue (missing, its time passed); return `plannedBytes`. Its JSDoc type too.
   3. `services/torrent/worker/worker.js`: `plannedBytes: forecast?.plannedBytes ?? 0` beside `measuredAt`.
   4. `services/server/ViewerRequests.js`: pass `plannedBytes` where the ranges are cut to the file; write it in the
      source entry of the readiness line, `?? null`, beside `plannedPieces`.
   5. `services/viewer/playback-readiness.js`, where the services are made: with a finite `measuredAt`, a safe integer
      `plannedBytes` above 0 and a rate above 0, `service.finish` becomes the larger of itself and
      `(measuredAt - now) / 1000 + rate.finish(plannedBytes, 0)`. Nothing else changes there. The comment says why: the
      peers bring the planned bytes first; the count is of `measuredAt`; one value for all files of the torrent. Correct
      the comments that say a queue begins at the snapshot.
   6. `services/viewer/stored-forecast.js`: `sources[].downloadForecast.plannedBytes` and `.measuredAt` are "progress",
      with their anchors: the queue of planned bytes the forecast carries on in time.
3. [ ] Check the docs and both main specifications, written with this round, against the code. The step of the worker has no
       test of its own: the readiness line of the opening on the Home Assistant host shows `plannedBytes` above 0 while
       pieces are planned.

One existing test changes. Found by running a scratch copy of 4e4e93a2 with steps 2.1 to 2.6 against 27 test files (983 tests,
982 pass): `stored-forecast-noise`, "the table holds the entries of the design...": `sources[].downloadForecast.measuredAt`
from "not-read" to "progress", and a new entry `sources[].downloadForecast.plannedBytes`, "progress".

## Existing tests whose expectation changes in round 2

Found by running a scratch copy of 946a54ff with steps 2.1 to 2.6 against 31 test files that use the forecast. These 8 fail,
all others pass.

| File and test | Old | New |
|---|---|---|
| `playback-readiness`: "a range with no planned bytes is not counted after a range planned whole of the same piece" | delay 9.5 | 9 |
| "a plan is named when a piece's download queues behind the planned bytes of an earlier piece" | 4.1 s; `delivery`, `page-processing` and price of `video`, `planned-arrival` | 5.9 s; `delivery`, `page-processing` of `video`, price of `video` and `audio`, `download`; no plan |
| "the same plan coming early lets the download behind it make the last required fragment later" | 5.4 s, the services above with `planned-arrival` | 5.9 s, without `planned-arrival` |
| "the plan an earlier piece of another source waits for is named with a later piece asked for before the choice" | `planned-arrival` of `late` and `other` | of `other` |
| "a download that starts after the completion is not named" | no `download` | `download` of `other` |
| "a download that begins while the last required fragment is on the link is not named" | no `download` | `download` of `late` |
| "a download that begins while the page processes the last required fragment is not named" | no `download` | `download` of `other` |
| `forecast-tail`: "the same source with planned arrivals inside the tail as well gives the forecast it gave before the arrival index" | `cushionBytes` 7000, the tail entry's `finish` 501 | 9000 and 500; the delay stays 485 |

The titles that say "queues behind", "earlier piece" or "is not named" change with the values. The three tests of a download
that begins later describe what can no longer happen: one is kept with the new expectation, two are removed. The recording
`fixtures/tail-film-forecast.json` changes in those two values only, and its note names this change as the reason.

## Test plan

### Scope and risk

1. In scope: `services/viewer/playback-readiness.js` (`test/no-torrent/playback-readiness.test.js`, its generator
   `support/changed-services.js`) and `services/server/ViewerRequests.js` (`progress-forecast-state.test.js`).
   Round 2 adds the tail (`forecast-tail.test.js` and its recording `fixtures/tail-film-forecast.json`).
   Round 3 adds the count in the torrent thread (`future-download.test.js`,
   `download-registry.test.js`), the kept result (`stored-forecast-noise.test.js`), `plannedBytes` in the statistics
   of `support/forecast-state-scene.js` and, for the seeded test, `withPlannedBytes` of `support/changed-services.js`,
   which draws from a generator of its own, so that the other leaves of the generated inputs are unchanged.
2. Out of scope: which pieces the torrent thread plans and when they come (no change), the page (no change). The line of
   `services/torrent/worker/worker.js` that sends `plannedBytes`, 0 with no arrival forecast, has no unit test: the file
   starts a torrent pool when imported, so no check here loads it, and no test reads that message with fakes. It is read
   on the Home Assistant host (task 3 of round 3).
3. The waiting model is high risk: arrival, download queue, names, count, and the boundaries nothing planned, all
   planned, two ranges. The log line and the answer are low risk: one request. Nothing reaches torrent startup.

### Levels and commands

Unit (the pure forecast): AC-1 to AC-5, AC-7 to AC-9, AC-11 to AC-24 and two scenarios of AC-6. Integration (one progress request with the fakes
of `support/forecast-state-scene.js`): the third scenario of AC-6, AC-10 and AC-25. Both run one file at a time:
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`.

### Cases

1. AC-1, AC-2: the planned part last, with the page holding nothing and 4 s.
2. AC-3: the rest last; its download does not start after the plan.
3. AC-4: the scene at 10 s and at 1 s; the seeded test also with a piece that reads two adjacent torrent pieces in one
   range, the count of inputs with such a range of both parts above 0.
4. AC-5: nothing planned; all of the range planned.
5. AC-6: the plan moves a piece; it moves nothing; two ranges, the larger move first and last, the second range's
   download not queued behind the first one's plan; the line and the answer of one request.
6. AC-7: the plan of an earlier piece of another source, not named.
7. AC-8: held bytes stated 3 ms and 10 s later; held in two adjoining ranges of the residence; a piece wholly held; a held
   torrent piece of the tail; and, green before the code, a stated range of held and missing bytes, whose missing bytes keep
   the time. AC-9 and AC-10: the name of a held piece, and one progress request beside the same request with no stated time.
8. AC-11 to AC-15: a plan before a download of the next range, of the next piece (with a source map and without), of another
   source and of a torrent piece of the tail; two partly planned ranges; the tail pieces after a partly planned torrent
   piece.
9. AC-16: the download beside a plan planned late and early; a download that begins at the snapshot; a download of another
   service (design section 2), which no longer waits for the first one's. The soundtrack's arrival of 0.2 s is read through
   the completion: the answer states arrivals of each track's first piece only. The seeded test also with two sources of one
   service and with pieces that read both, their memory limit doubled because their input is.
10. AC-17: a piece partly asked for and one not asked for, a received block, a block on two wires, two viewers of one
    piece, a second file and viewer with its shorter last block (whole, and the only one missing), a held piece.
11. AC-18: two plans summed, each leaving at its time; the count 1 ms before, at and 1 ms after the due time; a piece that
    arrived, before and after its time.
12. AC-19 to AC-23: two ranges and one; a count made at the forecast's moment, 1 s before it, 1 s after it (the torrent
    thread's clock is read after the request's) and so long before that the planned bytes are due; another service's
    count; either file or both stating it; the tail with and without it, and near window and tail together (tail arrival
    64 s, delay 52: the tail alone is AC-21's 48 and 36); a wholly planned piece of the near window and of the tail;
    `plannedBytes` missing, malformed, past the safe integers and 0; `measuredAt` missing, not finite or not a number; a
    source that delivers nothing and one with no measured rate.
13. AC-24, AC-25: the move, the names and the seeded test; one progress request with 0 and 10,000,000 planned bytes of
    another file, and one with no such field (the line says null). The changed test of the kept result is marked
    `AC-25`: its `plannedBytes` leaf is the one AC-25 puts into the real input.

Not covered: a second reader of bytes an earlier piece already downloads at the measured rate (no AC check states it); a
piece evicted between two files' statistics (design section 8, not covered by the change).

### Rules and exit

Red before the code, each `todo`: AC-1, AC-2 (delay 1 and `ready` true), AC-4's scene (6 s), AC-6 (no `partlyPlanned`).
Red on 946a54ff, each `todo`: AC-7 to AC-16; AC-7 is the changed test of the plan of an earlier piece, AC-15 also the
recording's two values. Red on 4e4e93a2, each `todo`: AC-17 to AC-21, AC-24 but
its seeded test, AC-25 and the changed test of the kept result. Green before the code, unmarked: AC-3, AC-5, AC-22,
AC-23, the seeded test, the tail with no planned bytes, the count of another service and the count already due (the
"3 s ago" case of AC-20). No timers and no network. Exit: `npm test` in CI.
