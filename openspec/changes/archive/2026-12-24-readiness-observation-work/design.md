# Design

Base: proxy `origin/main` 0c89e266, which holds the opening scheduler boundary of torrent-tv/meta#255
(torrent-tv/proxy#154).

## Facts today

1. The chosen subtitle is `viewer.subtitle` (`services/viewer/Viewers.js`, `selectsSubtitle`, `clearsSubtitle`).
   `ViewerRequests.#chosenSubtitleOf` takes it only for a track inside the file being played; a subtitle file beside the
   video never holds the start.
2. `SourcePreparation.#work` owns the reads of that track, in order: `tracks`, `media-info`, `packets`,
   `subtitle-cues`, each with the role `subtitle-embedded`, the owner's viewer id, the track and, for the last two, the
   viewers' positions. `subtitleReadyFor(viewer)` is true when the cues were read there or any read ended `terminal`.
3. A read's record keeps only `result.kind`. The ranges of the cues in the interval are computed in
   `PreparationReads.inspect` (`onReadResult`, statement `packets`, `inputFor`) and go to the download map; no owner
   keeps them. The `subtitle-cues` read reports one missing range at a time (`SubtitleOrchestrator.inspectPackets`
   through `strictReader`), so its own result is not the remaining work.
4. `inputFor` returns inclusive byte ranges and the packets. An interval with no cue in a covered track is a result with
   no packets (`PacketIndex.inputFor`).
5. `inspectPackets` reads and decodes one packet after another and skips the packets it holds in `#packetCues`. Nothing
   measures it.
6. The bytes of the read are in the download map, so the worker's arrival forecast covers their pieces:
   `sourceMeasurements` in `ViewerRequests.#playbackReadinessFor` has, for the played file, `residence`,
   `downloadForecast.ranges[].availableAt` and `hasDeliveringPeer`, in file offsets with exclusive ends. It is read for
   an answer from a kept result too.
7. A missing piece whose `availableAt` is null or not after `now` has an unknown arrival, not zero
   (`downloadForecastOf`, `services/torrent/download/registry.js`).
8. A fresh `delaySeconds` counts from `now`, taken when the calculation begins, before the source statistics are awaited.
   `snapshotAtProxyMs` is taken after them, so it is not the moment the delay counts from; a kept answer has no mark at
   all.
9. A new choice or a new position calls `sourcePreparation.refresh()`; `demandFor` answers null for a read of another
   track, position, viewer or file, and `refresh` withdraws it.

## Contract

`playbackReadiness.subtitles` is `null` (none chosen), `{ fileIndex, trackIndex, ready: true }`, or, while pending:

```text
{ fileIndex, trackIndex, ready: false, finishSeconds: number | null, unknown: string | null }
```

Exactly one of `finishSeconds` and `unknown` is null. `unknown` is the first missing fact, in this order:

| `unknown` | Fact |
|---|---|
| `subtitle-read-not-started` | The preparation has no current read for this choice |
| `subtitle-tracks-pending`, `subtitle-media-info-pending`, `subtitle-packets-pending` | That read has not ended, so which packets the cues need is not known |
| `subtitle-arrival-not-read` | The answer carries no forecast (`forecast-running`, `viewer-not-waiting`), so no statistics were read |
| `subtitle-source-measurement-unavailable` | No valid statistics of the file |
| `subtitle-source-not-delivering` | Bytes are missing and no peer delivers |
| `subtitle-source-arrival-unknown` | A missing piece has no forecast arrival |
| `subtitle-cue-service-unmeasured` | Packets remain and no compatible read was measured |

`finishSeconds` = the latest arrival of the remaining packets' bytes, plus remaining packets divided by the measured
packets per second. It is 0 when no packet remains.

Edges:

1. The table's order holds in every answer. An answer without a forecast therefore names `subtitle-read-not-started` or the
   pending step first, and `subtitle-arrival-not-read` when packets remain at the step
   `subtitle-cues`, whether or not a read was measured: the arrival comes before the service.
2. No packet remains: `finishSeconds` is 0 in every answer; no statistics are needed for it.
3. `packets` null at the step `subtitle-cues` reads as `subtitle-packets-pending`.
4. After a seek, until the preparation accepts a work at the new positions, `subtitleReadOf` states the step `not-started`
   with `operationId: null`.
5. `subtitleTerm`'s `source` is `undefined` when the file has no statistics (`subtitle-source-measurement-unavailable`) and
   `null` when the answer carries no forecast (`subtitle-arrival-not-read`).
6. Media and cues that finish at the same moment keep the media's reason: the cues are not later.

`withSubtitleReadiness(forecast, term)` joins the term:

| Media | Cues | `ready` | `delaySeconds` | `reason` |
|---|---|---|---|---|
| any | none chosen or read | unchanged | unchanged | unchanged |
| ready | pending, known | false | `finishSeconds` | `subtitles-pending` |
| ready | pending, unknown | false | null | `subtitles-pending` |
| not ready, finite delay | pending, known | false | the larger of the two | `subtitles-pending` when the cues are later, else unchanged |
| not ready, finite delay | pending, unknown | false | unchanged | unchanged |
| not ready, null delay | pending | false | null | unchanged |

With `unknown` stated, `delaySeconds` is the media's own and the time of the start is unknown; the page reads it so. The
media's delay stays, because the page asks again at it (`nextSeekHoldAsk`) and must not ask later than today.

`snapshotTransport.delayStatedAtProxyMs` is the proxy's `performance.now()` at the moment `delaySeconds` and
`finishSeconds` count from: the start of the calculation for a fresh answer, the moment of serving for a kept one, null for an
answer without a forecast. The page needs it to bound the delay's age (fact 8). Arrivals are taken against the same moment.

`predictedStartAt` is the start the answer states, on the proxy's wall clock: the media's own when the cues are not later, the moment
the answer counts from plus `finishSeconds` when they are, and null while the cues' finish is not known. `withSubtitleReadiness`
takes that moment as its third argument, `now`. `preparedUntilSeconds` and `bufferedAtStartSeconds` stay those of the media's own
start, and the contract says so.

The line `playback held` explains the media's delay by the media piece that causes it, so it keeps the media's own delay
(`predicted.delaySeconds`); the wait for cues has its own line.

`finishSeconds: 0` with `ready: false` is a read about to run; it never makes the answer ready. Only `subtitleReadyFor`
does.

## Owners and code, in order of work

1. `services/server/PreparationReads.js`: at the `packets` result of a `subtitle-embedded` work, set
   `work.cuePackets = input.kind === "result" ? input.packets : null`, beside the publication of the ranges.
2. `services/viewer/SourcePreparation.js`: `subtitleReadOf(viewer)`, next to `subtitleReadyFor`. Null when nothing is
   chosen or `subtitleReadyFor(viewer)`; otherwise `{ operationId, step, sourceKey, fileIndex, trackIndex, packets }`.
   It considers only accepted works (`accepts(work)`) of this viewer, track and current positions. `step` is the first
   of the four statements without the result `result`, or `not-started`; `operationId` is the key of that work;
   `packets` is `cuePackets` once `step` is `subtitle-cues`, else null.
3. `services/media/SubtitleOrchestrator.js`:
   1. In `inspectPackets`, take `performance.now()` before the loop over packets and after it. When the loop read at
      least one packet and the clock advanced, keep on that track's `#packetCues` state the sample
      `{ id, owner: "subtitle-orchestrator", clockEpoch, startedAt, completedAt, packets, bytes, rate }`. A loop that
      threw for missing bytes keeps none. The state goes with `forget`, so a sample ends with its source.
   2. `cueWorkOf(read, actionId)` → `{ record, ranges }`, `ranges` in the form `arrivalOfRanges` takes: the work record of the
      pending read, or its unknown form, and the ranges of the
      packets not yet decoded (`#packetCues` identities). Identity `C3/<JSON [sourceKey, fileIndex, trackIndex]>`, unit
      `subtitle-packets`, lane `proxy-main-thread`. The packet is the unit because the loop awaits one packet at a time.
4. `services/viewer/playback-readiness.js`: export
   `arrivalOfRanges(ranges, source, now)` → `{ seconds } | { unknown }` (`ranges` are `{ start, end }` in
   file offsets with exclusive ends), from the existing `numericCoverage`,
   `uncoveredIntervals` and `latestArrival`: held bytes are 0, a missing byte takes its piece's `availableAt`.
5. `services/viewer/subtitle-readiness.js`, moved from `services/server/`: the term is now arithmetic of the forecast, which the
   viewer component owns, and `services/server/*.js` may not import a component's implementation (`biome.json`). `subtitleTerm(selection, { ready, read, work, source, now })` builds the term
   above; `withSubtitleReadiness(forecast, term)` joins it. The read's service time is
   `scheduleStartupWork([record], { expectedAtomIds: [] }).finishSeconds`. Update the file header: a delay is stated when
   it is known.
6. `services/server/ViewerRequests.js`: one helper builds the term for the fresh, the kept and the two stub answers. It reaches
   `subtitleTerm` and `withSubtitleReadiness` through the port `host.playbackReadiness`, as it reaches `predict`.
   The forecast's source is `sourceMeasurements.get(\`${sourceKey}:${fileIndex}\`)`. The term is computed after the kept
   result is chosen, so a kept answer carries today's cue finish. `marks.subtitles` is unchanged.
7. `services/server/wire-outputs.js` hands the two functions into `playbackReadiness`. With `server.js`: ports `subtitleReadOf` and `subtitleCueWorkOf` beside
   `subtitleReadyFor`. Their defaults are null, which reads as `subtitle-read-not-started`.
8. `routes/api/transcode-sessions/progress/get.js`: `snapshotTransport.delayStatedAtProxyMs`, from the mark
   `delayStatedAtProxyMs` that `ViewerRequests` sets on the forecast.
9. `services/server/forecast-stub.js`: comment only.

## Log

`subtitle prerequisite <session> consumer=<id> track=<file>:<track>: step=<step> packets=<n|?> finish=<s|unknown>
unknown=<name|none>`, written when the step, `unknown` or the measurement's id changes; a second line when the cues are
read or refused, only for answers with a forecast (the stub answers read no arrival and would alternate with them); a seek
or another choice starts another wait, and the one before it ends unsaid, as does the wait of a viewer who leaves the waiting phase: `... met after <ms>ms, first stated finish <s|unknown>`. `<track>` is the declared track index in every line, and `met after` counts
from the first request that found this wait. The `C3` wait event gains `finishSeconds` and
`unknown`. The line of a completed read, `subtitle cues read <file>:<track>: packets=<n> bytes=<n> in <ms>ms`, is the
measurement of assumption 1.

## What ends a prerequisite

| Event | Effect |
|---|---|
| Another track, or subtitles off | `viewer.subtitle` changes; `subtitleReadOf` reads only the current choice; the old read is withdrawn |
| Seek | Positions change; the old read is not accepted. The sample stays: it is the same track of the same source |
| Another file | `viewer.subtitle` is of another file, so none is chosen for this one |
| Session left, viewer dropped | No answer is made (`#stillOwnsProgress`) |
| Superseded action | The answer is refused (`#refusedAsSuperseded`) |
| Source forgotten | The reads (`SourcePreparation.forget`) and the sample (`SubtitleOrchestrator.forget`) go |

## The work record

`scheduleStartupWork` (`services/viewer/startup-work.js`) prices pending work only from a service bound to it: `operationId`,
`service.rateKey`, `service.appliesTo` and `service.capture.id` (`measuredServiceMatches`). No change is made to the
scheduler.

The record: `operationId` = the read's `operationId`; `rateKey` = `capture.id` = the sample's id;
`appliesTo` = `{ id, actionId, operationId, amount, unit }`; `ageMs` from the same clock. `actionId` is the one
`#playbackReadinessFor` already builds. The sample is compatible when the source, file, track and clock epoch are equal.

## Alternatives

1. A subtitle job inside `predictPlaybackContinuity`: its queueing with segments is already in the worker's arrival
   forecast, and the kept result would then need cue marks. Not taken.
2. The measured download rate for a missing piece without a forecast arrival: its place in the queue is not known, so
   the figure would be too small. It stays unknown.

## Assumptions and what settles each

1. Packets per second of one read describe the next read of the same track. Settled by the `subtitle cues read` lines of
   one title on Home Assistant: packets, bytes and milliseconds of consecutive reads.
2. The cue read's wait behind other work of the main thread is small. Settled by `met after` against the first stated
   finish in the same run.
