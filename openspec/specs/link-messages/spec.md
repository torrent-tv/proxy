# link-messages Specification

## Purpose

What the proxy sends and accepts on a data channel and on the tunnel. Types and data:
`openspec/changes/archive/2026-12-24-message-contract/design.md`, "Events".

## Requirements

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

### Requirement: Probes go out on every channel

The proxy SHALL send a `link.probe` with `seq` and `sentAt` on every open channel of every connection each
500 ms (`PROBE_INTERVAL_MS`), whatever else the channel carries and whether or not a valid event has arrived.

#### Scenario: A silent page
- **WHEN** a channel is open and the page has sent nothing
- **THEN** a probe goes out on it each 500 ms

### Requirement: Pings are answered by their id

The proxy SHALL answer a `link.ping` of the page with a `link.echo` on the same channel, and a `link.probe` of
the server with a `link.echo` on the same tunnel connection that repeats its `sentAt`. The `causationid` of the
echo SHALL be the `id` of the message it answers.

#### Scenario: Two pings
- **WHEN** two pings arrive
- **THEN** two echoes go out, each with the id of its ping

### Requirement: A request is one event and its body is frames

The id of an `http.request` SHALL name the request everywhere: in its frames, its answer, its cancellation, the
log lines and the header `x-ttv-forwarded-request-id`. With `bodyBytes` 0 the request has no body and starts at
once; otherwise it starts when frames with `bodyBytes` bytes and the last-frame bit have arrived. The answer
SHALL be one `http.response` with `causationid` the request's id, then body frames under that id, the last with bit 0.

#### Scenario: A request with a body
- **WHEN** a POST with `bodyBytes` 10 and one last frame of 10 bytes arrives
- **THEN** the local server gets that body once, and the answer's status, headers and bytes reach the page

#### Scenario: A repeated request
- **WHEN** an `http.request` has the id of a request still open or still receiving its body
- **THEN** it is dropped with `type=http.request reason=duplicate path=/id`, and the first one is answered as if it had not come

#### Scenario: A frame that is no body frame
- **WHEN** a frame is shorter than its header says, or has a flag bit other than bit 0
- **THEN** it is dropped with `type=- reason=frame path=-`; a well-formed frame of an unknown request is ignored without a line

### Requirement: A request that fails before its status is answered by a status

Such a request SHALL be answered by an `http.response` with `content-type: application/problem+json` and the
RFC 9457 body `{ "type": "about:blank", "title", "status", "detail" }`, `title` being
`STATUS_CODES[status]` of `node:http`:

| Failure | Status | `detail` |
|---|---|---|
| the path is not a browser route | 400 | `Invalid request path.` |
| the local server could not be reached | 502 | the error's message |

#### Scenario: Each failure
- **WHEN** each failure of the table happens
- **THEN** one `http.response` with that status and body reaches the page, and the request is forgotten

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

### Requirement: A state too long for a message is shortened, not lost

A `proxy-state` text above 262 144 bytes, which would close the tunnel at the server, SHALL leave out entries from
the end of `holds` until it fits, with one line `[tunnel] state left out films=<n> bytes=<bytes before>`.

#### Scenario: Too many films
- **WHEN** the state's `holds` makes the text longer than 262 144 bytes
- **THEN** a text of at most that length is sent, with the first entries of `holds`, and the line is written

### Requirement: A body that is not taken is answered by a status

A request whose body is not taken SHALL be answered in the same form:

| Failure | Status | `detail` |
|---|---|---|
| free memory does not hold the body (`request-body-room`) | 409 | `This proxy has no memory for this request now.` |
| the body's bytes are not `bodyBytes` | 400 | `Request body size mismatch.` |
| the body did not arrive within `PARTIAL_REQUEST_TTL_MS` | 408 | `Request body not received.` |

#### Scenario: Each failure of a body
- **WHEN** each failure of the table happens
- **THEN** one `http.response` with that status and body reaches the page, and the request is forgotten

#### Scenario: No room for the body
- **WHEN** a request is answered 409 because free memory does not hold its body
- **THEN** the problem body also has `outcome: "no-capacity"`, `reason: "memory"` and `figures: null`, and no figure
  of the proxy
