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
have the proxy's value only. Every other header SHALL pass through `forwardToLoopback` with its value less the white space
around it, and the values of one name in two spellings joined with `, `, but those of `Cookie` with `; `; before it, the
data channel handler itself removes or rewrites the trace headers (`x-ttv-actual-context`, `x-ttv-opening-generation`). A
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

### Requirement: An output's file reaches the channel without a connection

The proxy SHALL answer a relayed `GET` under `/transcode/` that has no body by an in-process call of its own web
server, after the same refusals as any relayed request. The status, the headers other than those that describe a connection, the body
and the effect of a cancellation SHALL be those of the same request over a connection. Every other relayed request
SHALL use a connection.

#### Scenario: A made fragment
- **WHEN** a relayed request asks for `/transcode/s/v/1080/segment-00001.mp4`
- **THEN** the route answers it, no connection to the local server is opened, and the body arrives whole

#### Scenario: A header of the page under the proxy's name
- **WHEN** the request's headers name `Host` or `X-Ttv-Forwarded-Request-Id`, in any case
- **THEN** the route reads the proxy's host and the id of the request

#### Scenario: Bytes that are freed after a write
- **WHEN** a relayed request asks for `/stream`
- **THEN** it goes over a connection

#### Scenario: Cancelled while held
- **WHEN** the page cancels a request the route is holding
- **THEN** the route sees its response close and nothing is sent

#### Scenario: Cancelled while sent
- **WHEN** the page cancels a request whose body is being sent
- **THEN** the route's stream is destroyed and no further frame is sent

#### Scenario: Cancelled before the call
- **WHEN** the request is cancelled before the server is called
- **THEN** the route is not called and the process reports no uncaught error

#### Scenario: The route's stream breaks
- **WHEN** the stream fails after some bytes
- **THEN** the page gets one `http.cancel` for that request and no last frame

### Requirement: A relayed request is one request whichever way it takes

The proxy SHALL resolve the path and the query of a relayed request once, with the URL parser, SHALL apply the browser
route set to the resolved path and choose the way of the call by it, and SHALL give the local server that resolved
address. A path whose text is outside the browser route set stays refused. The proxy SHALL refuse a header whose name or
value HTTP does not allow before the local server is called by either way, and SHALL give both ways the same headers. What
a call adds of its own, and the other differences between the ways, are listed in the design of the change
`fragment-answer-in-process`, section 6.

#### Scenario: The text names an output's file and the address another route
- **WHEN** the text of a path begins with `/transcode/` and the path resolves to another browser route
- **THEN** the request goes over a connection and no in-process call is made

#### Scenario: The server gets the address that was judged
- **WHEN** a path or a query under `/transcode/` holds what the URL parser changes or drops
- **THEN** the route gets the resolved address, the same as over a connection

#### Scenario: A header that HTTP does not allow
- **WHEN** a relayed request states a header name that is not a token, or a value with a control character other than a tab
  inside it or a character above 255
- **THEN** it is answered 502 and the local server is called in neither way

#### Scenario: A header in two spellings
- **WHEN** a relayed `GET` under `/transcode/` states `Range` and `range`
- **THEN** the route gets one value, the two joined with `, `

### Requirement: An answer in process is held once

The proxy SHALL pass the bytes of an in-process answer to the channel without a copy of its own, SHALL NOT read ahead of
the channel beyond the buffer of the answer's stream, and SHALL destroy the route's stream when the body is
cancelled, also before its first read and while a read waits.

#### Scenario: A made fragment is one buffer
- **WHEN** a route answers with one buffer
- **THEN** the body's read gives the memory of that buffer

#### Scenario: Cancelled before the first read
- **WHEN** the body is cancelled and nothing was read from it
- **THEN** the route's response closes and its stream is destroyed

#### Scenario: Cancelled while a read waits
- **WHEN** the body is cancelled while the route gives no bytes
- **THEN** the cancellation ends without waiting for the route, and its stream is destroyed

### Requirement: A body enters the channel's queue in bounded messages

The proxy SHALL send a body in messages whose payload is at most 64 KiB, or the size `--send-chunk-bytes` states,
however large the pieces are in which it reads the body, and SHALL wait after each part of at most 64 KiB until the
channel's library queue is empty.

#### Scenario: A body read in one piece
- **WHEN** a body of 14 720 457 bytes is read in one piece
- **THEN** it is sent as 225 messages, and the second is handed over only after the queue of the first is empty

#### Scenario: Cancelled between two messages of one piece
- **WHEN** the request is cancelled while a message waits in the queue
- **THEN** no further message of that piece is sent
