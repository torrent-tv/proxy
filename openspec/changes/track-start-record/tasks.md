# Tasks: The per-track start record and the timeline start

Parent: torrent-tv/meta#502. Branch `fix/ttv-502-mp4-first-presented-sample`. The work is two stages:
stage A (the table, MP4, the log; fixes the field failure) is committed and checked first; stage B (the
four other readers) follows in one commit each. Every commit builds and keeps the existing tests
green.

## 1. Tests (test writer)

Fixtures are built byte by byte (`test/no-torrent/helpers/mp4-movie.js` over `mp4-file.js`;
`matroska-file.js` with a `durationTicks` option; AVI, MPEG-PS and ffprobe records built in each test
file), as `mp4-packet-index.test.js` does; no ffmpeg, no torrent. A new test that fails on
`origin/main` is marked `todo` with its AC id of meta#502 and fails for the reason named in the test
plan below. A test that passes on `origin/main` (what the change keeps unchanged) carries no marker and
says so in its comment. Every test file runs under `refuse-torrent.cjs`.

- [x] 1.1 `test/no-torrent/track-start-record-mp4.test.js`, Wild party fixture (video timescale 60, 900
  samples, `stts` `[[1,5],[899,1]]`, `ctts` v1 `[[1,4],[899,0]]`, `stss` `[1,297,597]`; audio timescale
  48000, 707 frames of 1024; `mvhd` timescale 600, duration 9040; no `edts`). AC-2: entries and start as
  in the spec; three readings agree; the earliest sample is taken over all samples and clamped at 0.
- [x] 1.2 Same file, AC-3: `computeCutGrid({ useKeyframeGrid: true, segDur: 4, ... })`,
  `Timeline.sourceInterval(0, 0, startTimeSeconds)`, `PacketIndex.inputFor` video copy and transcode
  answer `result`; the grid with start 0 answers `video-interval-has-no-decode-start`.
- [x] 1.3 Audio, AC-4, both fixtures (Wild party; Firefly S01E03: timescale 24000, delta 1001, `ctts` v0
  `[[1,2002],[1,4004],[1,2002],[597,0]]`, audio `ctts` `[[1,1024],[1174,0]]` at 48000): copy and
  transcode selection, and `admitInput` with the shift.
- [x] 1.4 MP4 regressions, AC-5: thirteen cases in the same file, each with a test of the start the earlier
  rule gives (no marker where `origin/main` gives it) and a test of the table; the decided changes (an
  empty edit on the audio only; a disabled first video track; an audio track declared first) carry the
  marker on both.
- [x] 1.5 Log, AC-10: `test/no-torrent/track-start-record-log.test.js`:
  `ContainerOrchestrator.inspect(params, "media-info")` twice for the Wild party fixture logs exactly one
  line, the one of the spec; none for a file with every start 0.
- [x] 1.6 Other readers, one test file each, AC-6 to AC-9: `track-start-record-matroska.test.js`,
  `-avi.test.js`, `-mpegps.test.js`, `-ffprobe.test.js`, with the scenarios of the spec and each
  reader's unchanged case; Matroska also the packet-path `inputFor` call that is refused on
  `origin/main`.
- [x] 1.7 Mutation testing of these new tests by the test writer only: hand mutants of a throwaway
  reference implementation and of the existing consumers, none committed.

### Test plan

Command for one file (the whole of `npm test` is not run for this change; the owner's rule allows only
the files of the change, and `scripts/check.sh:46` gives 900 s as the limit of the whole suite):
`timeout 900 node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<file>`.
Lint: `npx biome lint <files>`. The exit command of the repository is `npm test` (lint plus every
`no-torrent` test); the implementer runs it after the code commit.

