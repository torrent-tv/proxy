# file-material Specification

## Purpose

What the proxy has read of a file and shows to every viewer of it, its chapters first, is kept in stores that each connection of those viewers reads.

## Requirements

### Requirement: A file's chapters are one store for all its viewers

The proxy SHALL write the result of reading a file's chapters into one `material.sync` store of that file: `state`, and one record `chapters/<n>` for each section, `n` its place in the list. A section SHALL have
one title. A record that a later result does not have SHALL become `{ "withdrawn": true }`. A result equal to the store SHALL write nothing. The store SHALL be dropped when the source is forgotten. No generation, revision or message of another form SHALL exist for chapters.

#### Scenario: The chapters change while the page is away (AC 4.1)
- **GIVEN** a viewer whose connection has closed after `state` was `pending`
- **WHEN** the chapters are read and the viewer's connection is made again
- **THEN** the page's replica has `available` and every section

#### Scenario: A restarted proxy whose clock is behind (AC 4.1)
- **WHEN** a new process whose clock is 10 minutes behind reads the same file
- **THEN** its store has another id, and the replica of it has nothing of the one before

#### Scenario: A shorter list (AC 4.1)
- **GIVEN** a store with 5 sections
- **WHEN** a result has 3
- **THEN** records 3 and 4 are withdrawn

#### Scenario: Two viewers of one file (AC 4.1)
- **WHEN** both play it
- **THEN** its chapters are read once and both pages have them

### Requirement: Chapters are read once a viewer plays the file

The proxy SHALL begin to read a file's chapters at the first acted-on report of a present viewer of that file that says `playing`, and SHALL go on when bytes of the file arrive. A reading that is not complete
SHALL be given up, and its demand withdrawn, when no present viewer has the file selected or visible. A reading that threw SHALL be begun again by new bytes of the file, and by the first such report after a viewer selects the file; it SHALL NOT be begun by a report alone or by a question of a page.

#### Scenario: The file is being opened (AC 4.1)
- **WHEN** a seek is adopted and no report says `playing` yet
- **THEN** no chapter is read

#### Scenario: The last viewer leaves before the bytes are here (AC 4.1)
- **WHEN** the reading waits for bytes and the last viewer of the file leaves
- **THEN** the demand is withdrawn, and a later report that says `playing` begins again

#### Scenario: A reading that failed (AC 4.1)
- **GIVEN** a file with all its bytes here whose reading threw
- **WHEN** a viewer selects the file again and plays it
- **THEN** the chapters are read once more

### Requirement: The page is told which stores its file has

`material` of a viewer's `viewing.sync` store SHALL name the stores of the file their last adopted seek is in. It SHALL be written before `seekAnswer` when a seek is adopted in another file, and again when the file gains or loses a store. Every
connection of the viewer SHALL be attached to a store before `material` names it, and detached when the viewer is in another file.

#### Scenario: A store is made while the viewer watches (AC 4.1)
- **WHEN** the first result comes after the seek was answered
- **THEN** each connection of each viewer of the file is attached to the store, and then `material` names it

#### Scenario: The source is forgotten and read again (AC 4.1)
- **GIVEN** a present viewer whose `material` names a chapters store
- **WHEN** the source is forgotten, and its chapters are read again
- **THEN** `material` is `{ "tracks": {} }` in between, and then names a store with another id

#### Scenario: Another file (AC 4.1)
- **WHEN** a seek is adopted in another file
- **THEN** the connections get nothing more of the first file's stores, and `material` names those of the second

#### Scenario: A question to a store that is gone (AC 4.1)
- **WHEN** an event `material.sync` names a store that is unknown or not attached to that connection
- **THEN** it is ignored: nothing is answered and nobody's facts change

### Requirement: The lines of a text track are one store for all viewers of the file

The proxy SHALL keep one `material.sync` store for each embedded text track it has read lines of: one record `cues/<n>` for each line, and `track` with the clusters read, `cut` and the language its text reads as. A line found by the walk and by the
packet read SHALL be one record. A line SHALL keep its `n` for the life of the store; one taken back SHALL become `{ "withdrawn": true }`. No cursor and no message of another form SHALL exist for lines.

