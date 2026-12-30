# Stated pieces

## ADDED Requirements

### Requirement: A path or name with a parent component is refused

A torrent SHALL be refused before it is parsed when a string under a key `path`,
`path.utf-8`, `name` or `name.utf-8`, or a string in the list under a key `path` or
`path.utf-8`, has `..` as a component. A separator is `/` or `\`, on every platform. A
component is what stands between two separators, or between a separator and an end of
the text, in the text as the parser decodes it. The reason SHALL name a path and SHALL
NOT quote its text.

#### Scenario: A `.torrent` file
- **WHEN** a `.torrent` file has such a path or name
- **THEN** it is answered as a file that cannot be read, it is not parsed, and no
  source is registered

#### Scenario: The description a magnet receives
- **WHEN** the description a magnet receives has such a path or name
- **THEN** the torrent ends with the reason, nothing is parsed or built from it, and a
  request that waits is answered with the reason

#### Scenario: A byte order mark at the start of a text
- **WHEN** a string starts with a byte order mark, which the parser drops, and what
  follows it has `..` as a component
- **THEN** the torrent is refused

#### Scenario: Dots that are no parent component
- **WHEN** a path or name holds `a..b`, `...`, `.`, `/` or `\` and no component `..`
- **THEN** the torrent is taken

### Requirement: A name is at most 765 bytes

A torrent SHALL be refused before it is parsed when a string under a key `name` or
`name.utf-8` is longer than 765 bytes, as the torrent states it. A string of a path has
no such bound. The reason SHALL name a name and SHALL NOT quote its text.

#### Scenario: A name too long
- **WHEN** a `.torrent` file or the description a magnet receives has a name of 766 bytes
- **THEN** it is refused as a path with a parent component is

#### Scenario: The longest name
- **WHEN** a name has 765 bytes, or a string of a path has more
- **THEN** the torrent is taken

### Requirement: A description that cannot be read ends the torrent

The description a magnet receives SHALL be read before it is parsed, and a description
that cannot be read SHALL end the torrent with the error of the reading.

#### Scenario: Bytes that cannot be read
- **WHEN** the bytes given as a description cannot be read
- **THEN** the torrent ends with that error, nothing is parsed or built from them, and a
  request that waits is answered with it
