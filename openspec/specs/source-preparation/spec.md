# source-preparation Specification

## Purpose
Which reads of a torrent's videos and sidecar files are asked before any output exists, with work
in proportion to the number of those files.

## Requirements

### Requirement: Preparing a torrent's videos does not compare every file with every read

One pass of source preparation SHALL be linear in the videos and sidecar files.
A result SHALL NOT break off the reading of a torrent: a pass that is reading a
torrent goes to the end of it. A `refresh` or a `forget` breaks the reading off:
a pass that either has made out of date SHALL wait for no torrent's candidates,
and starts again from its first torrent. Whenever a
result waits as the pass comes to another torrent, the preparation SHALL start
again from its first torrent before it waits for that one's candidates; results
that wait together cause one such start. With no other torrent to come, the pass
ends and one more follows. A result that arrives while the pass
waits for a torrent's candidates SHALL end that wait, and the preparation starts
again from its first torrent.

#### Scenario: Sixteen times the input
- **WHEN** source preparation is given an input of its worst shape at size `n` and at size
  `16n`
- **THEN** the least time of several runs at `16n` is below 64 times the least
  time at `n`

#### Scenario: Results inside a pass
- **WHEN** every read of a torrent's videos answers while its pass runs
- **THEN** the same reads are asked in the same order, and each work is repriced
  once per pass, not once per result

#### Scenario: A result while another torrent's candidates are awaited
- **WHEN** a read of the first torrent answers while the pass waits for the
  candidates of another
- **THEN** the reads that waited for it are asked before those candidates come,
  they are asked for again, their files are read once they come, and no read is
  asked twice

#### Scenario: A result waits when the pass comes to another torrent
- **WHEN** a read of the first torrent answers while a later read of it is being
  made
- **THEN** the reads that waited for it are asked before the next torrent's
  candidates are waited for

#### Scenario: Results in every reading of the first torrent
- **WHEN** a result arrives each time the first torrent is read, until it has no
  more reads to answer
- **THEN** the next torrent is then reached, its files are read once its
  candidates come, and no read is asked twice

#### Scenario: A result in the reading that a result caused
- **WHEN** a read answers while the first torrent is read again because of an
  earlier result
- **THEN** the reads that waited for it are asked before the next torrent's
  candidates are waited for

#### Scenario: A refresh or a forget while a torrent is read
- **WHEN** `refresh` or `forget` is called while the first torrent is read, and
  the next torrent's candidates never come
- **THEN** the reads of the first torrent that are still wanted, what an earlier
  answer allows among them, are asked

#### Scenario: A result after the pass
- **WHEN** a read answers after its pass has ended
- **THEN** one pass runs and the reads that waited for it are asked
