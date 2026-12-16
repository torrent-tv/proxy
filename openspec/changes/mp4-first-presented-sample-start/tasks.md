# Tasks: An MP4's timeline starts at its first presented video sample

Parent: torrent-tv/meta#502. Branch `fix/ttv-502-mp4-first-presented-sample`.

## 1. Tests (test writer)

Fixtures are built byte by byte with `test/no-torrent/helpers/mp4-file.js` (`box`, `fullBox`, `u32`),
as `test/no-torrent/mp4-packet-index.test.js` does; no ffmpeg, no torrent. Every new test is marked
`todo` with its AC id of meta#502 and fails on `origin/main` for the reason named.

- [ ] 1.1 `test/no-torrent/mp4-timeline-start.test.js`, Wild party fixture: video timescale 60, 900
  samples, `stts` `[[1,5],[899,1]]`, `ctts` version 1 `[[1,4],[899,0]]`, `stss` `[1,297,597]`; audio
  timescale 48000, `stts` `[[N,1024]]`, no `ctts`; `mvhd` timescale 1000; no `edts`. AC-2: `readMediaInfo`
  gives `startTimeSeconds === 4 / 60`, `startTimeSource === "first-video-sample"`, duration `mvhd - start`
  (tolerance 1e-9); `readKeyframeIndex` first time `=== 4 / 60`; `readPacketIndex().boundsOf(video).start === 4 / 60`.
  Fails on `origin/main`: start is 0.
- [ ] 1.2 Same file, AC-3: `computeCutGrid({ useKeyframeGrid: true, segDur: 4, keyframeTimes, durationSeconds, startTime })`
  gives `boundaries[0] === 0`, `sourceTimes[0] === 4 / 60`; `Timeline.sourceInterval(0, 0, startTimeSeconds)`
  gives `from === sourceTimes[0]`; `PacketIndex.inputFor` for the video track, `copy` and `transcode`, answers
  `result`, first packet `pts === sourceTimes[0]`, `keyframe: true`. Control in the same test: the grid
  built with start 0 answers `terminal` `video-interval-has-no-decode-start` (this is what `origin/main`
  does for the first call).
- [ ] 1.3 Audio, AC-4: for both fixtures (Wild party and a Firefly S01E03 shape: video timescale 24000,
  `stts` delta 1001, `ctts` version 0 `[[1,2002],[1,4004],[1,2002],[rest,0]]`, audio `ctts` `[[1,1024],[rest,0]]`
  at 48000), `inputFor` for the audio track, `copy`: the first selected packet is the one presented at
  0.064 s, no earlier packet; `transcode`: starts `prerollSeconds` earlier and every packet that ends at
  or before `from - prerollSeconds` is absent; through `admitInput` with `timeShiftSeconds` equal to the
  start (see `test/no-torrent/helpers/admitted-input.js`) the first video packet has `pts` 0 and
  `originSeconds >= -1024 / 48000`.
- [ ] 1.4 Unchanged files, AC-5, each asserting `startTimeSeconds`, `durationSeconds` and `startTimeSource`
  against the values `origin/main` gives (run the test on `origin/main` first; it passes there): video
  `elst` with `media_time` 4 ticks cancelling the offset; an empty edit of 0.130 s on a track plus a video
  `ctts` offset (start 0.130, source `"empty-edit"`; keep the existing test in
  `container-media-info.test.js` unchanged); `elst` on the audio track only with the video offset; no
  `ctts`; first offset 0; `ctts` with fewer samples than `stts` (resolves, start 0); a fragmented file
  (`mp4-fragmented-local.test.js` stays unchanged and green); a video track disabled in `tkhd` followed by an
  enabled one (the enabled one decides).
- [ ] 1.5 Log, AC-6: `ContainerOrchestrator.inspect(params, "media-info")` twice for the Wild party fixture
  logs exactly one line matching `timeline starts at 0\.066667s from its first video sample`; none for a file
  with start 0. Capture through the `logger` module of `utils/logger.js` the way the tests of
  `media request=` lines do.
- [ ] 1.6 Mutation testing of these new tests by the test writer only: the new test file and the changed
  assertions.

## 2. Code (implementer)

- [ ] 2.1 `services/media/container/Mp4Container.js`: `static #firstVideoSampleSeconds(moov, header)` beside
  `#emptyEditSeconds` (`:649`): first `trak` with `hdlr` `vide` and `tkhd` enabled flag set; read its
  `mdhd` timescale, `stts` and optional `ctts` (version 1 signed); walk samples with `sampleRunReader`
  (`:1163`), `pts = (decodeTicks + composition) / scale`, keep the minimum; return `null` when a table is
  missing, truncated, or the `ctts` covers a different sample count than the `stts`. Wrap the call so a
  malformed table gives `null`, never a throw.
- [ ] 2.2 `readMediaInfo` (`:595-639`): `emptyEdit = #emptyEditSeconds(...)`; if it is greater than 0 the
  source is `"empty-edit"`; otherwise, when no `trak` has an `edts`/`elst` box, call the new function and
  take a result greater than 0 with source `"first-video-sample"`. Set `info.startTimeSource` only when
  `startTimeSeconds > 0`. Leave the duration subtraction (`:633-636`) as it is. Rewrite the comment
  above `readMediaInfo` (`:582-594`) and the one at `:626-632`: an MP4 states its start by an empty edit
  or, with no edit list, by its first video sample's composition time; "the only way an MP4 states one"
  is no longer true.
- [ ] 2.3 `services/media/container/Container.js:27`: document `startTimeSource` on `ContainerMediaInfo`
  (`"empty-edit" | "first-video-sample"`, optional).
- [ ] 2.4 `services/media/ContainerOrchestrator.js` (`media-info` branch, `:302`): after `readMediaInfo`
  resolves, log once per info object (`WeakSet`) when it has `startTimeSource`; the line is in
  `specs/mp4-timeline-start/spec.md`.
- [ ] 2.5 `docs/container-architecture.md:44-46`: the MP4 sentence; `docs/logs.md`: the new line and
  where it appears.
- [ ] 2.6 `.changeset/fix-ttv-502-mp4-first-presented-sample.md`, one line, `- **Fix**: ...`, lower-case
  file name (`AGENTS.md`, "Changesets and release path").
- [ ] 2.7 No other file changes: `cut-grid.js`, `Timeline.js`, `PacketIndex.js`, `AdmittedInput.js`,
  `admitted-command.js`, `SegmentSourceRanges.js`, `OutputOpening.js`, `Renditions.js` take the new value
  through the existing media info (design.md lists each consumer).

## 3. Verification

- [ ] 3.1 `npm test` is not run in full on a development machine; the implementer runs the new test file
  and the classes of the files changed (`mp4-packet-index`, `container-media-info`, `mp4-fragmented-local`,
  the orchestrator's media-read tests), each under `timeout`, no torrent.
- [ ] 3.2 Home Assistant check (skill `ha-field-check`): Wild party (magnet `urn:btih:1444980b...`, tracker
  `https://plab.site/a`) opens, player muted, the page log reaches `playback is live`, no
  `video-interval-has-no-decode-start` in the proxy log, the proxy log carries the new line with
  `0.066667s` and the session line `start=0.067`.

## 4. Release

- [ ] 4.1 Pull request approved by the reviewer agent and merged by rebase; the release App publishes the
  proxy and installs it into `ha-addon` (`AGENTS.md`, "Process" rule 10). The installed proxy version on
  the host is read back before check 3.2.