1. Scope and risk.
   1. In scope, with the tests that cover each file:
      - `Container.js` (the `trackStarts` and `startTimeSource` fields), `Mp4Container.js`,
        `ContainerOrchestrator.js` (the log line): `track-start-record-mp4.test.js`,
        `track-start-record-log.test.js`.
      - `MatroskaContainer.js`: `track-start-record-matroska.test.js`. `AviContainer.js` and
        `avi-index.js`: `track-start-record-avi.test.js`. `MpegPsContainer.js`:
        `track-start-record-mpegps.test.js`. `FfprobeContainer.js`:
        `track-start-record-ffprobe.test.js`.
      - The consumers of `startTimeSeconds` the change leaves unchanged (`cut-grid.js`, `Timeline.js`,
        `PacketIndex.js`, `AdmittedInput.js`) are driven by the MP4 tests of AC-3 and AC-4, which is the
        evidence that segment #0 is accepted end to end.
   2. Out of scope, with the reason: MPEG-TS, ASF, MPEG-PS H.264/HEVC, fragmented MP4 and subtitle
      files (their start is already the video track's; `container-media-info.test.js` is run unchanged;
      a fragmented MP4 is covered by one test of `track-start-record-mp4.test.js`, and
      `mp4-fragmented-local.test.js` is run unchanged); Matroska and AVI read through their original
      file (`supportsOriginalSourceRanges`): the change touches only how `readMediaInfo` states the
      start, the Cues route is not read differently; AC-11 (field), AC-12 (docs), AC-13 (releases).
   3. Depth. High risk, every case of part 3: the MP4 start and its consumers (the field failure,
      AC-2 to AC-5). Medium, the spec's scenarios plus the unchanged case and one negative: the four other
      readers (AC-6 to AC-9) and the log (AC-10). Torrent startup: none of these files constructs a
      torrent pool, a client or the worker; every byte reader is a function over a `Buffer`, the probe is a
      fake, and `refuse-torrent.cjs` makes `WebTorrent` throw if anything reached it.
2. Types and levels, all `node:test` under `test/no-torrent/`, each file with the command above.
   1. Unit (one reader, bytes in, media info out): AC-2, AC-5 to AC-9.
   2. Integration (reader, grid, timeline, packet index, admitted input wired together, no fake between
      them): AC-3, AC-4; Matroska AC-6 through the packet index; AC-10 through the orchestrator with the
      logger's four levels replaced by a recorder.
   3. End to end: AC-11 only (the Home Assistant host), not part of this plan.
