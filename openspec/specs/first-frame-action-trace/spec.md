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

#### Scenario: An observed encode run starts between demands

- **GIVEN** an actual source context within its existing bounded lifetime and no current demand
- **WHEN** the actual owner begins a source-output run and a matching adopted action joins before its terminal
- **THEN** the trace SHALL preserve the real owner's measured begin with the same source, physical input file, live output session object and run identity, attaching only matching current demands by the viewer's independently selected file
- **AND** the actual observation time SHALL remain independent of the captured start; an impossible future capture SHALL be an explicit loss, not an advance of the observation clock
- **AND** the bounded diagnostic aliases SHALL NOT retain the output object, and an unobserved, expired or evicted lifetime SHALL NOT fabricate a begin
- **AND** a replaced output, a different physical input, a different logical viewer file or a foreign terminal SHALL NOT close the original job or satisfy a different owner.

#### Scenario: No seek is adopted yet (AC 3.2)

- **GIVEN** a present viewer without an adopted seek, and a pending acquisition of their source
- **WHEN** a request with null arrives, and one of another page's action with `seekId` `a`
- **THEN** both actions are demands of it, and after the adoption of `a` both still are; after the adoption of `b` instead, that of `a` is detached

#### Scenario: Clocks of two seeks with one request name (AC 3.2)

- **WHEN** a `clock` has the page, action, revision and request of an `identity` and another `seekId`
- **THEN** the replay is incomplete with `missing-identity`; with the same `seekId`, null included, they join

### Requirement: Transport clock evidence names exact request boundaries

An accepted traced request with snapshot timing SHALL carry its exact immutable
request context, native proxy incarnation and native performance epoch in the
optional `traceClock` field. Dedicated `clock-witness` records SHALL preserve
captured receive and prepare marks on the proxy and send and receipt marks on
the browser, with publication time separate from captured boundary time. The
ordinary opening witnesses SHALL remain unchanged. The request's identity SHALL
not be reassigned to a newer action or seek during an in-flight reply. An
untraced or rejected context SHALL receive no clock identity, and an unavailable
or incompatible snapshot epoch SHALL remain unavailable. Neither a producer role
alias nor adjacent timestamps can substitute for exact cross-owner proof.

#### Scenario: An accepted reply carries its original route times

- **GIVEN** separate hook and route clock marks, and a newer seek while the old request is held
- **WHEN** the original request prepares a reply
- **THEN** its trace clock and two native witnesses name the original accepted request and the captured route marks
- **AND** ordinary opening marks and playback decisions remain unchanged.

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

### Requirement: Delivery evidence names owning operations without changing work

The opt-in actual-evidence stream SHALL distinguish each row at its actual
owner. Demand, retained items, physical attempts, logical items, output
lifetimes and buffer lifetimes SHALL have separate identities. A retry SHALL
NOT adopt an earlier request's outcome. Releases SHALL name their observed
predecessor or the missing observable. Scheduling, forecast, routing, playback
and continuity SHALL NOT consume these diagnostics.

#### Scenario: The output is allocated but the requested material is not yet ready
- **WHEN** a viewer allocation/reuse returns before a physical list or fragment arrives, or adopts an updated position during allocation
- **THEN** the exact allocation, current adopted seek and later material-readiness edges SHALL be different observations
- **AND** no retired allocation seek POST, synthetic delay, or false publication SHALL be introduced.

#### Scenario: Configuration allows sound but does not prove it
- **WHEN** a real allocation admits a viewer to the current source and output
- **THEN** B1 SHALL distinguish known-empty inventory, a known selected separate track, a known muxed track, and unknown inventory or selection
- **AND** a route's configured capability SHALL NOT prove sound membership without the owner's cached inventory and selection.

#### Scenario: Init exists only on the proxy
- **WHEN** retained, newly written, first-piece derived, pending-unknown or page-held initialization alternatives occur
- **THEN** proxy material, accepted delivery and page-held proof SHALL remain separate
- **AND** required unknown bytes SHALL NOT become zero or qualify as received.

#### Scenario: The held init or fragment is rechecked by its serving owner
- **WHEN** a local read returns no bytes or its format judges the material short
- **THEN** missing bytes SHALL NOT be reported as a successful read, and a negative judgement SHALL distinguish servable short material from rejected short material
- **AND** a held init SHALL release only when its actual output and request recheck obtains usable bytes, referencing its matching observed publication or naming the missing publication
- **AND** a generic wake, another piece or another output lifetime SHALL NOT be treated as the init's publication.

