# Tasks: keep-every-link-reading (torrent-tv/meta#263, parent #185)

Branch `fix/ttv-263-link-readings`. Pass/fail command: `npm test` in the proxy, in CI. One test file locally:
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`. Nothing here
starts a torrent: plain values and the existing fakes only.

## Acceptance criteria

"Red" is what 0539f8de gives. `K(from, to, bytes)` is a finished transfer, times in ms.

| id | criterion | check |
|---|---|---|
| AC-1 | The stop of run 4 is priced by the large transfer. | unit, `replayCurve([K(0, 13624, 14720457), K(13700, 13729, 168817)])`: `finish(93183784, 0)` is 10.653 within 0.001. Red: no such function; the newest reading gives 2.0 s |
| AC-2 | The stop of run 2 is priced by the open transfer. | unit, `K(0, 3341, 3065240)`, `K(5413, 5583, 169005)` and an open one from 7,860 to 42,360 with 12,998,758 bytes: 189,684 bytes and then 11,647,973 end at 0.503 and 31.418 s, within 0.001. Without the open one the second ends at 12.851 |
| AC-3 | Time that transfers share counts once, and bytes past the kept ones take the overall rate. | unit: spec "Two transfers side by side": 2.5, 4, 8 |
| AC-4 | A stretch that brought nothing counts. | unit: spec "The link brings nothing": 1.1, 2. A set with no bytes at all, or no transfer longer than 0 ms, gives null |
| AC-5 | The jobs of the link share one replay. | unit, `link-schedule.test.js`: spec "Cutting the work into pieces does not make it faster": 0.1 and 0.6 s, `servedBits` 160. Priced each alone the second is at 0.2 |
| AC-6 | The forecast uses it. | unit, `input()` of `playback-readiness.test.js` with 4 s buffered, `processedSeconds` 8, pieces 0 and 1 made, 40 bytes each: spec "The start is not stated on the small one": 3.01, not ready (red: 0, ready); "The open transfer is the slow one": 4 (red: 0); with no transfers every field but `linkReplay` as before. A film with a tail: the rest is priced after the schedule's bits (`D(served + rest) - D(served)`), asserted by a scene whose old and new rates differ |
| AC-7 | Every transfer is kept once. | unit, `LinkTransfers`: spec "Reports repeat, and one is lost" and "The page is loaded again"; both tracks; a new `epoch` on the same clock adds its samples and keeps the earlier ones; a sample with a null `loadFirstByte`, or equal to `loadEnd`, is not kept; the 257th drops the one that ended first |
| AC-8 | An open transfer is kept as seen, and replaced or kept when it closes. | unit: spec "A transfer is still open", "completes", "is cancelled"; a request with a path of `init.mp4`, a playlist, `/api/link-probe` or a control route is never kept; a request whose `receivedBytes` went down starts again |
| AC-9 | Nothing depends on when a forecast runs. | integration, `support/forecast-state-scene.js`: spec "No forecast runs between the reports": the next forecast's input has all three. A report that the viewer refuses (older snapshot, malformed) adds nothing |
| AC-10 | A run reads what it had at its start; a new transfer does not end a kept result. | integration, `progress-forecast-state.test.js`: the two scenarios of the modified requirement; `stored-forecast-noise.test.js`: `linkTransfers` is progress |
| AC-11 | The completion's support takes each window's transfers. | unit, `completion-support.test.js`: spec "Each window has its own transfers"; without a finished transfer the link samples as before |
| AC-12 | The line has `linkReplay`, the page's answer has not. | integration: spec "The line has it and the page's answer has not"; null in the line without a transfer; unit on the values for AC-3's transfers: 2, 0, 5,000,000, 4 |
| AC-13 | In the field the price rests on the transfers. | Home Assistant host, one opening after the release: every fresh `playback readiness` line that states a delay and follows a report with a media sample has `linkReplay.transfers` of 1 or more, and beside each the page's `transferMs` of the next picture fragment is written down in the issue |

## Tasks

1. [x] Test writer: AC-1 to AC-12, marked `todo`, each shown red for its reason; the changed tests below.
2. [x] Implementer:
   1. New `services/viewer/link-transfers.js`. `LinkTransfers`: `noteFragments({ clockEpoch, epoch, snapshotAt, service })`,
      `noteRequests({ clockEpoch, snapshotAt, open, closed })`, `readings()` giving `{ startedAt, endedAt, bytes, open }`;
      `MAX_TRANSFERS = 256`, said to be chosen, a bound on memory, with the 187 of design section 3. A request is of media when
      `demandOfPath(path).kind` is `media`. `replayCurve(transfers)`: null, or
      `{ finish(bits, startAt, before = 0), ... }` with `finish = max(0, startAt) + D(before + bits) - D(before)`; the steps of
      `D` are made once per curve. It also gives what `linkReplay` says.
   2. `services/viewer/Viewer.js`, `report`: after `this.netReport` is made and before the return of a stale report,
      `noteFragments` when `useBrowserService` (epoch `appendEpoch`, `snapshotAt` `appendSnapshotAt`, clock
      `browserCapture.clockEpoch`), and `noteRequests` when `useCapture` and the demand is available. `linkTransfers()`
      returns the readings.
   3. `services/server/ViewerRequests.js`: `linkTransfers: viewer?.linkTransfers() ?? []` beside `linkReadings`;
      `delete forecast.linkReplay` beside `delete forecast.partlyPlanned`, after the line is written.
   4. `services/viewer/link-schedule.js`, `scheduleLink`: count the bits served, give the count before each job as the third
      argument of `link.finish`, return `servedBits`; the JSDoc of `link`.
   5. `services/viewer/playback-readiness.js`: `const link = replayCurve(input.linkTransfers) ?? rateCurve(input.linkReadings, now)`;
      `servedBits` to `scheduleTail`, the third argument of its two `link.finish` calls; `linkReplay` in the last
      `return`; JSDoc of `linkTransfers` and `linkReadings` (the price until there is a media transfer).
   6. `services/viewer/completion-support.js`: `heldOf` takes the finished transfers of `input.linkTransfers`, by
      `endedAt` on the page's clock, else the link samples; `scenarioOf` gives the window's transfers as `linkTransfers`,
      or the input's when it has none, else `linkReadings` as now.
   7. `services/viewer/stored-forecast.js`, `NOISE_RULES`: `linkTransfers`, class `progress`; the anchors that name lines of
      `playback-readiness.js` are corrected where they moved.
   8. Changeset, patch: "The film no longer starts too early when the last piece loaded was a small and fast one." Archive
      this change in the commit.
3. [x] Check the docs and both specifications against the code.
4. [ ] Merge, release, add-on update, AC-13. The server has no part in it.

## Existing tests that change

Found with a scratch copy of 0539f8de that had steps 2.1 to 2.7 without `linkReplay`, run once against the 44 test files that
make a forecast, a report or a link schedule: 1460 tests, all passing before. 18 failed; with the three changes below, all
1460 pass.

| file | why | change |
|---|---|---|
| `support/forecast-state-scene.js`, `browserServices` | its fragment brings 250 bytes in 20 ms, 0.1 Mbit/s, beside a link sample of 100 Mbit/s; the price now reads the fragment | `loadFirstByte: age + 40 + bytes * 8 / 100_000`: the fragment came at the scene's 100 Mbit/s. 13 tests of `progress-forecast-phase`, `progress-forecast-state` and `progress-subtitle-prerequisite` |
| `forecast-marks-cost.test.js`, `withoutPlannedBytes` | the old code's marks do not know `linkTransfers` | take it out of the reference's input too: 4 tests |
| `readiness-completion-support.test.js`, "one viewer's support being made does not stop another viewer's" | its second report has a new fragment with `operations` still 1, which no page sends | the second report repeats `second-0` before `second-1`, so `operations` is 2: 1 test |

## Test plan

### Scope and risk

In scope: `link-transfers.js` (new, `link-transfers.test.js`), `link-schedule.js` (`link-schedule.test.js`),
`playback-readiness.js` (`playback-readiness.test.js`, `support/changed-services.js`), `completion-support.js`
(`completion-support.test.js`), `Viewer.js` and `ViewerRequests.js` (`progress-forecast-state.test.js`),
`stored-forecast.js` (`stored-forecast-noise.test.js`). Out of scope: the page and the server (no wire field changes),
torrent startup (nothing here reaches it). High risk: the price of the link and which transfers are kept (every case
below). Lower: the line's `linkReplay` (with and without a transfer).

### Levels and commands

Unit: AC-1 to AC-8, AC-11. Integration with `support/forecast-state-scene.js`: AC-9, AC-10, AC-12. AC-13 is read on the
Home Assistant host. One file: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test
test/no-torrent/<name>.test.js`; all of them: `npm test`, in CI.

