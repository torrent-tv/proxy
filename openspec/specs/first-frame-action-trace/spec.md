# first-frame-action-trace Specification

## Purpose

Identify and reconstruct action and job evidence across the page, proxy and worker.

## Requirements

### Requirement: Actual action evidence has stable identities and explicit loss

When wait tracing is enabled, the proxy and worker SHALL observe action
identities without using evidence to select a source, order the viewer's state
or choose when playback starts. A job identity SHALL be scoped to its owner
incarnation. The trace SHALL represent dependants independently of the job,
use owner-local monotonic capture times, and give the reader enough sequence
evidence to detect missing or conflicting records. Version 2 records SHALL
remain bounded and exclude private media addresses and arbitrary fields.

A context, an `identity` of a request and a `clock` SHALL name the seek under
which the page sent the request by its id, `seekId`, or by null when the page
had none. The proxy SHALL compare that id with the seek it has adopted for the
viewer, for equality only. Where the viewer has an adopted seek and the ids
differ, the request SHALL keep its `identity` and SHALL NOT make its action a
demand of a job. When a seek is adopted, a demand that names another seek SHALL
be detached; the job SHALL go on.

#### Scenario: Two viewers join a source acquisition

- **WHEN** two traced actions demand the same pending source acquisition
- **THEN** the worker emits one acquisition job and attaches both demands
- **AND** detaching one demand does not remove the other or cancel the acquisition.

#### Scenario: A process restarts while a source is pending

- **WHEN** its worker stops while a traced job is pending
- **THEN** the old process evidence is incomplete or interrupted
- **AND** reused local identifiers from a new worker do not refer to the old job.

#### Scenario: An invalid diagnostic context arrives

- **WHEN** a request's actual trace context is malformed or names a foreign consumer
- **THEN** the context is refused without changing the request's playback behavior.

#### Scenario: Trace stream loses a record

- **WHEN** an observation stream misses its first, middle or final sequence
- **THEN** reconstruction identifies the gap rather than reporting complete evidence.

#### Scenario: A retry retains a failed action's identity

- **WHEN** a browser retries a failed, timed-out or no-frame action
- **THEN** the same action and origin are retained, with a strictly higher revision and retry kind
- **AND** replay preserves the earlier terminal outcome and requires the new revision's own terminal outcome.
- **AND** success, cancellation or supersession cannot reopen the old action.

#### Scenario: A context of the old form (AC 3.2)

- **WHEN** a context has `generation`, has no `seekId`, or has a number as `seekId`
- **THEN** it is refused with one `loss` of reason `invalid-context`, and the request is answered as without it

#### Scenario: A request of the adopted seek (AC 3.2)

- **GIVEN** a viewer whose adopted seek is `a` and a running encode job of their output
- **WHEN** a traced request with `seekId` `a` arrives
- **THEN** its `identity` has `seekId` `a`, and its action is attached to that job

#### Scenario: A request of a seek that was left (AC 3.2)

- **GIVEN** a viewer who was at seek `a` and is at seek `b`, with an action of `b` that is a demand
- **WHEN** a request with `seekId` `a` arrives, and one with null
- **THEN** each has an `identity` with what it stated and no `loss`, neither is attached to a job, and the demand of `b` stands

#### Scenario: A request overtakes the adoption of its seek (AC 3.2)

- **GIVEN** a viewer whose adopted seek is `a`
- **WHEN** a request with `seekId` `b` for another file of the source arrives, then `b` is adopted, then a second request of `b` arrives
- **THEN** the first has its `identity` alone, the second makes its action a demand, and both are answered as without a trace

#### Scenario: A seek is left while its action runs (AC 3.2)

- **GIVEN** two viewers whose actions are attached to one running job, one of them under seek `a`
- **WHEN** seek `b` of that viewer is adopted
- **THEN** their action is detached before the encoders are planned, also from a pending acquisition in the worker; the job runs on and satisfies the other viewer's action alone
- **AND** `seekAnswer` has `adopted: true`, also when writing the trace fails

#### Scenario: No seek is adopted yet (AC 3.2)

- **GIVEN** a present viewer without an adopted seek, and a pending acquisition of their source
- **WHEN** a request with null arrives, and one of another page's action with `seekId` `a`
- **THEN** both actions are demands of it, and after the adoption of `a` both still are; after the adoption of `b` instead, that of `a` is detached

#### Scenario: Clocks of two seeks with one request name (AC 3.2)

- **WHEN** a `clock` has the page, action, revision and request of an `identity` and another `seekId`
- **THEN** the replay is incomplete with `missing-identity`; with the same `seekId`, null included, they join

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
