## ADDED Requirements

### Requirement: The browser route set is applied to the resolved path

The proxy SHALL refuse a relayed request whose path, as the address parser of the call resolves it, is outside the
browser route set, whatever the text of the path begins with.

#### Scenario: Loopback-only route behind an encoded dot segment
- **WHEN** a relayed request asks for `/transcode/%2e%2e/media` or `/api/%2E%2e/encode-input/1/0`
- **THEN** it is answered 400 with the detail "Invalid request path." and no connection to the local server is opened

#### Scenario: An encoded dot inside a name
- **WHEN** a relayed request asks for `/transcode/s/a%2eb.mp4`
- **THEN** it is forwarded
