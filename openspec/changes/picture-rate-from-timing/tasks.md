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

- [ ] 1.1 `codec-header-picture-rate.test.js`, AC-10: AV1 (Matroska and MP4), MPEG-4 Part 2 VOL
  (Matroska and MP4 `mp4v`), VC-1 `WVC1` (both `FRAMERATEIND` forms, NR/DR out of range), each
  header absent, truncated and invalid; `fpsSource` of every existing source (SPS, MPEG-1/2 header,
  `DefaultDuration`, `stts`, `trex`, AVI, ASF, MPEG-TS/PS sequence header, `ffprobe`).
- [ ] 1.2 `matroska-statistics-picture-rate.test.js`, AC-11: `NUMBER_OF_FRAMES` 2400 and `DURATION`
  `00:01:40.100000000` for the track's UID read 2400/100.1; another UID's tag, a zero, a missing one,
  an unparsable `DURATION` each give no rate from it; `DefaultDuration` wins over the statistics.
- [ ] 1.3 `matroska-timestamp-picture-rate.test.js`, AC-12: the spec's decode-order cases at 23.976,
  25, 29.97 and 59.94 fps over 12, 48 and 120 frames with 1 ms ticks, with and without B-pictures,
  each within `rate × tick / span`; a `TimestampScale` of 100000 and a `TrackTimestampScale` of 2;
  `V_VP9` (`G` 0, two blocks suffice); H.264 with `reorderDepth` 2 needs 6 times; the
  two-Cluster case of the spec; a laced block of 3 frames; `BlockGroup` blocks; a Cluster of unknown
  size; a missing byte throws `BytesUnavailable` and a later ask reads the rate; a damaged Cluster
  gives no rate and `readMediaInfo` resolves; `readTracks` alone leaves `fps` null and reads no
  Cluster byte (a recording `readRange`); a track that states a rate reads no block beyond the first.
- [ ] 1.4 `mp4-fragment-picture-rate.test.js` (part 1's file, new cases), AC-13: `trex` 0 with `tfhd`
  default 1001, and with per-sample durations `1001, 1001, 1002`; the first fragment without the
  video track is skipped; part 1's case "duration 0 reads null" changes to the first fragment's rate.
- [ ] 1.5 `picture-rate-from-index.test.js`, AC-14: `readPlaybackDeclarations` with a fake
  orchestrator: picture without rate and a stated duration reads the complete index once, logs the
  rate reason, sets `frameCountOf / span` and `frame count`; a picture with a rate and a duration
  never asks `packets`; no video frame ends `media-picture-timing-unavailable`; `PacketIndex
  .frameCountOf`. `mpeg-ts-picture-rate.test.js`: the spec's MPEG-TS H.264 case through
  `MpegTsContainer` and the same for HEVC; an H.264 access unit with neither PES time stamp nor
  timing still throws.
- [ ] 1.6 `ffprobe-picture-rate.test.js`, AC-15: `r_frame_rate` `0/0` and `avg_frame_rate`
  `24000/1001`; both `0/0` give null from the reader; `probe-packets.js` asks for `avg_frame_rate`.
- [ ] 1.7 `picture-rate-prices-decode.test.js` (part 1's file, new case), AC-17: the spec's Laputa
  shape without `DefaultDuration` through the whole chain gives `costSec > 0`.
- [ ] 1.8 AC-16, changed assertions of part 1, each listed in the commit body:
  `unpriced-decode.test.js` (the `frame rate` names and the `decideOutputFormat` case for a source
  with no `fps` become the `size` case), `picture-rate-log.test.js` (` picture 720x480 at 23.976 fps
  (container header)`; the no-rate case ends ` picture 720x480`), `matroska-picture-rate.test.js`
  ("Nothing states a rate": null before `readMediaInfo`, not after). A test that greps
  `services/` and `docs/` for `frame rate not stated` and `it states no frame rate` finds none.
- [ ] 1.9 Mutation testing of these new and changed tests by the test writer only.
- [ ] 1.10 The test plan (procedure of skill `writing-tests`) below this list.

## 2. Code (implementer)

One commit per group, each passing the files of section 1 that cover it.

- [ ] 2.1 Codec headers and sources: `services/media/container/av1-configuration.js` (new),
  `vc1-configuration.js` (new), `mpeg4-picture-timing.js` (`mpeg4VolRate`, shared with
  `resolutionOf`), `services/media/container/picture-rate.js` (new: `rateFromPresentationTimes`,
  `gapBoundOf(track)`, the `fpsSource` names), `services/media/tracks/VideoTrack.js` (`fpsSource`);
  `MatroskaContainer.js` `pictureRateOf` (`:1632-1645`) and `Mp4Container.js` (`:841-874`) read the
  new headers; `fpsSource` set in every reader beside `fps` (`AviContainer.js:318`,
  `AsfContainer.js:155`, `MpegTsContainer.js:147`, `MpegPsContainer.js:108`,
  `h264-elementary-index.js:90`, `hevc-elementary-index.js`, `FfprobeContainer.js:84`).
- [ ] 2.2 Measured sources in the readers: `matroska-work-tags.js` statistics and
  `MatroskaContainer.#readTrackRates`; `MatroskaContainer.readMediaInfo` and `blockTimesOf` beside
  `firstBlockTimes`; `Mp4Container.readTracks` first fragment; `FfprobeContainer.js` and
  `services/media/probe-packets.js` `avg_frame_rate`.
- [ ] 2.3 The index: `PacketIndex.frameCountOf`; `read-playback-declarations.js` and `server.js`
  (`:651-655`); `H264ElementaryIndex.complete` and `HevcElementaryIndex.complete`.
- [ ] 2.4 No refusal for a rate: `SourceFile.js` `missingDecodeInputs`; `playback-declarations.js`
  (`fpsSource` with `video`); `playback-planner.js` plan line; `docs/container-architecture.md`
  (the table of design, "Sources per reader", the estimator, "Where no timing exists"),
  `docs/logs.md` (plan line, the index line, the refusal reasons without `frame rate`);
  `openspec/changes/source-picture-rate/` scenarios amended (design, "Pricing and log lines");
  `.changeset/fix-ttv-520-timestamp-picture-rate.md` (patch).

## 3. Verification

- [ ] 3.1 The files of section 1 and the existing tests of the changed files, each under `timeout`;
  `npm test` once by the implementer.
- [ ] 3.2 Home Assistant check (AC-19, skill `ha-field-check`) after the proxy and add-on releases are
  installed and the installed proxy version read back.

### Test plan

Written by the test writer.
