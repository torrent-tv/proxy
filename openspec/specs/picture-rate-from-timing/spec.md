# picture-rate-from-timing Specification

## Purpose
TBD - created by archiving change picture-rate-from-timing. Update Purpose after archive.

## Requirements

### Requirement: Codec headers state a picture rate

A container reader SHALL take a video track's rate from its codec header when the header states one,
before any container source, and SHALL set `fpsSource` to `codec header`: the AV1 sequence header's
`timing_info` with `equal_picture_interval` 1 (Matroska `V_AV1` `CodecPrivate`, MP4 `av1C`), the
MPEG-4 Part 2 VOL with `fixed_vop_rate` 1 (Matroska `V_MPEG4/ISO/*` `CodecPrivate`, MP4 `mp4v`
`esds` DecoderSpecificInfo), and the VC-1 advanced sequence header's frame rate (Matroska
`V_MS/VFW/FOURCC` `WVC1`). A header that is absent, truncated or invalid SHALL state no rate and SHALL
NOT fail the track table.

#### Scenario: AV1 with timing

- **WHEN** a Matroska `V_AV1` track's `av1C` holds a sequence header with `timing_info`
  `num_units_in_display_tick` 1001, `time_scale` 24000, `equal_picture_interval` 1,
  `num_ticks_per_picture_minus_1` 0, and the track has `DefaultDuration` 40000000
- **THEN** its `fps` is 24000/1001 and `fpsSource` `codec header`; with `equal_picture_interval` 0
  its `fps` is 25 and `fpsSource` `container header`

#### Scenario: MPEG-4 Part 2 VOL and VC-1

- **WHEN** a `V_MPEG4/ISO/ASP` VOL states resolution 30000, `fixed_vop_rate` 1, increment 1001, or a
  `WVC1` sequence header states `FRAMERATENR` 1 and `FRAMERATEDR` 2
- **THEN** the rate is 30000/1001, or 24000/1001, with `fpsSource` `codec header`

### Requirement: Matroska measures a rate it is not told

When a Matroska video track has no codec rate and no `DefaultDuration`, the reader SHALL take, in
order: `NUMBER_OF_FRAMES / DURATION` of the `Tags` statistics of its `TagTrackUID` (`fpsSource`
`frame count`); then, in `readMediaInfo`, the presentation timestamps of its blocks in the first
Cluster, and in the following Clusters while fewer than `2G + 2` distinct times are held
(`fpsSource` `frame timestamps`), with `G` 0 for `V_VP8`, `V_VP9`, `V_AV1`, the configuration's
`reorderDepth` for H.264/HEVC, and 1 otherwise. The rate from timestamps SHALL be `Σ k_i / span`
over the sorted distinct times, `k_i = max(round(step_i / lower median step), frames of the earlier
block)`.

#### Scenario: An MPEG-2 track that states nothing

- **WHEN** a 720x480 `V_MPEG2` track has no `CodecPrivate`, no `DefaultDuration`, no statistics,
  and its first Cluster holds 48 blocks in decode order `I0 P3 B1 B2 P6 B4 B5 ...` at times
  `round(i × 1001/24)` ms, the last anchor's B-pictures in the next Cluster
- **THEN** after `readMediaInfo` its `fps` is within `24000/1001 × 1/span-in-ms` of 24000/1001 and
  `fpsSource` is `frame timestamps`

#### Scenario: Too few blocks in the first Cluster

- **WHEN** the first Cluster holds the blocks `I0 P3` of a `V_MPEG2` track and the second Cluster
  holds `B1 B2 P6 B4 B5`
- **THEN** the reader reads the second Cluster and the rate is the stream's, not a third of it

### Requirement: A fragmented MP4 measures its first fragment

When a fragmented MP4 video track's codec headers, `stts` and `trex` state no rate, `readTracks`
SHALL give it the count of its samples in the first fragment that holds any over the sum of their
durations, times the `mdhd` timescale, with `fpsSource` `frame timestamps`.

#### Scenario: Per-sample durations

- **WHEN** `trex` `default_sample_duration` is 0, the `mdhd` timescale 24000, and the first
  fragment's `trun` lists 24 samples of duration 1001
- **THEN** the track's `fps` is 24000/1001

### Requirement: The complete packet index gives the last rate

`readPlaybackDeclarations` SHALL read the complete packet index when the first usable video track
has no rate after `media-info` or the duration is not positive, log which of the two it waits for,
and then give a picture still without a rate `frameCountOf / (end - start)` of the index with
`fpsSource` `frame count`. A picture whose index holds no frame SHALL end the plan
`media-picture-timing-unavailable`. The H.264/HEVC elementary index SHALL close its last access unit
with the decode step before it when no rate or clock tick is declared.

#### Scenario: MPEG-TS H.264 without SPS timing

- **WHEN** an MPEG-TS H.264 stream's SPS has no VUI timing and its 50 access units carry PES time
  stamps 3600 apart on the 90 kHz clock
- **THEN** the index completes, and the plan's `fps` is 25 with `fpsSource` `frame count`

### Requirement: No re-encode is refused for a frame rate

`missingDecodeInputs` SHALL name only `size` and `bitrate`. The plan line SHALL end
` picture <w>x<h> at <fps> fps (<fpsSource>)`. No log line or document SHALL say `frame rate not
stated` or `it states no frame rate`.

#### Scenario: The Laputa shape without a DefaultDuration is priced

- **WHEN** the 720x480 `V_MPEG2` track of the first scenario above, with an AC-3 track, goes through
  `readTracks`, `readMediaInfo`, `readPlaybackDeclarations`, `playbackDeclarations` (7603 kbps) and
  `sourceDecodeCharacteristics`, on a host with the MPEG-2 decode model `0.001439 × Mpx/s +
  0.005817 × Mbit/s`
- **THEN** `EncodeCost.loadForCandidate` gives a 360x240 libx264 ultrafast candidate `costSec`
  greater than 0, and the plan line ends `picture 720x480 at 23.97<d> fps (frame timestamps)`
