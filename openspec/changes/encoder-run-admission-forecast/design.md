# Design: Schedule each encoder run's admission, copy and one opening in the start forecast

Issue: torrent-tv/meta#256. Code read at proxy `origin/main` 7a92ec44; line
numbers are of that commit.

## 1. Facts

### 1.1 What is already met (kept, not reworked)

1. Work-weighted processing rate. `summarizeRate` sums `workSeconds` and
   `workingSeconds` and gives `workRateValue = workSeconds / workingSeconds`
   (`services/viewer/playback-readiness.js:1809–1831`); `rateCurveFrom` uses it
   for `"piece"` weighting (`:1839`). Test
   `test/no-torrent/speed-readings.test.js:13–32` asserts 10 / 4 = 2.5x for
   samples `[[1, 1], [9, 3]]` and `[[1, 1], [3, 1], [6, 2]]`.
2. Remaining media work of a live run. Processed ranges of live runs
   (`processingRanges`, `ViewerRequests.js:1056–1058`) are subtracted from each
   segment's work in the near window (`playback-readiness.js:456`, `:491`) and
   from the tail (`:1247`); a produced segment has no work (`:690`).
3. A segment inside a live run's span is not given a new opening
   (`playback-readiness.js:681–682`); test
   `test/no-torrent/playback-readiness.test.js:239–258`.

### 1.2 What is missing

1. Double opening. `startupRemainingSeconds` is
   `max(0, processingStartupSecondsOf(output) − (now − startedAt) / 1000)`
   with `startedAt = now` when no live run has started
   (`ViewerRequests.js:1049`, `:1054–1055`); `processingStartupSecondsOf` and
   `openSecondsOf` are both `runStartSecondsOf` (`wire-outputs.js:628–629`).
   The forecast starts `trackFinish` at it (`playback-readiness.js:588`), sets
   `admittedAt = 0` (`:603`), and admits again with another opening when a
   segment's source arrives after 0 (`:683–688`). Input at 2 s, open 5 s, 1 s
   of work at 1x: start 10 s, end 11 s instead of 7 s and 8 s. The existing
   test (`playback-readiness.test.js:251–257`) holds its input at 0, where the
   two coincide. No test covers the 7 s / 8 s example.
2. Unknown open becomes 0: `runStartSecondsOf` returns
   `startupSeconds ?? 0` for sound and `firstByteWaitSec ?? 0` otherwise
   (`wire-outputs.js:1203–1215`); `finiteNonNegative(null)` is 0
   (`playback-readiness.js:1882–1885`, used at `:600`).
3. Opening progress is wall time (`ViewerRequests.js:1055`). The open is
   measured as spawn to first piece without stops (`EncodeRun.js:1080–1081`)
   less copy waits (`run-open.js:37–43`). `RunClock.stoppedMs(at)`
   (`RunClock.js:110–112`) and the input's `waitedBefore(until)`
   (`EncodeRuns.js:1513`) give both terms.
4. Memory admission. `EncodeInputs` answers `needs-memory`
   (`EncodeInputs.js:714`, `:743`, `:757`) and retries only on
   `memoryChanged()` (`:158–168`). The forecast receives no admission fact
   (track fields `ViewerRequests.js:1025–1083`).
5. Copy. `admitOriginalInput` reads every range of a source except the largest
   before it answers, and defers the largest only when a source has more than
   one range (`OriginalInput.js:45–50`); a whole file opened from disk is not
   copied (`OriginalInput.js:32`). The deferred stretch is copied while the run
   opens (`EncodeInputs.js:760–761`), and a read inside it waits for the whole
   copy (`test/no-torrent/input-copy-while-open.test.js:1–12`). The copy rate
   is the median of recent whole copies in bytes per millisecond
   (`EncodeInputs.js:411`, `stretchTerms` `:424–428`). The forecast says "a
   stretch's bound by memory and by its copy time is not modelled"
   (`playback-readiness.js:597–598`).
6. Stretch bound. `targetInputBytes` = `min(copy rate × open, capacity)`;
   null until a copy rate and an open are known, and the run then gets one
   piece (`EncodeInputs.js:383–403`, `:449–454`). A packet input's run has no
   end (`roadFrom`, `EncodeInputs.js:196`).
7. Tail. `scheduleTail` charges one opening for the whole tail
   (`playback-readiness.js:1254–1257`).

## 2. Principle

