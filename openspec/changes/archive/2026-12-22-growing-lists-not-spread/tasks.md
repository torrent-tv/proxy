# Tasks: growing-lists-not-spread (torrent-tv/meta#239, found during the task)

Branch `fix/ttv-239-found-defects`, worktree `proxy-ttv-239`, from `origin/main` 5799eea9. Independent of the changes
`log-repeat-counts-written` and `log-text-escaped`: either merges alone.

## Pass/fail command

The repository's command is `npm test` (`biome lint .`, then every `test/no-torrent` test under the refuse-torrent
preload); CI runs it on the pull request. Locally only the files of this change run, under `timeout` set from the
first measured passing run of the same files (none measured yet):

```
npx biome lint . && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/growing-lists-not-spread.test.js test/no-torrent/forecast-tail.test.js \
  test/no-torrent/playback-readiness.test.js test/no-torrent/segment-store.test.js \
  test/no-torrent/segment-inputs.test.js test/no-torrent/download-maps.test.js \
  test/no-torrent/processor-report-runs.test.js
```

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-14 | A fully mapped tail with twice as many distinct source pieces as the running Node's argument limit (the limit found in the test by doubling a list until `Math.max(0, ...list)` throws; the field film's `fileLength` 812 021 394 with a piece length that gives that count) gives a finite `delaySeconds` and the reason a one-piece-per-segment film of the same density gives; it does not throw. Every existing expectation of `forecast-tail.test.js` and `playback-readiness.test.js` is unchanged. | `growing-lists-not-spread.test.js` (new cases); `forecast-tail.test.js`, `playback-readiness.test.js` unchanged |
| AC-15 | The six other places return what a short list of the same shape returns, for a list longer than the argument limit: segment count of a track without `segmentCount` (`playback-readiness.js:400`), the store's `unproven` after the removal of the highest stored segment (`SegmentStore.js:405`), the ranges of a segment input (`SegmentInputs.js:25`), `largest` of the download map's report, `describeShares` of the processor report, the least `startedAt` and the greatest `completedAt` of the encoder captures of a window (`ViewerRequests.js:156,157`). None throws. | `growing-lists-not-spread.test.js` |
| AC-16 | The search of design section 3 finds 53 `Math.max`/`Math.min` and 9 `push(...)` places, each of the "left" rows with the bound the table states, and none of the seven fixed places. | `git grep -nE "Math\.(max\|min)\(.*\.\.\.\|\.push\(\.\.\." -- services utils` counted and compared with the table, in the commit |

## Tasks

1. [x] Planner: this change.
2. [x] Test writer (fresh, skill `writing-tests`): tests for AC-14 and AC-15 marked `{ todo: '<AC id>' }`, each shown
       failing for its AC's reason (`RangeError`); fakes only, no torrent; the limit found in the test, not written in
       it; mutation pass on the new tests only. The test writer measures the run time of the large-tail case and
       reports it; if it is too long for the suite, it takes the smallest count above the limit.
3. [x] Implementer (fresh, from the test commit): design section 5, removing the `todo` markers; one atomic commit
       `fix(forecast): a list that grows with the film is not spread into a call #ttv-239` with code, tests,
       the spec delta archived (`openspec archive growing-lists-not-spread`) and its changeset.
4. [x] Reviewer: one reviewer, every lens; the "left" rows of design section 3 each re-read at their anchor.

## Test plan

Written by the test writer (skill `writing-tests`).

### 1. Scope and risk

Files in scope and the tests covering each. All new tests are in `growing-lists-not-spread.test.js`; its helper is
`helpers/argument-limit.js`.

| file | tests |
|---|---|
| `services/viewer/playback-readiness.js:1053` (`delay`) | three cases of AC-14: a fast source, the delay equal to the held constraint, a slow source held by the last piece. The existing cases of `forecast-tail.test.js` and `playback-readiness.test.js` run unchanged for every list below the limit |
| `services/viewer/playback-readiness.js:400` (segment count) | one case of AC-15 (a track of more segments than the limit whose `segmentCount` is not a safe integer) |
| `services/storage/segment-store/SegmentStore.js:405` (`unproven`) | one case of AC-15; two cases of the same removal that read no list past the limit (a piece below the highest; a store of two pieces) |
| `services/media/SegmentInputs.js:25` (ranges of an input) | one case of AC-15; one case with few ranges |
| `services/viewer/DownloadMaps.js:651` (`largest`) | one case of AC-15; two cases with few publications and with none applied (`n/a`) |
| `services/storage/processor-report.js:217` (`describeShares`) | one case of AC-15; one case with few seconds |
| `services/server/ViewerRequests.js:156,157` (`encoderCaptureOf`) | one case of AC-15 (a window of more captures than the limit gives the least `startedAt` and the greatest `completedAt`) |

