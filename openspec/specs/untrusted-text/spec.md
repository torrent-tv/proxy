# untrusted-text Specification

## Purpose
How the proxy reads text that strangers state, with work proportional to its length.

## Requirements

### Requirement: Untrusted text is read in linear time

Every operation of the proxy on text that a torrent, a media file, a subtitle
file, a request or a tracker states SHALL take time in proportion to the length
of that text at worst.

#### Scenario: A subtitle cue of opening braces
- **WHEN** an ASS cue holds a long run of `{` with no `}`
- **THEN** the cue is read in linear time and its text is kept

#### Scenario: A file name of opening brackets
- **WHEN** a torrent names a file with a long run of `[` with no `]`
- **THEN** the torrent's contents are read in linear time

#### Scenario: A video packet of repeated DivX marks
- **WHEN** an AVI video packet repeats `DivX` with no packed-stream mark
- **THEN** the packet is read in linear time and is not taken as packed

#### Scenario: A video packet of NUL bytes
- **WHEN** an AVI video packet is a long run of NUL bytes
- **THEN** reading it keeps no list that grows with their number

### Requirement: Other work goes on while untrusted text is read

Reading the work tags of a file SHALL NOT hold the main thread longer than in
proportion to the bytes read.

#### Scenario: A chapter title of spaces
- **WHEN** a Matroska file states a chapter title of many spaces and a letter
- **THEN** its work tags are answered and a timer set before the reading fires on time

### Requirement: The query of a tracker address is not logged

The proxy SHALL log a tracker address without its query, whatever characters
the query holds.

#### Scenario: A line break in the query
- **WHEN** an announce address holds a line break after `?`
- **THEN** nothing after the `?` is logged
