# Proposal: Every video track gets a picture rate; a rate the file does not state is measured from its frames' timing

Issue: torrent-tv/meta#520, part 2. Code anchors are proxy `b0d1d23e` (proxy 2.108.24, which carries
the change `source-picture-rate`).

## Why

Part 1 (`source-picture-rate`) reads a picture rate where the file states one and refuses a re-encode
whose source states none, with the reason `the source's decoding cost is unknown: it states no frame
rate` (`services/encode/hwaccel.js:1736-1745`, `services/media/SourceFile.js:44-55`). Cases that still
give a null `fps` on `b0d1d23e`, each read in code:

1. Matroska: a video track with no codec rate and no `DefaultDuration`
   (`MatroskaContainer.js:1632-1636`), and every `V_AV1`, `V_MPEG4/ISO/*` and VC-1 track without
   `DefaultDuration`: their `CodecPrivate` is not read for a rate.
2. Fragmented MP4: a `trex` `default_sample_duration` of 0 (`Mp4Container.js:1016-1021`), although
   every sample of its fragments has a duration (`mp4-fragments.js:79-84`, a sample of duration 0 is
   refused).
3. MP4 `av01` and `mp4v` tracks rely on `stts` only; their codec headers are not read
   (`Mp4Container.js:841-850`).
4. MPEG-TS and MPEG-PS H.264/HEVC whose SPS states no fixed rate: no rate, and the elementary index
   cannot close the last access unit without one (`h264-elementary-index.js:63-71`, `:141`;
   `hevc-elementary-index.js:51-56`), so such a file is not indexed at all.
5. The `ffprobe` reader: `r_frame_rate` of `0/0` (`FfprobeContainer.js:84`, `:240-243`); the probe
   does not ask for `avg_frame_rate` (`services/media/probe-packets.js:14`).
6. ASF without extended stream properties, and AVI with `dwScale` or `dwRate` 0
   (`AsfContainer.js:155`, `AviContainer.js:318`).

The owner decided on 2026-12-19 that finding the frame rate is this task («РАЗОБРАТЬСЯ СО СРАНОЙ
ЧАСТОТОЙ КАДРОВ ЭТО И ЕСТЬ РЕШЕНИЕ»), and, after the list of sources (container header, codec stream
header, frame count over duration from the index, timestamps): «ТАК КАКОГО ХУЯ ТЫ ГОВОРИШЬ ОБ
ОТКАЗЕ?». Every playable file times its frames; a picture the proxy can play has a rate.

## What changes

- Each video track's rate comes from the first source in this chain that the bytes already read
  give: the codec header; the container header; the frame count over the duration the file states;
  the timestamps of the first frames the reader reads; the frame count over the span of the complete
  packet index. The track records which source gave it (`VideoTrack.fpsSource`).
- New codec header readings: AV1 sequence header `timing_info` (Matroska `V_AV1`, MP4 `av01`),
  MPEG-4 Part 2 VOL `fixed_vop_rate` (Matroska `V_MPEG4/ISO/*`, MP4 `mp4v`), VC-1 advanced profile
  sequence header frame rate (Matroska `V_MS/VFW/FOURCC` `WVC1`).
- Matroska: the `Tags` statistics `NUMBER_OF_FRAMES` over `DURATION`, read with the `BPS` the
  reader already takes; then the presentation timestamps of the video blocks of the first Cluster.
- Fragmented MP4: the sample durations of the first fragment that holds samples of the track.
- The `ffprobe` reader also asks for `avg_frame_rate`.
- `readPlaybackDeclarations` reads the complete packet index when the picture still has no rate, as
  it does when the file states no duration, and the picture's rate is its frame count over its span.
  The H.264/HEVC elementary index of MPEG-TS/PS closes its last access unit with the decode step
  before it when no rate is declared.
- No re-encode is refused for a frame rate: `missingDecodeInputs` names no `frame rate`, and the log
  never says `frame rate not stated` or `it states no frame rate`. The plan line names the rate's
  source.

## Out of scope

- A file whose complete packet index holds no timed picture frame (named in the design, "Where no
  timing exists"): it has no picture to play, and the plan ends `media-picture-timing-unavailable`.
- A `DefaultDuration` written per field (`source-picture-rate` design, "Limits"; unchanged).
- Changing the order of part 1's sources (codec header before container header).
