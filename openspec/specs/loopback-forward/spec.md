# loopback-forward Specification

## Purpose
TBD - created by archiving change loopback-forward. Update Purpose after archive.

## Requirements

### Requirement: One owner forwards relayed requests to loopback

The proxy SHALL forward every request relayed from a remote peer to its local
HTTP server through `services/transport/loopback-forward.js`, which refuses
paths outside the browser route set before opening a connection, and uses no
header or body timeout. Whether a body is taken is decided before it is received
(`request-body-room`), not here. A refusal reaches the page as an
`http.response` with a problem body (`link-messages`, "A request that fails before
its status is answered by a status").

#### Scenario: Loopback-only route is refused
- **WHEN** a relayed request asks for `/encode-input/1/0` or `/media?…`
- **THEN** it is answered 400 with the detail "Invalid request path." and no
  connection to the local server is opened

#### Scenario: Oversized body is refused
- **WHEN** a relayed request states a body that free memory does not hold
- **THEN** it is answered 409 (`request-body-room`) and no connection is opened

#### Scenario: Cut-off answer is not reported complete
- **WHEN** the local server's response body fails after some bytes
- **THEN** the data channel sends one `http.cancel` whose `causationid` is the id
  of that request, and no last frame

### Requirement: The browser route set is applied to the resolved path

The proxy SHALL refuse a relayed request whose path, as the address parser of the call resolves it, is outside the
browser route set, whatever the text of the path begins with.

#### Scenario: Loopback-only route behind an encoded dot segment
- **WHEN** a relayed request asks for `/transcode/%2e%2e/media` or `/api/%2E%2e/encode-input/1/0`
- **THEN** it is answered 400 with the detail "Invalid request path." and no connection to the local server is opened

#### Scenario: An encoded dot inside a name
- **WHEN** a relayed request asks for `/transcode/s/a%2eb.mp4`
- **THEN** it is forwarded
