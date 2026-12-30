## MODIFIED Requirements

### Requirement: Opening-work evidence belongs to the actual owner

When opening tracing is enabled, the worker and proxy SHALL record actual
source, read, map and native signaling boundaries without requesting new work or
changing playback and scheduling. Physical operations SHALL be identified by
owner incarnation and opaque operation identifier. An exact accepted demand
SHALL have its own edge and SHALL NOT satisfy a different request, viewer
generation, source lifetime, or map revision. The trace SHALL use bounded
records, exclude private media and routing fields, and distinguish unobserved
quantity or active service from a measured zero.

#### Scenario: An opening request names the viewer's accepted seek

- **GIVEN** the ordinary viewer-intent protocol owns the current source and seek
- **WHEN** an accepted actual request also carries a valid canonical JSON opening generation
- **THEN** its opening evidence combines that generation with the same accepted request identity, without using it to select a seek
- **AND** a missing, invalid, duplicated or unbound diagnostic value establishes no remote opening scope and does not change ordinary handling.

#### Scenario: An acquisition waits for peers or checks stored pieces

- **WHEN** a traced source request joins a pending acquisition or a worker accepts metadata without a usable wire
- **THEN** the shared acquisition, metadata and first wire remain distinct
- **AND** the trace SHALL NOT derive a peer arrival time or service rate from a peer count or mixed storage and checking elapsed time.

#### Scenario: An accepted source command reaches a held-file fallback

- **WHEN** acquisition finishes normally and its still-eligible accepted command verifies every held file at the existing fallback
- **THEN** the observer records the retained answer within the original IPC bracket without inventing acquisition work
- **AND** a detached demand, forgotten source or subsequently missing file SHALL NOT earn that retention proof.

#### Scenario: A file read or map pass has partial or stale evidence

- **WHEN** a read waits behind another statement, or a range arrives after a map pass was replaced
- **THEN** the observer distinguishes queue, read and lock events at their owners
- **AND** only bytes from a complete held read count toward that file's completed byte union
- **AND** a pending promise, missing range or obsolete pass does not prove a reusable result for the current demand.

#### Scenario: An accepted plan releases neither map work nor a native probe

- **WHEN** the current accepted plan has no relevant live output or playback demand, or its accepted declarations prove the exact current native no-probe branch
- **THEN** the matching owner records an unreleased map disposition or inapplicable probe disposition without inventing a physical operation or quantity
- **AND** actual current map demand, incomplete or stale declarations, and actual required probe work SHALL NOT qualify for those negative claims.
- **AND** replay SHALL prefer an exact current observed map, segment or required probe over a superseded earlier negative branch.

#### Scenario: A signal answer cannot be attributed

- **WHEN** an offer has no `openingTrace`, or its peer had been made before one with it arrived
- **THEN** the native answer writes no witness for the offer's id
- **AND** the ordinary signaling and outcome are unchanged.
