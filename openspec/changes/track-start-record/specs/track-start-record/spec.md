## ADDED Requirements

### Requirement: A container states when each track's first frame is presented

`readMediaInfo` of the MP4, Matroska, AVI, MPEG-PS (MPEG-1/2 video) and ffprobe containers SHALL
return `trackStarts`, an array with one entry
`{ trackNumber, type, startSeconds, source }` per video and audio track whose first presented frame
it can read, on the file's clock, `source` naming how it was read. A track whose reading is short,
truncated or inconsistent SHALL have no entry; no entry SHALL be replaced by 0. `readMediaInfo` SHALL
NOT throw because the bytes of this reading are short, truncated or inconsistent. When a byte this
reading needs has not arrived, `readMediaInfo` SHALL throw `BytesUnavailable`
(`services/media/container/unavailable.js`), as every container read does, and SHALL NOT answer with a
start read without that byte. `startTimeSeconds` SHALL be the entry of the first enabled video
track and `startTimeSource` its `source`; with no video track, or no entry for it, the container's
earlier rule for `startTimeSeconds` SHALL apply unchanged.

#### Scenario: A track that starts after 0 is recorded where it starts

- **WHEN** a file's video track presents its first frame at 0.066667 s and its audio track at 0 s
- **THEN** `trackStarts` holds both, 0.066667 for the video and 0 for the audio, and
  `startTimeSeconds` is 0.066667

#### Scenario: A track with no usable reading has no entry

- **WHEN** a track's tables cannot be read
- **THEN** `readMediaInfo` resolves, that track has no entry, and `startTimeSeconds` is what the
  container's earlier rule gives

### Requirement: MP4 records a track's start from its edit list, or from its first sample

For each enabled `vide` or `soun` track, `Mp4Container.readMediaInfo` SHALL record: with an `elst`,
the first entry's `segment_duration / movie timescale` when its `media_time` is -1, otherwise 0,
source `edit-list` (the reading of `#emptyEditSeconds` per track, unchanged); without an `elst`, the
minimum over the track's samples of `(decode ticks + composition offset) / mdhd timescale` (0 when not
greater than 0), source `first-sample`, bit-equal to the packet index's `pts` for the same sample.

#### Scenario: The Wild party shape

- **WHEN** an MP4 has no `elst`, a video track of timescale 60 with `stts` `[[1,5],[899,1]]`, `ctts`
  version 1 `[[1,4],[899,0]]` and `stss` `[1, 297, 597]`, and an audio track of timescale 48000 with no
  `ctts`
- **THEN** the video entry is exactly `4 / 60` with source `first-sample`, the audio entry is 0 with
  source `first-sample`, `startTimeSeconds` is `4 / 60`, `startTimeSource` is `first-sample`, and
  `durationSeconds` is the `mvhd` duration less `4 / 60`

#### Scenario: The Firefly S01E03 shape

- **WHEN** an MP4 has no `elst`, a video track of timescale 24000 with `stts` delta 1001, `ctts`
  version 0 beginning `[[1,2002],[1,4004],[1,2002],[1,0]]`, and an audio track of timescale 48000 whose
  `ctts` begins `[[1,1024]]`
- **THEN** the video entry is exactly `2002 / 24000`, the audio entry is exactly `1024 / 48000`, and
  `startTimeSeconds` is the video's

#### Scenario: Three readings agree

- **WHEN** the Wild party shape is read by `readMediaInfo`, `readKeyframeIndex` and `readPacketIndex`
- **THEN** `startTimeSeconds === keyframeIndex.times[0] === boundsOf(videoTrackId).start`

#### Scenario: A track with an edit list keeps today's value

- **WHEN** the video track has an `elst` whose `media_time` equals its first composition offset, or
  an empty first edit of 0.130 s at movie timescale 1000
- **THEN** its entry is 0, or 0.130, source `edit-list`, and `startTimeSeconds` is that value, exactly
  what the earlier rule gave

#### Scenario: Another track's edit list no longer decides

- **WHEN** only the audio track has an empty edit of 1 s and the video track has no `elst`
- **THEN** the audio entry is 1 s, source `edit-list`, and `startTimeSeconds` is the video track's own
  entry

#### Scenario: No video track

- **WHEN** the file has no enabled video track, or no trak with an `mdia` (the existing empty-edit
  test)
- **THEN** `startTimeSeconds` is the earlier rule's value, the largest first empty edit

#### Scenario: Inconsistent tables

- **WHEN** the video `ctts` covers fewer samples than its `stts`, or a table is truncated
- **THEN** `readMediaInfo` resolves, the video track has no entry, and `startTimeSeconds` is the
  earlier rule's value

#### Scenario: A fragmented MP4