### Cases

| unit | positive | negative and boundary |
|---|---|---|
| `replayCurve` | the two stops; transfers side by side; a stall | none, no bytes, 0 ms, contained, partly overlapping, the same time, a gap, past the kept bytes, a start before the snapshot, 0 bytes, bytes before |
| `LinkTransfers`, fragments | repeated and lost reports; both tracks; new epoch | a missing or equal time, times in reverse order, init segments, a first report that counts more than it holds, another page clock, the 257th |
| `LinkTransfers`, requests | open, completed, cancelled, failed, replaced | 0 bytes, no new byte, fewer bytes, never open, before the sample, not media, beside 256 finished, another page clock |
| `scheduleLink` | two jobs on one replay | a job of 0 bits, a gated job, no job |
| forecast | the small and the open transfer; the rest of the film, with and without measured processing | no transfer, no link sample, unnamed services over generated transfers |
| completion support | each window's transfers, no link sample | an open transfer, one that ends at a report, a window without one, none finished |
| progress | every report kept; the kept result | an older and a malformed report, an older capture, a report during a run |

Not covered: a sample or a request with malformed fields is refused by `fragmentServiceSnapshot` and
`requestDemandSnapshot`, which this change does not edit.

### Rules and exit

New tests of behaviour that does not exist are `todo` with their AC. On 0539f8de each fails: the module is missing
(`ERR_MODULE_NOT_FOUND`), or the input, the line or the schedule lacks what the AC names. Three checks pass already and
are unmarked: link samples stay the observations while no transfer is finished, a window without a transfer keeps the
input's, and the property over unnamed services with generated transfers. No timers or sleeps; the scenes move their own
clock. Exit: `npm test` exits 0.

