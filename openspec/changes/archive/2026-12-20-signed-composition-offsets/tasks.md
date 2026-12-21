# Tasks: Read every `ctts` offset signed

Parent: torrent-tv/meta#504. Branch `fix/ttv-504-signed-ctts-offsets`. AC ids are those of meta#504.

## 1. Tests (test writer)

- [x] 1.1 `test/no-torrent/mp4-composition-times.test.js`: version 0 negative-offset cases for the packet index,
  the start of the timeline (`readMediaInfo`), the keyframe times and the QuickTime chapters, each beside the
  version 1 reading that already passes. AC-2.
- [x] 1.2 `test/no-torrent/mov-negative-ctts-copy-run.test.js`: a synthetic `.mov` through the proxy's reader and
  Matroska writer into ffmpeg with the copy run's arguments. AC-2.
- [x] 1.3 `test/no-torrent/mp4-negative-ctts-log.test.js`: the log line. AC-2 (the line is read on the Home
  Assistant host in AC-3).
- [x] 1.4 Mutation testing of the new tests by the test writer only; no mutant is committed.

## 2. Implementation

- [x] 2.1 One function that reads a `ctts` entry signed, in `services/media/container/Mp4Container.js` or a module
  beside it; used by `packetIndexFromMoov`, `firstPresentedSeconds`, `readCompositionOffsets` and
  `mp4-chapters.js`. `sampleRunReader` keeps serving `stts`.
- [x] 2.2 The log line of the spec, once per track, where the file's label is known.
- [x] 2.3 A changeset (one plain paragraph).

## Test plan

1. Scope and risk.
   1. In scope: `Mp4Container.js` (packet index, `firstPresentedSeconds`, `readCompositionOffsets`) and
      `mp4-chapters.js`: `mp4-composition-times.test.js`; the whole chain reader, Matroska writer and
      ffmpeg: `mov-negative-ctts-copy-run.test.js`; the log line (`ContainerOrchestrator`):
      `mp4-negative-ctts-log.test.js`.
   2. Out of scope: other readers (Matroska, AVI, MPEG: no `ctts`); fragmented MP4 (`trun` composition
      offsets are a different field and are not changed); the server (change `terminal-output-failure-message`);
      the add-on's ffmpeg version.
   3. Depth: high risk, every case of part 3: the offset read (it decides every `pts` of a QuickTime
      file). Medium: the log line. Torrent startup: none of the files constructs a torrent pool, client or
      worker; the `.mov` is a temporary file made by ffmpeg-static from `lavfi`, and every run is under
      `refuse-torrent.cjs`.
2. Types and levels, all `node:test` under `test/no-torrent/`, one file per command:
   `timeout 600 node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<file>`.
   Unit (bytes in, times out): `mp4-composition-times.test.js`. Integration (reader, orchestrator, logger):
   `mp4-negative-ctts-log.test.js`. Integration with the real ffmpeg (ffmpeg-static 5.3.0, ffmpeg 6.0; the
   bundled ffprobe or `FFPROBE_BIN`): `mov-negative-ctts-copy-run.test.js`; `FFMPEG_BIN` replaces ffmpeg, for
   example with the add-on's 8.1.3. The exit command is `npm test` (lint plus every `no-torrent` test).
3. Case coverage (P positive, N negative, B boundary).
   1. Offset read: P version 0 `[[1,0],[1,1024],[2,-512]]` at 12800 gives `pts` 0, 0.12, 0.04, 0.08 (as version
      1); N version 1 unchanged; B a version 0 offset of 2^31 - 1 stays positive.
   2. Start of the timeline: P a version 0 negative offset on the earliest presented sample gives
      `startTimeSeconds` and the `trackStarts` entry 256 / 12800 s, and the packet index spans 0.02 s to 0.16 s;
      B a sample presented before 0 (-512 ticks) keeps its negative time.
   3. Keyframes and chapters: P version 0 and version 1 give the same time; N version 1 unchanged.
   4. Copy run: P exit 0 with no stderr, the segment list on `pipe:3` names every segment ffmpeg made (two),
      each segment's declared media interval is whole for its cut (`judgePiece`), every packet `pts` equals
      ffprobe's `pts_time` of the `.mov`; the same for the version 1 file as the control of the harness.
   5. Log line: P once for a file whose media info and packet index are each read twice; N version 1; N
      version 0 with no negative offset. Not covered: a file with two tracks that both hold such a `ctts`
      (once per track is the requirement; one-track fixtures show the once).
   6. Log line, untrusted file name (AGENTS.md "Security" 1 and 5): P a file name holding a newline, a double
      quote and a backslash is written as `JSON.stringify(name).slice(1, -1)` writes it (the precedent of
      `transcode-session-files.js`), and the line stays one line.
   7. Cut-short `tkhd` or `mdhd` (A10): B a moov whose version 0 negative-offset track has an empty `tkhd`, or an
      empty `mdhd`, as the last box of the buffer: media info does not throw (its track starts skip the track),
      and the packet index fails with the same error `readTracks` fails with on that input, not earlier in the
      log reading.
4. Rules and exit.
   1. Expected failures before the change (ffmpeg-static 6.0):
      - packet index: only `pts` 0 and 0.12 are returned for the interval (the other packets are about 335544
        s);
      - timeline start 0.1 instead of 0.02; bounds 0.1 to 335544.38; a sample presented at -0.04 s: start 0.08
        instead of -0.04;
      - keyframe times `[178956.929, 178957.0124]` instead of `[0.0417]`;
      - chapters: none instead of `[0, 0.5]`;
      - copy run: one segment (`making-...-00000.mp4`) instead of two; the packet `pts` 335544.36 where ffprobe
        reads 0.04; with ffmpeg 8.1.3 (`FFMPEG_BIN`) exit 176 with `Not yet implemented in FFmpeg`
        (meta#504 research);
      - log: no line;
      - log line with an escaped file name: the raw newline and quote are written;
      - cut-short `tkhd` or `mdhd`: media info throws `RangeError` out of the log reading.
   2. Deterministic: no timer, no network; each ffmpeg run has a limit (60 s).
