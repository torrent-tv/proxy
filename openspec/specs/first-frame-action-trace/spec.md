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

### Requirement: Shared source work is counted at its owning boundaries

While tracing is enabled, the proxy and worker SHALL use explicit owner-scoped
identities and demand relations for shared work across action revisions and
outputs. The download trace SHALL distinguish selected and outstanding bytes,
duplicate and retried traffic, arrival, verification, store completion, and
actual readable residency. A snapshot SHALL allow reconstruction of distinct
remaining useful bytes independently of physical request or delivery traffic.
The reader SHALL verify the producer, process and coordinate of physical
facts. A live worker attempt may still be outstanding; its owner SHALL record
its outcome before ending the job. The worker SHALL preserve fractional
file-arrival forecasts, and selection at synchronous dispatch SHALL be backed
by observed library coverage or an explicit uncertainty bracket. A completed
piece write SHALL NOT be treated as observed active storage service. Worker W7
SHALL report its effective non-stream selection in file coordinates at native
offset advancement or removal, or retain a bounded
observation gap. Replay SHALL omit work and quantities whose job authority
conflicts regardless of delivery order, while retaining unrelated evidence.
A requested per-file arrival forecast without usable arrivals SHALL be
unavailable in its original bracket unless actual file readiness is known.
A failed worker W9 write SHALL retain the original caller error but omit
raw error details and locators from both trace formats.

#### Scenario: Two outputs need overlapping source bytes (AC1)

- **WHEN** two outputs need overlapping ranges, a block attempt fails and is retried, one consumer cancels, a piece remains readable, and a stats sample is repeated
- **THEN** replay attributes each attempt and store event once, counts the overlapping useful bytes once, and preserves the remaining demand
- **AND** cache credit begins only at actual readability, and repetition does not create another service sample

### Requirement: Claims and service are independently observable

The trace SHALL attribute admission and release to the claim and resource
owner. Shared coverage and service SHALL have stable identity while
retained. Samples SHALL identify the observed quantity, interval,
provenance, resource and actual contention scope. The trace SHALL distinguish
active production from blocked, paused, starved, stopped and restarted work.
Unavailable visibility SHALL carry its reason and interval.
A measured proxy resource-only `stretch-copy` sample calibrated as
`copy-busy-period` SHALL retain the existing sizing byte count as `unit: bytes`,
finite positive and equal `total` and `done`, and zero `remaining`. The positive
sizing elapsed `periodMs` is separate from active time. It SHALL declare the exact
distinct physical participant count as `participantCount`, an integer
from 1 to 128. If the producer cannot observe all contenders, the aggregate
SHALL be unavailable; no allocation or sizing decision changes.

#### Scenario: Two outputs contend or use separate resources (AC2)

- **WHEN** picture and sound reconcile in one pass and prepare inputs using the same copy resource or different resources
- **THEN** the reconcile job is counted once, membership changes at each observed edge, and a refused or unknown grant records no admission
- **AND** partial copy and still-held shared coverage survive withdrawal of another dependent, and the release edge removes the final claim

#### Scenario: Copy and opening overlap while remaining service changes (AC3)

- **WHEN** a deferred copy overlaps opening, a run stops or restarts, or the set serving an effective sample changes
- **THEN** replay distinguishes copy, opening, input, processing, safe closure and publication, preserves their overlap, and retains the scope and provenance of each usable rate
- **AND** evaluating a shared interval does not count common time twice or add contention already present in the service measurement

### Requirement: A trace cut contains only evidence available at that instant

Evidence SHALL use the existing opt-in and bounded serialization. Trace
collection SHALL leave allocation and playback decisions unchanged. A
reader SHALL be able to distinguish observed values, derived or projected
values and missing evidence using producer-local times, dispositions and
explicit #596 relationships. The reader SHALL return validated quantity
snapshots separately from service measurements in owner sequence order.
Known done and remaining quantities SHALL conserve the known total, and
observed duration SHALL fit the local sample bracket.
A copy busy-period rate SHALL be usable only when the prefix contains exactly
the declared distinct authoritative Header and Stretch links on the same
resource and proxy incarnation, with no conflicting participant authority.
Each participant SHALL have a local lifecycle (owner omitted or matching the
emitting incarnation). Its actual start `at` SHALL be at or before
`sampleEnd`, and its end `at`, if known, at or after `sampleStart`. Link time
and `observedAt` do not establish participation. Until sufficient compatible
links arrive, replay SHALL retain the agreed bracket and a bounded
unavailable reason, without using evidence outside the cut or gating
independent samples on replay completeness. Repeated identical readings
SHALL count once. Conflicting
authoritative readings, including at the same owner sequence, SHALL not
expose a numeric winner in either delivery order. Replay SHALL retain an
unavailable reading if the observation identity and owner-local bracket
agree, or report the conflict and omit the reading otherwise.

#### Scenario: A traced wait is cut before a job ends (AC4)

- **WHEN** replay stops at a cut before completion during an open or seek
- **THEN** no later rate, terminal duration or publication becomes available at the earlier cut
- **AND** each missing service retains its interval and reason, and the trace joins the completed evidence to the original action without comparing unrelated clocks
