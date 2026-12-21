# Design: unmapped-tail-delay (torrent-tv/meta#239, item 3)

Code anchors are proxy `origin/main` 20b82ebd unless a line says otherwise. Field facts are from
`/Users/silentimp/Work/torrent-tv/logs/session-logs-2026-11-12-ttv239/` (proxy 2.107.100, film
`c0930.com_chijyo0073.wmv`, torrent `8f194e67…`, file 0), as read in the plan
(meta `research/plan-ttv239-slow-source-wait-2026-11-12.md`, "Root cause").

## 1. Facts

1. Field: every readiness answer from 14:04:30.673 to 14:06:39.406 was `ready: false, delaySeconds: null,
   reason: "tail-source-addresses-unavailable"`, with one tail entry for the source: `addressed: false,
   estimatedAddress: "file-density", totalBytes: 812021394`. The source's rate went from 517 649 B/s down to
   314 494 B/s and back to 356 207 B/s. `diagnosticDelaySeconds` was 7.79 s at 14:04:30, 4.54 s at 14:04:32 and 0
   from 14:04:49.866 on.
2. `predictPlaybackReadiness` returns that answer whenever `scheduleTail` reports an unmapped source or track
   (`playback-readiness.js:948-949`, `:960-961`, early return `:1058-1066`). The return comes before the storage
   check (`:1076-1086`) and the normal result (`:1087-1152`).
3. `scheduleTailSourceRanges` (`:1374-1523`) marks a track unmapped when it has unfinished tail segments and no
   source at all (`:1399-1401`), and a source unmapped when a tail segment of it has no usable map or the profile
   lists fewer segments than remain (`:1402-1406`, `:1420-1427`). An unmapped source's exact pieces are dropped
   and the whole source falls back to the density estimate (`:1454-1456`).
4. `scheduleTail` prices every unmapped source by density (`:1631-1678`): `estimateUnmappedSourceBytes` over the
   tail's seconds, less what is held beyond the window's density place, at `service.tailRate ?? service.rate`,
   pushes the entry into both `stock` and `cushionStock` (`:1667-1671`) and adds a `source` constraint at the
   tail's end (`:1676-1677`). It returns the unmapped sets on success (`:1716-1717`).
5. The near window prices a segment with no `sourceInputs` by the same density and publishes the result
   (`:581-587`).
6. Only the download map pass fills `sourceInputs` (`services/torrent/PlaybackResolution.js`, port
   `noteSegmentInput`). `AsfContainer.js` has no `supportsOriginalSourceRanges` or `readSourceRanges`
   (`git grep -c` finds 0); its segments resolve through `readPacketIndex` (`AsfContainer.js:219`), which reads
   the segment's own packets. In the field the furthest resolved segment followed the bytes held: #0 at
   14:04:26, #62 at 14:07:38, #124 at 14:10:33, #203 at 14:14:28; `on-disk=` 13 MB at 14:05:06, 201 MB at
   14:14:07.
7. The live caller always gives each track its `sourceIds` (`services/server/ViewerRequests.js:1186-1193`,
   `:1298`).
8. The page answer carries no `tail`: `ViewerRequests` deletes it (`:1577`), and the requirement "No figure of
   the proxy's room leaves the proxy" (`openspec/specs/playback-start-forecast/spec.md:442-456`) forbids a key
   `tail` at any depth. The `playback readiness` log line prints the whole fresh answer, `tail` included
   (`ViewerRequests.js:1528-1557`).
9. A not-ready result with a finite positive wait is kept (`services/viewer/stored-forecast.js:34-36`); the kept
   copy has no `tail`, `cushionBytes` or `storageBytes` (`ViewerRequests.js:1429-1431`). `tracks[].tailSegments`
   is named by no rule of `NOISE_RULES` (`stored-forecast.js:62-106`), so it is a mark: a newly resolved tail map
   ends the kept result and the next request computes afresh. `sources[].residence` is a mark too.
10. The readiness line is written when the reason, the unavailable input, the browser evidence or the page's
    demand changes (`ViewerRequests.js:1510-1522`).
11. Field answers up to 2026-12-20 (`test/no-torrent/fixtures/forecast-kept-replay.json`, read by a script on
    2026-12-21): 39 of 3 144 answers, in 29 of 296 sequences, have the reason `tail-source-addresses-unavailable`.

## 2. Root cause

1. Why does the film not start? The forecast never answers with a delay (fact 1).
2. Why no delay? An unfinished tail segment has no source map (facts 2, 3).
3. Why no map? For a container without an index the map of a segment is read from that segment's bytes; it
   exists only once those bytes are held (fact 6).
