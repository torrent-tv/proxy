## ADDED Requirements

### Requirement: Dials in progress count against the connection limit
A torrent SHALL NOT start a dial while its connected peers plus its dials in progress are at or
above the client's `maxConns`, or 55 when the client states none. A dial in progress is an outgoing
peer (`tcpOutgoing` or `utpOutgoing`) that has a socket and is not connected. Incoming peers are not
dials. When a dial ends, one more queued address is dialled by the next drain, and no more.

#### Scenario: A long queue is not dialled at once
- **WHEN** 25 peers are connected, the limit is 55 and 200 addresses are queued
- **THEN** after 200 drains 30 dials are in progress and 170 addresses are still queued

#### Scenario: A dial ends
- **WHEN** one of the 30 dials ends and the torrent drains again
- **THEN** exactly one more dial starts

#### Scenario: The client states no limit
- **WHEN** the client has no `maxConns`
- **THEN** the limit is 55

### Requirement: The number of dials in progress can be read
`countDialsInProgress(torrent)` SHALL return how many dials are in progress, and 0 for a torrent
without a peer map.
