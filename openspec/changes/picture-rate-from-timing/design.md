# Design: a picture rate for every video track

## Principle

One owner per fact (`../AGENTS.md`, "Engineering judgement"). The container reader owns a video
track's rate and writes it once on the `VideoTrack`, with the source it came from; the plan reads it
through `playbackDeclarations` (`services/media/playback-declarations.js:46`). The one exception is
the last source, the complete packet index: `readPlaybackDeclarations`
(`services/media/read-playback-declarations.js`) already decides when that index is read (a file
that states no duration) and owns that step for the rate too.

Order of sources: the most exact statement first, then measurements, cheapest first.

1. `codec header`: the decoder's own statement of the pictures it produces (part 1's rule, unchanged:
   it also avoids the per-field `DefaultDuration` of `source-picture-rate` design, "Limits").
2. `container header`: the container's per-frame duration or its frame table.
3. `frame count`: frames over the duration, where the file states both for the whole track.
4. `frame timestamps`: the frames' own times, from the bytes the reader already reads to open the
   file (the first Cluster, the first fragment).
5. `frame count` from the complete packet index: exact, but it needs every byte of the file, so it is
   last; a file that states no duration reads it anyway (`read-playback-declarations.js:6-16`).

A source that measures (3 to 5) is used only when no statement (1, 2) exists, so a file that states
its rate costs no byte more than today. The names above are the values of `VideoTrack.fpsSource`, plus
`ffprobe` for the `ffprobe` reader (FFmpeg does not say which of its sources it used).

## Sources per reader

| Reader, codec | Sources in order (new in bold) |
| --- | --- |
| Matroska `V_MPEG4/ISO/AVC`, `V_MPEGH/ISO/HEVC` | SPS/VPS VUI with a fixed rate; `DefaultDuration`; **`Tags` statistics**; **first Cluster timestamps**; **complete index** |
| Matroska `V_MPEG1`, `V_MPEG2` | sequence header in `CodecPrivate`; `DefaultDuration`; **statistics**; **timestamps**; **index** |
| Matroska `V_AV1` | **sequence header `timing_info` in `CodecPrivate` (`av1C`)**; `DefaultDuration`; **statistics**; **timestamps**; **index** |
| Matroska `V_MPEG4/ISO/SP`, `/ASP`, `/AP` | **VOL in `CodecPrivate`**; `DefaultDuration`; **statistics**; **timestamps**; **index** |
| Matroska `V_MS/VFW/FOURCC` `WVC1` | **VC-1 sequence header after the `BITMAPINFOHEADER`**; `DefaultDuration`; **statistics**; **timestamps**; **index** |
| Matroska, any other video codec (`V_VP8`, `V_VP9`, other FOURCCs, ...) | `DefaultDuration`; **statistics**; **timestamps**; **index** |
| MP4 progressive | `avcC`/`hvcC`; **`av1C` `timing_info`; `esds` VOL for `mp4v`**; `stts` (frame count over duration, a `container header`) |
| MP4 fragmented | the codec headers above; `trex` default; **first fragment's sample durations** |
| AVI | `dwRate / dwScale` (container header); none other: AVI times every frame by it, and without it the index refuses the file (`AviContainer.js:481`) |
| ASF | extended stream properties' average frame duration; **index** |
| MPEG-PS, MPEG-TS, MPEG-1/2 | sequence header (mandatory, `frame_rate_code` 1-8, `mpeg-video-configuration.js:19-20`) |
| MPEG-PS, MPEG-TS, H.264/HEVC | SPS with a fixed rate; **index** (always read: these readers state no duration until it is complete, `MpegTsContainer.js:153`, `MpegPsContainer.js:88`, `:204`) |
| `ffprobe` reader | `r_frame_rate`; **`avg_frame_rate`**; **index** |

Every row ends with a measurement that a playable file has (timestamps or the index), so a picture
the proxy can play always gets a rate. AVI is the one container with no time stamps; its
`dwRate / dwScale` is the only clock its frames have.

## Codec headers (new)

