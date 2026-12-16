## ADDED Requirements

### Requirement: An MP4 with no edit list starts its timeline at its first presented video sample

`Mp4Container.readMediaInfo` SHALL state `startTimeSeconds` as the earliest presentation time of the
file's first enabled video track, `(decode ticks + composition offset) / mdhd timescale`, when all of
these hold: no track of the file has an `elst`; the track's `stts` and `ctts` are readable and cover
the same number of samples; and that earliest time is greater than 0. It SHALL state
`startTimeSource: "first-video-sample"` with it. In every other file `startTimeSeconds` SHALL be what
it is without this requirement: the first empty edit of any track (source `"empty-edit"`), 0, or
`null` when `mvhd` has no timescale. `readMediaInfo` SHALL NOT throw because of this reading.

#### Scenario: The Wild party shape

- **WHEN** an MP4 has no `elst`, a video track of timescale 60 with `stts` `[[1,5],[899,1]]`, `ctts`
  version 1 `[[1,4],[899,0]]` and `stss` `[1, 297, 597]`, and an audio track of timescale 48000 without
  `ctts`, first sample at 0 s
- **THEN** `readMediaInfo().startTimeSeconds` is exactly `4 / 60`, `startTimeSource` is
  `"first-video-sample"`, and `durationSeconds` is the `mvhd` duration less `4 / 60`

#### Scenario: The Firefly S01E03 shape

- **WHEN** an MP4 has no `elst`, a video track of timescale 24000 with `stts` delta 1001, `ctts`
  version 0 beginning `[[1,2002],[1,4004],[1,2002],[1,0]]`, and an audio track of timescale 48000 whose
  `ctts` begins `[[1,1024]]`
- **THEN** `startTimeSeconds` is exactly `2002 / 24000`, the video's earliest presentation time, not the
  audio's `1024 / 48000`

#### Scenario: No composition offset

- **WHEN** the video track has no `ctts`, or its earliest presentation time is 0
- **THEN** `startTimeSeconds` is 0 and `startTimeSource` is absent

#### Scenario: A video track with an edit list is untouched

- **WHEN** the video track has an `elst` whose `media_time` equals its first composition offset
- **THEN** `startTimeSeconds` is 0, as without this requirement

#### Scenario: An edit list on any track keeps today's answer

- **WHEN** the audio track has an `elst` and the video track has no `elst` and a positive first
  composition offset
- **THEN** `startTimeSeconds` is what the empty-edit reading gives, here 0

#### Scenario: An empty edit keeps today's answer

- **WHEN** a track begins with an empty edit of 0.130 s and the video track has a positive first
  composition offset
- **THEN** `startTimeSeconds` is 0.130 and `startTimeSource` is `"empty-edit"`

#### Scenario: Inconsistent tables

- **WHEN** the video `ctts` covers fewer samples than its `stts`, or a table is truncated
- **THEN** `startTimeSeconds` is 0 and `readMediaInfo` resolves

#### Scenario: A fragmented MP4 and other containers

- **WHEN** the file has `mvex`, or is Matroska, AVI, MPEG-TS, MPEG-PS or ASF
- **THEN** their `startTimeSeconds` is what it is without this requirement

### Requirement: The start equals the earliest packet presentation time

For a file this requirement's first scenario covers, `startTimeSeconds` SHALL be bit-equal to
`PacketIndex.boundsOf(<first usable video track>).start` of the same file, and to the first
keyframe time of `readKeyframeIndex`. The start SHALL NOT be derived from either by a second
calculation that can differ.

#### Scenario: Three readings agree

- **WHEN** the Wild party shape is read by `readMediaInfo`, `readKeyframeIndex` and `readPacketIndex`
- **THEN** `startTimeSeconds === keyframeTimes[0] === boundsOf(videoTrackId).start`

### Requirement: Segment #0 of such a file is accepted in copy and transcode

The cut grid SHALL begin at the start: `boundaries[0] = 0` and `sourceTimes[0] = startTimeSeconds`, so
the interval of segment #0 begins at the first keyframe and `PacketIndex.inputFor` SHALL NOT answer
`video-interval-has-no-decode-start` for it.

#### Scenario: Copy

- **WHEN** `computeCutGrid` is given the file's keyframe times, duration and `startTimeSeconds`, and
  `PacketIndex.inputFor` is asked for the video track, mode `copy`, from `sourceTimes[0]` to
  `sourceTimes[1]`
- **THEN** it answers `result` and its first packet has `pts === sourceTimes[0]` and `keyframe: true`

#### Scenario: Transcode

- **WHEN** the same interval is asked in mode `transcode`
- **THEN** it answers `result` with `decodeFrom === sourceTimes[0]`

#### Scenario: A grid made from a start of 0 still refuses

- **WHEN** the grid is made with start 0 for the same file
- **THEN** `inputFor` answers `video-interval-has-no-decode-start` (the refusal this change removes
  is reproduced by the test on `origin/main`)

### Requirement: Sound presented before the first picture is not played

For an interval beginning at the start, `PacketIndex.inputFor` SHALL NOT select an audio packet that
ends at or before `from`, in copy and in transcode mode. It SHALL select the audio packet that holds
`from`, and in transcode mode the packets of its decoding preroll; the output of a transcoded
soundtrack SHALL be trimmed at the start.

#### Scenario: Copy, Wild party shape

- **WHEN** the audio track has packets of 1024 samples at 48000 from 0 s and `from` is `4 / 60`
- **THEN** the selected packets begin at the packet presented at 0.064 s, and none of the packets
  presented at 0, 0.021333 and 0.042667 s is selected

#### Scenario: Copy, Firefly S01E03 shape

- **WHEN** the audio packets begin at 1024/48000 s and `from` is `2002 / 24000`
- **THEN** the selected packets begin at the packet presented at 0.064 s, and the packets presented at
  0.021333 and 0.042667 s are not selected

#### Scenario: Shifted input

- **WHEN** the selected packets pass through `admitInput` with `timeShiftSeconds` equal to the start
- **THEN** the first video packet has `pts` 0 and `originSeconds` is the straddling audio packet's
  shifted time, not smaller than minus one audio frame

### Requirement: The new start is logged where it is read

`ContainerOrchestrator` SHALL log, once per container, the first time a `media-info` answer carries a
`startTimeSource`: `media request=<id> file <fileIndex> (<format>): timeline starts at <seconds with six
decimals>s from <source words>`, where the words are `its first video sample` for
`"first-video-sample"` and `an empty edit` for `"empty-edit"`.

#### Scenario: The Wild party shape

- **WHEN** `inspect(params, "media-info")` is answered twice for the Wild party shape
- **THEN** exactly one line matching `timeline starts at 0.066667s from its first video sample` is logged

#### Scenario: A file with no start

- **WHEN** `media-info` is answered for a file whose start is 0
- **THEN** no such line is logged