### Requirement: Shared-channel evidence separates useful and physical work

The trace SHALL distinguish local wait, application handoff, native backlog,
receipt and acceptance. Cross-owner scope SHALL use only a validated native
attempt and lane or actual HTTP witnesses. Competing traffic SHALL NOT satisfy
eligible bytes for a replacement. Byte counters SHALL remain in one observing
epoch and layer. Unobservable native internals SHALL be bounded or unknown.

#### Scenario: A partial response is cancelled while a control/report message passes
- **WHEN** old bytes continue or are delivered late, a retry is issued, and the current channel carries overlapping media/control
- **THEN** useful completion SHALL require the new attempt's own validated body
- **AND** accepted load, physical traffic, staged reads and drained/aborted wait SHALL NOT alias
- **AND** a logical C2 replica report and B2 accounting SHALL NOT duplicate a physical message or fabricate a per-report HTTP acknowledgement.

#### Scenario: The native callback hands off an ordinary frame before any final marker
- **WHEN** an observed response has an encoded header, sampled ordinary binary frames and possibly a final marker
- **THEN** dispatch SHALL precede the native call and successful handoff SHALL be observed only after a true return for that occurrence
- **AND** headers, binary frames, cumulative attempted and admitted application bytes, payload bytes and backlog SHALL retain their separate meanings
- **AND** a matching ordinary browser receipt SHALL bound only the causally proven prefix, never completion without the actual final handoff, receipt and body admission
- **AND** the exact encoded-header count SHALL distinguish samples preceding or following the receiving boundary, so neither a missing sample nor a competing or neighboring occurrence can prove that receipt
- **AND** each supporting owner/sequence observation, including a proof-only admission count, SHALL be non-conflicting and in the same counter epoch; proof of the dispatch SHALL NOT admit the later supporting record.

#### Scenario: A replica report arrives on a lane used by another viewing action
- **WHEN** an authenticated report is applied or refused by the actual viewer/report owner
- **THEN** proxy observations SHALL reference the same packed envelope, authenticated consumer and owner disposition without borrowing page scope from a different request
- **AND** report admission, invalid/omitted demand, unavailable demand and accepted demand SHALL remain distinct without inventing request-ledger releases, a per-report reply or a full/reduced mode.

#### Scenario: The report owner has no current trace opt-in
- **WHEN** an authenticated replica report arrives without independent active opt-in on that native lane, or the opted-in store or seek has been replaced
- **THEN** the report SHALL be applied as usual without delivery records, delivery identifiers or trace-only work
- **AND** opt-in by another viewer or retired lane SHALL NOT authorize the report, nor SHALL the proxy inherit request scope.

#### Scenario: The legacy wait ended before a native fragment request
- **WHEN** a current viewer sends a native fragment request with a valid actual delivery context and no legacy wait headers
- **THEN** the proxy SHALL observe local HTTP, output, read and representation work only after matching the current viewer and exact admitted forwarding occurrence
- **AND** it SHALL NOT invent a legacy wait or attempt, borrow a different viewer's or seek's evidence, or change the response; ordinary actual-only output requests SHALL NOT displace opening demand or manufacture an opening-ledger loss.

#### Scenario: Local HTTP reaches EOF at the enclosing request terminal
- **WHEN** an admitted request has an observed start, local EOF and a matching enclosing end or discard with the same disposition and HTTP status when present
- **THEN** both terminal facts SHALL remain visible, but the exact closed request interval SHALL be measured once, with equal sum and union for that one interval
- **AND** a failed response (including HTTP 202 or 503) or a cancelled socket SHALL keep that disposition, not imply success
- **AND** a missing or contradictory enclosing terminal SHALL leave the interval open and the group incomplete; no other request or clock SHALL supply that end.

### Requirement: Replay isolates state and work through each observable cut

Replay SHALL reconstruct all 38 rows from admissible exact-scope evidence,
actual terminals or named gaps. It SHALL preserve original action time
separately from observation time. Demand, observed network progress and
unmatched Page work SHALL stay independent; invalid, repeated or regressing
evidence SHALL NOT inflate work. Replay SHALL NOT invent opaque future work.

#### Scenario: Known audio is already delivered, but not usable yet
- **WHEN** the required sound body is accepted and the matching picture timing has not yet released it
- **THEN** remaining link demand for that body SHALL be zero, the observed clock dependency blocked, and unfinished page processing unknown absent meaningful progress units
- **AND** a later valid wake, parse or append SHALL NOT satisfy the earlier cut.