- AV1, `av1-configuration.js`, `av1SequenceRate(av1C)`: `av1C` (AV1 Codec ISOBMFF binding §2.3) is 4
  bytes, then `configOBUs`. Find the OBU with `obu_type` 1 (sequence header); read its `obu_size`
  (leb128) when `obu_has_size_field`. AV1 specification §5.5.1: `seq_profile` f(3),
  `still_picture` f(1), `reduced_still_picture_header` f(1); when that is 1 there is no timing. Else
  `timing_info_present_flag` f(1); when 1, §5.5.3 `timing_info()`: `num_units_in_display_tick` f(32),
  `time_scale` f(32), `equal_picture_interval` f(1), and when 1 `num_ticks_per_picture_minus_1`
  uvlc(). Rate = `time_scale / (num_units_in_display_tick × (num_ticks_per_picture_minus_1 + 1))`
  only when `equal_picture_interval` is 1 and both 32-bit values are greater than 0; otherwise none.
- MPEG-4 Part 2, `mpeg4-picture-timing.js`, new export `mpeg4VolRate(bytes)`: find the VOL start
  code (`00 00 01 20`-`2F`), read as `resolutionOf` (`:87-108`) does up to
  `vop_time_increment_resolution` and its marker, then `fixed_vop_rate` f(1); when 1,
  `fixed_vop_time_increment` of `max(1, ceil(log2(resolution)))` bits (ISO/IEC 14496-2 §6.2.3,
  §6.3.3). Rate = `resolution / fixed_vop_time_increment` when that increment is greater than 0;
  otherwise none. `resolutionOf` and `mpeg4VolRate` share one reading.
- VC-1, `vc1-configuration.js`, `vc1SequenceRate(bytes)`: after the 40-byte `BITMAPINFOHEADER`,
  find the sequence start code `00 00 01 0F`; read as FFmpeg's `decode_sequence_header_adv`
  (`libavcodec/vc1.c`, read 2026-12-19): `PROFILE` 2 bits (only 3, advanced, carries a rate), `LEVEL`
  3, `COLORDIFF_FORMAT` 2, `FRMRTQ_POSTPROC` 3, `BITRTQ_POSTPROC` 5, `POSTPROCFLAG` 1,
  `MAX_CODED_WIDTH` 12, `MAX_CODED_HEIGHT` 12, `PULLDOWN` 1, `INTERLACE` 1, `TFCNTRFLAG` 1,
  `FINTERPFLAG` 1, reserved 1, `PSF` 1, `DISPLAY_EXT` 1; when 1: `DISP_HORIZ_SIZE` 14,
  `DISP_VERT_SIZE` 14, `ASPECT_RATIO_FLAG` 1 (when 1: `ASPECT_RATIO` 4, and when that is 15 two
  more 8-bit fields), `FRAMERATE_FLAG` 1; when 1: `FRAMERATEIND` 1; when 1 `FRAMERATEEXP` 16 bits,
  rate `(EXP + 1) / 32`; when 0 `FRAMERATENR` 8 and `FRAMERATEDR` 4, rate
  `[24, 25, 30, 50, 60, 48, 72][NR - 1] × 1000 / [1000, 1001][DR - 1]` for NR 1-7 and DR 1-2
  (`ff_vc1_fps_nr`, `ff_vc1_fps_dr`, `libavcodec/vc1data.c`); any other value states none.

A header that is absent, truncated or invalid states no rate and never fails the track table (part 1's
rule for the MPEG-1/2 header, `MatroskaContainer.js` `pictureRateOf`, `:1786`).

## Matroska `Tags` statistics

