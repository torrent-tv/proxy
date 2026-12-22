# audio-sample-labels Specification

## Purpose
TBD - created by archiving change decoder-start-delay. Update Purpose after archive.

## Requirements

### Requirement: The decoder's start delay of a track is stated by one function

`decoderStartDelaySamples(track)` SHALL return, for a track whose `codecId` is `wmapro`, the samples its decoder drops at
the start of an input: 2 (a measured constant: M2 and M3 of the diagnosis, 11 of 11 starts) times the decoder's samples per
frame, from the track's sample rate and the `decode_flags` (UInt16LE at byte 14 of `codecPrivateB64`). It SHALL return 0 for
any other codec, for private data shorter than 18 bytes and for a sample rate that is not a positive finite number.

#### Scenario: The field film's track (AC-46)
- **GIVEN** a track `{ codecId: "wmapro", samplingFrequency: 48000 }` whose private data are the 18 bytes
  `1800 0300 0000 0000 0000 0000 0000 e000 0000`
- **WHEN** `decoderStartDelaySamples` is asked
- **THEN** it answers 4096

#### Scenario: The frame length follows the sample rate (AC-46)
- **GIVEN** the same private data
- **WHEN** the sample rate is 44100, 22050, 16000 and 96000
- **THEN** it answers 4096, 2048, 1024 and 8192

#### Scenario: The frame length follows the decode flags (AC-46)
- **GIVEN** a sample rate of 48000 and `decode_flags` 0x02, 0x04 and 0x06
- **WHEN** `decoderStartDelaySamples` is asked
- **THEN** it answers 8192, 2048 and 1024

#### Scenario: Other codecs and short data have no delay (AC-46)
- **GIVEN** a track with `codecId` `wmav2` or `aac`, or a `wmapro` track whose private data are shorter than 18 bytes, or
  a sample rate of 0
- **WHEN** `decoderStartDelaySamples` is asked
- **THEN** it answers 0

### Requirement: A transcoded WMA Pro run labels its decoded sound by its sample count

When a run transcodes the audio of a track whose decoder start delay is above 0 and the admitted input has a first audio
packet, `buildAdmittedCommand` SHALL start the audio filter with
`asetpts='max(PTS,<first audio packet pts - origin>/TB+(N+<delay>)/SR/TB)',`, before `atrim`, with the seconds written
by `ffmpegSeconds`, so that a frame keeps the decoder's time when that time is later than its count's. The rest of the command SHALL be unchanged.

#### Scenario: Run #783 of the field (AC-45)
- **GIVEN** an audio-only transcoded run `#783..#783`, grid 3132 and 3136, origin 3131.754, a WMA Pro track as above whose
  first audio packet pts is 3131.754
- **WHEN** `buildAdmittedCommand` builds it
- **THEN** `-af` is `asetpts='max(PTS,0/TB+(N+4096)/SR/TB)',atrim=start=0.246:end=4.246,aresample=async=1:first_pts=11808`, `-to` is
  4.246 and the run keeps `-segment_time 4`

#### Scenario: A muxed run whose sound starts after the origin (AC-45)
- **GIVEN** a muxed transcoded run of the same track whose first audio packet is 0.1 s after the origin
- **WHEN** `buildAdmittedCommand` builds it
- **THEN** `-af` begins `asetpts='max(PTS,0.1/TB+(N+4096)/SR/TB)',atrim=`

#### Scenario: A source timestamp gap after the first timed frame keeps its length (AC-47)
- **GIVEN** ffmpeg (`FFMPEG_BIN`) running the `-af` the command builds for a delay of 4096 samples, on a synthetic
  48 kHz PCM input whose packet times jump forward by 0.5 s after 1 s of sound
- **WHEN** the filter's output frames are read (`ashowinfo`)
- **THEN** the frames before the jump are labelled 4096 samples after their input time, and the first frame after the
  jump is labelled at its input time (the jump's), not at the count term 0.5 s minus 4096 samples earlier

### Requirement: A run of any other audio keeps its command

A run whose audio is copied, or whose track has no decoder start delay (an AAC track, another codec, no first audio packet),
SHALL have the audio filter and every other argument it has without this change.

#### Scenario: An AAC track (AC-45)
- **GIVEN** the runs of the two scenarios above with an AAC track
- **WHEN** `buildAdmittedCommand` builds them
- **THEN** `-af` is the one built without this change (`atrim=...,aresample=...`)
