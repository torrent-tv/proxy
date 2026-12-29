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
