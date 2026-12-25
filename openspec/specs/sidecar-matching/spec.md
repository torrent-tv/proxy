# sidecar-matching Specification

## Purpose
How the audio, subtitle and image files of a torrent are matched to its videos, with work that grows with the file list and the answer.

## Requirements

### Requirement: Matching sidecar files grows with the torrent

Matching audio, subtitle and image files to videos SHALL take work that grows
with the file list and the answer, `n log n` where a sort is needed.

#### Scenario: Sixteen times the input
- **WHEN** a torrent's file list is given an input of its worst shape at size `n` and at size
  `16n`
- **THEN** the least time of several runs at `16n` is below 64 times the least
  time at `n`

#### Scenario: Many videos and sidecar files
- **WHEN** a torrent holds as many sidecar files as videos, each named after its
  video
- **THEN** every video lists the same files, in file-index order, as the pairing
  rules give one video at a time

#### Scenario: A media report that confirms a classification
- **WHEN** a video is reported to have a picture
- **THEN** nothing is matched again
