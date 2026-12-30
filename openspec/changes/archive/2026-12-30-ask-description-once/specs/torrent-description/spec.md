## ADDED Requirements

### Requirement: A repeated handshake does not start a description anew
While the pieces of a description are asked for on a connection, another extended
handshake of the peer SHALL NOT discard a received piece, ask for a piece again or make
room for another description, whatever size it states. A handshake that states a size
SHALL start the description when no size was stated before, and again when the peer has
refused pieces as often as is tolerated. A description that is started again SHALL count no
piece as received before.

#### Scenario: A repeat between two pieces
- **WHEN** a peer sends a piece of the description, its handshake again and the other pieces
- **THEN** the description is taken, and each piece was asked for once

#### Scenario: Many repeats
- **WHEN** a peer goes on sending handshakes while the pieces are asked for
- **THEN** no further request is sent, and no further room is made

#### Scenario: A size stated later
- **WHEN** a peer's first handshake states no size and a later one does
- **THEN** the pieces are asked for, and the description is taken

#### Scenario: A peer that has the description later
- **WHEN** a peer has refused the pieces as often as is tolerated and then sends its handshake again
- **THEN** the pieces are asked for again, and the description is taken once every one of them has come again

### Requirement: The log names a repeated handshake
The proxy SHALL log the torrent, the peer's address and the number of pieces when a
handshake is repeated while the description is asked for, once for a connection.

#### Scenario: Several on one connection
- **WHEN** a peer repeats its handshake several times while the description is asked for
- **THEN** the log has one line for that connection
