# Proposal: The rest of a film without source maps is priced by density and its delay is published

Issues: torrent-tv/meta#239, item 3 (a slow source keeps one session open, reports progress and starts when
playable). Paired server change: `server/openspec/changes/wait-supply-line` (independent: either merges alone).
Plan: meta `research/plan-ttv239-slow-source-wait-2026-11-12.md`, re-checked against `origin/main` 20b82ebd on
2026-12-21 (design, "What changed since the plan"). Code anchors are `origin/main` 20b82ebd.

## Why

On the Home Assistant host a WMV (`c0930.com_chijyo0073.wmv`, 812 021 394 bytes, 3164 s, 792 segments) whose
swarm gave 314–518 KB/s never started: the page showed "Required playback measurements are unavailable" for the
whole 11-minute wait (2026-11-12, `logs/session-logs-2026-11-12-ttv239/`). Every readiness answer from 14:04:30
to the last logged one was `ready: false, delaySeconds: null, reason: "tail-source-addresses-unavailable"`, while
the same answers carried `diagnosticDelaySeconds: 0` from 14:04:49.866 on: by the proxy's own measured numbers a
start was safe 41 s after the film was chosen.

The forecast withholds the delay while any unfinished segment of the rest of the film has no source map
(`services/viewer/playback-readiness.js:1058-1066`). For a container without an index, such as ASF, a segment's
map is read from that segment's own packets (`AsfContainer.readPacketIndex`), so it exists only after those bytes
have been downloaded: the condition is met only when almost the whole file is on the proxy. The near window
already prices a segment with no map by the file's density and publishes the result (`playback-readiness.js:581-587`);
the tail computes the same estimate (`scheduleTail`, `:1631-1678`) and then hides it.

The defect is still live on `origin/main`: the field answers that torrent-tv/meta#539 recorded from every log
under `logs/` up to 2026-12-20 (`test/no-torrent/fixtures/forecast-kept-replay.json`) hold 39 answers with this
reason, in 29 of 296 sequences.

## What changes

1. `scheduleTailSourceRanges` no longer collects `unmappedTracks`. A tail track with unfinished segments and no
   source identity at all answers `source-measurement-unavailable` with `unavailableSource: { trackId,
   segmentIndex, phase: "tail" }`: with no source there is nothing to price. A source with any unmapped unfinished
   tail segment keeps today's whole-source density estimate (`addressed: false`, `estimatedAddress:
   "file-density"`), and the forecast publishes the result as `delaySeconds`.
2. Each density-priced `tail` entry says how many of its unfinished tail segments have a map
   (`mappedSegments`) and how many do not (`unmappedSegments`).
3. The reason `tail-source-addresses-unavailable` and the fields `diagnosticDelaySeconds`,
   `unavailableTailSources` and `unavailableTailTracks` are removed. A density-priced tail goes through the
   storage check and the normal result like a mapped one.
4. The `playback readiness` log line is also written when the set of density-priced sources of a freshly
   computed answer changes, so the field log shows when the tail switched from the estimate to the exact
   schedule.
5. Docs (`docs/forecast-source-continuity.md`, `docs/playback-start-forecast.md`,
   `docs/browser-proxy-contract.md`) and the open changes that state the old rule
   (`openspec/changes/encoder-run-admission-forecast`, `openspec/changes/forecast-shared-resources`) are
   brought to the new rule in the same commit.

## Out of scope

- Exact maps for ASF from its Simple Index Object; a separate task if the field check shows density mispricing.
- The download policy (`SwarmSelection`, priority map) and `PlaybackResolution`.
- The per-zone fallback reads `PlaybackResolution` sends for far ASF segments.
- Page texts for other readiness reasons.

## Can it be undone

Yes: one proxy commit; no stored data and no contract another proxy depends on (one proxy, one server).
