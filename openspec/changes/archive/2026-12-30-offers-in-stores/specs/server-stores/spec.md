## ADDED Requirements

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
