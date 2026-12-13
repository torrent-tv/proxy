## ADDED Requirements

### Requirement: The memory line names the uTP connections no peer owns
The worker `memory:` line SHALL carry, straight after the `uTP ...` clause, the clause
`unowned N: dialled D (connected C, ended E, for a destroyed peer X), accepted A (connected C, ended E)`.
A connection is live when it is not `destroyed`, and unowned when it is live and no peer of a live torrent
and no pending entry of the connection pool holds it. N is D plus A. `connected` counts `_connected`,
`ended` counts `_readableState.ended`, and X counts unowned dialled connections that a drain dialled for a
peer already destroyed. Dialled connections are those `utp.connect` returned and that have not closed;
accepted ones are those of the uTP server. The clause reads fields only.

#### Scenario: No unowned connection
- **WHEN** every live connection is held by a peer
- **THEN** the clause is `unowned 0: dialled 0 (connected 0, ended 0, for a destroyed peer 0), accepted 0 (connected 0, ended 0)`

#### Scenario: A dial for a destroyed peer
- **WHEN** a drain dials for a queued peer that is already destroyed and the connection is connected
- **THEN** it counts in `dialled`, in `connected` and in `for a destroyed peer`
