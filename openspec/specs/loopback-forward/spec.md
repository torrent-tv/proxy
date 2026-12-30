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

### Requirement: The proxy states the framing of a relayed call

The proxy SHALL NOT pass to its local server a header of a relayed request that is about a connection or about how a body
is framed and sent: `Connection` and every name it lists, `Proxy-Connection`, `Keep-Alive`, `TE`, `Transfer-Encoding`,
`Upgrade`, `Content-Length`, `Trailer` and `Expect`, in any letter case. `Host` and `x-ttv-forwarded-request-id` SHALL
have the proxy's value only. Every other header SHALL pass unchanged through `forwardToLoopback`; before it, the data
channel handler itself removes or rewrites the trace headers (`x-ttv-actual-context`, `x-ttv-opening-generation`). A
string body SHALL be sent as bytes, because `fetch` adds a `Content-Type` of its own to text. This holds however the
local server is called.

#### Scenario: A stated length that is not the body's
- **WHEN** a relayed `POST` states a `Content-Length` smaller or larger than its body
- **THEN** the local server gets the whole body with its true length, and the answer reaches the page

#### Scenario: A stated transfer
- **WHEN** a relayed request states `Transfer-Encoding`, `Expect`, `Upgrade` or `Keep-Alive`
- **THEN** the request is answered as if the header had not been stated

#### Scenario: A listed name
- **WHEN** a relayed request states `Connection: x-a` and `x-a`
- **THEN** the local server gets neither

#### Scenario: The proxy's own name in another spelling
- **WHEN** a relayed request states `X-TTV-Forwarded-Request-Id`
- **THEN** the local server gets the id of the request and nothing else under that name

#### Scenario: A header about the request
- **WHEN** a relayed request states `Content-Type`, `Range` or `x-ttv-wait-trace`
- **THEN** the local server gets it unchanged

### Requirement: A refused relayed request is named in the log

When the proxy refuses a relayed request for its path, or for a body that is not the stated size, it SHALL write one
warning line with the request's method, its path with the query, the status and the reason, the page's text written with
its control characters as escapes. The line SHALL NOT hold the request's id, so that a repeated refusal is counted by the
logger instead of printed each time.

#### Scenario: A path outside the browser routes
- **WHEN** a relayed request asks for `/media`
- **THEN** it is answered 400 and one line holds `GET /media`, `400` and `Invalid request path.`

#### Scenario: A body of another size
- **WHEN** the frames of a relayed `POST` carry more bytes than `bodyBytes`, or the last frame comes with fewer
- **THEN** it is answered 400 and one line holds the method, the path, `400`, `Request body size mismatch.` and both sizes

#### Scenario: A path with a control character
- **WHEN** a refused path holds a line feed
- **THEN** the line holds it as an escape and is one physical line

#### Scenario: The same refusal again
- **WHEN** the same request is refused twice on one channel
- **THEN** both lines have the same text