`trackRatesFromTags` (`matroska-work-tags.js:153`, `trackFrameRatesFromTags` `:183`) reads `BPS` per `TagTrackUID`. It also reads
`NUMBER_OF_FRAMES` (a positive integer) and `DURATION` (`HH:MM:SS.fffffffff`, the Matroska tagging
list's technical tags, the form mkvmerge writes) of the same tag; the rate is frames over seconds
when both parse, are finite and are greater than 0: `NUMBER_OF_FRAMES` is a safe integer
(at most `Number.MAX_SAFE_INTEGER`), `DURATION` gives finite seconds, and a rate that is not finite
and greater than 0 is no rate. Tag text is untrusted input. `#readTrackRates` (`MatroskaContainer.js:736-760`) writes it
as `fps` with source `frame count` on a video track that has none. No byte more is read: the `Tags`
element is read today for `BPS`.

## Frame timestamps

### Matroska, the first Cluster

`readMediaInfo` (`MatroskaContainer.js:395-450`) already reads the first block of the picture in the
first Cluster (`firstBlockTimes`, `:1376-1415`). When the first usable video track still has no rate,
a new function `blockTimesOf(reader, at, layout, track)` beside it reads the header of every block
of that track (`SimpleBlock`, and `Block` inside `BlockGroup`) to the end of the first Cluster, as
`firstBlockTimes` reads its first one: time = `(cluster ticks + relative ticks × TrackTimestampScale)
× secondsPerTick`, plus, for a laced block (flags `& 0x06`), its frame count (the byte after the
block header, plus 1). When the times held are fewer than `2G + 2` (below), it reads the next Cluster
(at the first one's end, or at the `Cluster` ID that ends one of unknown size) the same way, until it
has them or the Segment ends. A `TrackTimestampScale` that is not finite and greater than 0 gives no
times, before any Cluster is read. The reader keeps a map from each distinct time to its frame count,
so what it holds grows with the distinct times, not with the blocks read; two blocks at one time
keep the larger frame count (`MatroskaContainer.js:1502`). When the whole track has
fewer than `2G + 2` distinct times, the Cluster read gives no rate and the complete index decides
(below). A byte that has not arrived throws `BytesUnavailable` and nothing is
kept (as `#firstBlockStarts`, `:470-487`); a damaged Cluster gives no times.

### Fragmented MP4, the first fragment

`readTracks` already reads the first fragments for tracks whose codec needs a sample
(`Mp4Container.js:472-482`, `readMp4Fragments` with `firstTrackIds`). A fragmented video track whose
codec headers, `stts` and `trex` state no rate is added to `firstTrackIds`; its rate is the count of
its samples read over the sum of their durations, times the `mdhd` timescale. In ISO BMFF a sample's
duration is the step to the next sample's decode time (`tfhd` default or `trun` per sample), so every
sample of the run is counted and no frame is missing between them: the mean is exact, B-frames or not.

### MPEG-TS and MPEG-PS H.264/HEVC

The elementary index closes each access unit with the step to the next one's decode time
(`h264-elementary-index.js:128-131`). The last one has no next: with no declared rate or clock tick it
is closed with the decode step before it (`H264ElementaryIndex.complete`, `:63-72`;
`HevcElementaryIndex.complete`, `:51-58`), so a file whose SPS states no rate is indexed, and the
index's frame count gives the rate (below). An access unit with neither a PES time stamp nor declared
timing stays refused, as today (`:121-124`): that picture has no time.

### The estimator, `picture-rate.js` `rateFromPresentationTimes(blocks, gapBound)`

`blocks`: `{ seconds, frames }` in reading order. Matroska block timestamps are presentation times
(RFC 9559, Block timestamp), stored in decode order: with bidirectional prediction they are not in
increasing order, and a window read in decode order can lack the pictures of its last anchor that
are shown before it.

1. Sort the distinct times ascending. Fewer than 2: no rate.
2. Steps `s_i` between neighbours. `base` = the lower median of the steps.
3. Each step counts `k_i = max(round(s_i / base), frames of the earlier block)` frame intervals.
4. Rate = `Σ k_i / (last - first)`.

Why each choice:

- Frames the window lacks sit inside a step, which then spans `k > 1` frame durations; counting it as
  `k` keeps the count exact. A plain `(n - 1) / span` would count those frames as absent.
- A window read in decode order lacks only pictures that follow the last read anchor in decoding and
  precede it in display: at most the codec's reorder depth `R`. They form at most `G` steps: `G = 0` for
  `V_VP8`, `V_VP9`, `V_AV1` (blocks are in display order); `G = 1` for codecs whose bidirectional
  pictures are never references (MPEG-1/2, MPEG-4 Part 2, VC-1, any other codec), as they all follow
  their anchor at once; `G = R` = the configuration's `reorderDepth` for H.264/HEVC
  (`h264-configuration.js:96-107`, at most 16). With at least `2G + 2` distinct times there are
  `2G + 1` steps, at most `G` of them gaps, so the lower median is a one-frame step.
- The smallest step is not used: rounding to ticks makes it short (41 ms in a 41.708 ms stream at the
  default 1 ms tick), and one short step of a variable-rate stretch would set it.
- Precision: each time is the true time rounded to a tick (`TimestampScale`, default 1,000,000 ns,
  RFC 9559), so the span is off by less than one tick: relative error below `tick / span`. A gap of
  `j` frames is counted right while `(j + 1) × tick < base / 2`.
- Variable rate: steps within half a base of it count one frame each, so the result is the mean rate
  of the window; a long hold counts as several frames, which prices decoding higher than the frames
  decoded, never lower.

Measured by the planner on 2026-12-19 (a node script over synthetic times rounded to 1 ms, decode
order `I0 P3 B1 B2 ...` with the last anchor's B-pictures cut off): 23.976, 25, 29.97 and 59.94 fps
over 12, 48 and 120 frames, with and without B-pictures, every relative error at or below
`tick / span` (for 23.976 fps, 48 frames with B-pictures: 6.7e-5 against 5.3e-4); a window of two
times `I0 P3` read 8 fps for 23.976, the case the `2G + 2` rule excludes. Alternating 24/30 fps steps
read 26.777, their mean. AC-12 checks these bounds.

## The complete packet index

`readPlaybackDeclarations(orchestrator, params, log)`: when the first usable video track has no rate
after `media-info`, or the duration is not positive, it reads the complete packet index (one read
serves both), logs `plan <key8>:<file> reads the complete packet index: <the picture states no rate in
its headers or first frames | the file states no duration>`, and asks `media-info` again. If the
picture still has no rate, it sets `fps = frameCount / (end - start)` and `fpsSource = "frame count"`,
with `PacketIndex.frameCountOf(id)` (new: the count of packets of the track) and `boundsOf(id)`
(`PacketIndex.js:149-164`, `end` includes the last frame's duration). A picture whose index holds no
frame, or a span not greater than 0, ends the plan `media-picture-timing-unavailable` ("The complete
source index holds no timed picture frame.").

`server.js` (`:651-655`) passes `logger`.

## Where no timing exists

The plan can end without a rate only for a file whose picture has no timed frame; each is refused
before the rate is asked today, by the reader or the index:

1. AVI with `dwScale` or `dwRate` 0: `AVI stream time base is invalid` (`AviContainer.js:481`).
2. MPEG-TS/PS `mpeg4` video: the elementary index does not support it
   (`mpeg-elementary-index.js:22-25`, `elementary-index-unavailable:mpeg4`).
3. MPEG-TS/PS H.264/HEVC access unit with neither a PES time stamp nor declared timing
   (`h264-elementary-index.js:132`, `hevc-elementary-index.js:107`).
4. Fragmented MP4 with no `trex` for the track (`Mp4Container.js:1067`).
5. A video track with no frame in the whole file: `media-picture-timing-unavailable` (above).
6. MPEG-TS/PS HEVC coded as a field sequence (`field_seq_flag`): its final access unit's timing is not
   declared (`hevc-elementary-index.js:59`, `HEVC final frame timing is not declared.`), with or without
   a rate; unchanged by this change.

## Pricing and log lines

- `VideoTrack` (`services/media/tracks/VideoTrack.js:31`) gains `fpsSource`: one of `codec header`,
  `container header`, `frame count`, `frame timestamps`, `ffprobe`, or null with no rate. Each reader
  sets it where it sets `fps` (AVI, ASF: `container header`; MPEG-1/2 sequence header and SPS:
  `codec header`; `stts`, `trex`, `DefaultDuration`: `container header`).
- `missingDecodeInputs` (`SourceFile.js:44-55`) names `size` and `bitrate` only.
  `sourceDecodeCharacteristics` keeps requiring a rate; a declaration without one does not reach it
  (above).
- `docs/logs.md` and `docs/container-architecture.md` drop `frame rate not stated` and `it states no
  frame rate`; `unpricedDecodeReason` (`hwaccel.js:1736-1745`) is unchanged in code.
- Plan line (`playback-planner.js:666-669`): ` picture <w>x<h> at <fps> fps (<fpsSource>)`; when a
  declaration carries no rate (only a fake in a test can), ` picture <w>x<h>`.
- `playbackDeclarations` passes the picture's `fpsSource` with `video`; `Container.mergeVideoFacts`
  is unchanged.
- The open change `source-picture-rate` is amended in the same task: its scenarios "Nothing states a
  rate", the fragmented zero case, "A source that states no frame rate" and the `frame rate not
  stated` plan line give way to this change's requirements.

## Limits

- A `DefaultDuration` written per field: unchanged (`source-picture-rate` design).
- The first Cluster's bytes are read before the plan for a Matroska picture that states no rate.
  Its size is the muxer's choice and is not measured here (assumption; the field check reads the
  `needs bytes` lines of the plan for the AC-19 file).
