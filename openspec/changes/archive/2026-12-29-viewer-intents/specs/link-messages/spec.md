# link-messages Specification delta

## MODIFIED Requirements

### Requirement: Each kind has one form

The proxy SHALL send and accept the link, identity, HTTP and store kinds only as events, and the kinds of
`design.md`, "Kinds still in today's form", only in that form. Every text message SHALL go through `read` before
any use. On the data channels of one peer connection the first valid event SHALL fix the sender for all of them, of the kind
`/viewers/`; on a tunnel connection the first valid event SHALL fix it, of the kind `/servers/`. The proxy's own
`source` is `/proxies/<its id>`.

#### Scenario: Each bad message on a data channel (AC 2.2)
- **WHEN** broken JSON, an unknown type, another sender after the first, or an event with one wrong field arrives
- **THEN** one `[contract] dropped` line is written, no request starts, no viewer is named, no measurement
  changes, and the next valid message is handled

#### Scenario: Each bad message on the tunnel (AC 2.2)
- **WHEN** the same arrive on the tunnel
- **THEN** one `[contract] dropped` line is written, no proof and no echo is sent, and no reply is counted by the
  liveness watch

#### Scenario: The old form of a changed kind
- **WHEN** `{ "type": "request" }` or `{ "type": "rtt-probe" }` arrives
- **THEN** it is dropped with `reason=type`

#### Scenario: The old message that named the viewer (AC 3.2)
- **WHEN** `{ "type": "viewer", "consumerId": "a" }` arrives on a data channel
- **THEN** it is dropped with `reason=type`, and nobody is present by it

### Requirement: A cancellation ends a request on either side

An `http.cancel` of the page SHALL abort the request its `causationid` names, whether running or receiving its
body, and be answered by nothing; one for an unknown request is ignored without a line. The viewer's record SHALL be told the id of every `http.cancel` of its
sender, also of a request whose answer was sent completely. When a response fails after
its status was sent, the proxy SHALL send an `http.cancel` with that request's id and the error's message in
`data.reason`, and no last frame.

#### Scenario: The page cancels while its body arrives
- **WHEN** an `http.cancel` comes between two frames of a body
- **THEN** nothing reaches the local server, nothing is answered, and later frames are ignored

#### Scenario: The page cancels after the whole answer was sent (AC 3.2)
- **WHEN** an `http.cancel` names a request whose last frame was sent
- **THEN** nothing is aborted or answered, and the sender's record is told the id
