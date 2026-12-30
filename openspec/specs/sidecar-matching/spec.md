# sidecar-matching Specification

## Purpose
How the audio, subtitle and image files of a torrent are matched to its videos, with work that grows with the file list and the answer.

## Requirements

### Requirement: Matching sidecar files grows with the torrent

Matching audio, subtitle and image files to one video SHALL take work that grows with the file list and the answer,
`n log n` where a sort is needed.

#### Scenario: Sixteen times the input
- **WHEN** a torrent's file list is given an input of its worst shape at size `n` and at size
  `16n`
- **THEN** the least time of several runs at `16n` is below 64 times the least
  time at `n`

#### Scenario: Many videos and sidecar files
- **WHEN** a torrent holds as many sidecar files as videos, each named after its
  video
- **THEN** each video that is asked about lists the files the pairing rules give it, in file-index order

#### Scenario: A media report that confirms a classification
- **WHEN** a video is reported to have a picture
- **THEN** nothing is matched again

### Requirement: What is kept of sidecar files follows the torrent's text

The memory the proxy keeps for the files of a torrent SHALL grow with its file list and the length of its names, and
SHALL NOT grow with its videos times its sidecar files, nor with files times the bracketed groups of a name. The files
beside a video SHALL be found when that video is asked about, and kept for the videos that viewers have chosen and the
last one asked about. No number of files, pairs or groups SHALL be a limit.

#### Scenario: Sidecar files that belong to every video
- **WHEN** each sidecar file of a torrent belongs to each of its videos, and one video is asked about
- **THEN** every sidecar file is listed for it, and the memory added is less than one object for each pair

#### Scenario: Names with many groups like a hash
- **WHEN** the names of a torrent hold many bracketed groups that look like a release hash, and one video is asked
  about
- **THEN** the memory added is less than one object for each group

#### Scenario: Viewers of several videos
- **WHEN** viewers have chosen several videos of one torrent, and each of them is asked about again and again
- **THEN** the names of the torrent are read once for each of these videos, until a report changes the list

#### Scenario: The same video asked about again
- **WHEN** a video is asked about, a report then changes which files are videos or excludes a video, and it is asked
  about again
- **THEN** the second answer is the one of the changed list

### Requirement: The file list names each video once

The answer of `GET /api/sources/:sourceKey/files` SHALL state for each video its file index and its episode, and for
each file what kind it is. It SHALL NOT repeat which files belong to a video; the playback plan of a video states
them.

#### Scenario: A video with files beside it
- **WHEN** the files of a torrent with soundtracks and subtitle files beside a video are asked for
- **THEN** the item of the video holds its file index and its episode only, and each file beside it is in the file
  list with its kind

### Requirement: The file list is in reading order

The files of a torrent and its videos SHALL be listed by relative path in the collation of the process's locale, with
runs of digits compared as numbers and only base letters told apart, keeping the torrent's order for paths this
collation holds equal. Listing them SHALL NOT make a collator for each comparison.

#### Scenario: Numbered names
- **WHEN** a torrent lists `ep10` before `ep2`
- **THEN** `ep2` is listed first

#### Scenario: Many files
- **WHEN** the files of a torrent with many files are asked for
- **THEN** their names are compared by one collator made before
