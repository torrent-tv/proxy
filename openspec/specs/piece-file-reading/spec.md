# piece-file-reading Specification

## Purpose
A made piece is read from the disk with as few waits for the main thread as possible.

## Requirements

### Requirement: A piece is read with one request for its length

When the proxy reads a made piece of an output whole, it SHALL ask the disk for the piece's whole length in one request,
and ask again only when the answer was shorter. It SHALL close the file on every way out.

#### Scenario: A large piece
- **WHEN** a piece of 14 720 457 bytes is read
- **THEN** one read request is made for it and the bytes are those of the file

#### Scenario: A short answer
- **WHEN** a read request gives fewer bytes than asked
- **THEN** the rest is asked for from the position reached, and the piece is whole

#### Scenario: The file became shorter
- **WHEN** a read gives no bytes before the length is reached
- **THEN** the bytes read so far are returned

#### Scenario: A failure
- **WHEN** the file is missing or a read fails
- **THEN** the error keeps its code and no file stays open
