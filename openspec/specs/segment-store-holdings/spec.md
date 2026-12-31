# segment-store-holdings Specification

## Purpose
How the segment store answers what an output holds, and what it checks before a piece
is served.

## Requirements

### Requirement: A watched directory's holdings are answered from the record

In a watched directory the segment store SHALL answer what an output holds (`provenNumbers`, `filesHeld`,
`sizesOf`, `revisionOf`, `largestPiece`, `inventory`, `stats`) without a file system call for any piece
nothing was reported about since it was last read. Removing a run's unfinished files MUST NOT make the
store read the directory again. An unwatched directory keeps its check against the disk.

#### Scenario: Nothing was reported (AC 5.15)
- **WHEN** a watched output holds pieces and a bulk question is asked
- **THEN** no file system call is made

#### Scenario: A run is cleared up (AC 5.15)
- **WHEN** a run's unfinished files are removed and a bulk question is asked
- **THEN** no file system call is made and the revision has not moved

#### Scenario: A proof goes away or comes back (AC 5.15)
- **WHEN** the watch names a piece or its proof, or a question about that one piece finds it changed
- **THEN** the bulk answers follow it

### Requirement: One asked piece is checked

`pathOf`, `isClosed`, `readSegmentBytes`, waiting and serving SHALL check the media and the proof of the asked
piece, so that no piece whose proof is absent or does not match is served before a notice arrives.

#### Scenario: A proof removed before its notice (AC 5.15)
- **WHEN** a required proof is removed and the piece is asked for before the watch has named it
- **THEN** the answer is that the piece is not available