#### Scenario: The MAIN clock releases alternate audio
- **WHEN** alternate audio actually consumes a current MAIN clock, from a cached wait or immediate use
- **THEN** replay SHALL require a current MAIN clock with its exact successful MAIN parse predecessor, matching player and continuity, and actual audio consumption; the MAIN and audio item, selection, track and fragment identities need not equal
- **AND** same-coordinate readiness without that parse SHALL NOT release cached audio, and direct use SHALL NOT fabricate a wait.

#### Scenario: Separate sound has its own current selection
- **WHEN** the current player's inventory terminal declares separate sound in the picture cut's scope
- **THEN** the sound selection SHALL be joined independently of the picture selection to the exact required audio item
- **AND** at the picture ACK the selected audio may be active if its exact accepted body, parser, queue, live current item and track membership, release and dispatch are witnessed, and its dispatch precedes the picture cut within the same viewing scope and continuity; replay SHALL NOT claim audio completion or a range until its own ACK and matching observed range
- **AND** a pending same-scope physical audio rebind SHALL require the latest applicable actual selection observation within the cut, either the current separate audio inventory or a successful selection transition, in the same player and scope; a completed rebind with its own current body, parser, native ACK and observed range SHALL NOT require an early manual choice notification
- **AND** missing sound, stale selections and ranges from another item or selection SHALL leave a scoped gap without erasing valid picture proof.

#### Scenario: An old audio switch and a muxed append
- **WHEN** an old same-slot audio owner reports completion after replacement, or a physical MAIN append carries both logical audio and video
- **THEN** old owner traffic SHALL NOT certify the current selection; the muxed append SHALL require both exact current logical memberships, and charge physical work once.

#### Scenario: A scoped or unscoped report or request ledger disposition joins another owner
- **WHEN** report admission or demand disposition follows a receipt, or a request-ledger owner omits an item identity
- **THEN** the report relation SHALL match exact owner, operation, wire, lane, association and authenticated consumer; a ledger release SHALL join only the exact current authenticated request and actual attempt
- **AND** all explicitly required items SHALL have their own evidence; neither a loader dispatch alone nor a same-scope but unrelated record SHALL satisfy demand.

#### Scenario: A position is observed or consumed during allocation
- **WHEN** an allocation-ready position cut names the current allocation operation
- **THEN** a successful consumed B4.alloc position terminal SHALL witness that cut, including position zero
- **AND** an observation alone or a future or unrelated terminal SHALL NOT witness it.

#### Scenario: Allocation is refused before media selection

- **WHEN** a terminal cut names the current browser allocation request after a terminal response
- **THEN** replay SHALL require the dispatch, receipt and refused end in that order, from the same browser owner, scope, operation, request, attempt and native wire, association and lane when present, with the verified original action
- **AND** a retryable, stale, mismatched or absent observation SHALL NOT witness the refusal, and replay SHALL NOT invent a media item or buffer.

#### Scenario: A current cut admits only its own proof
- **WHEN** another action, or late, cancelled, mismatched or ambiguous traffic is recorded beside this cut
- **THEN** replay SHALL require a real owning witness for each current required item or a named missing fact
- **AND** only current admissible operations or explicitly retained same-lifetime proof SHALL contribute; retained history SHALL NOT become new service.

#### Scenario: Recorded service overlaps or is serial
- **WHEN** replay sees the prescribed #259 independent release order, #260 serial/overlap cases, and the exact #262 parse/append envelopes
- **THEN** the independent fixture SHALL reach 11 s, the serial 2 s transfer + 1 s parse SHALL occupy 3 s, and the historical 72.7 ms sum and 45.6 ms union SHALL both reconstruct
- **AND** request-to-ack union SHALL NOT be reported as active processor time.

#### Scenario: Live open and seek are extracted from paired logs
- **WHEN** an installed matched revision produces eligible opt-in open and unbuffered-seek captures on the authorized Home Assistant fixture
- **THEN** each required item SHALL trace to current matching track buffer evidence or explicit terminal
- **AND** the report SHALL expose unresolved gaps and unavailable internals separately and compare trace-on and trace-off decisions, stalls and measured overhead with confounds stated.
#### Scenario: A browser buffer outlives a single action revision