## Round 2 (review of torrent-tv/proxy#171)

Design section 8. The faults are of 5d50b2d3, "red" is what it gives. The film of AC-14 to AC-18: 600 s, 150 pieces of 4 s and
4,000,000 bytes, `bitsPerMediaSecond` 8,000,000, all made, `processedSeconds` 600, position 0, reserve 4, look-ahead 120, encoder
reading 20, source complete, stream `IDLE`, nothing open, `forwardLimitSeconds` 120, `linkReadings` 100 Mbit/s, one transfer
of 4,000,000 bytes from 0 to 8,000 ms; `withResourceFacts`, `packetRunFacts`, `demandReport`, `outputFacts` as in
`playback-readiness.test.js`.

| id | criterion | check |
|---|---|---|
| AC-14 | A full page ends a hold for the link. | unit: spec "The page is full": ready, 0, `pageFull` 0 and 364 (red: 364, not ready). And the film of the review: 7,194.917 s, 1,799 pieces of 3,500,000 bytes, `bitsPerMediaSecond` 7,000,000, one transfer of 89,939,732 bytes from 0 to 129,877 ms, `now` 0 and 60 minutes later: ready both times (red: 1,748.5 within 0.1, both times) |
| AC-15 | A page that fills holds the start until it is full. | unit: spec "The page fills": 160, `pageFull` 160 and 524 (red: 524) |
| AC-16 | The limit counts inside the near window too. | unit: spec "The limit lies inside the near window": 0, 40, 120 (red: 484, 524, 604) |
| AC-17 | Nothing else is bounded (its production part is replaced by AC-26). | unit: spec "The link keeps up" (0, no field), "The film ends before the limit" (44, no field), both green before; "Production still holds a full page": 284, `production` (red: 364, `delivery`) |
| AC-18 | The price's origin does not matter. | unit: spec "The newest sample is the price": ready (red: 364) |
| AC-19 | Run 2's start on a 2 ms probe does not come back. | unit: the scenes of AC-2, AC-6, "The start is not stated on the small one" and "The open transfer is the slow one", unchanged and green |
| AC-20 | Two reporters are never joined. | unit, `LinkTransfers`: spec "The page's reporter starts again": one open, 62,500 to 64,000 ms, 600 bytes (red: 1,000 to 64,000, 1,400 bytes). Cancelled in the new epoch: only the new stretch is kept. Fragments already finished stay. Through `Viewer.report`: the epoch passed is that of `requestDemand` |
| AC-21 | The line has `pageFull`, the answer has not. | integration, `support/forecast-state-scene.js`, a scene whose link is slower than the film and whose page is full; no field when nothing was bounded |

