## MODIFIED Requirements

### Requirement: Opening cuts replay causal evidence only

Offline replay SHALL select a browser cut by its captured action revision and
attempt. An owner observation SHALL contribute through an admissible prefix
and the exact applicable witness, and SHALL NOT become browser knowledge
without an accepted return. The replay SHALL expose gaps or an admissible
scoped reason for each unresolved expected row, never fill an absent value with
zero. A live prefix SHALL NOT be labeled a complete closed stream.

#### Scenario: An intent establishes the original action time

- **WHEN** an intent marker is captured before the current acquisition evidence is associated
- **THEN** it establishes the input identity and original action time, not a state snapshot
- **AND** replay SHALL expose absent rows without advancing the owner watermark or borrowing later evidence.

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

#### Scenario: A selected positive plan has a contrary stats bracket

- **WHEN** a complete negative P1 or P3 bracket has the exact locator of a selected positive P3 plan
- **THEN** the contradictory evidence SHALL leave coverage incomplete
- **AND** P1 negative evidence SHALL NOT supply the negative P3 cause; a different request's P1 bracket remains independent.

#### Scenario: A forwarded statistics request precedes seek adoption

- **GIVEN** the opt-in native GET `/api/sources/:sourceKey/stats` has the same authenticated viewer and source, valid generation, exact forwarded lease, and a non-null requested seek not yet adopted by that viewer
- **WHEN** the ordinary route receives the request
- **THEN** its exact P1 attempted-only intake witness records `seek-not-adopted-at-intake`; a matching successfully finished reply may emit its terminal witness
- **AND** adoption during the wait SHALL NOT make the earlier intake an owner or attach it to a demand
- **AND** a different route, invalid context or unsuccessful close SHALL NOT supply the corresponding proof.

#### Scenario: The stats route's actual source and viewer disagree with ignored aliases

- **WHEN** a diagnostic stats context claims positive current ownership or negative pre-adoption ownership
- **THEN** its authority SHALL match the ordinary handler's nonempty normalized `sourceKey` route parameter and nonempty literal query `consumer`
- **AND** a different or absent actual source or viewer SHALL NOT borrow authority from the header or ignored query aliases
- **AND** an actual owned route and viewer SHALL NOT lose their proof because an ignored alias disagrees; ordinary route responses and other routes' input rules remain unchanged.

#### Scenario: A selected stats dispatch is inspected before its reply

- **WHEN** a first-dispatch marker matches the browser's actual A11 send and one exact P1 negative intake
- **THEN** replay may admit that intake only in the owner view
- **AND** first-progress SHALL require the matching terminal and browser send, receipt and adoption
- **AND** a conflicting positive bracket, different request, generation, attempt, owner or later plan SHALL NOT supply that proof.

#### Scenario: Registration or its eventual plan is still pending at an intermediate cut

- **WHEN** the selected A4 registration is currently dispatched at first-dispatch, W2–W5 may be `unknown / no-snapshot`
- **AND** its own demand SHALL precede attachment, dispatch and the matching send; the selected owner intake SHALL be A4 rather than another row
- **AND** when selected A11 dispatch or progress has the exact current A12 demand and a pending same-request browser PlanWait, P2, P3, P4, P4.1, P5 and X1 may be `unknown / dependency-pending`
- **AND** each A12 demand and PlanWait suspension SHALL precede its own attachment; an already dispatched pending A12 SHALL have its actual matching send after dispatch, while a genuinely undispatched demand does not require a future send
- **THEN** only absent current evidence uses those scoped causes; a completed, retired or unrelated dependency is insufficient
- **AND** no inferred owner operation, held metadata, quantity or zero is added.

#### Scenario: Only the shared PlanWait row is requested without browser proof

- **WHEN** there is no eligible current browser PlanWait observation and the selected browser plan has its exact positive proxy bracket
- **THEN** the replay may read the matching proxy PlanWait operation at that boundary, without importing unrelated remote evidence.
- **AND** the full eligible prefix SHALL still establish the identity of that operation and its edge; a conflicting identity in another row invalidates the selected evidence.

#### Scenario: An existing container is read after tracing is enabled

- **WHEN** a later actual read of a retained file first enables tracing
- **THEN** the file's existing strict reader and probe may acquire their observers without replacing the container or crediting earlier unobserved work
- **AND** the observers SHALL use only the actually dispatched read's current scope; ordinary untraced construction SHALL NOT allocate those diagnostic wrappers.