One dependency schedule per actual run, a small directed acyclic graph whose
completion is its longest path (critical path method): admission → copy before
the answer → {opening ‖ deferred copy} → first piece → later pieces. Every
duration is the measured quantity with the same definition its measurement
uses (the open as `run-open.js` measures it, the copy rate as `EncodeInputs`
measures it). A required quantity with no measurement is unknown and the
forecast says which (audit §6: "A required quantity with no valid service is
unknown, not zero"). One owner per fact: `RunCosts` owns the open,
`EncodeInputs` owns admission, copy rate and stretch bound, `EncodeRun` owns
its clock; `ViewerRequests` only reads them.

## 3. Changes, in order

### 3.1 `services/encode/OriginalInput.js` — copy progress readable

On the result object (`:144–160`) add two getters:
`deferredStartedAt` (wall-clock ms when the deferred copy began, null when no
range was deferred) and `copySettled` (true once `whole` has settled). No
behaviour changes.

### 3.2 `services/encode/EncodeInputs.js` — `admissionOf(output)`

A read-only method beside `roadFrom` (`:195`): creates no request, prepares
nothing, reserves nothing, logs nothing. Returns

```js
{
  path: "packets" | "original-copy" | "original-file" | null,
  copySplitAt: (stretch) => this.copySplitAt(output, stretch), // §3.2.1; replaces headerBytes and singleRange
  copyBytesPerSecond: number | null, // medianOf(this.#copyRates) × 1000, null while none
  stretchBytes: number | null,  // this.targetInputBytes(output)
  prepared: [{ from, to, copyRemainingMs }], // held results of this output, piece indices; to is null on the packets path
  pendingMemory: [{ from, to }]  // requests of this output whose result.kind === "needs-memory"
}
```

A prepared packets input has no end: the run that takes it reads packets on
from `from` (`roadFrom`), so its `to` is null and the forecast treats every
piece from `from` on as inside that one run (one admission, one opening).
Amended 2026-12-19 after review round 1 of PR #108.

`path`: record it in `#prepare` where the result is made: `"packets"` when
`readsOriginal(output) === false`, `"original-file"` when every source was
opened whole from disk (`files` path, `:488`), else `"original-copy"`; null
before any input was resolved. `copyRemainingMs` of a held result:
0 when `copySettled`; otherwise
`max(0, deferredBytes / rate − (now − deferredStartedAt))` with `rate` the
median copy rate in bytes/ms; null when the rate is null.

#### 3.2.1 Per-start header bytes: `EncodeInputs.copySplitAt(output, stretch)`

Amended 2026-12-19 after review round 1 of PR #108 (§4). `headerBytes` and
`singleRange` of the last resolved input are removed from `#terms`,
`admissionOf`, `originalTermsOf`, `ViewerRequests.#runFactsOf` and
`runFactsOf`; the forecast asks for the split of each new run instead.

1. `services/encode/OriginalInput.js`: export
   `copySplitOf(ranges) → { beforeAnswerBytes: number, deferredBytes: number }`
   for one source's inclusive, disjoint `[first, last]` ranges. With more than
   one range the largest (the first of equal ones, the `reduce` at `:46–47`) is
   deferred and the rest is copied before the answer; with one range all of it
   is copied before the answer and `deferredBytes` is 0. `admitOriginalInput`
   takes its `largest`/`deferred` from the same helper, so the rule has one
   owner.
2. `services/encode/EncodeInputs.js`: where `#terms` is set (`:536`), keep
   per source of the resolved original input its `input.commonRanges`, keyed
   by `${sourceKey}:${fileIndex}` (the forecast's source id,
   `ViewerRequests.js:949`): `commonRanges: Map<string, Array<[number, number]>> | null`,
   null when any source has no `commonRanges` array. These ranges are built by
   the container's `readSourceRanges` from its layout alone
   (`MatroskaContainer.js:769–779`, `AviContainer.js:286`) and handed through
   `EncodeInputResolution` in `source.input`; they are the same for every
   start, so no container method is called at forecast time. The packets path
   sets `commonRanges: null`.
3. `EncodeInputs.copySplitAt(output, stretch)`, beside `admissionOf`, read-only
   like it:

   ```js
   /**
    * @param {object} output
    * @param {Array<{ sourceId: string, first: number, last: number }>} stretch -
    *   The run's own byte range in each source it reads, inclusive.
    * @returns {{ headerBytes: number, deferredBytes: number, singleRange: boolean } | null}
    */
   ```

   For each entry: `ranges = unionInclusive([...commonRanges.get(sourceId), [first, last]])`
   (`utils/byte-ranges.js`), then `copySplitOf(ranges)`; `headerBytes` and
   `deferredBytes` are the sums of `beforeAnswerBytes` and `deferredBytes`;
   `singleRange` is true when every union is one range. It returns null — the
   container layout is not known — when the path is not `original-copy`, no
   original input has been resolved for the output, `commonRanges` is null, or
   an entry names a source absent from it.
4. `services/viewer/playback-readiness.js`, `runFactsOf`:
   `copySplitAt: typeof input.copySplitAt === "function" ? input.copySplitAt : null`.
   A new run of an `original-copy` input (near window §3.5 step 4 and tail
   §3.6) passes, per source id, `first` = the smallest `range.start` and
   `last` = the largest `range.end − 1` over the source inputs of the run's
   pieces (`segment.sourceInputs[].ranges`, whose `end` is exclusive,
   `sourceBytesOf` `:1428–1440`). `preCopy = headerBytes / copy`,
   `deferred = deferredBytes / copy`; the deferred range can be a common range
   larger than the stretch, as `admitOriginalInput` would defer it.
   A tail run whose pieces have no mapped source input takes its range from
   the tail's unresolved-work estimate (§3.6, amended 2026-12-19).
   `copySplitAt` null or a null result → `"copy-service-unavailable"` with
   `unavailableRun: { trackId, segmentIndex, term: "header-bytes" }`; this is the
   only case of that term (the layout is not known).
   `copyBytesPerSecond` null keeps `"copy-service-unavailable"` without a term.

### 3.3 `services/server/wire-outputs.js`

1. `runStartSecondsOf` (`:1203–1215`) returns null where today it returns 0
   for an unknown term (`startupSeconds ?? 0`, `firstByteWaitSec ?? 0`, a
   projected speed that is not positive). `piece-close-time.js:51`, `:60`
   already treat a non-finite open as unknown.
2. Remove `processingStartupSecondsOf` (`:629`).
3. Add `admissionOf: (output) => parts.encodeInputs.admissionOf(output)` to
   the `ViewerRequests` host (a one-line port; `composition-root-states-no-facts`
   allows it).

### 3.4 `services/server/ViewerRequests.js` — track fields (`:1049–1068`)

Replace `startupRemainingSeconds` and `runSpans` with:

```js
openSeconds: number | null,             // host.openSecondsOf(output), null stays null
runs: liveRuns.map(run => ({
  start, end,                           // as runSpans today
  state: "starting" | "producing" | "stopped",
  openingRemainingSeconds: number | null,
  copyRemainingSeconds: number | null
})),
input: { path, headerBytes, singleRange, copyBytesPerSecond, stretchBytes,
  prepared: [{ start, end, copyRemainingSeconds }],
  pendingMemory: [{ start, end }] }     // piece indices mapped with output.timeline.publishedStartOf
```

Per live run: `state` is `"stopped"` when `run.state === SUSPENDED` (or its
clock is stopped), `"producing"` when its progress has passed its start
(today's `processingStarted` test, per run), else `"starting"`.
`openingRemainingSeconds`: 0 for producing; null when `openSeconds` is null;
otherwise
`max(0, openSeconds − (now − run.startedAt − run.clock.stoppedMs(now) − (run.originalInput?.waitedBefore?.(now) ?? 0)) / 1000)`.
`copyRemainingSeconds`: from the run's input as in §3.2, in seconds; 0 for a
packet or whole-file input.
Keep `processingRanges` as is: only it is gated by `encoderCaptureValid`.
`runs` is built whatever the capture: a run's state, opening and copy are facts
of the run, not of the rate capture, and a cold start (rate still a projected
seed, capture invalid) is exactly when a run is opening. Amended 2026-12-19
after review round 1 of PR #108: with `runs` gated, a starting run with no
reading yet was re-charged a full opening on every poll.

### 3.5 `services/viewer/playback-readiness.js` — near window (`:586–695`)

Remove `trackFinish` seeding from `startupRemainingSeconds` (`trackFinish`
starts at 0) and `runStarts.admittedAt = 0`. Keep per track a current run
cursor `{ kind, endSeconds }`. For each job with `encodeWork > 0` and not
produced, in media order:

1. Live run whose span holds `segment.startSeconds`:
   `stopped` → return `result(false, …, "encoder-run-stopped")` with
   `unavailableRun: { trackId, segmentIndex }`. `openingRemainingSeconds` or
   `copyRemainingSeconds` null → `"run-open-unavailable"` /
   `"copy-service-unavailable"`. Else
   `productionStartAt = max(trackFinish, sourceArrivalAt, openingRemaining, copyRemaining)`.
   No admission, no new opening.
2. Prepared stretch holding it (admitted, copy possibly in progress): the run
   spawns at `spawnAt = max(trackFinish, sourceArrivalAt)`;
   `productionStartAt = max(spawnAt + openSeconds, copyRemaining)`. Opening and
   copy begin no later than now, so the deferred copy overlaps the opening.
   `openSeconds` null → `"run-open-unavailable"`.
3. A `pendingMemory` stretch holding it → `"encoder-memory-admission-pending"`
   (when memory frees is not a measured service).
4. Otherwise a new run starts here:
   `path` null → `"encoder-input-path-unknown"`; `openSeconds` null →
   `"run-open-unavailable"`; `path === "original-copy"` with
   `copyBytesPerSecond` null or `headerBytes`/`singleRange` null →
   `"copy-service-unavailable"`.
   `admitAt = max(trackFinish, sourceArrivalAt)`.
   The stretch: this segment and the following ones while their source bytes
   are held by `admitAt` (today's rule) and, for `original-copy`, their summed
   source bytes stay within `stretchBytes` (at least this segment;
   `stretchBytes` null → this segment only, as `EncodeInputs` does); for
   `packets` the stretch has no end.
   For `original-file` the stretch is bounded by `stretchBytes` as well
   (`#admitStretch` sizes it, `EncodeInputs.js:493`).
   - `packets`, `original-file`: `preCopy = 0`, `deferred = 0`.
   - `original-copy`, `singleRange` false: `preCopy = headerBytes / copy`,
     `deferred = stretchSourceBytes / copy`.
   - `original-copy`, `singleRange` true: `preCopy = stretchSourceBytes / copy`,
     `deferred = 0`.
   `answerAt = admitAt + preCopy`;
   `productionStartAt = answerAt + max(openSeconds, deferred)`.
   Later segments of the same stretch use
   `max(trackFinish, sourceArrivalAt)` only.
   Segment source bytes are the job's `sourceByteIntervals` summed, plus
   `estimatedSourceBytes`.

Push `runState` (`"live"`, `"prepared"`, `"new"`), `runAdmissionAt`,
`runHeaderCopySeconds` (`preCopy`), `runOpenSeconds`, `runStretchCopySeconds`
(`deferred` or remaining copy) into `productions` and carry them into
`firstRequiredStages` (`:795–880`) beside the existing fields. Rewrite the
comment at `:589–598` to say what the code now does.

### 3.6 `playback-readiness.js` — tail (`:1240–1260`)

Replace the single `open` with the sum over the tail's runs on that track.
The number of runs: `packets` → 0 when the tail start is inside a live run,
else 1 (a packet run has no end, `EncodeInputs.js:196`). `original-copy` and
`original-file` → `ceil(tailSourceBytes / stretchBytes)`, `stretchBytes` null
→ the number of tail segments (one piece per run): a whole-file input is sized
by the same `#admitStretch` rule and only skips the copy
(`EncodeInputs.js:481–494`), so its runs have copy time 0. Each run adds
`preCopy + max(openSeconds, deferred)` to the track's production start, in
series (one run after another on the track, as in the near window). The same
unknowns give the same reasons. Keep the reference
`test/no-torrent/support/whole-film-forecast.js` in step (test writer).

#### 3.6.1 An unmapped tail run's byte range (amended 2026-12-19)

Coordinator decision of 2026-12-19, corrected the same day against the code:
a tail with pieces that carry no `sourceInputs` keeps today's answer, an
unavailable forecast with reason `"tail-source-addresses-unavailable"` and the
computed delay in `diagnosticDelaySeconds` (`playback-readiness.js:930–932`);
this change does not alter that rule. The sentence "Missing distant addresses
alone do not make the forecast noncomputable" (`docs/playback-start-forecast.md`,
ec74554c, torrent-tv/meta#245) disagrees with that code and is reworded in the
implementation commit. What this section adds is the run's terms inside
`diagnosticDelaySeconds`, so the field log still shows what such a run waits
for; only a null `copySplitAt` turns them into `"copy-service-unavailable"`,
term `"header-bytes"`. The tail already prices unresolved
source work with `estimateUnmappedSourceBytes` (`playback-readiness.js:1906–1919`),
called for the tail's copy bytes with an empty coverage (`:1572`), so it gives
`density × mediaSeconds` with no held-fraction scaling. The density is the one
at `:1908–1909`: `source.bytesPerMediaSecond`, else `fileLength / durationSeconds`.
That estimate is a byte count with no position. A tail run whose pieces carry
no `sourceInputs` gets, per source id of `state.track.sourceIds`, a range
from the same density and the run's own media times, with nothing added:

```text
first = floor(density × runStartSeconds)
last  = min(fileLength, ceil(density × runEndSeconds)) − 1
```

`runStartSeconds`/`runEndSeconds` are the start of the run's first tail piece
and the end of its last (`tailSegments[].startSeconds`/`endSeconds`, the pieces
`tailRunsCost` cuts into runs). The run's bytes, `last − first + 1`, equal the
estimate the tail already uses for that run when the run is whole pieces. Put
the arithmetic in one helper beside `estimateUnmappedSourceBytes`
(`estimatedSourceRange(source, fromSeconds, toSeconds, durationSeconds)`, which
reads the density through the same expression; extract that expression into
`sourceDensityOf(source, durationSeconds)` and call it from both). The range is
used only to ask `copySplitAt` which common ranges the run's range touches; it
is never put into residence, arrivals or download demand, so the forecast still
treats no guessed byte as held. A source with no density (`null` from the
estimate) keeps today's reason for that source (`download-rate-unavailable` /
`source-input-ranges-unavailable` as the tail gives it), not `header-bytes`.

### 3.7 Log line

1. `#sayHolding` (`ViewerRequests.js:1262–1300`): when `holdingBy.kind` is
   `"production"`, append
   `run <runState> admitted at <s>s, header copy <s>s, open <s>s, stretch copy <s>s`
   from the holding segment's production terms (`?` for null).
2. An unavailable forecast with one of the reasons `encoder-run-stopped`,
   `encoder-memory-admission-pending`, `run-open-unavailable`,
   `encoder-input-path-unknown`, `copy-service-unavailable` is logged once per
   change through the existing forecast-blocker line
   (`observeForecastInput`, `ViewerRequests.js:1195–1200`) with the track and
   segment.

In the field, a cold start shows `run new admitted at Xs, header copy Ys, open
Zs, stretch copy Ws` and the following `encode-run … opened in` and
`encode input … stretch copied` lines give the actual terms to compare.

### 3.8 Docs and changeset

`docs/playback-start-forecast.md`, "Current forecast": replace the paragraph
"The earlier audit's findings about run opening …" with the run schedule of
§3.5–§3.6 and the five reasons. A `patch` changeset naming the change.

## 4. Assumption and the check that settles it

`headerBytes` is taken from the output's last resolved original input and used
for its future runs. Assumption: the ranges before the film are the same for
every start of one output. Check (static, implementer, before §3.2): read where
an original input's `input.ranges` are built for each container
(`EncodeInputResolution` and the container readers it calls) and state in the
PR whether the non-largest ranges depend on the start. If they do, `headerBytes`
applies only to `prepared` stretches and a new run returns
`"copy-service-unavailable"` with `unavailableRun.term = "header-bytes"`.

Result of the check (PR #108, 2026-12-19): the non-largest ranges are the
container's common ranges, built from the container layout and not from the
interval (`MatroskaContainer.js:788`, `AviContainer.js:296`); they merge with
the interval's own range only where they touch it, at the film's two ends. So
the last resolved input's `headerBytes` is wrong for a run at another start
(an input resolved at the film's start has its header merged into the largest
range). Amended: the header bytes of a new run are the bytes of the container's
common ranges that lie outside that run's own stretch range, computed for the
run's start from the layout the container already holds. When the container
layout is not known yet, a new run returns `"copy-service-unavailable"` with
`unavailableRun.term = "header-bytes"`. A figure from another start is never
used.
The seam is §3.2.1.

## 5. Recorded limit

`#admitStretch` shortens a stretch to the memory room left at admission
(`EncodeInputs.js:715–718`). The room other outputs leave at a future admission
is shared allocation (audit §7.4, out of scope); the forecast bounds a future
stretch by `stretchBytes` (target within capacity) and says so in the code
comment of §3.5.

## 6. Not changed

`OutputOpening.js` (output allocation, P6), `OutputTimes.js`,
`ProcessorBudget.js`, `EncodeAdmission.js` (processor admission) and
`RunClock.js` are read, not changed.
