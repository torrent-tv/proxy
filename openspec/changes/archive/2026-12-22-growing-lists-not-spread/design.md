# Design: growing-lists-not-spread

Anchors are proxy `origin/main` 5799eea9 unless a line says otherwise.

## 1. Facts

1. `constraints` is declared at `services/viewer/playback-readiness.js:872`, pushed to only by `constrainAt` (`:882`)
   and read only by `Math.max(0, ...constraints)` (`:1053`). `git grep -n constraints -- services/viewer/playback-readiness.js`
   shows these three uses and no other.
2. `constrainAt` is called per delivery (`:907`), per production (`:942`), per distinct source piece of the tail (`:1495`),
   per source estimated by density (`:1683`), per tail row (`:1690`) and once for the tail delivery (`:1721`). The
   per-piece calls are one for each entry of `requests`, which `scheduleTailSourceRanges` builds from `pieceRequests`,
   a map keyed by `(sourceId, pieceIndex)` (`:1430-1446`, `:1459`). So the count is the number of distinct pieces
   that the unfinished tail segments' `sourceInputs` touch: at most `ceil(fileLength / pieceLength)` for a file.
3. Nothing limits `pieceLength` from below: `:1422-1423` require a positive safe integer; the same check is at `:718-719`.
4. `constrainAt` keeps `holding` as the running maximum of the positive values (`:883-886`). The delay is the same
   maximum over all values with 0 as the floor.
5. Measured (Node v24.23.0, bisect with a step of 1000, scratch script, no repository code): `Math.max(0, ...list)` and
   `list.push(...other)` both return up to 124 264 values and throw `RangeError` at 124 874.
   The limit is the call stack, so it is lower when the caller is deeper in the stack; it is not a constant of the code.

## 2. Root cause (5 Whys)

1. The answer of the forecast throws. Why? `Math.max(0, ...constraints)` throws.
2. Why? The spread puts every element of `constraints` on the call stack, and 812 022 values do not fit.
3. Why so many values? One value is kept per source piece of the tail, and the piece length is the torrent's.
4. Why is the whole list kept? Only its maximum is read, but the list was the first way to write "the largest of these",
   and `holding` (the largest positive value) was added later beside it, as a running maximum.
5. Why does the code not stop it? The call limit is a property of the runtime, not of the data, and no rule or check
   names it: every use of the pattern looks the same, bounded or not.

## 3. Every other spread into `Math.max`, `Math.min` or `push` in `services/` and `utils/`

One search finds them: `git grep -nE "Math\.(max|min)\(.*\.\.\.|\.push\(\.\.\." -- services utils` (60 `Math.max`/`Math.min` places and 10
`push(...)` places on 5799eea9; 53 and 9 after this change, counted in the commit). The list each spreads:

