# mp4-composition-offsets Specification

## Purpose
How the MP4 reader reads `ctts` composition offsets (torrent-tv/meta#504).

## Requirements

### Requirement: An MP4 composition offset is read signed in every version

The MP4 reader SHALL read every offset of a `ctts` box as a signed 32-bit integer, for version 0 and for
version 1, as ffmpeg's mov demuxer does. A `ctts` of a version above 1 SHALL be refused as today. One
function SHALL own this reading, and the packet index, the start of the timeline (`firstPresentedSeconds`
and the `trackStarts` entry it gives), the keyframe times and the QuickTime chapter times SHALL read
offsets only through it. The `pts` of a sample SHALL be the same for a version 0 and a version 1 `ctts`
holding the same bytes of offsets.

#### Scenario: A version 0 negative offset gives the packet its real presentation time

- **WHEN** a video track of timescale 12800 has `stts` `[[4,512]]` and a version 0 `ctts`
  `[[1,0],[1,1024],[2,-512]]` with no edit list
- **THEN** the packet index lists `pts` 0, 0.12, 0.04, 0.08 s, the same as for the same table with
  version 1

#### Scenario: The start of the timeline ignores no negative offset

- **WHEN** the same kind of track has a version 0 `ctts` whose negative offset gives the earliest presented
  sample
- **THEN** `startTimeSeconds` and the video `trackStarts` entry equal that sample's `pts` in the packet
  index

#### Scenario: Keyframe times and chapters follow the signed offset

- **WHEN** a version 0 `ctts` holds an offset of -1001 at timescale 24000 on a sync sample, or on the
  sample of a QuickTime chapter track
- **THEN** the keyframe time or the chapter time is the one a version 1 `ctts` gives

#### Scenario: ffmpeg accepts what the proxy writes

- **WHEN** a QuickTime file whose `ctts` is version 0 with negative offsets is read through the packet
  index and the Matroska writer, and ffmpeg runs the copy run's arguments
  (`services/encode/admitted-command.js`) on that input
- **THEN** ffmpeg exits 0, every segment of the file is in the segment list with its cut duration, and
  each packet's `pts` equals the `pts_time` ffprobe gives for the `.mov`

### Requirement: A version 0 `ctts` that holds a negative offset is logged

The proxy SHALL log, once per track of a file, at info level:
`mp4 "<file>": ctts version 0 holds negative composition offsets (smallest <n> ticks at <timescale>); read signed, as ffmpeg reads them`,
where `<file>` is the label of `container: mp4 for "<file>"`, `<n>` the smallest offset and `<timescale>`
the track's `mdhd` timescale. `<file>` SHALL be written escaped for a log line, as a JSON string without its
quotes, because a torrent's file name is untrusted. A track whose `tkhd` or `mdhd` ends before the field read
SHALL be skipped, not logged. The proxy SHALL NOT log it for a version 1 `ctts`, nor for a version 0 `ctts` with
no negative offset.

#### Scenario: The line appears once for a file read twice

- **WHEN** the media info and the packet index of a file with such a `ctts` are read
- **THEN** exactly one line of this text is logged for the track

### Requirement: Classic MP4 keyframes include the leading empty edit

For a supported classic MP4 edit list with a movie clock, each presented sync time SHALL
equal the corresponding packet presentation time exactly. The leading empty duration uses
movie ticks and the media start uses track ticks. Copy admission SHALL still require an
exact keyframe at each interior cut.

#### Scenario: An empty edit delays the first video segment

- **WHEN** a movie at 1000 ticks per second has a 33-tick empty edit, followed by a media
  edit starting at 2970 ticks on a 90000-tick-per-second video track, and its sync samples
  have composition times 2970 and 363330 track ticks
- **THEN** the keyframe table and packet index both give 0.033 and 4.037 seconds
- **AND** the proxy admits the first copy interval from 0.033 to 4.037 seconds
- **AND** a cut at 4.004 seconds is refused with `video-copy-cut-is-not-a-keyframe`

#### Scenario: Unequal shifts preserve sub-millisecond sync times

- **WHEN** a movie at 1000 ticks per second has two leading empty edits of 10 and 23 ticks,
  followed by a media edit starting at 1111 ticks on a 90000-tick-per-second video track,
  and its sync samples have composition times 48015 and 51018 track ticks
- **THEN** the keyframe table and packet index both give exactly 0.5541555555555556 and
  0.5875222222222223 seconds
- **AND** the movie-clock durations are accumulated and the media-clock subtraction takes
  place before conversion to seconds, without rounding to milliseconds.
