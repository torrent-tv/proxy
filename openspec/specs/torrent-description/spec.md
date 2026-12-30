# torrent-description Specification

## Purpose

Who holds the description (the info dictionary) of a torrent, and what its connected peers keep of it.

## Requirements

### Requirement: A torrent's peers share its description
The proxy SHALL hold the info dictionary of a torrent once, on the torrent. A
connected peer that holds the complete dictionary SHALL refer to the torrent's
bytes when its own are equal to them, and SHALL keep no copy.

#### Scenario: A second peer
- **WHEN** a second peer connects to a torrent that has its metadata
- **THEN** both peers refer to the torrent's own bytes, and no copy is added

#### Scenario: A peer connected before the metadata
- **WHEN** a peer of a magnet fetched the dictionary itself, before or after the
  torrent took it from another peer, or was given it when the torrent became ready
- **THEN** it refers to the torrent's own bytes

#### Scenario: Bytes that differ from the torrent's
- **WHEN** a peer holds a dictionary whose bytes are not equal to the torrent's
- **THEN** it keeps its own

### Requirement: The answer to a peer does not change
A peer that asks for a piece of the metadata SHALL get the same bytes and the same
total size as from a copy of its own. Nothing a peer sends SHALL change the
torrent's bytes.

#### Scenario: Metadata asked for
- **WHEN** a peer asks for each piece of the metadata in turn
- **THEN** the pieces together are the info dictionary, and its hash is the infohash

#### Scenario: A dictionary with a key named `info`
- **WHEN** the info dictionary of a `.torrent` file itself has a key `info`
- **THEN** the peer gets the whole dictionary

#### Scenario: Metadata sent without being asked for
- **WHEN** a peer sends a piece of metadata to a wire that is already complete
- **THEN** the torrent's bytes stay as they were

### Requirement: A description from a peer has the link's infohash
The proxy SHALL build a magnet's torrent from a description a peer sent only when the
bytes it uses are the bytes whose SHA-1 was compared with the infohash of the link's
`urn:btih:` and found equal. The bytes compared SHALL be those received, not a new
encoding of them.

#### Scenario: The right description
- **WHEN** a peer sends the description the link names, once or with repeats
- **THEN** it is taken once, and its infohash is the link's

#### Scenario: Data that comes while the bytes are compared
- **WHEN** a peer sends more metadata before the comparison has ended
- **THEN** it is not taken, and what is used is what was compared

#### Scenario: A description that is not canonically encoded
- **WHEN** the received bytes have the link's infohash, and encoding them anew gives others
- **THEN** the description is taken

#### Scenario: A hybrid torrent
- **WHEN** a description holds the fields of both versions of the format
- **THEN** its SHA-1 is compared with the link's `urn:btih:`, and it is taken when they are equal

### Requirement: A wrong description does not end the wait
A description with another infohash SHALL NOT be used: no file, store or piece is made
from it, and the torrent does not end. The wait SHALL go on with every other peer, and
with the same peer once more. The second wrong description on a connection SHALL be the
last: for the rest of the connection's life no metadata is taken from that peer or asked
of it.

#### Scenario: Another peer has the right one
- **WHEN** one peer sent a wrong description and another sends the right one
- **THEN** the torrent is built from the right one, and the waiting request is answered

#### Scenario: The same peer sends the right one next
- **WHEN** a peer's first description is refused and its second has the link's infohash
- **THEN** the second is taken

#### Scenario: A peer that sends wrong bytes again and again
- **WHEN** a peer has sent two wrong descriptions on one connection
- **THEN** whatever it sends after them, no metadata is kept, compared or asked for

#### Scenario: The torrent's description given meanwhile
- **WHEN** a wire is given the torrent's own description while its peer's wrong bytes are compared
- **THEN** the wire holds the torrent's description, and no refusal is logged

### Requirement: The log names a refused description
For each refused description the proxy SHALL log a warning with the link's infohash, the
infohash of the received bytes, the peer's address, and whether the peer is asked again.
A connection SHALL write at most two of these lines.

#### Scenario: A refusal
- **WHEN** a peer's description is refused
- **THEN** one line names both infohashes and the peer

#### Scenario: Refusals on one connection
- **WHEN** a peer goes on sending wrong descriptions on one connection
- **THEN** the log has two lines for it: asked again, and not asked again on this connection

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

### Requirement: The memory of a description follows what is received

The size a peer states for a description SHALL NOT be taken memory for. A piece SHALL be taken
only with the length it has in a description of that size: 16 KiB, and in the last piece what is
left. The pieces of a connection SHALL be held as they are received, one for each number, and put
together only when all have come. When the torrent has its description, the held pieces SHALL be
let go, and no connection SHALL be asked for it again.

#### Scenario: Many connections that state a size
- **WHEN** many connections state the largest size and send nothing
- **THEN** no memory is taken for the description

#### Scenario: A piece from each
- **WHEN** each of them sends one piece
- **THEN** the memory held grows by the bytes of those pieces

#### Scenario: An honest peer among them
- **WHEN** one connection sends every piece of the right description
- **THEN** it is compared and taken, whatever sizes the others state

#### Scenario: A piece of another length
- **WHEN** a piece has no data, or is shorter or longer than that piece of the stated size
- **THEN** it is not taken and counts no piece as received

#### Scenario: A description refused after the torrent has its own
- **WHEN** the comparison of a peer's description fails after the torrent has its description
- **THEN** the peer is not asked again, and nothing it sends afterwards is held
