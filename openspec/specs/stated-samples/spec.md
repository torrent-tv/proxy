# stated-samples Specification

## Purpose

How an MP4's stated samples are read: by the runs that state them, each number checked
against the bytes held, and a track whose text is stated many times over refused alone.

## Requirements

### Requirement: Reading an MP4's samples follows the bytes that state them

Reading the packets, keyframe times and text subtitles of an MP4 SHALL take work
and memory that grow with the table entries held and the samples whose bytes are
held, and SHALL NOT grow with a stated count alone.

#### Scenario: One run of many samples
- **WHEN** the time, composition or size table states 10 000 000 samples in one
  entry
- **THEN** the packet index asks for the memory of one entry, and the keyframe
  times are those of the sync samples

#### Scenario: A fragment run without per-sample fields
- **WHEN** a track run states 10 000 000 samples that all take the defaults
- **THEN** the packet index asks for the memory of one entry

#### Scenario: A walk over text that is not held
- **WHEN** a text track states many samples of one size and none is held
- **THEN** no sample is asked for, and the walk takes the steps of a track that
  states few

#### Scenario: Keyframe times of a long fragment run
- **WHEN** a fragment run states 10 000 000 keyframes
- **THEN** the memory of their times is asked for before one is built, other work
  runs while they are built, and a source forgotten meanwhile leaves none held

#### Scenario: What is left of a cue read
- **WHEN** an interval states many text samples and some were read
- **THEN** the work left is the samples not read, and finding it takes the steps of
  the interval's table entries and the samples read

#### Scenario: Packets of an interval that is planned
- **WHEN** the byte ranges of an interval are asked for
- **THEN** no packet of it is built

### Requirement: Stated sample counts agree with each other and with the file

An MP4 whose sample tables disagree on the number of samples, state more entries
than they hold, or name bytes outside the file SHALL be answered as a damaged
file, and the log line SHALL state both numbers.

#### Scenario: Counts that disagree
- **WHEN** the time table states 900 samples and the size table 1000
- **THEN** the read ends as `media-read-failed` and its line states 900 and 1000

#### Scenario: A fragment count that its fields do not carry
- **WHEN** a track run states more samples than its per-sample fields hold
- **THEN** it is refused before a sample is kept, with both numbers

### Requirement: Text samples may share their text up to twice

The samples of a text track SHALL together be at most twice the bytes they cover,
and each SHALL then give its cue at its own time. A track beyond that SHALL be
refused by itself: it stays in the list of subtitles, gives no cues, and one log
line states the bytes of its samples and the bytes they cover.

#### Scenario: Samples that share a text
- **WHEN** several samples of a text track point at one stored text, whole or in
  part, and the track's samples are together twice the bytes they cover
- **THEN** each sample gives a cue at its own time, from the read of an interval and
  from the walk

#### Scenario: Text samples beyond twice their bytes
- **WHEN** the samples of a text track are together more than twice the bytes they
  cover, by one sample or because each begins one byte after the last
- **THEN** the track is listed and gives no cues, none of its text is read, its log
  line states both numbers, and the film and its other tracks are answered

#### Scenario: Accepted layouts
- **WHEN** tracks are interleaved, two tracks share samples, empty samples share
  a place, or an edit list shifts a track
- **THEN** nothing is refused

### Requirement: The samples of a track state no more bytes than the file

The samples of a picture or sound track SHALL together state at most the bytes of the
file, whether one size is stated for all, each states its own, or they are stated by
fragments. A file beyond that SHALL be answered as a damaged file, and the log line SHALL
state both numbers. Samples that share bytes within that bound SHALL be read.

#### Scenario: Samples with their own sizes
- **WHEN** 40 000 samples of 1 000 000 bytes each name one place in a file of 68 108 864
  bytes
- **THEN** the read ends as `media-read-failed`, its line states 40 000 000 000 and
  68 108 864, and no index memory stays admitted

#### Scenario: Samples of several fragments
- **WHEN** each run of a fragmented track lies in the file and all of them together state
  one byte more than it holds
- **THEN** the file is refused with both numbers

#### Scenario: Chunks named again
- **WHEN** a picture or a sound names some of its chunks twice and states at most the bytes
  of the file
- **THEN** every sample is given at its own time

### Requirement: An interval states no more packets than bytes

An interval of sound or picture that states more packets than the bytes they lie in
SHALL be refused with both numbers. Every other interval of a track that is read SHALL be
given.

#### Scenario: Repeated sound or picture chunks
- **WHEN** a sound or picture track names a chunk twice and an interval holds no
  more packets than bytes
- **THEN** its packets are given

#### Scenario: More packets than bytes
- **WHEN** an interval of sound states 1 000 000 000 packets in 1 000 000 bytes
- **THEN** it is answered `packets-exceed-their-bytes` with both numbers and no
  packet is built

### Requirement: Valid MP4 files are read as before

For a file whose tables agree, the packets with their times, order, keyframes,
padding and addresses, the bounds, the keyframe times and the cues SHALL be equal
to those of a reading sample by sample.

#### Scenario: Generated files
- **WHEN** files with composition offsets, edit lists, sync samples, several
  chunks, one or many sizes, and fragments with and without per-sample fields are
  read
- **THEN** every interval's input and every cue equals the one computed sample by
  sample

### Requirement: A size table cut short is refused by the track table

Where the `moov` ends before the header of a track's `stsz`, or before a size that the table states, the read of the tracks SHALL end in the reader's own statement, which names the stated count and the count held where the header is there, and `media-read-failed` SHALL carry that statement and no `isUnexpected`. A table whose stated sizes are all there, and a table of one size whose header is there, SHALL give the track its rate as before.

#### Scenario: A size is missing (AC 6)
- **WHEN** a `stsz` states 1000 sizes and the `moov` ends one byte before the last of them
- **THEN** the read of the tracks is refused and states 1000 and 999

#### Scenario: The header is cut (AC 6)
- **WHEN** the `moov` ends inside the 12 bytes of the table's header
- **THEN** the read of the tracks is refused with the reader's statement

#### Scenario: Exactly enough bytes (AC 6)
- **WHEN** the `moov` ends after the last stated size
- **THEN** the track has its rate

### Requirement: A cut moov ends a reading in a result or a statement

Whatever byte the `moov` of a movie ends at, and whatever order its boxes are in, every reading of the file (track table, media info, packet index, keyframes, subtitle plan, work tags, cover, chapters) SHALL end in a result or in the reader's own statement, and never in another error.

#### Scenario: A cut at any byte (AC 6)
- **WHEN** a movie of a picture, a soundtrack, an MP3 soundtrack or a text track, whole or fragmented, ends at any byte of its `moov`
- **THEN** each reading ends in a result or a statement
