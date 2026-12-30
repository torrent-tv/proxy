## ADDED Requirements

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
