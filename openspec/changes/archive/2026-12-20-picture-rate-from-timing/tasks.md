# Tasks: a picture rate for every video track

Parent: torrent-tv/meta#520, part 2 (AC-10 to AC-19). Branch `fix/ttv-520-timestamp-picture-rate`. Code
anchors are proxy `b0d1d23e`. Every commit builds and keeps the existing tests green, except the
existing assertions this change replaces (1.8).

## 1. Tests (test writer)

Fixtures are built byte by byte, as in part 1 (`test/no-torrent/helpers/matroska-file.js`,
`mp4-file.js`, `mp4-movie.js`, `avc-configuration.js`); MPEG-TS packets are built by a new helper in
the test file or `helpers/`. No ffmpeg, no torrent; every file runs under `refuse-torrent.cjs`. A test
that fails on `origin/main` is marked `todo` with its AC id of meta#520. The codec header fixtures are
built from the documents the design cites (AV1 §5.5.1 and §5.5.3; ISO/IEC 14496-2 §6.2.3; FFmpeg
`decode_sequence_header_adv`), never from the code under test.

- [x] 1.1 `codec-header-picture-rate.test.js`, AC-10: AV1 (Matroska and MP4), MPEG-4 Part 2 VOL
  (Matroska and MP4 `mp4v`), VC-1 `WVC1` (both `FRAMERATEIND` forms, NR/DR out of range), each
  header absent, truncated and invalid; `fpsSource` of every existing source (SPS, MPEG-1/2 header,
  `DefaultDuration`, `stts`, `trex`, AVI, ASF, MPEG-TS/PS sequence header, `ffprobe`).
- [x] 1.2 `matroska-statistics-picture-rate.test.js`, AC-11: `NUMBER_OF_FRAMES` 2400 and `DURATION`
  `00:01:40.100000000` for the track's UID read 2400/100.1; another UID's tag, a zero, a missing one,
  an unparsable `DURATION` each give no rate from it; `DefaultDuration` wins over the statistics.
- [x] 1.3 `matroska-timestamp-picture-rate.test.js`, AC-12: the spec's decode-order cases at 23.976,
  25, 29.97 and 59.94 fps over 12, 48 and 120 frames with 1 ms ticks, with and without B-pictures,
  each within `rate × tick / span`; a `TimestampScale` of 100000 and a `TrackTimestampScale` of 2;
  `V_VP9` (`G` 0, two blocks suffice); H.264 with `reorderDepth` 2 needs 6 times; the
  two-Cluster case of the spec; a laced block of 3 frames; `BlockGroup` blocks; a Cluster of unknown
  size; a missing byte throws `BytesUnavailable` and a later ask reads the rate; a damaged Cluster
  gives no rate and `readMediaInfo` resolves; `readTracks` alone leaves `fps` null and reads no
  Cluster byte (a recording `readRange`); a track that states a rate reads no block beyond the first.
