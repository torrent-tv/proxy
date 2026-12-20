# source-picture-rate Specification

## Purpose
TBD - created by archiving change source-picture-rate. Update Purpose after archive.

## Requirements

### Requirement: A Matroska video track states its picture rate where the file does

`MatroskaContainer.readTracks` SHALL give every video track `fps`, in this order: the rate its
H.264 or HEVC configuration states; for `V_MPEG1` and `V_MPEG2`, the rate of the sequence header in
`CodecPrivate` (`mpegVideoConfiguration`); otherwise `1 / DefaultDuration` in seconds when
`DefaultDuration` is greater than 0; otherwise null. A `CodecPrivate` that cannot be read as a
sequence header SHALL give no rate from it and SHALL NOT fail the track table. Audio and subtitle
tracks SHALL get no rate.

#### Scenario: An MPEG-2 track with a sequence header

- **WHEN** a `V_MPEG2` track of 720x480 carries in `CodecPrivate` a sequence header with
  `frame_rate_code` 1 and a sequence extension with both rate extensions 0, and `DefaultDuration`
  40000000
- **THEN** its `fps` is 24000/1001, the header's, not 25

#### Scenario: An MPEG-2 track without a sequence header

- **WHEN** a `V_MPEG2` track has no `CodecPrivate` and `DefaultDuration` 41708333
- **THEN** its `fps` is 1e9/41708333, and `sourceDecodeCharacteristics` of the plan's media info
  with width 720, height 480 and bitrate 7603 kbps is not null

#### Scenario: Other codecs take the container's duration

- **WHEN** a `V_VP8`, `V_VP9`, `V_AV1`, `V_MPEG4/ISO/ASP`, `V_MPEG1` or `V_MS/VFW/FOURCC` track has
  `DefaultDuration` 40000000 and no rate in its `CodecPrivate`
- **THEN** its `fps` is 25

#### Scenario: H.264 without a fixed rate in its SPS

- **WHEN** a `V_MPEG4/ISO/AVC` track's configuration states no rate and `DefaultDuration` is
  33366666
- **THEN** its `fps` is 1e9/33366666; with a fixed rate in the SPS that rate is kept

#### Scenario: Nothing states a rate

- **WHEN** a video track has neither a codec rate nor `DefaultDuration`, or its `CodecPrivate` is
  a truncated sequence header and it has no `DefaultDuration`
- **THEN** `readTracks` resolves and the track's `fps` is null; the rate is then measured by the
  later sources of `picture-rate-from-timing` (the `Tags` statistics and, in `readMediaInfo`, the
  block times of the first Clusters), and a track no source gives one is read from the complete
  packet index

### Requirement: A fragmented MP4 video track takes its rate from the movie's sample default

When an MP4 video track's configuration states no rate and its `stts` holds no sample,
`Mp4Container.readTracks` SHALL give it `mdhd timescale / default_sample_duration` of the `trex`
of its track id when that duration is greater than 0, and null otherwise. A progressive MP4 SHALL
keep its rate.

#### Scenario: A VP9 fragmented MP4

- **WHEN** a fragmented MP4 has a `vp09` track of `mdhd` timescale 24000, an empty `stts` and a
  `trex` with `default_sample_duration` 1001
- **THEN** its `fps` is 24000/1001; with `default_sample_duration` 0 it is the first fragment's
  samples over their durations (`picture-rate-from-timing`), and null where no fragment holds one

### Requirement: A re-encode whose decoding cannot be priced is refused with that reason

`canSustainOutput` SHALL answer `{ speed: null, sustainable: false, unpriced: <reason> }` when the
host is calibrated (`benchmark` a non-empty array with a mode measured at the frame), no decode
observation is given and the decode is not priced: `this machine has no measurement of decoding`
when there is no decode model, otherwise `the source's decoding cost is unknown: it states no
<names>` with the names `missingDecodeInputs` gives, joined with `, `. A `benchmark` of null SHALL
still answer `{ speed: null, sustainable: true }`. `decideOutputFormat` SHALL refuse, when no
size is admitted for that cause, with `unavailable.reason` equal to that reason and
`unavailable.bound` `machine`, unless the machine admission was asked and refused.

#### Scenario: A source that states no size

- **WHEN** a calibrated host with an MPEG-2 decode model is asked for an output of a source whose
  media info has no width or height
- **THEN** `decideOutputFormat` answers `unavailable.reason` `the source's decoding cost is unknown:
  it states no size`, and, with no serving outputs, the machine admission is not asked

`missingDecodeInputs` names `size` and `bitrate` only: every video track has a picture rate
(`picture-rate-from-timing`), so a frame rate is never named missing.

#### Scenario: The Laputa shape is priced

- **WHEN** the same host is asked for a 720x480 MPEG-2 source at 24000/1001 fps and 7603 kbps, with
  the decode model `0.001439 × Mpx/s + 0.005817 × Mbit/s`
- **THEN** `EncodeCost.loadForCandidate` gives the candidate a `costSec` greater than 0, and the
  admission is asked

### Requirement: The field log shows the picture rate and how decoding was priced

The plan line SHALL end, after the codecs, with ` picture <w>x<h> at <fps> fps (<fpsSource>)` (three
decimals; ` picture <w>x<h>` for a declaration that carries no rate, which only a fake makes), and
nothing when no video track is declared. The
encode-choice line SHALL say `decoding priced from the startup model at <x> Mpx/s and <y> Mbit/s`
(two decimals) when the model priced the source, `decoding unpriced: <reason>` when nothing priced
it, and keep its measured form.

#### Scenario: The plan line of an MPEG-2 file

- **WHEN** a plan is built for a 720x480 `V_MPEG2` track with `DefaultDuration` 41708333
- **THEN** the plan line ends `mpeg2video/ac3 picture 720x480 at 23.976 fps (container header)`