| group | places | the list grows with | verdict |
|---|---|---|---|
| source pieces | `playback-readiness.js:1053` | pieces of the tail (this change's AC-14) | fixed: running maximum |
| segments | `playback-readiness.js:400`; `SegmentStore.js:405` (`byNumber.keys()`) | segments of a track / stored segments of an output | fixed: `reduce` / loop |
| byte ranges | `SegmentInputs.js:25` (`ranges.push(...input.ranges)`) | ranges of the packets of one asked window | fixed: loop (the window is the caller's) |
| samples of a period | `DownloadMaps.js:651` (`largest`), `processor-report.js:217` | events in one reporting period (`REPORT_EVERY_MS`, `sayEveryMs`) | fixed: `reduce` (rate not capped by code) |
| readings and live runs of one track's encoder rate | `ViewerRequests.js:156,157` (`captures` of `encoderCaptureOf`) | the readings of a 120 s time window (`SpeedReadings.windowOf`, `EncodeRuns.js:565`; `LOOKAHEAD_PAUSE_SECONDS`, `CushionReport.js:10`; trimmed at `SpeedReadings.js:57-59`), one per `onSpeedMeasured`, not capped by count, and the live runs of the action | fixed: `reduce` |
| required tracks and sources of a tail | `playback-readiness.js:1054` (`firstRequiredTrackSeconds`, the first `requiredTracks` tracks), `playback-readiness.js:1524` (`stockBySource.values()`, one entry per source id of the tail's requests) | the count of tracks / of sources | left |
| a named constant | `allowance.js:61` (`OTHER_DEMAND_SAMPLES`), `shared-piece-store.js:1592` (`REUSE_GAP_SAMPLES`), `piece-reader.js:241` (`SUPPLY_WAIT_HISTORY`), `supply-margin.js:96` (built from those waits), `LocalObservations.js:355,368` (`READINGS_KEPT`), `hevc-elementary-index.js:130` and `h264-elementary-index.js:159` (`reorderDepth + 1`), `CadencedPictureOrder.js:37` (`depth + 1` unassigned plus the assigned ones waiting behind them), `FfprobeContainer.js:207` (reorder window) | the constant | left |
| tracks, viewers, consumers, sources, links, bands | `playback-readiness.js:1133,1249,1250,1537,1696`, `OutputRetention.js:38,39`, `Renditions.js:969`, `ViewerRequests.js:1343`, `wire-outputs.js:1363`, `NativeSourceMap.js:21,52`, `registry.js:284,286`, `SourcePreparation.js:119`, `PreparationReads.js:105,152`, `piece-disk-store.js:259,541`, `link-schedule.js:123,142`, `EncodePlan.js:447,448,859,860,1090,1095`, `MatroskaContainer.js:536`, `AviContainer.js:401`, `PacketRecordsChain.js:48`, `mp4-boxes.js:384`, `h264/hevc-configuration.js` | the count of the thing named | left |
| a fixed probe matrix or argument list | `calibration.js:166,345`, `decode-cost-fit.js:172`, `hwaccel.js:995`, `source-command.js`, `admitted-command.js:24`, `machine-memory.js:253`, `language-detect.js:107`, `audio-bound.js:188`, `request-demand.js:550,593`, `matroska-work-tags.js:101`, `Matroska` prerolls | the ladder of rungs and frames, the arguments of a command, a table of constants | left |

The implementer re-reads each "left" row at its anchor before leaving it, and moves a row to "fixed" when the list is
found to grow with a film, a stream or a period. The counts (60 and 10 before, 53 and 9 after, if no row moves) are checked by the same search in the commit.

## 4. The rule

A list whose length grows with the film, the stream or the events of a period is not passed as the arguments of a call.
The largest or smallest of it is a running value or a `reduce`; appending it is a loop. Where the list is bounded by a
count of tracks, viewers, sources or by a named constant, the spread stays and the bound is the reason.

## 5. Changes, in order (one commit)

1. `playback-readiness.js`: replace `const constraints = []` and its `push` by `let delay = 0` updated in `constrainAt`:
   `delay = Math.max(delay, value)`. A `NaN` value keeps its meaning: `Math.max(0, NaN)` is `NaN` in both forms, and the
   consumers of `delay` (`Number.isFinite(delay)` at `:1065` and `:1076`, `delay === 0` at `:1075`) see the same value.
2. `:400`: `track.segments.reduce((most, segment) => Math.max(most, segment.index + 1), 0)`.
3. `SegmentStore.js:405`: one loop over `contents.byNumber.keys()` keeping the largest, starting at -1.
4. `SegmentInputs.js:25`: `for (const range of input.ranges) ranges.push(range)`.
5. `DownloadMaps.js:651`, `processor-report.js:217`: `reduce`.
6. The changeset and the update of the "left" rows of section 3 if a re-read moves one.

## 6. The log line that shows whether it worked

None new: the forecast's own line is the evidence. Before, the forecast of a film with more pieces than the limit threw
`RangeError` (what the caller logged is not traced here: it is an assumption, and the field check reads the log for
it); after, it gives the usual `playback readiness` line with its finite `delaySeconds`. The field check reads the
`playback readiness` lines of a torrent whose piece length is small; the unit test stands in for it because no torrent
may start here.

## 7. Alternatives, by numbers

| option | what the viewer gets | build | maintain | undo |
|---|---|---|---|---|
| running maximum (chosen) | an answer for any piece count | one line replaced, one array removed | none: no list, no limit | revert one commit |
| `Math.max.apply` over chunks of a chosen size | an answer | a chunk size is a chosen number (forbidden without a measurement, and the limit moves with stack depth) | the size can be wrong again | revert |
| cap `pieceLength` from below | none for a smaller piece (the film would be refused) | a rule that refuses valid torrents | grows with every torrent | revert |
| a lint rule against `Math.max(...` | prevents new cases | an exception list for the 62 bounded places | the list goes stale | remove |

## 8. Risk

- A behaviour difference: none for a list below the limit; the maximum of the same numbers is the same number.
- The loop over 812 022 pieces itself costs time; this change does not add to it (out of scope in the proposal).
