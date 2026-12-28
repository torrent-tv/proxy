# stated-pieces Specification

## Purpose

When a torrent's stated lengths are accepted, what a request is answered when its torrent ends
before it is ready, and how long a block of the piece store is.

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
torrent ends with one before it is ready, and a later request SHALL add it again.

#### Scenario: Refused metadata
- **WHEN** a magnet's metadata is refused while a file list is waited for
- **THEN** the file list request is answered that the metadata could not be loaded,
  with the reason

#### Scenario: The same torrent added twice
- **WHEN** a second add of a torrent ends because the first is already there
- **THEN** the request is answered with the first

### Requirement: A store's block is no longer than its torrent

The piece store SHALL ask for blocks of the smaller of the piece length and the
torrent's length.

#### Scenario: One piece longer than the content
- **WHEN** a torrent's piece length is larger than its whole content
- **THEN** the store asks the memory budget for blocks of the content's length