#### Scenario: A line changes while the page is away (AC 4.1)
- **GIVEN** a viewer with subtitles on whose connection has closed
- **WHEN** a line is found, another gets its end, a third is taken back, and the connection is made again
- **THEN** the page's replica equals the store

#### Scenario: Both reads find one line (AC 4.1)
- **WHEN** the packet read of a seek and the walk each find it, one of them without an end
- **THEN** there is one record, with the stated end

#### Scenario: A restarted proxy whose clock is behind (AC 4.1)
- **WHEN** a new process whose clock is 10 minutes behind reads the same track
- **THEN** its store has another id and each of its lines once

### Requirement: Both reads of a track give a line one time

The walk and the packet read SHALL take a line's times from one statement of them for each container: in MP4 with the track's edit list and composition offsets, in Matroska with `TrackTimestampScale` and `CodecDelay`. A track whose edit list or composition table the packet index refuses SHALL be walked at the times of its media, without either. A Matroska `TrackTimestampScale` that is not a finite number above 0 SHALL be taken as 1, the format's default, with one log line for the track that names `TrackTimestampScale` and the track. A line that begins before 0 and
ends after it SHALL be shown from 0; one that begins before 0 and ends at or before it SHALL be left out.

#### Scenario: An MP4 text track with an edit list (AC 4.1)
- **WHEN** both reads find the lines of a track whose edit list shifts it
- **THEN** each line is in the store once, at the time the film shows it

#### Scenario: A Matroska track with a `TrackTimestampScale` of 0 (AC 4.1)
- **WHEN** both reads find the lines of a subtitle track that states it
- **THEN** each line is in the store once, at the times of a scale of 1, and one line of the log names the track

#### Scenario: A line that begins before the film (AC 4.1)
- **WHEN** a line begins at -0.04 seconds and ends at 1
- **THEN** one record holds it from 0 to 1

### Requirement: A track above a bound shows what was found first

A store SHALL hold at most 10 000 lines (chosen; `[sync] first store= rows=` measures it), a line at most 8 192 bytes of text, and the first answer at most 4 194 304 bytes. What is above SHALL be left out, `track.cut` SHALL be true for the life of the store, and one line
`[material] cut file= track= records= bytes=` SHALL be written.

#### Scenario: One line too many (AC 4.1)
- **WHEN** a track has 10 001 lines
- **THEN** the 10 000 found first are in the store, `cut` is true, and the viewer's next seek is adopted

#### Scenario: A line that is too long (AC 4.1)
- **WHEN** one line has 8 193 bytes
- **THEN** all others are in the store and `cut` is true

#### Scenario: A line refused for what it holds (AC 4.1)
- **WHEN** the contract refuses a line for another reason than its size
- **THEN** it alone is left out, with one line in the log, and `cut` is not set by it

### Requirement: A file is walked while a viewer has it selected

The proxy SHALL walk all text tracks of a file while a present viewer has that file selected, whatever subtitle is chosen: when the file becomes the selected one, when pieces of it arrive, when its torrent becomes known, and when a pass left clusters.
It SHALL walk no other file.

#### Scenario: A restarted proxy with the film on disk (AC 4.1)
- **GIVEN** the seek was adopted before the torrent was known
- **WHEN** the torrent becomes known and no piece arrives any more
- **THEN** the file is walked and its lines are written

#### Scenario: Subtitles are off (AC 4.1)
- **GIVEN** a viewer of a file with a track of no stated language, who has chosen no subtitle
- **WHEN** pieces arrive
- **THEN** the file is walked, and the track's store gets its lines and `detectedLanguage`

#### Scenario: Nobody has the file selected (AC 4.1)
- **WHEN** the last viewer of the file opens another one, and pieces of the first arrive
- **THEN** the first is not walked

### Requirement: A pass that outlives its source writes nothing

What a walk or a packet read hands over SHALL be dropped, with one log line, when its source was forgotten since the pass began, also when the source has been added again.

#### Scenario: The source is forgotten during a pass (AC 4.1)
- **WHEN** a source is forgotten while a walk of its file is running
- **THEN** the walk's lines make no store, and `material` names none