4. Why is a missing map fatal? The rule withholds the delay until every remaining segment has a map: at this
   rate that is almost the whole 812 MB file (the tail estimate's own finish was 1 627–2 615 s after the answer).
5. Why is the rule wrong? Its precondition holds only once the work it forecasts is done. For every unindexed
   container on a swarm slower than the whole file the wait has no published end. That breaks item 3 of the
   issue and the product rule "measure ahead, never on the viewer's wait", and it disagrees with the near window
   (fact 5), which publishes the same estimate.

Root cause: the whole-film forecast refuses to publish a delay while any remaining segment lacks a source map,
and for a container without an index the maps exist only behind the download front.

## 3. The rule

One rule for work without an address, in the near window and in the tail: bytes with no map are priced by the
file's measured density (`fileLength / durationSeconds`) at the source's measured rate, and the result is
published with the entry labelled `addressed: false`. The answer is computed again whenever a mark changes (fact
9): a resolved map or a held byte (a newly made piece alone does not end a kept result: the made pieces are
compared append-only, `stored-forecast.js`); a source whose every unfinished tail segment is mapped moves
to the exact per-piece schedule. No new constant is introduced.

The density estimate is an aggregate bound at the tail's end (`scheduleTail`, `constrain` at the end of the
tail): for a constant rate and uniform density, if the last byte arrives in time, every earlier byte does. It
cannot bound a local burst of bytes; the docs keep that limit stated. AC-9.4 measures it on this film.

### 3.1 What changed since the plan of 2026-11-12

Facts (anchors as above):

1. All line numbers moved; the code paths are the same. The withheld return is `:1058-1066` (plan: `:882-890`);
   `scheduleTailSourceRanges` is `:1374-1523` (plan: `:1002-1152`); `scheduleTail` is `:1606-1718`.
2. torrent-tv/meta#256 and #257 (encoder admission, shared resources): the tail's production is scheduled with
   the shared processor before the tail is priced (`tailPlanOf` `:1534-1561`, `scheduleProduction` `:767`); a
   copied input's unmapped tail run is already sized by the same file density (`tailRunsOf`, `:2376-2382`); a
   packets input has no copy. A tail-plan reason (`encoder-input-path-unknown`, `run-open-unavailable`,
   `copy-service-unavailable`, ...) is returned by `scheduleTail` (`:1680`) before the withheld return and keeps
   precedence after this change.
3. torrent-tv/meta#259 and #260 (browser demand, browser processing): they price the link and the page's work
   from output bits (`tailMerge`, `:843`, `:1687-1715`); neither reads source maps.
4. torrent-tv/meta#539: the page answer has no `tail` (fact 8); a finite positive wait is kept and a resolved
   tail map ends it (fact 9).
5. New uses of the removed names: `docs/playback-start-forecast.md:196-202`,
   `openspec/changes/encoder-run-admission-forecast/` (design `:296-308`, spec `:162-165`, tasks `:77-80`,
   `:216-219`), `openspec/changes/forecast-shared-resources/tasks.md:214`, and tests
   `forecast-tail.test.js:371-388`, `viewer-forecast-parity.test.js:114`, `:181-186`,
   `progress-forecast-state.test.js:377-386`, `run-admission-forecast.test.js:209-219`, the scene comment
   `test/no-torrent/support/forecast-state-scene.js:56`. The field fixture
   `test/no-torrent/fixtures/forecast-kept-replay.json` records past answers and is never regenerated.
