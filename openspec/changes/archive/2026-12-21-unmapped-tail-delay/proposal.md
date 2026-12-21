# Proposal: The rest of a film without source maps is priced by density and its delay is published

Issues: torrent-tv/meta#239, item 3 (a slow source keeps one session open, reports progress and starts when
playable). Paired server changes: `server/openspec/changes/wait-supply-line` (independent: either merges alone) and,
for the field check of 2026-12-21, `server/openspec/changes/stats-load-log` (the page log of the AC-9 part 3 check).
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

## Second part: the field check of 2026-12-21 (AC-9) found two more causes

The first commit of this change (`5059182f`, on `origin/main`) is live in proxy 2.108.44. The field open of the same
film on the Home Assistant host on 2026-12-21 (logs `logs/meta239-ha-field-20261221T2039Z/`, diagnosis
`research/diagnosis-ttv239-ac9-run-open-2026-12-21.md`) did not meet AC-9. Code anchors of this part are
`origin/main` `5059182f`.

### Why (second part)

1. The page showed "Preparing playback… Required playback measurements are unavailable" from 20:52:17 and never
   started. For 30 minutes 1 006 of 1 007 `playback readiness` lines of the viewer had the reason
   `run-open-unavailable` and `delaySeconds: null`, always on the audio output, never on the video output. The file's
   sound is WMA Pro (`wmapro`), transcoded to AAC. The opening cost of an audio run (`runStartSecondsOf`,
   `services/server/wire-outputs.js:1230`) is read only from the startup reading of a packaged sample of the same
   codec (`audioReadingFor`, `services/encode/audio-work-rate.js`), and the 12 packaged samples
   (`assets/calibration/audio/manifest.json`) have no WMA codec. No other component produces an audio open: an audio
   run is fed packet by packet, so `#noteOpen` never runs for it (`services/encode/EncodeRuns.js:1376-1384`). Since
   `a4ff1e28` (2026-12-19) an open nobody measured is unknown, not 0, so the forecast answers
   `run-open-unavailable` for the whole wait.
2. After the audio output was prepared up to its last piece, the page showed `Closed piece #791 has incomplete media`
   (21:21:51) and playback failed. The last piece of the audio output was refused by the piece judge
   (`intervalFailure`, `services/encode/piece-completeness.js:195-231`): the sound ends 0.064 s before the cut, and the
   judge held it to an end that the packet index took from the container's declared duration, not from the track's
   packets: the last ASF record of a track that states no duration is given the time to the container's declared
   duration (`services/media/container/following-packet-time.js:33`, `asf-packets.js:208-216`), and
   `PacketIndex.inputFor` then presents that as the track's end (`services/media/container/PacketIndex.js:274`).
   The judge also compares that end, which is not moved by the cut's clock shift, with muxer-clock samples
   (`piece-completeness.js:202-203`).
3. The check "one `/stats` request per progress request" (AC-9 part 3) cannot be made from the proxy log: the proxy
   logger folds repeated lines into counts and drops the counts of an evicted key (`utils/logger.js:193-282`), and
   the page logs no stats request (`public/domain/webrtc-proxy.js` `#logDataChannelLoad` logs only held answers,
   media and bodies over 65 536 bytes).

### What changes (second part)

1. Commit 1, `services/encode`, `services/server/wire-outputs.js`: the startup of the opened file's audio codec is
   measured on the opened file. When an audio-only output needs a reading of its codec and operation that no
   reading has, the first admitted input of one of its packet-fed runs is written to one short ffmpeg
   `-benchmark` run, with the same arguments and the same definition of `startupSeconds` as the packaged-sample
   measurement. The reading joins the host's audio readings, which have one owner that every reader asks. Until the
   reading exists the forecast says `run-open-unavailable`, as today; a failed measurement leaves it unknown.
2. Commit 2, `services/media/container`, `services/encode/piece-completeness.js`: the packet index tells a track's
   end that its packets state from one filled in from the container's declared duration, and gives
   `sourceEndSeconds` only for the first; the piece judge compares a stated end on the clock of the produced samples.
3. Two proxy log lines show in the field whether each worked (AC-12).
4. Server change `stats-load-log`: the page logs every `/api/sources/<key>/stats` load (AC-13), so AC-9 part 3 is
   read from the page log.
5. `docs/playback-start-forecast.md` names, in order, where an audio run's open comes from.

### Out of scope (second part)

- A reading of another codec in place of a missing one, and taking an unmeasured open as 0: not measurements of this
  codec on this host (design §10, rejected).
- A packet-fed run measuring its own open from its events: no event separates the open from the encoding in a run of
  one piece (design §10, rejected).
- The forecast charging one open twice for the first packet-fed run it plans while its measured rate already holds
  each run's open (about 1.5 s over a delay of minutes): the owner of the forecast model is torrent-tv/meta#266.
- The logger losing the held-back counts of an evicted key (`utils/logger.js:258-263`): a separate fault.
- Opening the page in a background tab: Chrome defers the media load of a hidden page that has not played media
  (`prerender::DeferMediaLoad`), so `sourceopen` waits for the tab to be shown. Not a product fault; the field check
  opens the page in a visible tab or with focus emulation.

### Can it be undone (second part)

Yes: two proxy commits and one server commit, each on its own; the readings are in memory and nothing is stored.
