# matroska-reading Specification

## Purpose
How much work and call stack reading a Matroska file's tags, chapters, clusters and blocks takes, so that a file of many or deeply
nested elements is read whole and in time that grows no faster than the file, `n log n` where a sort is needed.

## Requirements

### Requirement: The work of reading a Matroska file grows with its size

Reading tags, chapters, clusters and blocks SHALL take work that grows no faster
than the file, `n log n` where a sort is needed. A size the file states SHALL count
only as far as the bytes of the element that holds the field.

#### Scenario: Sixteen times the input
- **WHEN** a Matroska reader is given an input of its worst shape at size `n` and at size
  `16n`
- **THEN** the least time of several runs at `16n` is below 64 times the least
  time at `n`

#### Scenario: Clusters arriving in pieces
- **WHEN** the clusters of a file, which do not overlap and whose fields lie inside
  their parents, are walked over several passes, with starts from the file, from
  Cues and from a search of the bytes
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

#### Scenario: Candidates over one another
- **WHEN** more than 64 positions that a search takes for a cluster and refuses have
  read over the same byte in one pass
- **THEN** a further position there waits for the next pass and is not refused, and a
  sound cluster among them is read

#### Scenario: Searched bytes
- **WHEN** a search finds clusters parted by bytes that are no element, or of unknown
  size
- **THEN** each byte is read a bounded number of times, however many clusters there are

### Requirement: A field lies inside its parent

A field SHALL be read only from bytes of the element that holds it. An integer that
states more than eight bytes, or bytes past its parent, SHALL NOT be read as a
number.

#### Scenario: A string past its parent
- **WHEN** a tag's name or value, or a chapter's title, states a size past the end of
  its parent
- **THEN** it ends where its parent ends

#### Scenario: An integer past its parent
- **WHEN** a time, position, duration or identifier states a size past the end of its
  parent, or more than eight bytes
- **THEN** it is taken for absent, and a cluster whose Timestamp it is gives no line

#### Scenario: A flag past its parent
- **WHEN** a flag states a size past the end of its parent, or more than eight bytes
- **THEN** it is taken for a value that is not 0, and `FlagDefault` for one that is not 1

#### Scenario: A stated size and the work
- **WHEN** a field of a few bytes states a size of hundreds of millions
- **THEN** reading it takes the time and the memory of the bytes it has

#### Scenario: An attachment's name past the attachment
- **WHEN** the name or the type of an attachment states a size past the attachment
- **THEN** it is not read

### Requirement: A block belongs to one cluster

A block inside several clusters that Cues name SHALL be given at most once, by the
latest of them that begins before it and ends after it.

#### Scenario: Clusters over one another
- **WHEN** Cues name clusters that begin inside one another's children
- **THEN** each block is given once, with the time of the latest cluster around it, and
  the walk of an earlier cluster ends where that one's children begin

### Requirement: A file forgotten while its plan is read

A call for a file's cues that is under way when the file is forgotten SHALL finish with
the plan it has read.

#### Scenario: Forgotten during the plan
- **WHEN** a file is forgotten while its subtitle plan is read
- **THEN** the call that read the plan answers the cues, the plan is read once, and the
  forgotten file is not walked again for later arrivals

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

### Requirement: A cluster is found whatever the order of arrival

A cluster that only a search of the bytes can find SHALL be found once its header and the bytes its check reads are
downloaded, whatever the sizes and the order in which the file's bytes arrive.

#### Scenario: An id cut by the beginning of a downloaded run
- **WHEN** the bytes from inside a cluster's id on arrive first and are searched, and the ones before them later
- **THEN** the cluster is found in the pass after the later arrival

#### Scenario: A short unsearched stretch
- **WHEN** 1, 2 or 3 bytes that were not searched lie before others that were not searched either
- **THEN** the search goes on behind them

#### Scenario: Pieces of any size in any order
- **WHEN** a file without Cues, with bytes between its clusters that are no element, arrives in pieces of one size in
  ascending, descending and shuffled order
- **THEN** every cluster is found, and each subtitle line is given once