- **WHEN** an explicit earlier observer record witnesses the same live browser buffer and no intervening retirement or creation contradicts the link
- **THEN** replay SHALL accept matching native browser, page, consumer, player, selection, buffer and physical type across revisions
- **AND** every intermediate attachment SHALL trace to an exact physical creation or valid same-scope muxed logical membership; discarded superseded retirement SHALL veto the lifetime, and the link alone SHALL NOT prove retained bytes.

#### Scenario: Actual ranges distinguish a seek miss and a partial removal

- **WHEN** an exact complete retained sample excludes the seek target, or a complete later removal leaves some previously observed ranges
- **THEN** replay SHALL preserve a seek miss as off-target historical evidence and credit only witnessed surviving ranges
- **AND** unknown or removed required coverage SHALL NOT be filled by unrelated surviving ranges.

#### Scenario: Page processing is checked for the item and cut that actually need it

- **WHEN** an exact playlist body parses, a picture media cut requires separate sound, or independently witnessed work is pending
- **THEN** replay SHALL recognize playlist completion without an append and require that completed current sound cover the known picture target when the picture contains it, or match the observed picture range otherwise, without treating every pending item as part of that cut
- **AND** an absent required witness SHALL still be a gap.

#### Scenario: A media parser emits a separately requested initialization map

- **WHEN** an init queue explicitly names a same-scope, same-player, same-selection and same-stream successful parser result for the same chunk on a distinct media item
- **THEN** replay SHALL require the parser's dispatch, the init item's own accepted or exactly retained map, and the exact physical append acknowledgement
- **AND** the init acknowledgement SHALL NOT credit media coverage from its actual native sample, even on a prefilled buffer, and that sample SHALL remain evidence.

#### Scenario: An ordinary native buffer changes logical selection in the same action scope

- **WHEN** an actual ordinary audio or video buffer attachment references the exact earlier native creation or validated native attachment of the same live physical buffer in the same browser, page, consumer, action, revision, seek, generation and player, with no intervening retirement or creation
- **THEN** the attachment SHALL witness the new logical selection on that physical buffer even when the earlier logical selection differs
- **AND** the new selection SHALL require its own exact transfer, parse, append and range evidence; the prior selection's bytes or media range SHALL NOT become credit for the new selection
- **AND** cross-scope native attachments, retained pages and muxed logical membership SHALL preserve their strict logical selection requirements.

### Requirement: The delivery trace has no row for a retry of a session

The rows of the delivery trace SHALL NOT include `SessionRetry`. A record that names it SHALL be refused as a record that names an unknown row. `PlaylistRetry` and `HlsCancel` SHALL be accepted as before.

#### Scenario: The removed row (AC 6)
- **WHEN** a `delivery-edge` record names the row `SessionRetry`
- **THEN** it is refused with the reason of an unknown row

#### Scenario: A reconstructed cut (AC 6)
- **WHEN** a delivery cut is reconstructed
- **THEN** its rows do not include `SessionRetry`

### Requirement: Readiness and subtitle observations retain the evidence of each response

For an opted-in progress request with validated action context, the proxy SHALL
record the disposition and reuse of the readiness result. Results SHALL have
opaque owner-scoped identities. Each reply SHALL keep the request's original
action revision and adopted seek. A computed result SHALL retain its measured
service interval separately from the delay origin and the stated delay.
Running and retained replies SHALL name the underlying result and SHALL omit
a new computation interval. The browser SHALL preserve permission, frame and
display observations as separate boundaries.

When a selected embedded subtitle uses an opted-in packet read, the proxy
SHALL expose the known packet list, unavailable ranges, completed packet
service and cue publication with bounded records. A subtitle selection can
become obsolete while the shared file read supplies cues. The observation
SHALL preserve that distinction. Browser cue installation and veto SHALL
remain separate observations.

A retained reply SHALL name its in-flight predecessor when another request
joined a recheck that reused the retained result. A failed source read SHALL
preserve the stated origin of a fallback verdict when it has one. Replay
SHALL identify absent action, request and result evidence. A selected
subtitle packet list SHALL expose exact bounded packet ordinals. The
publication count and revision SHALL describe changes accepted by the cue
store. An installation without a shared revision SHALL leave its publication
link unresolved.

#### Scenario: Another poll sees a running or retained result

- **WHEN** a request joins a running calculation or receives a retained readiness delay
- **THEN** its trace row identifies the same underlying result without a new computation interval
- **AND** a retained delay retains the new origin from which the proxy stated it.

