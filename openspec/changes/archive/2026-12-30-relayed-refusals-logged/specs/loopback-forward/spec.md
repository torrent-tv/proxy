## ADDED Requirements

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
