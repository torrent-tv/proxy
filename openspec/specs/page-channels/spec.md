# page-channels Specification

## Purpose
TBD - created by archiving change page-channels-bounded. Update Purpose after archive.

## Requirements

### Requirement: A connection has one open channel of each name the page uses

The proxy SHALL take from a page the data channels `proxy` and `proxy-fast` on a media connection and `proxy-control` on a control connection, one open channel of each name. It SHALL close
every other channel at once and SHALL make no store connection, send queue, watch or probe for it. The connection and the channels it has SHALL stay. A name SHALL be free again when its channel has closed.

#### Scenario: A page opens channels without end (AC 5.6)
- **WHEN** a page opens 20 channels named `proxy` on its media connection
- **THEN** the first is taken and 19 are closed
- **AND** a request on the first is answered

#### Scenario: A channel of another connection's list (AC 5.6)
- **WHEN** `proxy-control` is opened on a media connection, or `proxy` on a control connection
- **THEN** it is closed, and nothing is made for it

#### Scenario: A name is free again (AC 5.6)
- **WHEN** the channel `proxy-fast` has closed and the page opens another of that name
- **THEN** it is taken

### Requirement: Refused channels are logged once for each connection

The proxy SHALL write `[webrtc] Session <id8>: channel refused name=<name> reason=name|open` for the first channel it refuses on a connection and count the others; the end of the connection SHALL
write `[webrtc] Session <id8>: channels refused more=<n>` when n is above 0. The name SHALL be escaped, so that the line is one line.

#### Scenario: A flood (AC 5.6)
- **WHEN** 19 channels are refused on one connection and it ends
- **THEN** one line for the first and one line with `more=18` are written
