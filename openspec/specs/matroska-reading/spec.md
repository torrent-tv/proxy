# matroska-reading Specification

## Purpose
How much work and call stack reading a Matroska file's tags, chapters, clusters and blocks takes, so that a file of many or deeply
nested elements is read whole and in time that grows no faster than the file, `n log n` where a sort is needed.

## Requirements

### Requirement: The work of reading a Matroska file grows with its size

Reading tags, chapters, clusters and blocks SHALL take work that grows no faster
than the file, `n log n` where a sort is needed, with no new limit on what the
file may state.

#### Scenario: Sixteen times the input
- **WHEN** a Matroska reader is given an input of its worst shape at size `n` and at size
  `16n`
- **THEN** the least time of several runs at `16n` is below 64 times the least
  time at `n`

#### Scenario: Clusters arriving in pieces
- **WHEN** the clusters of a file are walked over several passes, with starts
  from the file, from Cues and from a search of the bytes
- **THEN** each pass finds the same blocks and withdraws the same clusters in the
  same order as before this change

#### Scenario: Many subtitle tracks
- **WHEN** a piece arrives for a file of many text tracks
- **THEN** its clusters are walked once

#### Scenario: Many held runs
- **WHEN** the downloaded bytes lie in as many separate runs as the file has clusters
  or subtitle samples
- **THEN** asking whether bytes are held does not read every run, and the answer
  is the same as before this change

### Requirement: Nesting and length of a file's lists do not throw

Tags and chapters that fit their element SHALL be read at any depth, in the same
order as before, and a list of any length SHALL NOT make the reader throw for
its length.

#### Scenario: Deeply nested tags and chapters
- **WHEN** `SimpleTag` or `ChapterAtom` elements are nested thousands of levels
  deep
- **THEN** their names, values and titles are returned in the file's order

#### Scenario: A very long list
- **WHEN** one `Tag` or one `CuePoint` holds more entries than a function call
  accepts as arguments
- **THEN** all of them are read
