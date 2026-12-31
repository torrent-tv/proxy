## ADDED Requirements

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
