# Request body room

## MODIFIED Requirements

### Requirement: What a torrent states is asked for before it is parsed

When a `.torrent` is registered, the proxy SHALL count the values of its text (strings, keys, integers, lists and
dictionaries), without building them, and SHALL parse it only when their
measured need, with that of the names the parser copies into every file, fits in the free memory and in the room of the
JavaScript heap, each less what is promised. A key that is a number SHALL count as any other key. The promise SHALL end
with the registration.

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
- **WHEN** a torrent states 2000 dictionaries, each with two keys that are numbers, with 64 MiB free
- **THEN** it is registered, as one whose keys are words

#### Scenario: A key that is no key
- **WHEN** a dictionary of the text has the key `__proto__`
- **THEN** the torrent is answered as one that cannot be parsed, and the parser is not given it

#### Scenario: More free memory than heap
- **WHEN** 1000000 values are stated with 64 GiB free and less than 594000000 bytes of heap left
- **THEN** the torrent is refused

### Requirement: A torrent that states little is always taken

A torrent whose body and what it states (values, copied names) together need no more than a body of
one data-channel message, and one that states no
more values than the torrent the need of a body was measured with (2355) and no more copies of its name (3330 bytes),
SHALL be taken without a reading and without
a `[body]` line for its values.

#### Scenario: A film without a list of files
- **WHEN** a torrent that lists no files, in a body longer than one message, is registered while no memory is free or
  all of it is promised
- **THEN** it is registered, and no `[body]` line is written for its values

#### Scenario: A torrent of few files, or a magnet link
- **WHEN** a torrent of 300 files in a small body, or a magnet link, is registered with no memory free
- **THEN** it is registered

### Requirement: The proxy states the largest torrent it takes now

`metrics` of `proxy-state` SHALL hold `takesBodyBytes`, the longest request body, and `takesValues`, the
most values of a torrent's text, that the proxy would take at the moment the state is described, each asked for alone:
the values without the need of the text's own length and of names. Both
SHALL be read from the measured points, the free memory, the heap and the promises that decide whether a body or the
values of a torrent are taken, and neither SHALL be below what a body of 262144 bytes, which is always taken, has room for. Stating them SHALL promise nothing and write no
`[body]` line.

#### Scenario: The stated numbers are the edge of the decision
- **WHEN** the proxy states its numbers and then, with the same free memory and promises, is asked to take a body of
  `takesBodyBytes`, one a byte longer, a torrent of `takesValues` values whose
  length and names add nothing to its need, and one of a value more
- **THEN** the first and the third are taken, the second and the fourth are refused

#### Scenario: A body in progress
- **WHEN** a body in progress was promised memory
- **THEN** both numbers are those of a proxy whose free memory is less by what was promised

#### Scenario: No memory is free
- **WHEN** the free memory reads 0
- **THEN** `takesBodyBytes` is 262144, the body that is always taken, and `takesValues` is 8144, the values that
  have the need of that body; a torrent of as many values is refused when its own length adds to the need

#### Scenario: Free memory changes with no other event
- **WHEN** only the free memory of the machine changes
- **THEN** the state sent at the next reading of the load, at most 5 s later, holds the new numbers
