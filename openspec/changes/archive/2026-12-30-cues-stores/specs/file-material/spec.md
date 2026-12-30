## ADDED Requirements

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
