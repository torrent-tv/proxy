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