- **WHEN** the file has `mvex`
- **THEN** its `startTimeSeconds` after `readPacketIndex` is the packet index bounds as before, its
  `trackStarts` holds, for each video and audio track the fragments' packet index has packets of, the
  smallest `pts` of that track (`PacketIndex.boundsOf(track).start`) with source `first-sample`, and
  `startTimeSource` is the video entry's source; no entry read from the `moov` alone is kept

### Requirement: Segment #0 of a file whose video starts after 0 is accepted

The cut grid SHALL begin at `startTimeSeconds`: `boundaries[0] = 0` and `sourceTimes[0] =
startTimeSeconds`, so the interval of segment #0 begins at the first keyframe and
`PacketIndex.inputFor` SHALL NOT answer `video-interval-has-no-decode-start` for it.

#### Scenario: Copy

- **WHEN** `computeCutGrid` is given the Wild party shape's keyframe times, duration and
  `startTimeSeconds`, and `PacketIndex.inputFor` is asked for the video track, mode `copy`, from
  `sourceTimes[0]` to `sourceTimes[1]`
- **THEN** it answers `result` and its first packet has `pts === sourceTimes[0]` and `keyframe: true`

#### Scenario: Transcode

- **WHEN** the same interval is asked in mode `transcode`
- **THEN** it answers `result` with `decodeFrom === sourceTimes[0]`

#### Scenario: The refusal that is removed

- **WHEN** the grid is made with start 0 for the same file
- **THEN** `inputFor` answers `video-interval-has-no-decode-start` (the test on `origin/main`)

### Requirement: Sound presented before the first picture is not played

For an interval beginning at the start, `PacketIndex.inputFor` SHALL NOT select an audio packet that
ends at or before `from`, in copy and in transcode mode; it SHALL select the packet that holds `from`
and, in transcode mode, the packets of its decoding preroll, and the output of a transcoded soundtrack
SHALL be trimmed at the start. The audio track's own entry SHALL stay in `trackStarts`.

#### Scenario: Copy, Wild party shape

- **WHEN** the audio packets are 1024 samples at 48000 from 0 s and `from` is `4 / 60`
- **THEN** the selected packets begin at the one presented at 0.064 s; those presented at 0, 0.021333
  and 0.042667 s are not selected

#### Scenario: Copy, Firefly S01E03 shape

- **WHEN** the audio packets begin at 1024/48000 s and `from` is `2002 / 24000`
- **THEN** the selected packets begin at the one presented at 0.064 s

#### Scenario: Shifted input

- **WHEN** the selected packets pass through `admitInput` with `timeShiftSeconds` equal to the start
- **THEN** the first video packet has `pts` 0 and `originSeconds` is not smaller than minus one audio
  frame

### Requirement: Matroska records each track's first block

`MatroskaContainer.readMediaInfo` SHALL record, for the first usable video track and the first usable
audio track, the time of the track's first block in the first Cluster,
`(cluster ticks + relative ticks x track scale) x secondsPerTick - codec delay` (the expression of
`matroska-packets.js:122`), source `first-block`, reading no later Cluster; a track with no block in
the first Cluster has no entry. `startTimeSeconds` SHALL be the video entry when it exists, otherwise
the first Cluster's timestamp as before.

#### Scenario: Audio first, picture 83 ms later

- **WHEN** the first Cluster has timestamp 0, an audio block at relative 0 and the video's first block
  at relative 83 ticks of 1 ms
- **THEN** the video entry is 0.083, the audio entry is 0, `startTimeSeconds` is 0.083, `durationSeconds`
  is the `Duration` less 0.083, and a grid built from it gives segment #0 a keyframe at or before
  `from` in the packet path (on `origin/main` the start is 0 and `inputFor` refuses)

#### Scenario: Picture first

- **WHEN** the first block of the first Cluster is the video's
- **THEN** `startTimeSeconds` equals the first Cluster's timestamp, as the existing tests in
  `container-media-info.test.js` assert

#### Scenario: The picture is not in the first Cluster

- **WHEN** the first Cluster holds no video block
- **THEN** the video track has no entry and `startTimeSeconds` is the first Cluster's timestamp

#### Scenario: The first Cluster's blocks have not arrived

- **WHEN** the bytes of the first Cluster up to its first block of each track are not held yet
- **THEN** `readMediaInfo` throws `BytesUnavailable` and caches nothing, and asked again once those
  bytes are held it answers with the entries of the scenario "Audio first, picture 83 ms later"

#### Scenario: A block time that is not a finite number

- **WHEN** the video track's `TrackTimestampScale` is NaN or infinite, so its first block's time is not
  a finite number
- **THEN** the video track has no entry, and `startTimeSeconds` is the first Cluster's timestamp

### Requirement: AVI states the video stream's start as the file's start

