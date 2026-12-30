## MODIFIED Requirements

### Requirement: Each kind has one form

The proxy SHALL send and accept the link, identity, HTTP and store kinds only as events, and no other kind. Every text message SHALL go through `read` before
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