#### Scenario: A subtitle packet is unavailable

- **WHEN** the selected track has an indexed packet whose required bytes are unavailable
- **THEN** the trace retains the list and the missing range
- **AND** it has no completed read or publication for that unsuccessful work.

#### Scenario: Trace records arrive out of order or conflict

- **WHEN** delivery reorders or repeats observation rows
- **THEN** replay retains the owner-local order and coalesces identical duplicates
- **AND** a disputed slot does not supply an observation.

### Requirement: Preserve immutable operation prediction cuts and exact actual outcome association

Each prediction snapshot SHALL retain an exact action, revision, owner clock and capture identity, and the original attempt where available; each relevant computed operation SHALL retain its known predecessors, resource, remaining workload and compatible service, and projected completion. Unknown or unjoinable facts SHALL be explicit. The bounded serializable records SHALL not alter playback or forecast decisions or expose source identifiers or unbounded objects.

#### Scenario: An actual prerequisite finishes later than predicted
- **WHEN** a saved prediction names a valid exact predecessor and target operation and the actual owner records arrive
- **THEN** the offline report SHALL join only the exact actual identities and distinguish the local error from inherited delay using the original captured service model and observed prerequisite/resource availability
- **AND** missing or ambiguous identity, clock or schedule evidence SHALL not be resolved by time proximity, and SHALL retain an unavailable or unallocated result.

#### Scenario: A continuation reuses a prediction or ends without a frame
- **WHEN** polling retains the same result, a later snapshot supersedes it, or a wait is cancelled, failed, unavailable, censored or ends without a moving frame
- **THEN** the report SHALL preserve the original capture and each outcome, without counting duplicate polls as new completed work or inserting later facts into an earlier prediction.

#### Scenario: A cut is too large or contains unidentified input
- **WHEN** a prediction cannot fit the configured field or record bounds, or an atom has an unknown input or no exact actual identity
- **THEN** evidence SHALL carry explicit loss, unavailable or incomplete status; it SHALL not silently truncate required fields, guess work or completion, or copy raw values.

#### Scenario: An exactly attached demand detaches while the shared operation succeeds
- **WHEN** a native operation ends successfully but one independently admitted demand's exact link detaches
- **THEN** replay SHALL retain that demand as matched and cancelled, without a positive completion mark or attributable service error
- **AND** each satisfied demand SHALL retain its own success and share the distinct physical execution; without the demand's terminal link no detachment or satisfaction is inferred.

#### Scenario: An otherwise known forecast exceeds the observation cap
- **WHEN** the original result cannot be enumerated as a bounded prediction transaction
- **THEN** the producer SHALL retain its original scope, clock, cut and applicable result identity in an unknown begin with `reason:overflow` and `atoms:0`, emit scoped overflow loss and seal it incomplete
- **AND** no new forecast calculation, fabricated atom or complete empty cut SHALL be produced.

#### Scenario: An in-flight result has not published its original cut
- **WHEN** a scoped running reply references an ongoing calculation and a unique original continuity cut later arrives
- **THEN** replay SHALL resolve the reference to that original without changing its capture or creating work
- **AND** a retained reply SHALL still require an already-existing earlier original; the unique valid admitted begin SHALL preserve result identity even when its atom transaction is incomplete, without upgrading completeness or scoring unknown atoms. Missing, conflicting or unadmitted origins SHALL remain unresolved.

#### Scenario: Equal native marks do not establish causal completion
- **WHEN** exact native opening or job records have equal marks but contradictory producer sequence
- **THEN** positive opening completion SHALL require attach, bind, successful end and satisfy in that order; positive job completion SHALL require attach before end and end before satisfy, with bind before end; an omitted native dependency relation SHALL be admissible, but an explicitly incompatible relation SHALL NOT prove a demand
- **AND** an early exact opening detach SHALL retain cancellation rather than successful completion.

#### Scenario: A prerequisite or handoff does not prove the claimed readiness
- **WHEN** the required prerequisite’s exact demand satisfaction or held mark comes after the dependent’s evidenced start or finish, including contradictory same-mark sequence (physical end alone is not demand availability)
- **THEN** replay SHALL preserve any comparable total error without inherited/local allocation or earliest-local attribution
- **AND** a native delivery handoff SHALL prove the applicable owner roles, phase, kind, direction, traffic and outcome rather than accept matching keys alone; a failed root SHALL NOT prove success.