`AviContainer.readMediaInfo` SHALL record each video and audio stream's start as the time of its
first packet on the packet index's clock (`avi-index.js` `clockOf`, FFmpeg's reading): `dwStart` x
max(1, `dwSampleSize`) units of `dwScale/dwRate` for a stream counted in chunks (every video stream),
with the rule the packet index applies (a start over 3600 s is 0), source `stream-header`, from one
function both use; `startTimeSeconds` SHALL be the video entry, 0 when the
video stream states none.

#### Scenario: Video starts at 2 frames

- **WHEN** the video stream header has `dwStart` 2 at `dwScale/dwRate` 1/25
- **THEN** the video entry and `startTimeSeconds` are 0.08, and the first packet of the video track in
  the packet index has `pts` 0.08

#### Scenario: Only the audio is delayed

- **WHEN** the audio stream has `dwStart` > 0 and the video stream 0
- **THEN** the audio entry is its start, `startTimeSeconds` is 0

#### Scenario: A video stream with a sample size

- **WHEN** the video stream header has `dwStart` 2 and `dwSampleSize` 2 at `dwScale/dwRate` 1/25
- **THEN** the video entry and `startTimeSeconds` equal the `pts` of the video track's first packet in
  the packet index, and the first keyframe time `readKeyframeIndex()` gives

### Requirement: MPEG-PS (MPEG-1/2 video) states the video stream's first time

The MPEG-PS reader SHALL keep the first PES `pts` of each stream, record the video and audio streams'
entries, source `first-packet`, and state `startTimeSeconds` as the first usable video stream's; the
scan SHALL NOT stop on another stream's first `pts` before the video's first `pts` is read. Once the
video's sequence header has been read, it SHALL stop at the video's first `pts`, or at the first video
or audio `pts` whose distance from the first video or audio `pts` read after that sequence header is
more than 0.7 s, whichever comes first. ISO/IEC 13818-1 §2.7.4: "the maximum difference between coded presentation timestamps
referring to each elementary video or audio stream is 0,7 s", and all streams' `pts` count on one
clock, so a video stream that has begun and has no `pts` within that window is taken to have none at
its start. The window opens only once the video's sequence header has been read, so the video's
width, height and frame rate are read whatever the lead of the audio and whichever video PES carries
the header; a file whose video PES carry no sequence header is scanned to its end, and so is one whose
video has no `pts` and whose audio `pts` all stay within 0.7 s of the reference. The distance is taken on the 33-bit `pts` clock: the smaller of
`(a - b) mod 2^33` and `(b - a) mod 2^33`. Only the `pts` of video and audio streams open, measure and
close the window, as §2.7.4 covers only those. An audio stream in private stream 1 (`0xbd`, substream
`0x80`-`0x8f` AC-3 or DTS, `0xa0`-`0xaf` LPCM) is an audio stream here, whether the program map lists
it under `0xbd` or does not list it. A file without a program map is read whole by `readTracks`, as on
origin/main, so the window does not shorten its scan. A private stream's entry has its substream byte as track
number, the number the packet index (`#readPackets`) gives the track; a program map that lists `0xbd`
itself declares a track the packet index never fills, as on origin/main, and that track has no entry. A video stream with no `pts` when the scan stops has no
entry. A file with no video PES, or with no `pts` at all, is scanned as before. `durationSeconds` SHALL
count from `startTimeSeconds`: the end of the last presented frame less `startTimeSeconds`, also after
the full packet index replaces the numbers of the scan; it SHALL be null when that difference is not
greater than 0.

#### Scenario: An audio PES precedes the first picture

- **WHEN** the first audio PES has `pts` 0 and the first video PES `pts` 0.12
- **THEN** `startTimeSeconds` is 0.12 and the audio entry is 0

#### Scenario: A picture PES before the picture's first time stamp

- **WHEN** the first video PES carries no `pts`, an audio PES has `pts` 0, and a later video PES has
  `pts` 0.12
- **THEN** the video entry is 0.12 and `startTimeSeconds` is 0.12

#### Scenario: A video stream with no time stamp at the start

- **WHEN** a file with a program map has its first audio PES with `pts` 0, a video PES without `pts` that carries the sequence header
  follows the audio PES of `pts` 0.2, audio PES follow with `pts` 0.04 apart, and no video PES carries
  a `pts`
- **THEN** the scan reads no PES after the first one whose `pts` is more than 0.7 s after 0.24 (the
  first `pts` read after the sequence header), the video stream has no entry, and `startTimeSeconds`
  is what the earlier rule gives

#### Scenario: The sequence header comes after the first video PES

- **WHEN** the first video PES carries neither a sequence header nor a `pts`, audio PES follow from
  `pts` 0, 0.04 apart, for 1.0 s, and then a video PES carries the sequence header and `pts` 1.0
- **THEN** the video entry is 1.0, `startTimeSeconds` is 1.0, and the video track's width and frame
  rate are read from that sequence header as on `origin/main` before this change

