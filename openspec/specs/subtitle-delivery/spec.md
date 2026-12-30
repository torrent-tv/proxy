# subtitle-delivery Specification

## Purpose
The work of delivering subtitle cues, and of saying which files an arrived piece holds, grows with what is new and held, so that a track of
many cues or a torrent of many files does not take time that grows with the square of their number.

## Requirements

### Requirement: Delivering cues and arrived pieces grows with what is new and held

Merging the cues of both reads and finding what changed SHALL grow no faster than sorting the held cues, and
naming the files of an arrived piece SHALL NOT read every file of the torrent.

#### Scenario: Sixteen times the input
- **WHEN** either step is given an input of its worst shape at size `n` and at size
  `16n`
- **THEN** the least time of several runs at `16n` is below 64 times the least
  time at `n`

#### Scenario: Many cues change their end
- **WHEN** one read gives an end to every held cue
- **THEN** each record is written again under its number with the new end, and none is withdrawn

#### Scenario: A piece of a torrent of many files
- **WHEN** a piece is verified
- **THEN** the same files and byte ranges are named, in file-index order
