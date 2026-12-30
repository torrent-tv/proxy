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

### Requirement: Adding a torrent checks only the pieces that are held

When a torrent is added, the proxy SHALL read and hash the pieces its store holds, in
memory, on disk or in files held whole, and no others. A held piece SHALL be trusted only
after its hash agreed. The work for the pieces that are not held SHALL NOT grow with the
product of pieces and files, and SHALL NOT take a buffer for any of them. A source whose
every file is held whole is added with `skipVerify` and is not checked.

#### Scenario: Nothing is held
- **WHEN** a torrent is added of which the store holds no piece
- **THEN** no piece is read, and the torrent becomes ready with no piece verified

#### Scenario: Some pieces are held
- **WHEN** a torrent is added of which some pieces are on disk
- **THEN** each of them is read and hashed, those whose hash agrees are verified, and
  every other piece is downloaded when it is wanted

#### Scenario: Wrong bytes are held
- **WHEN** a held piece has bytes whose hash disagrees
- **THEN** it is not verified

#### Scenario: Sixteen times the pieces and the files
- **WHEN** pieces are looked for in files held whole, for a torrent with pieces and files both
  16 times as many
- **THEN** the entries of the file list that are read grow less than 64 times

### Requirement: The log says what an add checked

When a torrent is ready, its `added:` log line SHALL state its pieces, how many were held,
how many of those were good, the milliseconds of the check and the milliseconds of the add.

#### Scenario: Nothing was held
- **WHEN** a torrent of which nothing is held is ready
- **THEN** its line says `held=0 good=0` and both times

#### Scenario: The check was skipped
- **WHEN** a torrent whose every file is held whole is ready
- **THEN** its line says `held=n/a good=n/a checkMs=n/a`