1. [x] Test writer: AC-14 to AC-21, marked `todo`, each red one shown red for its reason, the green ones said to be green.
2. [x] Implementer:
   1. `services/viewer/playback-readiness.js`, after `scheduleLink`: a media transfer is beyond the limit when its release is
      `gated` or its segment's `startSeconds` is at or past `position + forwardLimitSeconds`. `pageFullAt`: with a limit, the latest
      `completionAt` of the media transfers that are not beyond it and of the tail jobs (they end at the limit), 0 without
      any; without a limit, infinite.
   2. Same function, the constraint of a completion: for a transfer beyond the limit the smaller of its value and `pageFullAt`.
   3. `scheduleTail`: `pageFullAt` as an argument; the constraint of `completedAt` is the smaller of its value and
      `pageFullAt` when `gatedBits` is above 0. The tail's production and source constraints stay as they are; a production
      later than the page is full holds through its own. The comment says why in one sentence: the page asks for no more
      until playback advances, so a wait brings none of it.
   4. The last `return`: `pageFull` when a value was made smaller. `services/server/ViewerRequests.js`:
      `delete forecast.pageFull` beside `delete forecast.linkReplay`.
   5. `services/viewer/link-transfers.js`, `noteRequests({ clockEpoch, epoch, ... })`: another epoch than the last one clears
      the open stretches before the lists are read. `services/viewer/Viewer.js` passes `requestDemand.epoch`.
   6. The anchors of `services/viewer/stored-forecast.js` that name moved lines. The changeset stays as it is.
3. [x] Check the docs and both main specifications, written with this round, against the code.

No existing test changes its expectation: a scratch copy of 5d50b2d3 with steps 2.1 to 2.3, run once against the 45 test files that
make a forecast, a report or a link schedule, passes all 1526 tests. Step 2.5 was not in that copy.

### Test plan of round 2

Scope: `playback-readiness.js` (`playback-readiness.test.js`, `support/changed-services.js`), `link-transfers.js`
(`link-transfers.test.js`), `Viewer.js` and `ViewerRequests.js` (`progress-forecast-state.test.js`). Out of scope:
`link-schedule.js` and `completion-support.js`, which round 2 does not edit. High risk: which delay is bounded and which
stretches are let go. Lower: the line's `pageFull`. Levels: unit for AC-14 to AC-20, integration with
`support/forecast-state-scene.js` for AC-20 through `Viewer.report` and for AC-21. Commands and rules as above.

| AC | red on 5d50b2d3 (`todo`) | green before the code (unmarked) |
|---|---|---|
| 14 | the full page; the two hour film at `now` 0 and an hour later, its 1,799 pieces all of 4 s | |
| 15 | the page that fills; a limit past the near window (tail jobs count, 320 s); measured page processing counts (180 s); two required tracks, one full (160 s) | |
| 16 | limits of 60 s and 62 s (a piece that begins at the limit, and one that ends past it); position 200 s | |
| 17 | a full page held by production (284 s), by the source (284 s); a near piece beyond the limit held by its production (184 s) | the link keeps up, filling and full page; the film ends before the limit; no limit stated |
| 18 | a link sample as the price | |
| 19 | | the AC-2 and AC-6 scenes, unchanged; the two AC-6 stops with a stated limit of 30 s |
| 20 | another reporter: open, cancelled in its first report, cancelled later; through `Viewer.report`, where the epoch of the samples is not the reporter's | finished transfers and kept stretches stay; the two epochs are counted apart |
| 21 | the line has `pageFull`, the answer and the kept answer have not | a line of a forecast that bounded nothing has no `pageFull` |