3. Case coverage (positive P, negative N, boundary B).
   1. AC-2: P Wild party and Firefly entries, start, source, duration, the three readings equal;
      B the earliest sample is not the first decoded; N a sample presented before 0 is recorded as 0.
   2. AC-3: P grid (`boundaries[0]`, `sourceTimes[0..2]`, `boundaries[1]`), segment #0 interval, copy and
      transcode answer `result`, Firefly copy; N the grid with start 0 is refused
      (`video-interval-has-no-decode-start`; passes on `origin/main`).
   3. AC-4: P both fixtures, copy (first packet 3072/48000, no packet that ends at or before the start),
      transcode, `admitInput` (first picture at 0, origin not below minus one audio frame).
   4. AC-5: thirteen cases (a media time that cancels the offset; empty edit on the video; on both tracks;
      no `ctts`; first offset 0; no video track; `ctts` shorter, `stts` shorter, `stts` longer, `ctts`
      longer than their counterpart; a truncated `stts`; an audio track declared first; a disabled first
      video track), the decided change (empty edit on the audio only) and a fragmented file: a moov with
      an edit list on each track and no samples, one `moof` whose video presents its earliest sample not
      first decoded (2/60 s) and whose audio is shifted by an empty edit (0.5 s); after `readPacketIndex`
      the table holds the two `boundsOf(track).start` with source `first-sample` and `startTimeSource` is
      the video's, with no entry kept from the moov (an entry kept for either track, a first-decoded
      sample, a source left at `edit-list` and a missing `startTimeSource` each fail it). Not covered: the
      no-`mdia` file (existing test untouched).
   5. AC-6: P audio first, picture 83 ticks later (entries, start, source, duration, packet path
      accepted); a codec delay and a track timestamp scale enter the entry as they enter the packet's
      `pts`; a second soundtrack's block is not the first soundtrack's; B picture first (existing
      behaviour); N picture absent from the first Cluster (no video entry, never 0); N the first
      Cluster's blocks not held (the bytes held to the Cluster's Timestamp, then to the sound's block and
      the header of the picture's block): `readMediaInfo` throws `BytesUnavailable` each time and caches
      nothing, and once the file is held it answers with the entries of the first case; N a picture
      whose `TrackTimestampScale` is NaN, and one whose scale is infinite: no video entry, the sound's
      entry kept, `startTimeSeconds` the first Cluster's timestamp (never NaN).
   6. AC-7: P `dwStart` 2 at 1/25 (entry, start, equal to the index's first picture time), audio-only
      delay; B a start of 3600 s is kept and one of 3601 s is 0, in the media info and in the index;
      all starts 0; no picture stream; P a picture stream with `dwStart` 2 and `dwSampleSize` 2: the
      picture's entry and `startTimeSeconds` equal the first keyframe time `readKeyframeIndex()` gives
      (the index clock of the same file; its video packets are read by the keyframe index, not by
      `readPacketIndex`, which gives the sound's packets of an indexed file).
   7. AC-8: P audio PES first, picture 0.12 s; the scan from a program map does not stop at the sound's
      first time stamp before the picture's; B picture first; audio-only keeps the first time stamp;
      P sound from 0, 0.04 s apart, for 1.0 s before the first picture PES (sequence header, time stamp
      1.0 s): the picture entry and the start are 1.0, the scan reads no byte after that PES, and the track's
      width, height and frame rate (64, 48, 25) are the ones `origin/main` reads from the same bytes;
      P the sequence header comes after the first picture PES: that PES carries no sequence header and no
      time stamp, sound runs from 0, 0.04 s apart, for 1.0 s, then a picture PES holds the sequence header
      and the time stamp 1.0 s: the picture entry and the start are 1.0, the scan reads no byte after that
      PES, and the width, height and frame rate (64, 48, 25) are the ones `origin/main` 7a92ec44 reads from
      the same bytes (a window opened at the first picture PES would count from the sound at 0 and stop
      the scan before the header);
      N no picture PES carries a time stamp: the window opens once the picture PES that carries the
      sequence header has been read, so its reference is the first time stamp read after that header (the
      scenario: sound 0 to 0.2 s, the picture PES with the sequence header, sound from 0.24 s, 0.04 s
      apart, 60 sound PES after the picture PES; the fixture's picture PES holds the sequence header, and
      the track's width, height and frame rate are read from it). The scan, counted at the byte
      reader, reads the first PES whose time stamp is over 0.7 s after that reference and no byte after
      it, the picture has no entry, and `startTimeSeconds` is the first time stamp read. Two more starts of
      the same case: sound 0.1 s apart (a time stamp exactly 0.7 s after the reference does not stop the
      scan: "more than"), and the first time stamp at 10 s (the limit counts from the reference, not from
      0); B the time stamps wrap: the sound runs from 2^33 - 0.2 s x 90000 across the wrap to 0.6 s after
      a picture PES with no time stamp, and the scan stops at the first time stamp more than 0.7 s from
      the first one on the 33-bit clock (a signed difference never stops it); the same run downward, from
      0.2 s to 2^33 - 0.6 s (a forward-only modular difference never stops it). The picture PES with no time
      stamp carries the sequence header, so the reference is the first time stamp read after it;
      P pictures presented before the first picture PES's time stamp: the first PES holds the sequence
      header, a group of pictures and an I picture shown third (`temporal_reference` 3) with the time
      stamp 0.12 s, the next PES, with none, the two B pictures shown before it (references 1 and 2, from
      0.04 s): `startTimeSeconds` is 0.12 before and after `readPacketIndex()` of the whole file, the
      index's earliest picture is at 0.04 s, and `startTimeSeconds + durationSeconds` is 0.12 + 0.04, the
      end of the last picture shown (a duration counted from the index's start, 0.04 s, gives 0.24; one
      counted from 0 gives 0.28);
      N a subtitle's time stamps neither stop the scan nor stand as the window's reference (only the
      video's and the audio's open, measure and close it): program map, a picture PES with the sequence
      header and no time stamp, then sound from 0, a subtitle (private stream 1, substream 0x20) at 0.8 s,
      sound to 0.56 s, then the picture's first time stamp 0.6 s; and the same with the subtitle at 5 s
      as the first time stamp read after the header and the sound from 0 after it. Each: the picture entry
      and the start are 0.6, no read passes the picture PES, the width, height and frame rate (64, 48, 25)
      are read (a subtitle counted as a trigger stops the first at the subtitle; one counted as the
      reference stops the second at the sound's 0);
      N a private-stream sound closes the window: a picture PES with the sequence header and no time
      stamp, then AC-3 PES (private stream 1, substream 0x80, as the spec's scenario) from 0, 0.04 s apart,
      21 of them. With a program map that lists the AC-3 stream under 0xbd (type 0x81), and with one that
      lists no private stream (the `programMap()` of the file, video and MPEG-1 audio), the scan reads the
      first AC-3 PES more than 0.7 s after the first one read after the header (at 0.72 s) and no byte
      after it, and the picture has no entry. With no program map the first scan, `readTracks`, reads to the end of the file whatever
      the window (`MpegPsContainer.js`, `#scan(true)` breaks only at a map: measured on `origin/main`
      7a92ec44 and on the implementation, `readMediaInfo` of such a file, with AC-3 PES running
      past 0.7 s after the header, reads its last byte), so the window cannot be seen
      there: that case keeps what the file records, the AC-3 sound's entry (0, `first-packet`), no picture
      entry and the start 0 (marked `todo`: `origin/main` has no `trackStarts`; it passes on the
      implementation, where a no-map private stream is already a sound stream);
      P a program map lists private-stream sound by its substream: the map lists an AC-3 stream (type 0x81)
      under its substream byte 0x80, two AC-3 PES (substream 0x80) at 0.3 s and 0.34 s precede the picture
      PES with the sequence header and the time stamp 0.5 s: the audio entry has track number 0x80 (the
      substream byte, the number the packet index gives the track, not 0xbd), `startSeconds` 0.3 (the
      first AC-3 time stamp, not the second, not the picture's) and source `first-packet`, there are two
      entries, and `startTimeSeconds` is 0.5 (an entry keyed under 0xbd gives none under 0x80);
      N a subtitle in private stream 1 under a map that lists `0xbd`: the map lists 0xbd as AC-3, a picture
      PES with the sequence header and no time stamp, a subtitle PES (substream 0x20) at 5 s, AC-3 PES
      (substream 0x80, listed by no map) from 0 to 0.56 s, then the picture's first time stamp 0.6 s: the
      picture entry and the start are 0.6, the track the map lists as 0xbd has no entry, no read passes
      the picture PES, and the width, height and frame rate (64, 48, 25) are read (a subtitle counted as
      sound under the map's 0xbd is the window's reference at 5 s and the sound at 0 stops the scan before
      the picture's time stamp; a time stamp of the subtitle recorded under 0xbd gives that track an entry);
      B a duration that is not greater than 0 is null: the first picture PES carries the time stamp
      90000 s and an empty payload (the packet index reads no time stamp from it; a payload with bytes
      would move the index clock by one 33-bit cycle, 95443.7 s), the next two PES hold the indexed
      pictures at 0 and 9.96 s (they run from 0 to 10 s): after `readPacketIndex()` of the whole file
      `startTimeSeconds` is still 90000 and `durationSeconds` is null (the implementation gives -89990);
      the same with the first time stamp at 10 s, where the difference is exactly 0 (a null only below 0
      leaves 0).
   8. AC-9: P picture `start_time` 0.12; B equal starts; N picture `start_time` `N/A` (no entry, format
      start kept); P `format.start_time` 0, `format.duration` 2.49, sound 0, picture 0.53: the start is
      0.53 and the duration `2.49 - 0.53`; P `format.start_time` 0.25, `format.duration` 2.5, sound 0.25,
      picture 0.5: the duration is `0.25 + 2.5 - 0.5` (a `format.start_time` left out of the end of the
      file fails it; the first case cannot, its `format.start_time` is 0).
   9. AC-10: P one line for two answers, exact text; P one line for two answers of a container that
      builds a new media-info object on each call (as MPEG-PS does), exact text; N no line when every
      start is 0.
   Cases deliberately not covered: the Matroska `BlockGroup` block (the reading is the same header read
   as for a `SimpleBlock`; the spec names both, the fixture builder has no `BlockGroup` for pictures);
   an MP4 `elst` with several entries (the rule is the first entry, unchanged).
4. Rules and exit.
   1. Each todo test fails on `origin/main` for the reason of its AC: no `trackStarts` in the media
      info (the assertion says so), `startTimeSeconds` 0 where the video starts later (AC-2, AC-6 to
      AC-9), a grid that begins at 0 and `video-interval-has-no-decode-start` for segment #0 (AC-3, AC-4,
      AC-6), no log line (AC-10). On `origin/main`: 101 tests, 24 pass (no marker), 77 fail as `todo` (`track-start-record-mpegps.test.js`:
      17 tests, 2 pass, run on `origin/main` 7a92ec44 for this count; `track-start-record-ffprobe.test.js`: 8 tests, 2 pass).
   2. Deterministic: no timer, no network, no file outside the process; every fixture is a `Buffer`.
   3. The one deviation from the wording of an AC: AC-4 says a transcoded soundtrack "selects no packet
      that ends at or before `from - prerollSeconds`". For AAC the packet index declares
      `prerollSeconds` 0 and one preroll frame (`PacketIndex.js` `declareTrack`, `prerollFrames`), so the
      packet before the one that holds the start is selected on purpose; the tests assert that frame and
      nothing earlier.
   4. Exit: `npm test` in proxy (lint plus every `no-torrent` test).

## 2. Code (implementer)

Stage A

- [x] 2.1 `services/media/container/Container.js:27`: `trackStarts`, `startTimeSource` on
  `ContainerMediaInfo`; the base `readMediaInfo` (`:493-500`) is unchanged.
- [x] 2.2 `Mp4Container.js`: `static #trackStarts(moov, header, movieTimescale)` beside
  `#emptyEditSeconds`; `readMediaInfo` (`:595-639`) stores the table and sets `startTimeSeconds` and
  `startTimeSource` from the first enabled video entry, else keeps `#emptyEditSeconds`' value. Keep the
  duration subtraction (`:633-636`). Rewrite the comments at `:582-594` and `:626-632` ("the only way
  an MP4 states one" is no longer true). Reads the `stts` and `ctts` runs; never throws. The
  fragmented branch of `readPacketIndex` (`:576`) replaces `trackStarts` and `startTimeSource` with the
  bounds of the fragments' packet index (design, "MP4", last paragraph).
- [x] 2.3 `ContainerOrchestrator.js` (`media-info` branch, `:302`): one log line per file
  (`fileIndex`), however many media-info objects the container builds (MPEG-PS builds one per call),
  text in the spec.
- [x] 2.4 `docs/container-architecture.md:44-46` (the MP4 sentence and the table, naming only the
  containers that state the table at this commit; the edit-list limit of design "MP4" item 3),
  `docs/logs.md` (the line, its `earlier-rule` source); `.changeset/fix-ttv-502-track-start-record.md`,
  a plain description, simple and as short as possible (`scripts/check.sh` `changeset-format`).

Stage B (one commit each, each with its docs sentence, adding its container to the docs' list of
containers that state the table, and its own changeset)

- [x] 2.5 `MatroskaContainer.js`: first-Cluster block reading in `readMediaInfo` (design, "Matroska
  reading"); a block byte not yet held throws `BytesUnavailable` out of `readMediaInfo` and nothing is
  cached (design, "The record").
- [x] 2.6 `AviContainer.js` and `avi-index.js`: one function for a stream's start with the 3600 s guard;
  `readMediaInfo` states the table.
- [x] 2.7 `MpegPsContainer.js`: `#firstTimes` per track number, the scan's stop condition, the video's
  start.
- [x] 2.8 `FfprobeContainer.js`: keep each stream's `start_time`; the table; the video's start.
- [x] 2.9 No other file changes: `cut-grid.js`, `Timeline.js`, `PacketIndex.js`, `AdmittedInput.js`,
  `admitted-command.js`, `SegmentSourceRanges.js`, `OutputOpening.js`, `Renditions.js`,
  `PreparationReads.js`, `NativeSourceMap.js` take the value through the media info.

## 3. Verification

- [x] 3.1 The new test files and the classes of the changed files, each under `timeout`, no torrent;
  never the full suite.
- [ ] 3.2 Home Assistant check (skill `ha-field-check`): Wild party (magnet `urn:btih:1444980b...`,
  tracker `https://plab.site/a`) opens, player muted, page log `playback is live`, no
  `video-interval-has-no-decode-start`, the proxy log carries the line with `0.066667s` and the session
  line `start=0.067`.

## 4. Release

- [ ] 4.1 Pull request approved by the reviewer agent, merged by rebase; the release App publishes the
  proxy and installs it into `ha-addon`; the installed version is read back before 3.2.
