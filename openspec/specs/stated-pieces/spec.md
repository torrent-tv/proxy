# stated-pieces Specification

## Purpose

When a torrent's stated lengths are accepted, how a link and a `.torrent` file of one infohash are
added, what a request is answered when its torrent ends before it is ready, and how long a block of
the piece store is.

## Requirements

### Requirement: A torrent agrees with its own hashes

A torrent SHALL be built only when its piece length is a whole number from 1 to
2^32, the length of each file and their sum are whole numbers from 0 to 2^53 - 1,
and it holds exactly one 20-byte hash for each piece that its length and piece
length give. Otherwise it SHALL be refused before any list of pieces is made, and
the refusal SHALL name the stated numbers and the hashes held.

#### Scenario: A `.torrent` file that disagrees with itself
- **WHEN** a `.torrent` file states more or fewer pieces than it holds hashes for
- **THEN** its registration fails with the answer of a file that cannot be read,
  no source is registered, and the log names the stated and the held number

#### Scenario: Metadata of a magnet that disagrees with itself
- **WHEN** the metadata a magnet receives states more or fewer pieces than it
  holds hashes for
- **THEN** no file, store or piece is made from it, and the log names both numbers

#### Scenario: A torrent that agrees with itself
- **WHEN** a torrent has a short last piece, padding files, a file of zero bytes,
  one piece longer than its content, no content at all, or the fields of both
  versions of the format
- **THEN** it is accepted

### Requirement: An add that ends early is answered

A request that waits for a torrent SHALL be answered with the error when the
torrent ends with one before it is ready, and with an error when it is closed
without one. A later request SHALL add it again. An error of the client that ends
no torrent SHALL NOT end a request that waits.

#### Scenario: Refused metadata
- **WHEN** a magnet's metadata is refused while a file list is waited for
- **THEN** the file list request is answered that the metadata could not be loaded,
  with the reason

#### Scenario: The same torrent added twice
- **WHEN** a torrent is asked for while it is added or after it is ready
- **THEN** the request is answered with that torrent, and nothing is added

#### Scenario: The client's uTP server fails
- **WHEN** the client reports an error of its uTP server while a link waits
- **THEN** the link waits on, and is answered when its torrent is ready

### Requirement: A store's block is no longer than its torrent

The piece store SHALL ask for blocks of the smaller of the piece length and the
torrent's length.

#### Scenario: One piece longer than the content
- **WHEN** a torrent's piece length is larger than its whole content
- **THEN** the store asks the memory budget for blocks of the content's length

### Requirement: A torrent file answers who waits for a link

A `.torrent` file given while a link of the same infohash waits for its metadata
SHALL be added in place of the link's torrent, and every request that waits SHALL
be answered with the file's torrent. The link's torrent SHALL be closed, and nothing
the proxy keeps for it SHALL remain. A torrent that has its metadata SHALL NOT be
replaced.

#### Scenario: A link whose swarm does not answer
- **WHEN** requests wait for a link's metadata and a `.torrent` file of the same
  infohash is asked for
- **THEN** all of them are answered with the torrent of the file, the client holds
  one torrent, and the log says that the file took the link's place

#### Scenario: Two files at once
- **WHEN** two requests bring the `.torrent` file at the same time
- **THEN** it is added once and both get that torrent

#### Scenario: A link while a file is added
- **WHEN** a link is asked for while the `.torrent` file of the same infohash is added
- **THEN** it is answered with the file's torrent, and nothing is added

#### Scenario: Metadata that arrives before the file
- **WHEN** the link's torrent has received its metadata and is not ready yet
- **THEN** the file adds nothing, and all are answered with the link's torrent

#### Scenario: Metadata that arrives while the link is replaced
- **WHEN** the link's metadata is being read as the file takes its place
- **THEN** no file, store or piece is made from it

#### Scenario: The file's torrent fails
- **WHEN** the file's torrent ends before it is ready, or cannot be added
- **THEN** every request that waits, for the link or the file, is answered with the
  error, and a later request adds it again

### Requirement: A registered file is kept over a link

A link registered for a source that has a `.torrent` file SHALL NOT take the file's
place.

#### Scenario: A link after the file
- **WHEN** a file is registered and then a link of the same infohash
- **THEN** both get the same source key, and the source is still the file