#### Scenario: Audio leads the picture by more than 0.7 s

- **WHEN** audio PES from `pts` 0, 0.04 apart, precede by 1.0 s the first video PES, which carries the
  sequence header and `pts` 1.0
- **THEN** the video entry is 1.0, `startTimeSeconds` is 1.0, and the video track's width and frame
  rate are read from that sequence header as on `origin/main` before this change

#### Scenario: Pictures presented before the first picture PES's time stamp

- **WHEN** the first video PES carries `pts` 0.12 for an I picture, and the B pictures decoded after
  it are presented from 0.04
- **THEN** `startTimeSeconds` is 0.12, and after the full packet index is read `startTimeSeconds +
  durationSeconds` is the end of the last presented picture

#### Scenario: Private-stream audio closes the window

- **WHEN** a program map lists an AC-3 stream under `0xbd`, or lists no private stream, a video PES
  without `pts` carries the
  sequence header, and AC-3 PES (substream `0x80`) follow with `pts` from 0, 0.04 apart, past 0.7 s
- **THEN** the scan reads no PES after the first AC-3 PES whose `pts` is more than 0.7 s after the
  first AC-3 `pts` read after the sequence header, and the video stream has no entry

#### Scenario: A program map lists private-stream audio by its substream

- **WHEN** a program map lists an AC-3 stream under its substream byte `0x80`, a video PES with `pts`
  0.5 carries the sequence header, and the first AC-3 PES (substream `0x80`) has `pts` 0.3
- **THEN** `trackStarts` holds an audio entry with track number `0x80`, `startSeconds` 0.3 and source
  `first-packet`, and `startTimeSeconds` is 0.5

#### Scenario: A subtitle in private stream 1 under a map that lists `0xbd`

- **WHEN** a program map lists `0xbd` as AC-3, a video PES without `pts` carries the sequence header,
  a DVD subtitle PES (substream `0x20`) has `pts` 5, AC-3 PES (substream `0x80`) follow with `pts` from 0
  to 0.56, then a video PES with `pts` 0.6
- **THEN** the subtitle `pts` neither opens nor closes the window, the video entry and
  `startTimeSeconds` are 0.6, and there is no entry under `0xbd`

#### Scenario: A duration that is not positive

- **WHEN** the first video PES carries `pts` 90000 s and is not an indexed picture, and the indexed
  pictures run from 0 to 10 s
- **THEN** after the full packet index is read `durationSeconds` is null

#### Scenario: The time stamps wrap

- **WHEN** in a file with a program map a video PES without `pts` that carries the sequence header is followed by audio PES whose `pts` run from 2^33 - 0.2 s x 90000
  across the wrap to 0.6 s, and no video `pts`
- **THEN** the scan stops at the first `pts` whose distance on the 33-bit clock from the first one is
  more than 0.7 s, not at the end of the file

### Requirement: The ffprobe reader states each stream's start

`FfprobeContainer.readMediaInfo` SHALL record each video and audio stream's `start_time` as stated by
the probe, source `probe-stream`, and state `startTimeSeconds` as the video stream's; `format.start_time`
remains the value when the probe states no video stream start. `durationSeconds` SHALL be the probe's
end of the file less `startTimeSeconds`: `format.start_time + format.duration - startTimeSeconds`
(`format.start_time` 0 when absent), as the other readers subtract their start.

#### Scenario: Audio starts before the picture

- **WHEN** the probe states `format.start_time` 0, the audio stream `start_time` 0 and the video stream
  `start_time` 0.12
- **THEN** `startTimeSeconds` is 0.12

#### Scenario: The duration counts from the picture's start

- **WHEN** the probe states `format.start_time` 0, `format.duration` 2.49, the audio stream
  `start_time` 0 and the video stream `start_time` 0.53
- **THEN** `startTimeSeconds` is 0.53 and `durationSeconds` is 2.49 - 0.53

### Requirement: The records are logged where they are read

`ContainerOrchestrator` SHALL log, once per file (`fileIndex`) it answers `media-info` for, however
many media-info objects the container builds for that file, when any entry of `trackStarts` is
greater than 0: `media request=<requestId> file <fileIndex> (<format>): timeline starts at <seconds, six
decimals>s from <source>; track starts <type> #<trackNumber> <seconds>s (<source>), ...`. The `<source>`
after `from` is `startTimeSource`, or `earlier-rule` when the start comes from the container's earlier
rule (no video entry).

#### Scenario: The Wild party shape

- **WHEN** `inspect(params, "media-info")` is answered twice for the Wild party shape
- **THEN** exactly one line contains `timeline starts at 0.066667s from first-sample` and
  `video #1 0.066667s (first-sample)` and `audio #2 0.000000s (first-sample)`

#### Scenario: A file where every track starts at 0

- **WHEN** `media-info` is answered for such a file
- **THEN** no such line is logged
