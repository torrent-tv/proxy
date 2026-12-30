## MODIFIED Requirements

### Requirement: A request that fails before its status is answered by a status

Such a request SHALL be answered by an `http.response` with `content-type: application/problem+json` and the
body `problem(status, { detail })` of `contract/problem.js`:

| Failure | Status | `detail` |
|---|---|---|
| the path is not a browser route | 400 | `Invalid request path.` |
| the local server could not be reached | 502 | `The proxy's own server did not answer.` |

The message of the error behind a `502` SHALL be in the log line `[dc] <method> <path> requestId=<id> → error: <message>` and not in the answer.

#### Scenario: Each failure
- **WHEN** each failure of the table happens
- **THEN** one `http.response` with that status and body reaches the page, and the request is forgotten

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
- **THEN** the problem is `no-capacity`, with `reason: "memory"` and `figures: null`, and no figure
  of the proxy
