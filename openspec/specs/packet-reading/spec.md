# packet-reading Specification

## Purpose
How much work the container readers may take to read the packets a file states:
work in proportion to what they read, with the results unchanged.

## Requirements

### Requirement: The work of reading packets grows with the file

The MP4, MPEG-TS, MPEG-PS, ASF, AVI and ffprobe readers SHALL take work that
grows no faster than what they read, with the same packets and errors and no new
limit on what a file may state.

#### Scenario: Sixteen times the input
- **WHEN** a reader is given an input of its worst shape at size `n` and at size
  `16n`
- **THEN** the least time of several runs at `16n` is below 64 times the least
  time at `n`

#### Scenario: A very long list
- **WHEN** a configuration or an AVI header states more entries than a function
  call accepts as arguments
- **THEN** it is read

#### Scenario: Time stamps that do not advance
- **WHEN** every packet of a video falls inside the asked interval
- **THEN** reading stops at the same packet as before, and asking whether to stop
  builds no list of packets

#### Scenario: A covered interval with no packet in it
- **WHEN** the packets of a track go back in time around an asked interval and
  none has fallen inside it yet
- **THEN** reading stops at the same packet as before, also when a later packet
  falls inside the interval or lengthens the last picture into it

#### Scenario: No sound and no picture asked
- **WHEN** an asked interval names no sound and no picture track of the file
- **THEN** reading stops before any media packet

### Requirement: Copied video is bounded by exact sync records in decode order

A packet-index video copy interval SHALL select all records from the first
sync record whose source presentation time exactly equals the start through,
but excluding, the first sync record whose source presentation time exactly
equals the end. A proved source end SHALL allow the rest of the table under
the existing final-piece rules. Packets and their byte ranges SHALL come from
the same decode-order slice. Adjacent runs and their combined run SHALL
preserve the same packet order and identities, including distinct records
with equal presentation timestamps, through admitted copy and publication.

#### Scenario: Presentation times straddle a sync record

- **WHEN** a non-sync record with presentation time later than a requested
  cut precedes the exact sync record in decode order and another record
  with the same presentation time follows the sync
- **THEN** the preceding interval includes the first non-sync record
- **AND** the following interval begins with the exact sync and includes
  the later record with the same presentation time
- **AND** the concatenation of the intervals equals the combined interval
  without omissions or duplications, including when records span parts.

#### Scenario: A sync boundary's record may not have arrived yet

- **WHEN** existing records cannot establish that an exact sync boundary is
  absent and more index can still arrive
- **THEN** admission waits for index rather than refusing the cut
- **AND** when sufficient coverage proves the boundary is absent, a genuine
  non-sync cut is refused with video-copy-cut-is-not-a-keyframe.

#### Scenario: A copied video source ends

- **WHEN** a requested end corresponds to the established end of the source
- **THEN** copy may run to the final packet without an additional sync
- **AND** a prefix with an unproved source end cannot use this exception.

#### Scenario: Other selection modes

- **WHEN** selecting video transcode, audio or subtitles
- **THEN** their existing presentation-time selection semantics remain.

#### Scenario: An exact closing record contradicts a final-piece request

- **WHEN** a completed copy request is marked as ending with the source
  and its exact closing sync occurs at or before the opening sync in decode
  order
- **THEN** the request is terminal rather than using the remaining records.

#### Scenario: A progressive Matroska copy resolves its closing boundary

- **WHEN** a Matroska copy walk has only covered the half-open interval and
  has not established the exact closing sync or its absence
- **THEN** it continues reading until the closing sync is established with
  coverage, the reordered tail proves that sync absent, or the track ends
- **AND** if the last piece lacks the exact closing sync, it reads to the
  track end before using the source-end exception
- **AND** the same interval on a repeated call cannot keep returning
  needs-index with the same settled coverage.

#### Scenario: Coverage settles an absent opening sync or empty copy interval

- **WHEN** a progressive video copy read establishes coverage that proves
  the required opening sync absent, including an interval containing no
  presentation records or no possible decode-start sync
- **THEN** admission returns the applicable terminal diagnosis rather than
  repeatedly waiting on an unchanged prefix
- **AND** an incomplete read without that coverage may still wait.

#### Scenario: A copy read resumes across missing-byte interruptions

- **WHEN** the same active video copy cut resumes after multiple
  BytesUnavailable interruptions, with existing records kept and more
  appended
- **THEN** cumulative work to prove the exact closing sync grows in
  proportion to the records read, rather than rescanning the retained
  prefix on each retry
- **AND** a replaced or truncated table, changed active cut or evicted
  reading cannot reuse an obsolete proof
- **AND** lookup bookkeeping does not grow with the number of viewer cuts.
