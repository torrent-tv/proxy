# chunked-request-bodies — delta spec (proxy)

## ADDED Requirements

### Requirement: Request bodies arrive in bounded binary chunks

The proxy SHALL accept a request whose body is delivered as binary frames
(mirroring the response-frame layout) announced by the
`bodyBytes` of its `http.request`, assemble it, and execute it through the same
path as a request without a body. Assembly SHALL be bounded: the memory rule of `request-body-room`, a
TTL for incomplete bodies, an `http.cancel` that drops the partial state, and
release of all partial state when the channel closes.

#### Scenario: Large .torrent registration
- **WHEN** the browser registers a multi-season torrent whose base64 body
  exceeds any single-message limit
- **THEN** the body arrives in frames, the source registers, and the
  response streams back exactly as for a small request

#### Scenario: Oversized or inconsistent body
- **WHEN** the memory rule of `request-body-room` does not take the
  announced size, or the delivered bytes do not match the announcement
- **THEN** the proxy answers that request with status 409 or 400 and
  keeps no partial state; the channel and other requests are unaffected

#### Scenario: Sender vanishes mid-body
- **WHEN** frames stop arriving (tab closed, no `http.cancel`)
- **THEN** the partial body is dropped after the TTL (or immediately on
  channel close) and its memory is released
