# peer-messages Specification

## Purpose

How long a message of a peer may be, how its bytes are held until it is whole, and what a connection keeps of an extended handshake.

## Requirements

### Requirement: A message longer than any this proxy can be sent is refused

The length a peer states for a message SHALL be read as an unsigned number of 32 bits and checked
before a byte of the message is kept. A length above 1 048 576 bytes SHALL close the connection.
Nothing that comes after it on that connection SHALL be read or kept. A web seed, whose messages
this process makes itself, is not checked.

#### Scenario: The longest message
- **WHEN** a message of any kind states 1 048 576 bytes
- **THEN** it is read as before

#### Scenario: A longer message
- **WHEN** a message of any kind states 1 048 577 bytes or more
- **THEN** the connection is closed before the message arrives, and no message after it is read

#### Scenario: An incoming connection whose torrent is not found yet
- **WHEN** such a length comes in one part with the handshake
- **THEN** the connection is closed all the same

#### Scenario: A web seed
- **WHEN** a web seed answers with the rest of a piece of 3 MiB
- **THEN** the piece is taken

### Requirement: One line for a refused message

A refused message SHALL give one line in the log, with the address of the peer when it is known,
the stated length and the longest length read.

#### Scenario: A peer without a known address
- **WHEN** the message comes before the torrent of an incoming connection is found
- **THEN** the line says that the address is unknown

### Requirement: Waiting bytes cost what they are

The bytes that wait for the rest of their message SHALL be copied and held in proportion to its
length, whatever the number of parts it comes in.

#### Scenario: A message in many parts
- **WHEN** a message of 64 KiB comes one byte at a time
- **THEN** each byte is copied at most five times, and the message is read as one that comes whole

### Requirement: Of an extended handshake what is read later is kept

After an extended handshake was handled, the connection SHALL keep of it the number of requests the
peer takes (`reqq`), when it states a number, and the peer's numbers of the extensions this side
has. Nothing else of any number of handshakes SHALL stay. During the handling each extension and
listener SHALL be given the whole handshake.

#### Scenario: Many handshakes
- **WHEN** a peer sends many extended handshakes with names this side does not know
- **THEN** as much is kept after the last as after the first

#### Scenario: An extension added or withdrawn
- **WHEN** a later handshake states a number for an extension, or 0
- **THEN** that number holds, and those of the extensions it does not name stay

#### Scenario: A handshake before the extensions are there
- **WHEN** an incoming connection reads the peer's extended handshake before its torrent is found
- **THEN** a later request of the peer for the description is answered under the number it stated

### Requirement: Valid traffic is read as before

The events of a connection and its answers SHALL be those the library gives, for every message, at
every boundary of the parts, plain and encrypted.

#### Scenario: A part ends inside a length
- **WHEN** a part ends after any byte of a handshake, a length or a message
- **THEN** the events and answers are the same as for the whole
