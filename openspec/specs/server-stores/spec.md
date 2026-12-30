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

### Requirement: An offer has one peer connection and one answer

The proxy SHALL make one peer connection for each id in `offers` of its servers and SHALL write its answer, the description and the candidates known so far, into `answers` of every server process whose `offers`
has the id. An offer that comes again, from the same process or another, SHALL be answered from the peer it has, and only its new candidates SHALL be added. `answers` SHALL hold no id that `offers` does not have.
An offer that leaves `offers` SHALL by itself close no peer.

#### Scenario: The server is replaced while a page connects (AC 5.4)
- **WHEN** an offer that has been answered appears in the store of another server process
- **THEN** that process gets the same answer, and no second peer is made

#### Scenario: The page is connected (AC 5.1)
- **WHEN** the offer leaves `offers`
- **THEN** its answer leaves `answers` and the peer goes on

#### Scenario: A peer that has ended (AC 5.1)
- **WHEN** the peer of an offer has failed and `offers` changes with that offer still in it
- **THEN** no new peer is made

#### Scenario: Media and control (AC 5.4)
- **WHEN** a page has an offer with the role `media` and one with the role `control`
- **THEN** each has its own peer, and neither end closes the other

### Requirement: The peers without a connection are bounded

At most 32 peer connections for each server process SHALL be without a connection. Before the proxy makes one more, it SHALL close the oldest one without a connection whose offer no server lists, with one line. A peer that has been connected SHALL NOT be closed so.

#### Scenario: A page that makes one offer after another (AC 5.1)
- **WHEN** 1 000 offers with different ids follow one another in `offers`, each in place of the one before, and none is connected
- **THEN** at most 32 peers are open at any time, and a peer that was connected before stays open

### Requirement: An answer keeps its real paths

An answer SHALL have at most 4 000 bytes of JSON text. Above it candidates SHALL be left out, first the predicted ports, then candidates of the type `host`, then others, the newest first in each. One line
`[webrtc] Session <id8>: candidates left out predicted=<n> host=<n> other=<n>` SHALL say how many, once for a peer, when its gathering is complete, and only when some were left out.

An answer that the contract refuses, or that has more than 4 000 bytes with every candidate left out that could be, SHALL be left out of `answers` alone, and removed if it was written before, with one line
`[webrtc] Session <id8>: answer left out reason=<size|schema> bytes=<n>`, once for an offer while a server lists it; the other answers SHALL be written.

Of the candidates of a page that the library refuses, a connection SHALL write `[webrtc] Session <id8>: failed to add candidate: <message>` for the first and count the others; the end of the connection SHALL write
`[webrtc] Session <id8>: candidates refused more=<n>` when n is above 0.

#### Scenario: A symmetric NAT (AC 5.1)
- **WHEN** a peer has 6 gathered and 32 predicted candidates
- **THEN** the answer has all 6 and as many predicted ones as fit, and the line is written once

#### Scenario: An answer the store would not take (AC 5.1)
- **WHEN** the offer of a page makes an answer with a `sdpMid` of 300 characters or of none, or with a description that does not fit 4 000 bytes
- **THEN** that offer has no answer, the line is written once, and the answers to the other offers are written

### Requirement: The stores of a connection being made are described and closed

`contract/asyncapi.json` SHALL describe `connecting.sync` and `signalling.sync` on the page's socket, and `offers` and `answers` on the tunnel, closed, with at most 32 entries in each of the last two. An entry of `offers` whose name is not its `id`, or of `answers` whose name is not its `offerId`, SHALL be refused with reason `schema`.

#### Scenario: Each bad value (AC 5.1)
- **WHEN** an offer has no `role`, another `type` in its description, an id that is no UUID or a further field, `offers` has 33 entries, or an entry of `offers` or `answers` has a name that is not its own id
- **THEN** it is not written, with one line `[sync] left out`, and a replica that gets it is refused

### Requirement: A question of the server is answered in the store

For each id in `questions` of a server process the proxy SHALL write one entry in `verdicts` of its store for that process: the heights it could serve by copy and by encoding, or null when it cannot say. It
SHALL compute a verdict once while the question stands, and `verdicts` SHALL hold no id that `questions` does not have. It SHALL answer from its own measurements, adding no torrent and starting no process.

#### Scenario: Many questions (AC 5.1)
- **WHEN** 10 000 questions are asked and leave, one after another
- **THEN** the merge content of the proxy's store has at most 1 byte more than after one

#### Scenario: The tunnel is renewed (AC 5.1)
- **WHEN** the connection a question came on closes while another connection to the same process is open
- **THEN** the verdict reaches that process

#### Scenario: A question that fails (AC 5.1)
- **WHEN** computing a verdict throws
- **THEN** the verdict is null, one line is written, and the other questions are answered

### Requirement: A question names only what the answer uses

`contract/asyncapi.json` SHALL describe a question, closed, with `width`, `height`, `fps`, `bitrateKbps`, `codec`, `bitDepth`, `sourceKey` and `fileIndex`, and a verdict as `copy` and `transcode` or null.

#### Scenario: A further field (AC 5.1)
- **WHEN** a question with `audioTracks` is written
- **THEN** it is left out with one line `[sync] left out`
