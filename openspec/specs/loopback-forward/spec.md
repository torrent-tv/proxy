# loopback-forward Specification

## Purpose
TBD - created by archiving change loopback-forward. Update Purpose after archive.

## Requirements

### Requirement: One owner forwards relayed requests to loopback

The proxy SHALL forward every request relayed from a remote peer to its local
HTTP server through `services/transport/loopback-forward.js`, which refuses
paths outside the browser route set and bodies over 32 MiB before opening a
connection, and uses no header or body timeout. A refusal reaches the page as an
`http.response` with a problem body (`link-messages`, "A request that fails before
its status is answered by a status").

#### Scenario: Loopback-only route is refused
- **WHEN** a relayed request asks for `/encode-input/1/0` or `/media?…`
- **THEN** it is answered 400 with the detail "Invalid request path." and no
  connection to the local server is opened

#### Scenario: Oversized body is refused
- **WHEN** a relayed request carries a body larger than 32 MiB
- **THEN** it is answered 413 with the detail "Request body too large." and no
  connection is opened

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

### Requirement: Both ways in take a body of one size

The proxy's HTTP server SHALL refuse a request whose body is larger than a relayed request may carry, 32 MiB, before the route
of the request runs.

#### Scenario: A larger body with its length stated
- **WHEN** a request to the HTTP server states a body of more than 32 MiB
- **THEN** it is answered 413 and its route does not run

#### Scenario: A larger body without a stated length
- **WHEN** a request sends more than 32 MiB in chunks
- **THEN** it is answered 413 and its route does not run

#### Scenario: A body of the largest size
- **WHEN** a request carries 32 MiB
- **THEN** its route runs
