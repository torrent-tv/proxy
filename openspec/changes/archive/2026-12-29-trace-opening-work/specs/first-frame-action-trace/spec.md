## ADDED Requirements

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

- **WHEN** the relay nonce is missing, malformed, retired or ambiguous at the native offer boundary
- **THEN** the native answer does not certify that nonce
- **AND** the ordinary signaling and outcome are unchanged.

### Requirement: Opening cuts replay causal evidence only

Offline replay SHALL select a browser cut by its captured action revision and
attempt. An owner observation SHALL contribute through an admissible prefix
and the exact applicable witness, and SHALL NOT become browser knowledge
without an accepted return. The replay SHALL expose gaps or an admissible
scoped reason for each unresolved expected row, never fill an absent value with
zero. A live prefix SHALL NOT be labeled a complete closed stream.

#### Scenario: Inspect early opening or an admitted plan

- **WHEN** the trace is replayed at the early cut or the matching admitted plan cut
- **THEN** each of the 33 expected opening inputs has supported evidence, a scoped cause or an explicit gap
- **AND** a future or unrelated observation, unsupported generic unknown, or forged cache hit cannot make coverage pass.

#### Scenario: An opening retains the earlier source metadata

- **WHEN** the current demand retains the exact earlier adopted contents answer, or returns verified retained metadata at the proxy
- **THEN** replay may show metadata held based on the returned evidence
- **AND** absent current worker evidence, discovery, peer arrival and verification SHALL remain unknown rather than being completed or assigned zero work.

#### Scenario: A current direct route succeeds without a proxy plan

- **WHEN** a no-plan marker matches the adopted success of the same direct row, operation, resource and current attempt by its exact locator
- **THEN** the unused proxy prerequisites are off-path without fabricated operations or work quantities
- **AND** actual separately released work remains visible and a mismatched or failed direct route SHALL NOT prove the bypass.

#### Scenario: A witness does not establish a current causal prefix

- **WHEN** the supposed owner bracket crosses epochs, a Signal lease is detached, a resource retry lacks its preceding wake, a retain lacks actual cache proof, or the prefix contains loss
- **THEN** replay SHALL NOT infer the missing current evidence from matching identifiers, later records or an otherwise contiguous prefix.
- **AND** explicit comparable pending identities on a plan retry wake and dispatch SHALL agree; a replacement files request SHALL preserve the prior pending link rather than link itself.

#### Scenario: An adopted plan was requested before the seek was adopted

- **GIVEN** a traced playback-plan request has a verified same-connection viewer and source, but the viewer has not yet adopted the requested seek at intake
- **WHEN** the ordinary plan is returned successfully and adopted by the browser
- **THEN** the exact proxy `reject` and `reject-reply` witnesses may report missing P2, P3, P4, P4.1, P5 and X1 as unknown with `seek-not-adopted-at-intake`
- **AND** that bracket SHALL NOT create current ownership, operations or quantities, replace independent current evidence, or alter the ordinary reply
- **AND** an absent, conflicting, cancelled or nonmatching bracket SHALL NOT supply the cause.
- **AND** its attempted-only record SHALL live only for that native request and SHALL NOT enter a source demand; contradictory complete brackets for the same selected request leave coverage incomplete.

#### Scenario: Only the shared PlanWait row is requested without browser proof

- **WHEN** there is no eligible current browser PlanWait observation and the selected browser plan has its exact positive proxy bracket
- **THEN** the replay may read the matching proxy PlanWait operation at that boundary, without importing unrelated remote evidence.
- **AND** the full eligible prefix SHALL still establish the identity of that operation and its edge; a conflicting identity in another row invalidates the selected evidence.

#### Scenario: An existing container is read after tracing is enabled

- **WHEN** a later actual read of a retained file first enables tracing
- **THEN** the file's existing strict reader and probe may acquire their observers without replacing the container or crediting earlier unobserved work
- **AND** the observers SHALL use only the actually dispatched read's current scope; ordinary untraced construction SHALL NOT allocate those diagnostic wrappers.