6. The capability `playback-start-forecast` now exists (`openspec/specs/playback-start-forecast/spec.md`, added
   by #539); this change adds requirements to it.
7. The encoder-admission change records a coordinator decision of 2026-12-19 that it does not alter the withheld
   rule (`openspec/changes/encoder-run-admission-forecast/design.md:296-299`). It is that change's scope, not an
   owner decision; this change is the one that alters the rule.

Analysis:

1. The density pricing still fits the scheduling: production, copy, memory, link and page terms do not read
   source maps (items 2, 3), and the tail's copy for a copied input is already density-sized. Removing the
   withheld return only lets the computed constraints through.
2. The plan's AC-6 read the tail entry from the page answer; since #257 and #539 it is only in the log line, so
   AC-6 reads the captured `playback readiness` line.
3. The plan's log key was computed from every answer. A kept answer has no `tail`, so a key computed from it would
   read as "no density-priced source" and write a false edge. The key is computed from fresh answers only.
4. "Refined on every poll" now reads "computed again when a mark changes": a resolved map ends the kept result.
   AC-6 checks that edge through the live path.
5. The plan's contract item (add `mappedSegments`/`unmappedSegments` to the browser contract) is obsolete: the
   tail never leaves the proxy. The contract's `unavailableSource` row gains the case without `sourceId`.
6. The plan's changeset text began with a bold label; the changeset format now refuses it ("Process" rule 10).

## 4. Changes, in order

1. `services/viewer/playback-readiness.js`, `scheduleTailSourceRanges`:
   1. Remove `unmappedTracks`. When a track has unfinished tail segments and `tailSources.size === 0` (`:1399`),
      return `{ reason: "source-measurement-unavailable", unavailableSource: { trackId: state.track.id ??
      \`track-${trackIndex}\`, segmentIndex: <index of the first unfinished tail segment, or null when the profile
      lists none>, phase: "tail" } }`.
   2. Keep `unmappedSources` and the whole-source fallback (`:1454-1456`). Count, per source, the unfinished tail
      segments of the tracks that read it which have a usable map (`mapped`) and those which do not, the latter
      including the segments the profile does not list (`unfinishedTailCount` less the listed unfinished ones);
      return them as `segmentMaps: Map<sourceId, { mapped, unmapped }>` beside `unmappedSources`.
   3. JSDoc: a missing map makes the source density-priced; it does not withhold the answer.
2. Same file, `scheduleTail`: the density entry (`:1667-1669`) gains `mappedSegments` and `unmappedSegments` from
   `segmentMaps` (0 and 0 for a source no tail profile referenced). The success return (`:1716-1717`) becomes
   `null`.
3. Same file, `predictPlaybackReadiness`: remove `tailUnmappedSources`, `tailUnmappedTracks` (`:948-949`,
   `:960-961`) and the early return (`:1058-1066`). The answer then goes through the storage check and the normal
   result.
4. `services/server/ViewerRequests.js`, readiness log condition (`:1510-1522`): for a fresh answer (`!served`),
   `densityKey = JSON.stringify((forecast.tail ?? []).filter(part => part.addressed === false && !part.skipped)
   .map(part => part.sourceId).sort())`; a served answer keeps `measurement.forecastDensityKey` as it is. A
   changed key writes the line and is stored with the other keys.
5. Docs, in the same commit:
   1. `docs/forecast-source-continuity.md`, "Addressed and unmapped work" (`:31-61`): a source with any unmapped
      remaining segment is priced as a whole by density and the result is published as `delaySeconds` with
      `addressed: false`, `mappedSegments`, `unmappedSegments`; the stated limit stays; the field evidence of
      section 1; the answer is computed again when a map resolves (a mark). "Small schedule checks" item 3.
   2. `docs/playback-start-forecast.md:196-202`: missing distant addresses are priced by density and published,
      as in the near window.
   3. `docs/browser-proxy-contract.md:303`, `unavailableSource`: a tail track without any source identity is
      named by `trackId`, `segmentIndex` and `phase: "tail"`, without `sourceId`.
   4. The open changes of section 3.1 item 5: each sentence that states the withheld rule says, dated, that
      `unmapped-tail-delay` (torrent-tv/meta#239) replaced it and the delay is published.
6. Changeset `.changeset/fix-ttv-239-unmapped-tail-delay.md` (`"@torrent-tv/proxy": patch`), one plain
   paragraph: "A film whose container has no index, such as WMV, on a slow swarm now gets a start time and starts
   once the measured download keeps ahead, instead of waiting with no estimate until almost the whole file has
   been downloaded."

## 5. The log line that shows whether it worked

`playback readiness …` with a finite `delaySeconds` (or `ready: true`) and a `tail` entry `addressed: false,
estimatedAddress: "file-density", mappedSegments, unmappedSegments`; written again when the source switches to
`addressed: true`. When a resolved map ends a kept result, `#sayKeptEnded` logs the mark that changed.

## 6. Alternatives, by numbers

1. Keep withholding: for this film 1 627–2 615 s of download before any time is shown (the tail estimate's
   finish), unbounded on slower swarms.
2. Exact ASF maps from the Simple Index Object: exact only for ASF files that have one; whether this file has one
   is unknown; needs a container change and a host measurement first; helps no other unindexed format.
3. Mapped prefix exact plus density for the unmapped rest: maps resolve only behind the download front (fact 6),
   so the mapped part is almost all held already; more code, no measured gain, and the existing reason for
   pricing a partly mapped source as a whole (`:1454-1455`, no double charge of one suffix) still applies.

The chosen fix is the smallest that ends the wait for every unindexed format.

## 7. Risk

Density does not bound a local burst of bytes; if one comes after the start, playback stalls. AC-9.4 measures it
on this film. A stall there is a new task (exact ASF maps), not a reason to withhold the delay again.

Second part, sections 8 to 17: the field check of 2026-12-21 (AC-9). Code anchors are proxy `origin/main`
`5059182f` (proxy 2.108.44) and server `origin/main` `0ff3eca` (0.69.4). Field facts are from
`/Users/silentimp/Work/torrent-tv/logs/meta239-ha-field-20261221T2039Z/` (the proxy log since start, "PL" below, line
numbers of that file; the page log of attempt 3, "CL"), viewer `56086024`, 20:51:32 to 21:21:52 UTC, as read in
meta `research/diagnosis-ttv239-ac9-run-open-2026-12-21.md`. No torrent was started and no test was run to write
it.

## 8. Facts

1. The file's sound is WMA Pro: PL 288 `plan torrent::0 ... wmv1/wmapro picture 856x480`. The audio output is a
   transcode to AAC: PL 313 `audio=aac`, output key `...:audio-only:a=0/0/aac`.
2. Of 1 007 `playback readiness` lines of the viewer (PL 16649 to 61438), 1 006 have the reason
   `run-open-unavailable` with `"delaySeconds":null`, all naming the audio output in `unavailableRun.trackId`; 0
   name the video output. The first line has `request-demand-unavailable`.
3. `run-open-unavailable` is answered when a run is needed for a piece and the run's opening is not a number
   (`services/viewer/playback-readiness.js:2135` live run, `:2147` prepared stretch, `:2242` new run, `:2369` and
   `:2376` tail). `runFactsOf` keeps `track.openSeconds` only when it is a finite number of at least 0
   (`playback-readiness.js:1741-1756`).
4. `ViewerRequests.#runFactsOf` takes `openSeconds` from `this.#host.openSecondsOf?.(output) ?? null`
   (`services/server/ViewerRequests.js:1667`); a starting live run's `openingRemainingSeconds` is null when
   `openSeconds` is null (`:1683-1684`).
5. `openSecondsOf` is `runStartSecondsOf` (`services/server/wire-outputs.js:645`). For an audio-only output it
   returns only `audioReadingFor(audioCalibration, { codec, transcode })?.startupSeconds ?? null`
   (`wire-outputs.js:1230-1234`); it never reads the output's own measured open
   (`encodeOrchestrator.openOf`, `:1236`), which its video branch reads.
6. `audioReadingFor` answers null when no reading has the codec and the operation
   (`services/encode/audio-work-rate.js:3-5`). The readings are the startup benchmark of the packaged samples
   (`services/encode/audio-calibration.js:50-68`), listed in `assets/calibration/audio/manifest.json`: aac, ac3,
   eac3, dts, flac, opus, vorbis, truehd, mp3, mp2, alac, pcm; no WMA codec. They are measured at every proxy
   start and kept in memory (`services/encode/measure-host.js:263-265`; `proxy.log` line 102383 `audio
   calibration: 24 short packaged-sample measurements`, 12 samples times copy and aac).
7. Until `a4ff1e28` (2026-12-19, `#ttv-256`) `runStartSecondsOf` ended `?? 0`; it now ends `?? null`.
8. No run of this proxy measures an open: `#noteOpen` is called only inside `if (admittedInput.original)`
   (`services/encode/EncodeRuns.js:1376-1384`) and every run of both outputs was fed packet by packet (PL 375
   audio run `-f matroska -i pipe:0`); PL has 0 lines `opened in` and 0 lines `open not measured`. Even when
   called, `#noteOpen` needs a speed that excludes the open (`services/encode/run-open.js:57-64`), and an
   audio-only output has no startup speed (`openspec/changes/open-measurement/specs/encode-open-measurement/spec.md`,
   scenario "An audio-only output has no startup speed"). Every audio run of the viewer's window was one piece long (473 `run-state ... IDLE --SPAWNED--> STARTING` lines
   naming the audio output, each `#n..#n`; 793 in the whole log since start), so none has a reading from a closed
   piece.
9. The packet-fed audio run is spawned on an input already admitted, its whole first piece in memory, and writes
   it to stdin (`EncodeRuns.js:1440-1462`, `writeAdmittedInput` in `services/encode/AdmittedInput.js:114`). The
   input was ready before the spawn: PL `encode input #319..#319 ... ready` 20:51:33.143, spawned 33.189; #325
   ready 42.634, spawned 44.943; #450 ready 21:00:20.654, spawned 20.710. From `IDLE --SPAWNED--> STARTING` to
   `STARTING --FIRST_SEGMENT--> PRODUCING`, 472 of the 473 audio runs took a median of 1 535.5 ms, at least 697 ms (#450) and
   at most 3 022 ms (#325); that interval is the open plus the encoding of the first piece plus the processor's
   share under load.
10. `ffmpeg` of the proxy (`ffmpeg-static`) lists the encoders `wmav1` and `wmav2` only (no WMA Pro), so no WMA Pro
    sample can be produced with it.
11. Last piece. PL 61358: audio run `#791..#791`, `-output_ts_offset 3163.455 ... -af atrim=start=0.545:end=0.788
    ... -segment_time 0.243`, the piece is 3164.000 to 3164.243 s. PL 61400: `not publishing piece 791 ...:
    segment-end-outside-interval-soun shift=-0.021333333333132032 nextLeading=none expected=3164..3164.243
    tracks=[{"kind":"soun","timescale":"48000","frame":"1024","first":{"start":"151870976","end":"151879568",...}`.
    On the muxer clock the sound ends at 151879568 / 48000 = 3164.157667 s; with the shift it ends at 3164.179 s of
    the source, 0.064 s (3 072 samples) before the interval end 3164.243 s. PL 61402-61403: `publication-failed
    #791..#791 ... Closed piece #791 has incomplete media`, `unchanged input will not be retried`; pieces #0 to #790
    were published (PL 61329 `ready=791 of 792`). The page: `[torrent-tv] playback failed: Closed piece #791 has
    incomplete media`, 21:21:51.021.
12. The refusal is `intervalFailure` (`services/encode/piece-completeness.js:195-231`): `cutAt = to + trackShift`
    (`:202`), `through = min(cutAt, sourceEnds[kind])` (`:203`); a track that stops before the cut is refused
    unless the piece is the last (`endsWithSource`) and the input states no end for the kind (`endsInFile`,
    `:225-227`).
13. `sourceEnds` of the last piece is the input's `sourceEndSeconds` (`EncodeRuns.js:474-476`), which
    `PacketIndex.inputFor` sets to `boundsOf(track).end` for a complete track (`PacketIndex.js:274`), the largest
    `pts + duration` of its records (`PacketIndex.js:149-164`). `writeAdmittedInput` keeps the last input's value
    (`AdmittedInput.js:125-128`); `admitInput` moves it by the source's time shift (`AdmittedInput.js:39`).
14. An ASF record without a stated duration gets the time to the next distinct presentation time, and the last one
    the time to `endSeconds`, the container's declared duration
    (`services/media/container/asf-packets.js:208-216`, `following-packet-time.js:26-34`:
    `return left < times.length ? times[left] : endTime`). The Matroska reader does the same through the same
    function (`matroska-packets.js:198`, with `endSeconds` only for a complete track). On the host
    (`/tmp/torrent-tv-files/8f194e67c2ca1219c63a51b8a79eb4697ee70829/0`, 844 030 195 B, complete) `ffprobe` of the last five wmapro packets: pts
    3162.378, 3162.730, 3163.103, 3163.455, 3164.095, `duration_time` N/A on all; stream and format duration
    3164.243. So 3164.243 s is the container's figure, not a duration any packet states.
15. `sourceEnds` is on the input's clock, moved by the source's time shift only, and is not moved by `trackShift`;
    `cutAt` and the produced sample ranges are on the muxer clock (`piece-completeness.js:201-203`; the comment at
    `:183`, "A track's own end in the file is not moved").
16. The page's `[dc-load]` line is written only for held answers, media and bodies over 65 536 bytes
    (`server public/domain/webrtc-proxy.js:1155-1166`), so no stats request appears in CL (0 lines). The proxy
    logger holds back verbatim repeats and reports them later as `[said N more time(s) ...]`
    (`utils/logger.js:193-282`) and deletes a key evicted from its 512-entry map with its held-back count
    (`:258-263`): in the window PL has 185 progress and 182 stats lines, 659 and 659 with the held-back counts
    added, against 1 050 progress loads in CL.

## 9. Cause 1: no component produces the opening cost of an audio run for a codec outside the packaged samples

5 Whys:

1. Why no finite delay for 30 minutes? Every answer stops at the audio track with `run-open-unavailable` (fact 2),
   because a piece of the audio track needs a run and the run's opening is null (fact 3).
2. Why is it null? `runStartSecondsOf` takes an audio open only from the startup reading of the packaged sample
   of the same codec (fact 5), and there is no WMA sample (fact 6).
3. Why is there no other source? The output never measures its own open: opens are noted only for runs on an
   original input, and an audio run could not be measured anyway, having no speed that excludes the open (fact 8).
4. Why did it show only now? Until `a4ff1e28` the missing open was taken as 0 (fact 7); before 2.108.44 the forecast
   stopped earlier at `tail-source-addresses-unavailable` (the first part of this change).
5. Root cause: the fact "what opening an audio run costs on this host" has one producer, the startup benchmark of
   12 named codecs. A file whose sound is in any other codec that ffmpeg decodes has no open for the whole wait.

The fact's owner is the host's audio readings (`audio-calibration.js`, read through `runStartSecondsOf`).

## 10. Cause 1: options by the five answers, and the choice

| Option | Viewer gets | Build | Maintain | Undo |
| --- | --- | --- | --- | --- |
| 1 (rejected). Largest startup of the other codecs on this host | A finite delay from the first answer, built on a reading of another codec; the error against `wmapro` unknown | 1 function, 1 log line | none | 1 commit |
| 2 (rejected). A packet-fed run measures its own open from its events | Nothing for this file: every audio run of the window was one piece (fact 8), and no event separates the open from the first piece's encoding (fact 9; events of a run: spawn, first input bytes `EncodeRuns.js:1456`, first piece named, readings at each piece close, exit) | Lift the original-input limit of `#noteOpen` | a new measurement path | 1 commit |
| 3a (rejected). A packaged WMA Pro sample | Finite for `wmapro` only; the next unsampled codec fails the same way | Not producible with ffmpeg (fact 10); a third-party file needs a licence check | grows with every codec met | 1 commit |
| 3b (chosen). The startup of the file's own codec measured on the opened file | The open of this codec on this host from this file's bytes, finite from the answer after one ffmpeg run (the same work took 697 to 3 022 ms, median 1 535.5 ms, fact 9); before it, `run-open-unavailable`, said as unknown | Measurement fed from stdin, one owner of the readings, one run per new codec and operation per proxy process | the same definition as every packaged reading; nothing new to keep | 1 commit |
| 4 (rejected). Take the open as 0 for one-piece packet runs, since the measured rate already holds every run's open | Finite at once | small | a reinterpretation that `a4ff1e28` rejected ("an open nobody measured is unknown, not 0") | 1 commit |

Choice: 3b. It is the only option that measures this codec's open; it covers every codec ffmpeg decodes; it adds no
chosen statistic and no foreign sample (the bytes stay on the host and nothing is distributed, so no licence
question). Option 1 uses a reading of another codec, against "only measured quantities". Option 2 cannot measure this
file. Option 3a cannot be built with ffmpeg and does not remove the cause. Option 4 states 0 for an unknown.

Not part of this change (a separate finding): the forecast models a packet-fed run as one open followed by pieces at
the measured rate, while this output ran one run per piece and its measured rate already holds each run's open: the
speed readings keep first readings whose baseline is the run's start (`SpeedReadings.note`, `services/encode/SpeedReadings.js:37-60`, stores every reading and filters none on
`fromClosedPiece`), and the readiness
lines give audio `encode` speed 2.486 (PL, `operations`) against 4 s / 1.535 s = 2.61. The forecast charges one
open twice for the first run it plans, about 1.5 s over a delay of minutes. It goes to the owner of the forecast model
(torrent-tv/meta#266) after this fix.

## 11. Cause 1: changes, in order (commit 1)

1. `services/encode/audio-calibration.js`: split `measure()` (`:11-48`) so one argument builder, one `-benchmark`
   parsing and one result, `{ speed, work, elapsed, processingSeconds, startupSeconds }`, serve two inputs: a packaged
   file (`-i <path>`, stdin `ignore`, as today) and bytes written to stdin (`-f matroska -i pipe:0`, as the runs read
   them, `services/encode/admitted-command.js:25`; stdin `pipe`). Export `measureAudioStartup({ ffmpegBin, write,
   operation, signal, spawn, now })`: `write(stdin)` writes the input; `spawn` defaults to `child_process.spawn`;
   `now` defaults to `() => performance.now()`, the clock `elapsed` is taken on, so a check runs on a fake clock.
   The timeout is the packaged measurement's (`ENCODE_BENCHMARK_TIMEOUT_MS`, `hwaccel.js:97`); a spawn error, a
   non-zero exit, no media time, no `rtime`, a timeout or a failed `write` is a failure: the result gives no reading,
   and the failure's reason (the exit code, the missing field, the timeout or the error) reaches the warn line of
   AC-12. `startupSeconds` keeps its definition, `elapsed - processingSeconds`, and `processingSeconds` its
   clock-resolution bound (`audio-calibration.js:40-42`).
2. One owner of this host's audio readings, built in `services/server/wire-outputs.js` where `audioCalibration` is
   held (`:209`): the packaged readings plus the readings measured on opened files, keyed by codec and operation.
   The manager exposes it as `manager.audioReadings`; the manager option `audioMeasurement: { spawn, now }` is passed
   to `measureAudioStartup`, so a check gives it a fake runner and clock.
   `readingsOf()` feeds every current reader of `audioCalibration`: `runStartSecondsOf` (`:1230`),
   `initialOutputBitsPerMediaSecondOf` (`:656-665`) and `EncodeCost` through its host object (`wire-outputs.js:982`,
   read at `services/encode/quality/EncodeCost.js:588`); none keeps a copy. `measureFrom(output, admittedInput,
   piece)`: when no reading has the output's codec and operation and none is being measured, it writes that admitted
   input (`writeAdmittedInput`) to one `measureAudioStartup` run and adds the reading; asks made while it runs share
   one promise; a failure is logged once and is final for that codec and operation in this proxy process (the
   reading stays unknown), as is a success. The reading carries the fields of a packaged one: `codec` and
   `operation` of the output, `speed`, `work`, `elapsed`, `processingSeconds`, `startupSeconds` of the measurement,
   `bytes` the bytes written and `durationSeconds` the measured `work`, and `channels` and `samplingFrequency` of the
   output's audio description (`audioDescriptionOf`, `wire-outputs.js:250`) when they are positive numbers; a
   dimension that is not stated is left out, and `audioReadingFor` then keeps the reference as its own comment says
   (`audio-work-rate.js:8-9`), which the implementer checks against `:10-12` for a reference without the field.
3. `services/encode/EncodeRuns.js`, the packet-fed branch (`:1440-1462`): for an audio-only output the run asks the
   owner to measure from the input it is about to write, when its codec has no reading. The input's `release`
   clears the held buffers for every reader (`AdmittedInput.js:91-97`), so it is called after both the run and the
   measurement have written it. The measurement process is not counted with the encoder processes of the processor
   ledger, and the memory it holds after the run has written its input is not in the run's list of held inputs
   (section 17, items 3 and 4); no AC depends on either.
4. `runStartSecondsOf` (`wire-outputs.js:1230-1234`): the same rule (the reading of the codec and operation, else
   null); it now sees the measured reading. Its doc comment (`:1220-1229`) names the sources of an audio open in
   order: the packaged startup reading, else the reading measured on the opened file.
5. Log lines, all through the proxy logger (section 14).
6. Docs: `docs/playback-start-forecast.md`, after the paragraph that ends "and the later `encode-run … opened in` and
   `encode input … stretch copied` lines give the measured terms to compare with" (`:249-257`): where an audio run's
   open comes from, in the order of item 4.
7. Changeset `.changeset/fix-ttv-239-audio-open.md` (`"@torrent-tv/proxy": patch`), one plain paragraph: "A film whose
   sound is in a codec the proxy has no sample of, such as WMA Pro, now gets a start time: the proxy measures the
   codec's startup on the opened file instead of waiting for a number it never produced."

Not covered, said as unknown: an audio-only output on an original input (`admittedInput.original`) whose codec has
no reading has the same missing open (it is never noted, fact 8). The field file does not reach that path (every run
was packet-fed); whether any format does is not measured. It is not changed here.

## 12. Cause 2: the index states the container's declared duration as the end of the sound

5 Whys:

1. Why did playback fail at 21:21:51? The audio output failed: piece #791 was refused and is not retried (fact 11),
   and the page ends the session on that failure.
2. Why refused? The judge held the piece to reach `min(cut, sourceEnds.soun)` within one frame, and the sound ended
   0.064 s before the cut (facts 11, 12).
3. Why is `sourceEnds.soun` that late? It is the largest `pts + duration` of the index (fact 13), and the last ASF
   record's duration is the time to the container's declared duration when the payload states none (fact 14). The
   end the judge holds to is the container's, not the track's.
4. Why does that refuse a whole piece? The rule of the last piece (`piece-completeness.js:185-194`) accepts a track
   that stops before the cut only when the input states no end; here the index presents an inferred end as a stated
   one. The comparison is also made on two clocks (fact 15), which makes it stricter by the shift (1 024 samples
   here).
5. Root cause: the packet index does not tell a track end its packets state from one filled in from the container's
   duration, and the completeness judge treats both as the track's own end.

## 13. Cause 2: changes, in order (commit 2)

1. Index: record per track whether its end is stated. In the ASF reader, `setDurations`
   (`asf-packets.js:208-216`) knows when the record of the latest presentation time took its duration from
   `endSeconds` (`following(pts)` answered the end time, not a later record's time): that marks the track's end as
   the container's. The Matroska reader's `buildMatroskaIndex` (`matroska-packets.js:187-211`) does the same through
   `followingPacketTime` and gets the same mark. `PacketIndex` keeps the mark per track, set by a method beside
   `declareTrack`, and a track has a stated end unless a reader marked it (MP4 and every other reader are not
   changed). A format's per-record duration or a track's default duration is a stated duration.
2. `PacketIndex.inputFor` (`PacketIndex.js:274`): `sourceEndSeconds` only for a complete track whose end is stated by
   its own records.
3. `services/encode/piece-completeness.js` `intervalFailure` (`:203`): compare on one clock,
   `through = min(cutAt, sourceEnds[kind] + trackShift)`.
4. `EncodeRuns.#wholeClosedPiece` warning (`EncodeRuns.js:504-515`): add `sourceEnds=<json>`, so a field log shows the
   end a piece was held to (section 14).
5. Changeset `.changeset/fix-ttv-239-last-piece-end.md` (`"@torrent-tv/proxy": patch`), one plain paragraph: "The
   last piece of a film is no longer refused when the sound ends before the duration the container declares, which
   ended playback of WMV films a few seconds before the end."

A track that states no end now accepts any end before the cut in the last piece, for video as well as sound; the
piece is published only by a run that reached the end of its input (`piece-completeness.js:185-189`), which is the
rule the comment already states for a track without a stated end.

## 14. The log lines that show whether it worked

1. Commit 1, measured: `audio calibration: <codec>-><operation> measured on the opened file "<name>" piece #<n>:
   startup <s>s, speed <x>x`, level info, once per codec and operation per proxy process. `<name>` is the file's
   name (`output.file.name`), `<n>` the piece of the admitted input.
2. Commit 1, failed: `audio calibration: <codec>-><operation> could not be measured on the opened file "<name>" piece
   #<n>: <reason>`, level warn, once per codec and operation; the reason is the failure of item 1 of section 11.
3. Commit 1, the start summary `audio calibration: <N> short packaged-sample measurements in <T>s` also lists each
   reading's `startupSeconds`, `(<codec>-><operation> <s>s, ...)`, so the packaged and the measured values are read
   in one place.
4. Commit 2: the `not publishing piece` warning ends with `sourceEnds=<json>` (`{}` when none).
5. In the field (AC-9, same session): one `audio calibration: wmapro->aac measured on the opened file` line after the
   first audio input is ready, then `playback readiness` lines with finite `delaySeconds`.

## 15. Server: AC-9 part 3 is read from the page log

The proxy log cannot show "one `/stats` request per progress request" (fact 16: the folded counts are lower
bounds and the proxy logger loses the counts of evicted keys; the loss itself is a separate logger fault). The page
pairs one stats request with each progress read of the start wait (`public/components/loading/loading.js`,
`#fetchBufferingStats` after `fetchActiveTranscodeProgress` in the prebuffer loop and in
`#startTranscodeProgressPoll`; server `wait-supply-line`, archived, AC-8), so the check is made on the page's own log.
Server change `stats-load-log` makes the page log each `/api/sources/<key>/stats` load. AC-9 part 3 becomes: in the
page log, between the session opening and the start, every `[dc-load] .../progress` line is followed, before the next
progress line, by exactly one `[dc-load] .../stats?fileIndex=0` line; the progress line the page stops on at the
start (the poll checks `stopped` between the two reads) may have none.

## 16. After commit 1, in the field check

The measured `wmapro->aac` startup is compared with the audio runs' spawn-to-first-piece interval of the same
session (the method of fact 9: `run-state IDLE --SPAWNED--> STARTING` to `STARTING --FIRST_SEGMENT--> PRODUCING`).
Reading: a startup at or below that interval's minimum is consistent (the rest of the interval is the piece's
encoding and the processor's share); a startup above the minimum means the stdin measurement holds work the runs do
not, and the planner re-plans the measurement.

## 17. Risk (second part)

1. A failed measurement is final for its codec and operation in this proxy process (section 11, item 2): the wait for
   that film stays `run-open-unavailable`, with the failure line saying why, until the proxy restarts.
2. The measurement is one run of ffmpeg over the first piece's input; the packaged samples are about 4 s of audio
   each (`durationSeconds` in `manifest.json`). It runs beside the first audio run, on the processor the viewer's
   wait needs. Its cost is one process per new codec and operation per proxy process.
3. The measurement process is not counted with the encoders. `EncodeOrchestrator.runningOutputs`
   (`services/encode/EncodeOrchestrator.js:578-586`) lists the runs of the orchestrator only, and the measurement is
   spawned by `AudioReadings` (`services/encode/AudioReadings.js:97-99`), not by the orchestrator. While it runs, a
   speed reading is filed under a scope of N runs (the scope is made of `runningOutputs`, the comment at
   `EncodeOrchestrator.js:570-576`) while N+1 ffmpeg processes share the processor, once per codec and operation per
   proxy process.
4. The memory the measurement holds is not reported. A run lists the inputs it holds in `run.heldInputs()`
   (`services/encode/EncodeRuns.js:1457`), from the map that `heldBy` (`EncodeRuns.js:2037-2046`) empties when the
   run's view of the shared input is released; the measurement holds its own view of the same input
   (`shared-admitted-input.js`) until it has written it, so from the release of the run's view until then the input
   is in memory and `heldInputs()` no longer lists it.
5. Cause 2 accepts a last piece whose track stops before the cut when the track states no end. A truncated source
   would then publish a short last piece; the run reached the end of its input (the existing rule for the last
   piece), and the page's own check of the end of the film is AC-9 part 4.
