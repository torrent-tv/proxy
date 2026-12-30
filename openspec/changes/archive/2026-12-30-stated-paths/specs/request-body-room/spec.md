# Request body room

## MODIFIED Requirements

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
- **WHEN** a torrent of 5000 files whose name has 765 letters is registered with 220 MiB free
- **THEN** it is refused, and the same files under a name of four letters are registered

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
