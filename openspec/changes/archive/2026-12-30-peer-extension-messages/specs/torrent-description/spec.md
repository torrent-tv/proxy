# Torrent description

## ADDED Requirements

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