#### Scenario: An exact whole-body native transfer includes independent transport telemetry
- **WHEN** a valid native RTC acceptance has a uniquely evidenced peer final dispatch and receipt, successful header/status and matching body/counter evidence
- **THEN** replay SHALL validate the exact applicable transfer owner/op; independent same-wire reader-wait and backpressure/low-water operations SHALL NOT turn that transfer into another sender or change its result
- **AND** competing native sends, a generic or partial receipt, an absent peer or contradicted final SHALL NOT prove completion. Match the unique endpoints by shared typed scope, request, wire, traffic and native roles, keeping association, lane and operation identity local to each owner; distinct local aliases across owners are valid. A contradictory lane or association claim within one local operation SHALL remain `ambiguous`, unscored and without an actual key or outcome. The physical key counts one operation, while the atom's delivery key also retains exact terminal phase and sequence.

#### Scenario: The semantic loader does not repeat native transfer fields
- **WHEN** its `body-validated/end` has the exact local operation, scope, request, wire, association, lane and body size but no optional traffic, direction or predecessor
- **THEN** replay SHALL join only the unique earlier independently proven Drain acceptance, preserving the semantic terminal mark and native fields
- **AND** explicit incompatible fields or references, competing acceptance, absent native final proof or mismatched body size SHALL NOT prove completion.

#### Scenario: Direct HTTP has independent enclosing and EOF operations
- **WHEN** the saved non-RTC receipt has an exact successful local EOF pointer with matching status and byte size
- **THEN** replay SHALL require the unique earlier direct HTTP begin under the same owner, request and typed scope, without requiring the begin's operation alias to equal the EOF's
- **AND** unproved size, missing or ambiguous begin, contradictory order, or mismatched status or bytes SHALL remain unmapped, without inventing evidence.

#### Scenario: Explicit evidence contradicts an otherwise proven native handoff
- **WHEN** an applicable exact RTC intake carries an optional pointer, an exact direct HTTP envelope records a terminal status, or a failed final/discard belongs to the selected native sender operation
- **THEN** an intake pointer SHALL agree with the selected browser dispatch and any recorded envelope terminal status SHALL agree with the exact EOF/receipt; a same-owner/op failed final/discard SHALL remain disqualifying even if its traffic differs from the selected wire bucket
- **AND** genuinely omitted optional native fields SHALL NOT be invented or required in place of independently established proof; independent reader waits and backpressure/low-water operations SHALL NOT be treated as rival senders.

#### Scenario: A different seek or consumer ends without a frame
- **WHEN** a disposition explicitly belongs to a different seek or consumer
- **THEN** it SHALL NOT cancel the selected cut or contradict its exact confirmed frame
- **AND** missing or ambiguous applicable disposition custody SHALL remain censored/unavailable.

#### Scenario: Multiple scoped cuts share an action’s observation history
- **WHEN** missing optional browser custody would choose between competing or disputed typed request claims, or an opening witness lacks its own exact admitted consumer and seek
- **THEN** replay SHALL retain the outcome as censored/unavailable rather than select a frame or cancellation by the unrelated prediction request
- **AND** a legitimately unambiguous owner/action lifecycle may remain admissible; compatible scope evidence SHALL be indexed or aggregated without rescanning the action’s observations per cut within the existing input limits. Canonical frames SHALL use the separate owner/action/revision/confirmation-sequence key; native operation physical keys SHALL remain four members.

#### Scenario: A scoped selection encounters conflicting begin claims
- **WHEN** any individually validated begin claim of a conflicted cut matches the selector, including a disputed sequence alternative
- **THEN** the report SHALL retain the conflict without choosing any contradictory header as admitted evidence; unrelated or invalid claims SHALL NOT select it.

#### Scenario: A service sample was looked up before the capture
- **WHEN** the native Merge's optional age describes an earlier lookup rather than the actual prediction cut
- **THEN** the publisher SHALL retain the evidenced original sample identity, marks and compatible duration/rate without that stale optional age
- **AND** replay SHALL leave a comparable total unallocated when the native lane grant is missing.

The four additive version 2 events (`prediction-cut`, `prediction-atom`,
`prediction-bind`, `prediction-reference`), their closed grammar and replay output
are specified in the [prediction trace reference](../../../docs/forecast-prediction-trace.md).
A successful synchronous submission acknowledgement for these events is not a
proof of durable delivery. Replay SHALL independently recognize loss and gaps.
