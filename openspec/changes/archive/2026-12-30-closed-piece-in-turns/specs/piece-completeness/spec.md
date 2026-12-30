# Piece completeness

## ADDED Requirements

### Requirement: A closed piece is read in turns

The samples and boxes of a closed file SHALL be walked over its bytes, and no object SHALL be kept for any of them. In each
walk the thread SHALL be offered back at least after each 4096 boxes and after each 4096 samples, the two counted apart, by
the turns of `utils/take-turns.js`. A piece with fewer than 4096 samples and fewer than 4096 boxes SHALL be published in the
turn in which it was before.

#### Scenario: Many pictures in one piece
- **WHEN** a closed copied piece of 400 000 pictures needs a proof
- **THEN** other work runs while it is read and proved, and the piece is published with the record it had before

#### Scenario: A fragment for each picture
- **WHEN** a closed piece holds 100 000 fragments of one picture each
- **THEN** other work runs while it is read, and no object is kept for any of them

#### Scenario: An ordinary piece
- **WHEN** the encoder names the file after a piece of 96 pictures
- **THEN** the piece is published before the turn of that name ends

### Requirement: Every step up to the publication is read in turns

The turns SHALL be offered in every step from the encoder's name for the file to the piece's publication: the rewriting of a
piece with sound or without leading pictures, its media ranges, its proof, the ranges of the pieces beside it, and the leading
pictures kept from a file that is not published.

#### Scenario: Many pictures and sound in one piece
- **WHEN** a piece of 400 000 pictures carries its sound
- **THEN** it is written with the sound cut at the published grid, and is published

### Requirement: What a run is told is answered in the order it came

While a closed piece is read, the names of files closed after it, our stop and the end of the process SHALL wait for its
publication or refusal, and SHALL then be answered one after another. The signal of a stop SHALL be sent at once, and the run
SHALL count as stopping from then. The time of a closed piece SHALL be when its name came, and the time of a run's end when
its process ended.

#### Scenario: The next files close meanwhile
- **WHEN** files 2, 3 and 4 are named while piece 1 is read
- **THEN** piece 1 is published first, then 2, then 3, each against the file named after it

#### Scenario: A stop meanwhile
- **WHEN** a run is stopped while piece 1 is read, file 2 was named before the stop, and file 3 is flushed after it
- **THEN** the process is signalled at once, pieces 1 and 2 are published, file 3 is not, and the run ends as stopped after them

#### Scenario: The process ends meanwhile
- **WHEN** the process ends while its last piece is read
- **THEN** the run counts as alive and cannot be suspended until that piece is published, and then ends as complete

#### Scenario: Refused after a stop
- **WHEN** a piece read since before a stop proves not to be whole after it
- **THEN** the piece is not published and the run ends as stopped, not as failed

### Requirement: The verdict and the publication are one turn

What another run or a request can change while a piece is read SHALL be asked after the last place where the thread is
handed back: which pieces stand beside it, and their ranges. Between that and the served name nothing else SHALL run.

#### Scenario: A neighbour is published meanwhile
- **WHEN** another run publishes piece 2 while piece 1 is read
- **THEN** piece 1 is judged against that piece 2 before it is published

### Requirement: The samples of a proved piece are read once

The store SHALL take the ranges of a proved piece from its publication where the record names its address, its number, its run
and those ranges, and the digest of the record is that of the bytes stored. It SHALL read the samples itself where it holds no
such ranges, as for a piece left by an earlier process.

#### Scenario: A publication
- **WHEN** a proved piece is published
- **THEN** its samples are not read by the store, and its ranges are those the encoding judged

#### Scenario: Other bytes under the same record
- **WHEN** the bytes to be published differ from those the record was made of
- **THEN** the publication is refused, and the piece served before under that name stays

#### Scenario: After a restart
- **WHEN** a store is started over a directory with a proved piece
- **THEN** the piece is available after its samples were read and agree with its record
