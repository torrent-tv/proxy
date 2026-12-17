# Tasks: The per-track start record and the timeline start

Parent: torrent-tv/meta#502. Branch `fix/ttv-502-mp4-first-presented-sample`. The work is two stages:
stage A (the table, MP4, the log; fixes the field failure) is committed and checked first; stage B (the
four other readers) follows in one commit each. Every commit builds and keeps the existing tests
green.

## 1. Tests (test writer)

Fixtures are built byte by byte (`test/no-torrent/helpers/mp4-file.js`, `matroska-file.js`; AVI and
ffprobe records as the existing tests of those readers do), as `mp4-packet-index.test.js` does; no
ffmpeg, no torrent. Every new test is marked `todo` with its AC id of meta#502 and fails on
`origin/main` for the reason named. Tests that must pass on both `origin/main` and the fix are run on
`origin/main` first and say so.

- [ ] 1.1 `test/no-torrent/track-start-record-mp4.test.js`, Wild party fixture (video timescale 60, 900
  samples, `stts` `[[1,5],[899,1]]`, `ctts` v1 `[[1,4],[899,0]]`, `stss` `[1,297,597]`; audio timescale
  48000, `stts` `[[N,1024]]`, no `ctts`; `mvhd` timescale 1000; no `edts`). AC-2: entries and start as
  in the spec; three readings agree. Fails on `origin/main`: start 0, no `trackStarts`.
- [ ] 1.2 Same file, AC-3: `computeCutGrid({ useKeyframeGrid: true, segDur: 4, ... })`,
  `Timeline.sourceInterval(0, 0, startTimeSeconds)`, `PacketIndex.inputFor` video copy and transcode
  answer `result`; the grid with start 0 answers `video-interval-has-no-decode-start`.
- [ ] 1.3 Audio, AC-4, both fixtures (Wild party; Firefly S01E03: timescale 24000, delta 1001, `ctts` v0
  `[[1,2002],[1,4004],[1,2002],[rest,0]]`, audio `ctts` `[[1,1024],[rest,0]]` at 48000): copy and
  transcode selection, and `admitInput` with the shift (`test/no-torrent/helpers/admitted-input.js`).
- [ ] 1.4 MP4 regressions, AC-5, expected values taken from `origin/main` where the spec says
  "unchanged": the cases of the spec's scenarios `A track with an edit list`, `No video track` (the
  existing empty-edit test in `container-media-info.test.js` stays as it is), `Inconsistent tables`,
  `A fragmented MP4` (`mp4-fragmented-local.test.js` unchanged), a disabled first video track, no
  `ctts`, first offset 0, both tracks with the same empty edit. The case `Another track's edit list no
  longer decides` asserts the new value and is marked as a decided change.
- [ ] 1.5 Log, AC-10: `ContainerOrchestrator.inspect(params, "media-info")` twice for the Wild party
  fixture logs exactly one line with the three fragments of the spec; none for a file with every start 0.
- [ ] 1.6 Other readers, one test file each, AC-6 to AC-9: `track-start-record-matroska.test.js`,
  `-avi.test.js`, `-mpegps.test.js`, `-ffprobe.test.js`, with the scenarios of the spec, each with its
  unchanged-case from the existing tests of that reader (`container-media-info.test.js`,
  `avi-*.test.js`, `ffprobe-container.test.js`, `matroska-*.test.js`) and, for the needed rows, the
  packet-path `inputFor` call that is refused on `origin/main`.
- [ ] 1.7 Mutation testing of these new tests by the test writer only.

## 2. Code (implementer)

Stage A

- [ ] 2.1 `services/media/container/Container.js:27`: `trackStarts`, `startTimeSource` on
  `ContainerMediaInfo`; the base `readMediaInfo` (`:493-500`) is unchanged.
- [ ] 2.2 `Mp4Container.js`: `static #trackStarts(moov, header, movieTimescale)` beside
  `#emptyEditSeconds`; `readMediaInfo` (`:595-639`) stores the table and sets `startTimeSeconds` and
  `startTimeSource` from the first enabled video entry, else keeps `#emptyEditSeconds`' value. Keep the
  duration subtraction (`:633-636`). Rewrite the comments at `:582-594` and `:626-632` ("the only way
  an MP4 states one" is no longer true). Reads the `stts` and `ctts` runs; never throws. The
  fragmented branch of `readPacketIndex` (`:576`) replaces `trackStarts` and `startTimeSource` with the
  bounds of the fragments' packet index (design, "MP4", last paragraph).
- [ ] 2.3 `ContainerOrchestrator.js` (`media-info` branch, `:302`): one log line per file
  (`fileIndex`), however many media-info objects the container builds (MPEG-PS builds one per call),
  text in the spec.
- [ ] 2.4 `docs/container-architecture.md:44-46` (the MP4 sentence and the table, naming only the
  containers that state the table at this commit; the edit-list limit of design "MP4" item 3),
  `docs/logs.md` (the line, its `earlier-rule` source); `.changeset/fix-ttv-502-track-start-record.md`,
  one plain sentence (`scripts/check.sh` `changeset-format`).

Stage B (one commit each, each with its docs sentence, adding its container to the docs' list of
containers that state the table, and its own changeset)

- [ ] 2.5 `MatroskaContainer.js`: first-Cluster block reading in `readMediaInfo` (design, "Matroska
  reading"); a block byte not yet held throws `BytesUnavailable` out of `readMediaInfo` and nothing is
  cached (design, "The record").
- [ ] 2.6 `AviContainer.js` and `avi-index.js`: one function for a stream's start with the 3600 s guard;
  `readMediaInfo` states the table.
- [ ] 2.7 `MpegPsContainer.js`: `#firstTimes` per track number, the scan's stop condition, the video's
  start.
- [ ] 2.8 `FfprobeContainer.js`: keep each stream's `start_time`; the table; the video's start.
- [ ] 2.9 No other file changes: `cut-grid.js`, `Timeline.js`, `PacketIndex.js`, `AdmittedInput.js`,
  `admitted-command.js`, `SegmentSourceRanges.js`, `OutputOpening.js`, `Renditions.js`,
  `PreparationReads.js`, `NativeSourceMap.js` take the value through the media info.

## 3. Verification

- [ ] 3.1 The new test files and the classes of the changed files, each under `timeout`, no torrent;
  never the full suite.
- [ ] 3.2 Home Assistant check (skill `ha-field-check`): Wild party (magnet `urn:btih:1444980b...`,
  tracker `https://plab.site/a`) opens, player muted, page log `playback is live`, no
  `video-interval-has-no-decode-start`, the proxy log carries the line with `0.066667s` and the session
  line `start=0.067`.

## 4. Release

- [ ] 4.1 Pull request approved by the reviewer agent, merged by rebase; the release App publishes the
  proxy and installs it into `ha-addon`; the installed version is read back before 3.2.
