# request-body-room — delta spec

## REMOVED Requirements

### Requirement: The files a torrent lists are asked for before it is parsed

**Reason**: The parser's memory follows every value it builds, not the files alone.
**Migration**: "What a torrent states is asked for before it is parsed" takes its place; the answer is the same.

## ADDED Requirements

### Requirement: What a torrent states is asked for before it is parsed

When a `.torrent` is registered, the proxy SHALL count the values of its text (strings, keys, integers, lists and
dictionaries), without building them, and SHALL parse it only when their
measured need, with that of the names the parser copies into every file and of the keys that are numbers, fits in the free memory and in the room of the JavaScript heap, each less what is promised. The promise
SHALL end with the registration.

#### Scenario: Many files
- **WHEN** a torrent that lists 10786 files under a name of one letter, in a body of 713856 bytes, is registered with 465 MiB free, and again with
  466 MiB free
- **THEN** the first is answered `409` and is not registered, and the second is registered

#### Scenario: Values that are not files
- **WHEN** a torrent of one film states 100000 further values under another key, in a list, or a path has as many parts
- **THEN** they are counted, and it is judged by the same need as one whose files make up as many values

#### Scenario: A name that looks like values
- **WHEN** a file's name or the piece hashes hold the bytes of further values
- **THEN** they are not counted

#### Scenario: A long name and many files
- **WHEN** a torrent of 400 files whose name has 100000 letters is registered with 256 MiB free
- **THEN** it is refused, though its text is small

#### Scenario: A name that holds separators
- **WHEN** the name of a torrent, or a part of a path, holds `/` or `\`
- **THEN** each is counted as a value, for the name once for every file

#### Scenario: Keys that are numbers
- **WHEN** a torrent states 2000 dictionaries, each with two keys that are numbers, with 256 MiB free
- **THEN** it is refused

#### Scenario: A key that is no key
- **WHEN** a dictionary of the text has the key `__proto__`
- **THEN** the torrent is answered as one that cannot be parsed, and the parser is not given it

#### Scenario: More free memory than heap
- **WHEN** 1000000 values are stated with 64 GiB free and less than 594000000 bytes of heap left
- **THEN** the torrent is refused

### Requirement: A torrent that states little is always taken

A torrent whose body and what it states (values, copied names, keys that are numbers) together need no more than a body of
one data-channel message, and one that states no
more values than the torrent the need of a body was measured with (2355), no more copies of its name (3330 bytes) and no
key that is a number, SHALL be taken without a reading and without
a `[body]` line for its values.

#### Scenario: A film without a list of files
- **WHEN** a torrent that lists no files, in a body longer than one message, is registered while no memory is free or
  all of it is promised
- **THEN** it is registered, and no `[body]` line is written for its values

#### Scenario: A torrent of few files, or a magnet link
- **WHEN** a torrent of 300 files in a small body, or a magnet link, is registered with no memory free
- **THEN** it is registered

### Requirement: A torrent without room is answered as a body without room

A torrent refused for memory SHALL be answered `409` with `outcome: "no-capacity"`, `reason: "memory"` and
`figures: null`, and SHALL register nothing. The `[body]` line of its values, taken or refused, SHALL also name the
heap they need and the heap that is left. A text that cannot be counted SHALL be answered as one that cannot be
parsed.

#### Scenario: No room for its values
- **WHEN** a torrent is refused for its values
- **THEN** the page gets the `409` with the three fields, over a data channel and directly, and the source is not known

#### Scenario: A text that is cut
- **WHEN** a torrent's text ends before its last container does
- **THEN** it is answered as one that cannot be parsed, and no memory is asked for

## MODIFIED Requirements

### Requirement: An ordinary request does not depend on free memory

A body no longer than one data-channel message SHALL be taken whatever the free memory and the promises are.
What a torrent in it states is judged by its own requirement.

#### Scenario: A seek while memory is short
- **WHEN** a seek or a viewer report arrives while the free memory reads 0 or another body was promised all of it
- **THEN** it reaches the local server