- [x] 1.4 `mp4-fragment-picture-rate.test.js` (part 1's file, new cases), AC-13: `trex` 0 with `tfhd`
  default 1001, and with per-sample durations `1001, 1001, 1002`; the first fragment without the
  video track is skipped; part 1's case "duration 0 reads null" changes to the first fragment's rate.
- [x] 1.5 `picture-rate-from-index.test.js`, AC-14: `readPlaybackDeclarations` with a fake
  orchestrator: picture without rate and a stated duration reads the complete index once, logs the
  rate reason, sets `frameCountOf / span` and `frame count`; a picture with a rate and a duration
  never asks `packets`; no video frame ends `media-picture-timing-unavailable`; `PacketIndex
  .frameCountOf`. `mpeg-ts-picture-rate.test.js`: the spec's MPEG-TS H.264 case through
  `MpegTsContainer` and the same for HEVC; an H.264 access unit with neither PES time stamp nor
  timing still throws.
- [x] 1.6 `ffprobe-picture-rate.test.js`, AC-15: `r_frame_rate` `0/0` and `avg_frame_rate`
  `24000/1001`; both `0/0` give null from the reader; `probe-packets.js` asks for `avg_frame_rate`.
- [x] 1.7 `picture-rate-prices-decode.test.js` (part 1's file, new case), AC-17: the spec's Laputa
  shape without `DefaultDuration` through the whole chain gives `costSec > 0`.
- [x] 1.8 AC-16, changed assertions of part 1, each listed in the commit body:
  `unpriced-decode.test.js` (the `frame rate` names and the `decideOutputFormat` case for a source
  with no `fps` become the `size` case), `picture-rate-log.test.js` (` picture 720x480 at 23.976 fps
  (container header)`; the no-rate case ends ` picture 720x480`), `matroska-picture-rate.test.js`
  ("Nothing states a rate": null before `readMediaInfo`, not after). A test that greps
  `services/` and `docs/` for `frame rate not stated` and `it states no frame rate` finds none.
- [x] 1.9 Mutation testing of these new and changed tests by the test writer only.
- [x] 1.10 The test plan (procedure of skill `writing-tests`) below this list.

## 2. Code (implementer)

One commit per group, each passing the files of section 1 that cover it.

- [x] 2.1 Codec headers and sources: `services/media/container/av1-configuration.js` (new),
  `vc1-configuration.js` (new), `mpeg4-picture-timing.js` (`mpeg4VolRate`, shared with
  `resolutionOf`), `services/media/container/picture-rate.js` (new: `rateFromPresentationTimes`,
  `gapBoundOf(track)`, the `fpsSource` names), `services/media/tracks/VideoTrack.js` (`fpsSource`);
  `MatroskaContainer.js` `pictureRateOf` (`:1632-1645`) and `Mp4Container.js` (`:841-874`) read the
  new headers; `fpsSource` set in every reader beside `fps` (`AviContainer.js:318`,
  `AsfContainer.js:155`, `MpegTsContainer.js:147`, `MpegPsContainer.js:108`,
  `h264-elementary-index.js:90`, `hevc-elementary-index.js`, `FfprobeContainer.js:84`).
- [x] 2.2 Measured sources in the readers: `matroska-work-tags.js` statistics and
  `MatroskaContainer.#readTrackRates`; `MatroskaContainer.readMediaInfo` and `blockTimesOf` beside
  `firstBlockTimes`; `Mp4Container.readTracks` first fragment; `FfprobeContainer.js` and
  `services/media/probe-packets.js` `avg_frame_rate`.
- [x] 2.3 The index: `PacketIndex.frameCountOf`; `read-playback-declarations.js` and `server.js`
  (`:651-655`); `H264ElementaryIndex.complete` and `HevcElementaryIndex.complete`.
- [x] 2.4 No refusal for a rate: `SourceFile.js` `missingDecodeInputs`; `playback-declarations.js`
  (`fpsSource` with `video`); `playback-planner.js` plan line; `docs/container-architecture.md`
  (the table of design, "Sources per reader", the estimator, "Where no timing exists"),
  `docs/logs.md` (plan line, the index line, the refusal reasons without `frame rate`);
  `openspec/specs/source-picture-rate/` scenarios amended (design, "Pricing and log lines");
  `.changeset/fix-ttv-520-timestamp-picture-rate.md` (patch).

## 3. Verification

- [x] 3.1 The files of section 1 and the existing tests of the changed files, each under `timeout`;
  `npm test` once by the implementer.
- [x] 3.2 Home Assistant check (AC-19, skill `ha-field-check`) after the proxy and add-on releases are
  installed and the installed proxy version read back. Passed 2026-12-20 (AC-19): https://github.com/torrent-tv/meta/issues/520#issuecomment-7889740428

### Test plan

Written by the test writer.

1. Scope and risk.
   1. In scope, with the tests of each: the Matroska `CodecPrivate` and `Tags` readers and
      `MatroskaContainer.readMediaInfo` (`codec-header-picture-rate`, `matroska-statistics-picture-rate`,
      `matroska-timestamp-picture-rate`, `matroska-picture-rate`); `Mp4Container.readTracks` for
      `av01`, `mp4v` and the first fragment (`codec-header-picture-rate`, `mp4-fragment-picture-rate`);
      `MpegTsContainer` and the H.264 and HEVC elementary indexes (`mpeg-ts-picture-rate`);
      `readPlaybackDeclarations` and `PacketIndex.frameCountOf` (`picture-rate-from-index`);
      `FfprobeContainer` and `probe-packets.js` (`ffprobe-picture-rate`); `SourceFile.js`,
      `playback-planner.js`, `docs/` and `services/` text (`unpriced-decode`, `picture-rate-log`); the
      chain from bytes to a priced candidate (`picture-rate-prices-decode`).
   2. Existing tests of files the change touches run unchanged: `matroska-track-readings`,
      `container-media-info`, `track-start-record-matroska`, `track-start-record-mp4`,
      `track-start-record-log`, `picture-rate`, `h264-elementary-index`, `h264-configuration`,
      `matroska-packet-index`, `mp4-fragmented-local` (ffmpeg; not run by the test writer).
   3. Out of scope, with the reason: MPEG-PS H.264 and HEVC through the elementary index closing
      (the index code is shared with MPEG-TS, which is tested); a Matroska file whose Segment has no
      Cluster in the bytes read (the field case reads a Cluster); the browser and the server (no
      change); the release and the Home Assistant check (AC-18, AC-19).
   4. Depth: high for AC-12 and AC-14 (the estimator and the complete index, where a wrong rate is
      the failure), medium for AC-10, AC-11, AC-13, AC-15, AC-16, AC-17: each header form, each
      boundary value and one negative. Torrent startup: none in any area; every reader is a function
      over a `Buffer`, the orchestrator of AC-14 is a fake or the real `ContainerOrchestrator` over a
      `Buffer`, and the logger is a recorder. Every file runs under `refuse-torrent.cjs`.
2. Types and levels. All are `node:test`, the lowest level that shows each AC. Command for one file
   (never the whole suite; owner's rule): `timeout 300 node --require
   ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<file>`. Lint:
   `node_modules/.bin/biome lint test/no-torrent`.
   1. Unit over a `Buffer`: AC-10 `codec-header-picture-rate.test.js`; AC-11
      `matroska-statistics-picture-rate.test.js`; AC-12 `matroska-timestamp-picture-rate.test.js` and
      the changed case of `matroska-picture-rate.test.js`; AC-13 `mp4-fragment-picture-rate.test.js`.
   2. Unit over plain values with fakes: AC-14 `picture-rate-from-index.test.js` (fake orchestrator,
      real `PacketIndex`, a recording log); AC-15 `ffprobe-picture-rate.test.js` (a fake `probe`, and a
      fake `spawnProcess` whose child is an `EventEmitter`); AC-16 `unpriced-decode.test.js` and
      `picture-rate-log.test.js` (a recorded `logger.info`); the text search of AC-16 reads `services/`
      and `docs/`.
   3. Integration of real modules: AC-14 `mpeg-ts-picture-rate.test.js` (`MpegTsContainer`, real
      `ContainerOrchestrator`, `readPlaybackDeclarations`, bytes built per packet); AC-17
      `picture-rate-prices-decode.test.js` (Matroska bytes through `ContainerOrchestrator`,
      `readPlaybackDeclarations`, `playbackDeclarations`, `sourceDecodeCharacteristics`,
      `EncodeCost.loadForCandidate`).
   4. End to end: AC-19 on the Home Assistant host (task 3.2); none here.
3. Case coverage. The interface the tests assume where the spec does not name one is marked (a);
   a gap in the spec is marked (g).
   1. AC-10: AV1 (Matroska `V_AV1`, MP4 `av01`) with `equal_picture_interval` 1 reads
      `time_scale / (num_units_in_display_tick x ticks per picture)` as `codec header` (1001/24000,
      and 5 ticks a picture); `equal_picture_interval` 0, no `timing_info`, a reduced still picture
      header, a zero tick or scale, a header cut inside `time_scale` or inside the `uvlc`, an OBU of
      another type and no `configOBUs` each state none, `DefaultDuration` or `stts` gives the rate,
      and the track table resolves with the soundtrack. MPEG-4 Part 2 (`V_MPEG4/ISO/SP|ASP|AP`, MP4
      `mp4v` with the `esds` DecoderSpecificInfo): resolution 30000 and increment 1001, resolution
      16 (the increment width at a power of two), 25, the layer identifier, the extended aspect
      ratio and `vol_control_parameters` shifts, and `fixed_vop_rate` 0, increment 0, non-rectangular
      shape, truncation and no start code stating none. VC-1 `WVC1`: every NR 1 to 7 with DR 1 and 2,
      `FRAMERATEIND` 1 with `FRAMERATEEXP` 799 and 0, NR 0 and 8, DR 0 and 3, no rate flag, no
      display extension, profile other than advanced, aspect ratio shifts, another FOURCC, truncation
      and no start code. `fpsSource` of H.264 (SPS and `DefaultDuration`), MPEG-2 header and
      `DefaultDuration`, no rate (null), `stts`, `trex`, AVI, ASF, MPEG-TS and MPEG-PS sequence
      header, and H.264 in MPEG-TS. (a) `fpsSource` is a property of the `VideoTrack` the container
      returns, `null` with no rate; the tests assign it after construction where a track is built by
      hand. (g) For MPEG-TS and MPEG-PS the rate is read from the track after `readMediaInfo`.
   2. AC-11: `NUMBER_OF_FRAMES` 2400 and `DURATION` `00:01:40.100000000` read 2400/100.1; 90000 frames
      in `01:02:30` read 24; the `BPS` tag beside the frames; another UID, the soundtrack's UID, a zero,
      a missing and an unparsable value and no `Tags` each give no rate from the statistics;
      `DefaultDuration` and the codec header win over them.
   3. AC-12: 23.976, 25, 29.97 and 59.94 fps over 12, 48 and 120 frames with and without
      B-pictures (decode order `I0 P3 B1 B2 ...`), each within `rate x tick / span`; a Cluster
      time other than 0; `SimpleBlock` and `BlockGroup`; soundtrack blocks ignored; `I0 P3` alone
      reads the next Cluster; `V_VP9` two times suffice and one does not; H.264 with `reorderDepth` 2
      needs 6 times and not 5; a codec with one reorder allowance needs 4 and not 3; the three lacing
      forms of 3 frames; a hold counted as frames; an unknown-size Cluster in both forms;
      `TimestampScale` 100000; `TrackTimestampScale` 2; a missing byte throws `BytesUnavailable` and a
      later ask reads the rate; a damaged Cluster gives no rate and `readMediaInfo` resolves;
      `readTracks` alone leaves `fps` null; a track that states its rate reads no block beyond the
      first. (g) "span" is taken as the stretch of the distinct times read, first to last.
   4. AC-13: `trex` 0 with `tfhd` default 1001 reads 24000/1001; per-sample durations 1001, 1001,
      1002 read 3 x 24000 / 3004; a first fragment without the video track is skipped; only the first
      fragment that holds the track is read; a `trex` rate and an SPS rate are kept; `trex` 0 with no
      fragment reads null (part 1's case, the one changed). (a) A first fragment that cannot be read
      leaves `fps` null and does not fail `readTracks`. (g) `readTracks` throwing or returning null
      for a fragmented track with no `trex` is not stated; part 1's case "no default for its id reads
      no rate" is kept.
   5. AC-14: the index is read once for a picture with no rate or a file with no duration, with the
      log line of the design and the reason that holds; its frame count over its span gives `fps` and
      `frame count`; soundtrack packets are not counted; a picture with a rate and a duration never asks
      for `packets`; both missing read once; no frame or a zero span ends `media-picture-timing-unavailable`;
      the first usable video track gets the rate; a result that is not a result is returned as it is;
      `PacketIndex.frameCountOf` over three cases. MPEG-TS H.264 and HEVC: an SPS with timing as
      before, one without timing indexed with the last access unit lasting the decode step before it,
      planned at 25 fps from its frame count, and an access unit with neither PES time stamp nor timing
      still refusing. (a) `readPlaybackDeclarations(orchestrator, params, log)` with `log.info(line)`;
      the line starts `plan <first 8 of the source key>:<file index>`. (g) The log reason when both a
      rate and a duration are missing is not asserted.
   6. AC-15: `r_frame_rate` `0/0` with `avg_frame_rate` `24000/1001` reads the second; a rate in
      `r_frame_rate` wins; one alone is read; both `0/0`, a zero numerator and a zero denominator read
      none and no source; `probePackets` asks for `avg_frame_rate` beside `r_frame_rate`.
   7. AC-16: `missingDecodeInputs` names size and bitrate in that order and never a frame rate (null,
      undefined, 0, negative and NaN rates); `canSustainOutput` and `decideOutputFormat` refuse for
      `size`; the plan line ends ` picture 720x480 at 23.976 fps (<source>)` for each of the five
      sources and ` picture 720x480` with no rate; no text of `services/` or `docs/` says `frame rate
      not stated` or `it states no frame rate`; `sourceDecodeCharacteristics` stays null with no rate.
   8. AC-17: the Laputa shape with no `DefaultDuration` through the real orchestrator reads the rate
      within a tick of the true one with `frame timestamps`, and a 360x240 `libx264` candidate costs
      the decode of its source plus its encode.
   9. Added after the mutation run (part 4.5), each from a document, not from the code: AV1 OBUs with a
      multi-byte `leb128` size, an extension byte, no size field, a leading OBU, a `uvlc` of 32 zeros;
      MPEG-4 start codes at the edges of the `CodecPrivate`, the increment width at 1, 2 and a power
      of two; Matroska lacing flags, a Cluster of Timestamp other than 0, a non-Cluster element
      between Clusters, a read error that is not `BytesUnavailable` (thrown, not kept), irregular
      steps that tell the lower median from the upper median and the minimum step, duplicate
      times, a non-finite time; statistics written as fractions, hex and exponents and text around
      `DURATION`; the MP4 `esds` and `av1C` edges, a first fragment of another track; H.264 and HEVC
      access units closed by the declared rate, a single access unit refused; the index read whole,
      a file index other than 0 in the log line, an SPS rate found while the index is read kept over
      the frame count, a `media-info` that is not a result. (a) `av1SequenceRate`, `vc1SequenceRate`
      and `mpeg4VolRate` are called directly in five tests with the names of design.md; each
      returns `null` for no rate (design.md says "none"). (g) A block with an unreadable header, a
      laced block with no frame count byte or a BlockGroup with a damaged child: design.md says "a
      damaged Cluster gives no times"; whether such a block is skipped or ends the read is not
      stated and no test pins it.
   10. Not covered, with the reason: the Home Assistant field read (AC-19); MPEG-PS H.264 and HEVC
      (the index code is the MPEG-TS code); a codec header read from a Matroska track that is not the
      first usable video track (the picture is the first usable one in every reader).
4. Rules and exit.
   1. Each `todo` test fails on `6d5cd53f`'s code for its AC's reason, recorded by running each file
      with the command of part 2 before the code exists: `rate null, wanted ...` or `fpsSource`
      undefined (AC-10 to AC-13, AC-17); `AVC final access-unit duration is unavailable.` or `HEVC
      final frame timing is not declared.` and the old terminal `media-read-failed` (AC-14); the old
      plan line, `missingDecodeInputs` naming `frame rate` and the two phrases still found (AC-16);
      `avg_frame_rate` absent from the probe's fields (AC-15). A test that passes there is a guard and
      carries no marker.
   2. No timer, sleep, network or file but `services/` and `docs/` read as text by one test; every
      input is a `Buffer` or a value; the logger is recorded for the length of one test.
   3. A rate a header states is compared to a billionth of a frame per second; a rate measured from
      times is compared to `rate x tick / span`.
   4. Exit: `npm test` in proxy (lint, then every `no-torrent` test), run by the implementer after the
      code commit under `timeout 900`; locally only the files of this change and the existing tests
      of the part 2 list run (owner's rule), and CI runs the rest.
   5. Mutation (task 1.9), by hand against a throwaway reference implementation written from design.md
      in a scratch worktree and deleted afterwards (never committed; the reference is not the
      implementation). 492 mutants of the readers, the estimator, the index and the plan line: boundaries
      and constants flipped, branches and early returns removed, precedence swapped, fields dropped.
      First round: 330 killed, 38 equivalent, 124 survived; the survivors were closed with the cases of
      part 3.9 and one fixture fault was found and fixed (a zero-width bit field wrote an extra bit,
      and a truncated VC-1 header was followed by the entry point). Final: 431 killed, 45 equivalent, 16
      unkillable by the spec, 0 survivors the spec can tell apart. Equivalent: a `?? 0` against `?? 1`
      on a frame count that is at least 1; a `break` that reaches the same `return null`; a guard whose
      absence throws into a `catch` that returns the same value; a start code in the last 4 bytes of
      the `CodecPrivate`; a tag with no UID; `duration > 0` against `>= 0` that refuses with another
      message. Unkillable by the spec, each left open: which frame count wins when two blocks share a
      time (2); an AV1 header cut exactly after the rate fields (1); an unknown-size element that is
      not a Cluster (1); a damaged block, lacing byte or BlockGroup child, skipped or ending the read
      (6); the first of two equal `SimpleTag` names (1); `BPS` in tags, code of part 1 (2); HEVC
      `field_seq_flag` (1); which reason is logged when a rate and a duration are both missing (1); a
      plan line for a rate with no source (1).
