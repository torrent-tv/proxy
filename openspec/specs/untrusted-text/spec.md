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

### Requirement: A soundtrack's name stays on its line

The master playlist SHALL hold a soundtrack's name and language without a character that ends a line for a player: the control characters
U+0000 to U+001F and U+007F, and U+2028 and U+2029, are written as spaces.

#### Scenario: A line separator in a name
- **WHEN** a film names a soundtrack with U+2028 or U+2029 in it
- **THEN** the master playlist has a space there, and the soundtrack's line keeps its address

### Requirement: A soundtrack's name is text and nothing else in a playlist

The master playlist SHALL hold a soundtrack's name and language without a character RFC 8216 forbids, without a reference
to a variable and without the beginning of a tag: the control characters U+0080 to U+009F are written as spaces, `{$` is written as `{ $`, and
`#EXT`, in either case, as `# EXT` with its letters unchanged.

#### Scenario: A name that looks like a variable
- **WHEN** a film names a soundtrack `Mix {$x}`
- **THEN** the master playlist names it `Mix { $x}`, and a player finds no variable in it

#### Scenario: A name that looks like a tag
- **WHEN** a film names a soundtrack `Mix #EXT-X-START:TIME-OFFSET=5`
- **THEN** the master playlist names it `Mix # EXT-X-START:TIME-OFFSET=5`, and a player finds no tag in it

#### Scenario: A brace or a dollar alone
- **WHEN** a film names a soundtrack `{5.1} $ mix`
- **THEN** the name is written as it is
