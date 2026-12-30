# server-stores Specification

## Purpose
TBD - created by archiving change server-stores-own-facts. Update Purpose after archive.

## Requirements

### Requirement: A proxy and a server process have one pair of stores

The proxy SHALL have one `proxy.sync` store, of which it is the only writer, and one replica of `server.sync` for each server process it is connected to, named by the `source` of that process. Every tunnel
connection to that process SHALL carry the same two stores.

#### Scenario: Two tunnels to one process (AC 5.2)
- **WHEN** the older of two connections closes
- **THEN** the store stays, and its next change reaches the server on the newer one

#### Scenario: A release of the server (AC 5.4)
- **WHEN** the proxy is connected to two server processes
- **THEN** each has a store of the proxy with the same `state` and `endpoint`

### Requirement: The server's store comes first on a connection

The proxy SHALL attach its store to a connection when the first `server.sync` event of that connection has arrived, and SHALL send nothing of it before.

#### Scenario: Before the proof (AC 5.3)
- **WHEN** a proxy with a key has a connection whose proof the server has not taken
- **THEN** no `proxy.sync` event is sent on it
- **AND** after the server's first `server.sync` its replica has the proxy's `state`

### Requirement: A pair of stores ends with its process

The proxy SHALL drop a pair when the last connection to that process has closed and another process has a pair. The only pair SHALL stay.

#### Scenario: The old process of a release (AC 5.4)
- **WHEN** the last connection to the older process closes
- **THEN** its pair is gone, and the pair of the newer one stays

#### Scenario: The only server is away for a while (AC 5.1)
- **WHEN** the only connection closes and another to the same process opens
- **THEN** the same store goes on, and the server's replica gets what changed

### Requirement: The state is one bounded fact

The proxy SHALL write what it says of itself as the fact `state`, with the metrics `cpuLoad`, `memFree`, `encodeSpeedX`, `encodeOccupiedCostSec`, `takesBodyBytes` and `takesValues` and the films it holds,
whenever it differs from what is there. The JSON text of `state` SHALL have at most 65 536 bytes: above it films SHALL be left out from the end of `holds`, with one line
`[tunnel] state left out films=<n> bytes=<bytes before>`.

#### Scenario: Too many films (AC 5.1)
- **WHEN** the films make the text longer than 65 536 bytes
- **THEN** the first ones are in the store, the line is written once, and the connection stays open

#### Scenario: An unchanged state
- **WHEN** the proxy describes itself twice with the same result
- **THEN** one change is sent

### Requirement: A server that leaves is followed

When `leaving` of the server process that carries the live tunnel is `true`, the proxy SHALL open another connection and keep the present one until the server closes it. It SHALL do so
at each change to `true`, and when the replica has synchronized over a joined tunnel and `leaving` is `true`.

#### Scenario: A hand-over that failed (AC 5.4)
- **WHEN** `leaving` becomes `true`, then `false`, then `true`
- **THEN** the proxy opens another connection at the first and at the third

#### Scenario: A tunnel proven during the hand-over (AC 5.4)
- **WHEN** a tunnel that was opened before the hand-over joins after `leaving` has become `true`, as a renewal or as the proxy's first
- **THEN** the proxy opens another connection at once

#### Scenario: A hand-over that failed while the proxy was away (AC 5.4)
- **WHEN** the replica has `leaving` `true`, the only connection closes, the server writes `false`, and the proxy connects again
- **THEN** no further connection is opened

#### Scenario: Another process
- **WHEN** `leaving` becomes `true` in the store of a process whose connection is not the live one
- **THEN** no connection is opened

### Requirement: The facts of the tunnel's stores are described and closed

`contract/asyncapi.json` SHALL describe `server.sync` and `proxy.sync` on the tunnel, with one closed schema for each fact. `contract/bounds.js` SHALL state each bound that is counted in bytes of a JSON text.

#### Scenario: Each bad value (AC 5.1)
- **WHEN** `state` has another metric, a film without `infoHash` or no `holds`, `endpoint` has the port 0 or the protocol `tcp`, or `leaving` is a text
- **THEN** it is not written, with one line `[sync] left out`, and a replica that gets it is refused

### Requirement: A connection closed by a full server says why

The line the proxy writes about a tunnel connection closed with 1013 SHALL carry the close reason as `reason=<text>`, escaped, so that the line is one line.

#### Scenario: A server that takes no more proxies (AC 5.1)
- **WHEN** the server closes the tunnel with 1013 and a reason
- **THEN** the line about the close holds `code=1013 reason=<text>`, and the proxy connects again after 5 s
