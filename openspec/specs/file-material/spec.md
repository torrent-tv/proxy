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