The seeded test over unnamed services now also draws a forward limit of 8 s, inside its films, and asserts that some
input has one. The `requests` helper of `link-transfers.test.js` states a reporter epoch.

## Round 3 (second review of torrent-tv/proxy#171)

Design section 9, spec "A wait is not counted for the link once the page is full". "Red" is what the head da149ef3 gives. Scenes are `pageScene` of
round 2 with the track split as the server gives it: `segments` before position + 120 s, the others in `tailSegments`, `segmentCount` and `durationSeconds` stated. A late
piece k: `source` not complete, `fileLength` pieces x 4,000,000, `pieceLength` 4,000,000, `residence` all but k, `downloadForecast` with k's bytes at the
stated time, 5,000,000 bytes/s; k not ready, `processedSeconds` 4k, `processingRanges` 0 to 4k.

| id | criterion | check |
|---|---|---|
| AC-22 | A wait lasts until late media beyond the limit is ready. | unit: film 3,600 s, limit 120, held 120, transfer 0 to 4,400 ms, piece 30 in 150 s: 150, `source`, `pageFull` 0 and 382 (red: 30). Piece 36: 123.6 (red: 6). Piece 36 in 20 s: 0, green before. Held 40, piece 30: 150, `pageFull` 88 and 382 (red: 88) |
| AC-23 | The review's film without a stop is waited for. | unit: film 600 s, limit 60, held 60, 4,400 ms, piece 15 in 100 s: 98.2, no `pageFull` (red: 44.2) |
| AC-24 | The last piece is made and then brought. | unit: limit 60, held 60, 15 pieces made, encoder 0.5, 3,000 ms: film of 120 s 7 (red: 4), of 180 s 67 (red: 64) |
| AC-25 | No generated scene stops longer than it must. | unit, seeded: 240 scenes with a full page, limits 16, 60 and 120 s, position 0 and 200 s, one and two tracks, late source or encoder (the encoder's `processingRanges` end at the first missing piece), against a page model in `support/`: the stops at the stated wait are at most the least total plus the link time of one piece of each track (red: 195 of 600 such scenes) |
| AC-26 | Production and source are held no longer than it helps. | unit: 40 pieces made, encoder 0.5: 0, `pageFull` 0 and 364 (red: 284); with 4,400 ms 288.4, `production` (red: 284) |
| AC-27 | What round 2 fixed stays. | unit: AC-14 to AC-16, AC-18 to AC-21; the full page with an open probe is ready; without a stated limit the forecast equals 5d50b2d3 |
| AC-28 | The encoder's work left is counted once. | unit: film 600 s, held and limit 120, 50 pieces made, encoder 0.5, 1,000 ms, `processingRanges` 0 to 200: `holdingTail.work` 400 and 205, `production` (red: 320 and 45); 0 to 202: 398 and 201 (red: 318 and 41); 30 pieces made, 0 to 120: 480 and 365, green before. AC-25's scene 63 (red: stops of 33.9 s) |
| AC-29 | The piece that ends at the position has no part once the page holds the position. | unit: film 800 s, position 200, limit 60, the page holds exactly 200 to 260, 4,400 ms, piece 70 in 100 s: 76.2, no `pageFull` (red: 69.8); with a soundtrack held as far 75.56, `pageFull` 0 and 132.96 (red: 66.72). 1,000 ms, only piece 49 late, source in 300 s: 0 (red: 244.2). Held 200 to 204, the loader on piece 49: 64, on piece 51: 59.6 (red: 64). Nothing held: 68.4, 31 jobs, green before. AC-25's scenes with holdings that begin exactly at the position (red: 10 of 240) |
| AC-30 | Every stretch of pieces still to make is waited for. | unit: film 600 s, position 0, held and limit 120, 4,400 ms, encoder 0.5, `processingRanges` 0 to the first missing piece: pieces 30 to 49 and 141 missing 8.4, `production` (red: 0, stops of 8.4 s); 30 to 49 and 100 to 109 8.4 (red: 0). 5,000 ms, 40 to 59 and 120 to 129: 15 (red: 0). Unbroken, green before: 30 to 49 8.4, 30 to 149 368.4. Drawn: AC-25's scenes with a late encoder that has two or three stretches of 1 to 25 pieces to make, 1 to 40 made pieces between them, the same bound (red: 11 of 240 with seed 263, 27 of 1,200 with seeds 1 to 5) |

Tests of round 2 whose expectation changes, from one run of the 45 affected files on a scratch copy with the rule (1,553 of 1,559 passed, these six did not):

| test | from | to |
|---|---|---|
| a piece that begins before the limit and ends past it is still waited for | 48 | 46: the next piece is asked for 2 s after the start |
| production still holds a full page | 284 | 0 |
| the source still holds a full page | 284 | 0 |
| the production of a near piece beyond the limit is not bounded | 184 | 188: its delivery follows |
| the page is full only when it has processed what it asked for | `linkDelaySeconds` 663 | 664 |
| the readiness line says what a full page bounded and the page's answer has not | 60, equal to `atSeconds` | 58, less than `atSeconds` 60 |

1. [x] Test writer: AC-22 to AC-26 marked `todo`, each red one shown red; the six expectations above, their titles included.
2. [x] Implementer, `services/viewer/playback-readiness.js`:
   1. After `scheduleLink`, with a stated limit: one pass over the media transfers beyond the limit in media order gives each its
      `second` time (asked at the later of the end of the one before in its stream and distance - limit + stops so far; on the link after the one before;
      the page's processing one at a time). It begins when the last transfer that is neither media nor tail ends. A like pass gives each its `first`
      time: open once it is made, begun when the page is full too.
   2. One function gives every delay beyond the limit: `first - max(media before, second)`, and records the largest delay it made smaller. It replaces
      `untilPageFull` and `beyondLimit` of the completions; the near window's production uses it too.
   3. `scheduleTail`: the rest of the film ends in `second` time after its link and processing time, from the later of the end of 2.1 and
      the first gated media's distance - limit + stops. Every delay of the tail (delivery, production, mapped source, source by density) goes through 2.2.
   4. `scheduleTail`, the runs: for the page being full, the near pieces beyond the limit as one run (from the end of their own pass), each mapped source piece and the first and last piece of each stretch a track has to make (step 2.8): its
      ready time plus the link and processing time of all that follows it, at the end of the film and, for a run that begins in the tail, at that piece's own end.
      `kind` is what is late (`source`, `production`, else `delivery`), with the source terms of that row. Sums from the end of the film are kept, so that
      the pass stays linear.
   5. The comment at the old bound says the rule in one sentence. The anchors of `stored-forecast.js` that name moved lines.
   6. `tailPlanOf`: from `remaining` take off what `processingRanges` cover inside the listed tail pieces that are not ready
      (`uncoveredIntervals` over each piece, from `tailStart` to the track's end), not what they cover of the whole tail. No test but
      AC-25 and AC-28 changes.
   7. Where the media jobs are made: skip a piece that ends within the player's seek tolerance of the position (`endsWithinPlayerSeekTolerance`)
      when the track's held media reach past the position (`contiguousEnd`) and the loader does not name the piece. The comment over `loaded`, "still
      priced, as hls.js asks for it", is corrected. One existing test changes: "a fragment ending within the seek tolerance of the position is
      still priced when the loader is past it" expects 1 job, not 2: the page holds 10 to 12 s at 10.033 s and loads the fragment after.
   8. `tailPlanOf`: in its one pass over the missing tail pieces keep both ends of every unbroken stretch (the piece before or after it by `index` is
      not missing), each with the work done up to its own end; `tailWorkOf` turns that work into the time it is made, by its share of the tail's work. `scheduleTail`
      holds a run from each, the last missing piece as now with `finishedAt`. They replace `firstMissing`, `firstWork` and `firstMadeAt`. No existing
      test changes.
3. [x] Changeset and pull request text are checked against the corrected rule.

### Test plan of round 3

Scope: `playback-readiness.js` (`playback-readiness.test.js`, `support/page-playback.js`) and the line
(`progress-forecast-state.test.js`). Out of scope: `link-schedule.js`, `link-transfers.js`, `completion-support.js`, `Viewer.js`
and `ViewerRequests.js`, which round 3 does not edit. High risk: how long late media beyond the limit holds the start, in the near
window and in the rest of the film. Lower: `pageFull`. Levels: unit for AC-22 to AC-27, integration for the line. Commands and rules
as above.

| AC | red on 81743712 (`todo`) | green before the code (unmarked) |
|---|---|---|
| 22 | piece 30 in 150 s with 120 s and 40 s held; piece 36 in 150 s; three changed tests: the piece across the limit (46), the processed page (664), the line (58) | piece 36 in 20 s |
| 23 | the film of 600 s, whole: 98.2 and no `pageFull` | |
| 24 | films of 120 s and 180 s | |
| 25 | the stops after the stated wait, 240 scenes; for one track a wait shorter by one piece's link time stops longer | three scenes of the page model worked out by hand |
| 26 | production over the slower link and with 4,400 ms; the source over the slower link; the near piece, held by `delivery` | |
| 27 | | the tests of AC-14 to AC-16 and AC-18 to AC-21 but the changed ones; the full page with an open probe; no stated limit: 16 drawn scenes against the answers of 5d50b2d3 |
| 28 | 50 pieces made: a run from 0, from the near window's end (120 s) and from 160 s, with 200 s processed; from 0 and from 160 s with 202 s | the work left of 30 pieces made, 120 s and 122 s processed, and of 50 made and no live run; their delays lack the last piece's 1 s on the link, so these three are `todo` for AC-24 |
| 29 (red on 077892b3) | piece 70 late, one track and two; only piece 49 late; the loader on piece 51; the drawn scenes at 200 s with holdings that begin exactly there; one changed test of `playback-readiness-demand.test.js`, 1 job | piece 70 late with 196 to 260 s held; the loader on piece 49; nothing held |
| 30 (red on 077892b3) | pieces 30 to 49 and 141, 30 to 49 and 100 to 109, 40 to 59 and 120 to 129; the drawn scenes of two or three stretches | 30 to 49, 30 to 149 |

The page model `stopSecondsOf` is written from what the specification says the page asks for and when; it does not use the
forecast's code or its rule. The scenes are drawn with seed 263: a film of 80 to 600 s past the limit, 2.5 to 6 s of link for a piece of
the picture and a tenth for the soundtrack, and in one track one to three pieces whose source comes in 5 to 300 s, or a run of
pieces to make at 0.3 to 2 times the film's speed, to the film's end or 1 to 31 pieces long. The test counts the scenes of each limit,
position, number of tracks and kind of lateness and refuses a count of 0. The least total is that of a start after everything is ready.
The scenes of AC-29 are the same draws with nothing held before the position; those of AC-30 have a late encoder with two or three stretches
of 1 to 25 pieces and 1 to 40 made ones between them. Their tests refuse a count of 0 of each kind too, two and three stretches among them.

Not covered: a page that also has to fill, or measured page processing, in the drawn scenes; the scenes of AC-15, AC-22 and the
processed page state them one by one.

## Round 4 (third review of torrent-tv/proxy#171)

Design section 10, spec "A wait is not counted for the link once the page is full" and "The encoder waits for a late source in the rest of the film". "Red" is what a280af8f gives. Scenes as in round 3, position 0 and everything made and held
unless said; "held 48 and 28" is the picture and the soundtrack.

| id | criterion | check |
|---|---|---|
| AC-31 | A page with two uneven tracks is full when the media of both before the limit is in it. | unit: film 76 s, limit 60, held 48 and 28, 4,120 ms for a piece of each track: 6.28 (red: 22.76). Film 600 s, limit 60, held 8 and 56, 3,800 ms, sound 400,000 bytes a piece: 18.08 (red: 22.26). Film 7,200 s, limit 30, held 28 and 4, 4,000 ms, sound 400,000: 4.8, `pageFull.atSeconds` 6.8 (red: 24.8 and 26.8) |
| AC-32 | No drawn page that is not full is held longer than it fills. | unit, seed 263: 240 scenes, everything made, limits 16, 60 and 120 s, position 0 and 200 s, a film of 80 to 600 s past the limit, 2.5 to 6 s of link for a picture piece, the sound equal or a tenth, each track holding from the position 1 to limit / 4 - 1 pieces, never the same number. With F the link time of all pieces of both tracks that are not held and begin before the limit: `pageFull.atSeconds`, where stated, is F, and `delaySeconds` is at most F unless a piece before the limit holds the start: that delay is not changed (red with the test's own draws: 80 of 240 scenes) |
| AC-33 | The encoder waits for a late source in the rest of the film. | unit: film 600 s, limit 60, held 60, 1,000 ms, encoder 0.5, `processingRanges` 0 to 160, pieces 40 to 99 to make, piece 40's source in 150 s: 235, `production` (red: 85, stops of 150 s). Encoder 0.8, pieces 40 to 149: 105 (red: 0, stops of 105 s). Limit 120, held 120 and held 40, pieces 30 to 99 at 0.5, `processingRanges` 0 to 120: 235 (red: 165). Green before: all sources held 85; piece 40 alone to make 0; with a soundtrack of 400,000 bytes a piece held as far, whose pieces 45 to 99 are to make at 0.5 while the picture has only piece 40 to make, 45.1: the sound does not wait for piece 40's source |
| AC-34 | What rounds 2 and 3 fixed stays. | unit: AC-14 to AC-30 with the one change below |

1. [x] Test writer: AC-31 to AC-33 marked `todo`, each red one shown red; the changed expectation.
2. [x] Implementer, `services/viewer/playback-readiness.js`:
   1. `pageFullAt`: the last completion of media and tail jobs in a second `scheduleLink` over `linkJobs` without those beyond the limit. A tail job is there only when the limit lies past the near
      window, and then no near piece is beyond it, so no job left waits for one taken out. `transfers` and the delays before the limit stay as they are.
   2. `tailPlanOf` keeps, in its pass over a track's missing tail pieces, the work done before each. `scheduleTail` notes each late mapped source piece (its media start and arrival). For each track one pass in film order over
      the missing pieces keeps the largest arrival less the work before the piece in seconds (`(finishedAt - productionStart) / work` for a second of work), for the late pieces the track itself has to make (the missing piece that contains the late media
      start) from that same source: a soundtrack in a file of its own does not wait for the picture's. An end of a stretch after such a piece, not the piece itself, is made at the later of its present time and that value plus its own work done in seconds. The passes are linear: late pieces and missing pieces are both in film order.
   3. The comment at the moment of the page being full says that each stream stops at the limit by itself.
3. [x] Changeset and pull request text are checked against the rule.

Existing test that changes, found by a run of the 45 affected files on a scratch copy (1,621 tests, 1 failed): "the rest of the film follows the last piece the page takes in, of whichever track" of `playback-readiness.test.js` expects 6.9 for 7.42, as the
page is full 0.52 s earlier.

### Test plan of round 4

Scope, levels, commands and rules as in round 3: `playback-readiness.js` through `playback-readiness.test.js` and the page model. High risk: when a page
of two tracks is full, and when a piece after a late source is made.

| AC | red on a280af8f (`todo`) | green before the code (unmarked) |
|---|---|---|
| 31 | the picture ahead with equal sizes (6.28); the soundtrack ahead (18.08); the limit of 30 s, `atSeconds` 6.8 and 4.8; the changed test (6.9) | the page model with two uneven tracks, by hand |
| 32 | 240 drawn pages, seed 263: `pageFull.atSeconds` is the time to fill, and a delay for media beyond the limit is no longer | |
| 33 | pieces 40 to 99 (235), 40 to 149 at 0.8 (105), 30 to 99 with 120 s and with 40 s held (235) | every source here (85); piece 40 alone (0); the soundtrack's own pieces (45.1); the page model stops 0 s after 235 and 105 s and 1 s after a second less |
| 34 | | every other test of the file, unchanged |

The test of AC-32 refuses a count of 0 of each limit, position, size of the soundtrack and track ahead, and of stated `pageFull`. A scene held by a piece before the limit
is not held to the time to fill: that delay stays on the full link schedule, where the track ahead takes link time, and can be longer. The test holds the wait from above
only: that a page is held long enough is shown by the scenes of AC-31. Not covered, as design section 10 says the rule does not bound them: the stops of drawn scenes
with two uneven tracks after the start, and of a source and an encoder late together in them.