Files out of scope: the "left" rows of design section 3 (each is bounded by a count of tracks, viewers, sources or by a
named constant; AC-16 is the counted search of the commit, not a unit test, because a test of source line counts
restates the search and breaks at each unrelated edit). The cost of a readiness answer over 262 144 pieces is not
asserted (proposal, "Out of scope"); the three forecast cases are bounded by their `timeout` only as a backstop.

Depth per risk area:

1. The waiting model (the forecast's delay): high. AC-14 gives the cases of part 3: no throw, the same reason as a
   film of one piece per segment, the delay equal to the held constraint, the maximum at the last piece.
2. Logging (download-map and processor reports): medium. Each report line has the positive case past the limit and
   one case with few values.
3. Disk and retention (`unproven` of the store): medium. The case past the limit and the two neighbouring removals.
4. Torrent startup: none. The film, the store's record, the packet index and the clock are plain values; no file
   constructs a WebTorrent, a worker, a DHT node or a swarm (`scripts/check-tests-start-no-torrent.mjs` passes).

### 2. Types and levels

All `node:test`, unit level, under `test/no-torrent/`, with
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/growing-lists-not-spread.test.js`.

| AC | level | file |
|---|---|---|
| AC-14 | unit (`predictPlaybackReadiness` over plain values) | `growing-lists-not-spread.test.js`; below the limit `forecast-tail.test.js`, `playback-readiness.test.js` unchanged |
| AC-15 | unit | `growing-lists-not-spread.test.js` |
| AC-16 | command | the `git grep` of AC-16, counted in the commit |

The limit is found in the file by `firstFailingLength()`: a list is doubled until `Math.max(0, ...list)` throws
(131 072 values on Node v24.23.0). Each case builds twice that many values in memory (262 144), so the call throws at
any stack depth of the code under test.

### 3. Case coverage

1. Positive: the field film (`fileLength` 812 021 394, 792 segments) with pieces so small that its tail touches at least
   262 144 pieces, a source four times faster than the film plays (AC-14); the same with a source at half the speed,
   held by the last segment's piece, delay equal to the film's length (AC-14); a track of 262 144 segments (AC-15);
   a store of 262 145 pieces whose highest is removed (AC-15); two tracks of 262 144 byte ranges each, returned in order
   (AC-15); 262 145 publications in one period, one of them of nine zones (AC-15); 262 144 seconds of shares, one of
   them the highest (AC-15).
2. Negative: not applicable to a change of a maximum; the error to rule out is `RangeError`, which each case above
   would raise before the change.
3. Boundary: a store of two pieces (the highest removed, the highest becomes the other); a piece below the highest
   removed (the highest stays); few ranges, few publications, few seconds (the same value as before the change); a
   period with no applied map (`n/a`).

Not covered, with the reason:

1. A `NaN` constraint (design section 5 item 1 keeps `Math.max(0, NaN)` as `NaN`): no input of `predictPlaybackReadiness`
   found here gives a constraint that is `NaN` (not traced beyond the early returns of the existing
   `service-not-advancing` case). The existing `service-not-advancing` cases and every existing expectation run unchanged.
2. No constraint at all gives 0: covered by the existing `trajectory-safe-now` cases of `forecast-tail.test.js` and
   `playback-readiness.test.js`.
3. The value of the segment count at `:400`: with `segmentCount` absent the forecast states `track.segments.length` at
   `:303`, so `:400` is read only for a `segmentCount` that is not a safe integer, and its result (the highest index plus
   one) is read only after the first-required-ranges check; no answer shows it. The case checks that the forecast
   does not throw and answers as it does for a short track.

### 4. Rules and exit

1. Every new test fails before the code exists, for the reason of its AC. Command: the file command above (each marked
   `{ todo: 'AC-nn' }`). Run 2026-12-22 on `5799eea9`: the three AC-14 cases and the AC-15 case of the forecast fail with
   `RangeError: Maximum call stack size exceeded` at `playback-readiness.js:1053` and `:400`; the store case at
   `SegmentStore.js:405`; the ranges case at `SegmentInputs.js:25`; the report cases at `DownloadMaps.js:651` and
   `processor-report.js:217`. The six cases without `todo` pass before and after the change (the few-values cases).
2. No timers, no network, no files outside a temporary directory the store case makes and removes.
3. Run time of the file before the change: 2.3 s (`duration_ms` of the runner), about 0.2 s for each large case.
4. Exit: `npm test`.
