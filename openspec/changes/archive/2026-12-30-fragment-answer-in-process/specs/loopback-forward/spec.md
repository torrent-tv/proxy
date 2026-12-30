## ADDED Requirements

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

## MODIFIED Requirements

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
