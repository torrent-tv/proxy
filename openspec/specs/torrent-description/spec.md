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
