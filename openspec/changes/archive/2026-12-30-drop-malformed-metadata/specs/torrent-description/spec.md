## ADDED Requirements

### Requirement: A metadata message that cannot be processed is dropped
The proxy SHALL drop a metadata message from a peer that it cannot process. Such a
message SHALL change nothing of what the connection holds or has asked for, and the
connection SHALL go on with the next message and SHALL close when it is ended. This
holds for every torrent, whether opened by a magnet link or from its file.

#### Scenario: Valid messages after it
- **WHEN** a peer sends a message that cannot be processed and then the description the link names
- **THEN** the description is taken

#### Scenario: The connection is ended after it
- **WHEN** a connection on which such a message came is ended
- **THEN** it closes, and nothing of it is kept

#### Scenario: A torrent that has its description
- **WHEN** such a message comes on a connection that holds the complete description
- **THEN** it is dropped, and the peer's valid requests are answered as before

### Requirement: The log names a peer whose metadata message was dropped
The proxy SHALL log a warning with the torrent, the peer's address and the reason when a
metadata message cannot be processed, once for a connection.

#### Scenario: Several on one connection
- **WHEN** several messages of one connection cannot be processed
- **THEN** the log has one line for that connection

### Requirement: A wrong description of a peer that withdrew the exchange
A peer that no longer takes metadata messages on a connection and then completes a wrong
description SHALL be refused and logged as any other, and nothing more SHALL be asked of
that connection. The connection SHALL go on with the next message.

#### Scenario: A withdrawn extension
- **WHEN** a peer's later handshake names the metadata exchange with 0 and it then completes a wrong description
- **THEN** the log has one line for the refusal, which says that it is not asked again, no error goes unhandled, and the next message is read
