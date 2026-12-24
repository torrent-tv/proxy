# playback-readiness Specification

## Purpose
Account for measured and missing work that still precedes playback for the
viewer’s current opening action.

## Requirements

### Requirement: Complete opening coverage for the original action

The proxy SHALL calculate a numeric total for an opening action only when the
records account for every atom applicable to that action. Missing or
unmeasured work SHALL be identified by atom. The result SHALL retain measured
atom results even when the action total is unknown. A known cache hit or
known completed operation has zero remaining work. An explicitly identified
inapplicable operation does not delay opening. A repeated operation belongs
to the original action and adds only its own pending work and predecessors.
Enclosing request durations and completed whole-wait medians SHALL NOT
supply a work rate.

#### Scenario: An empty or partial record set

- **WHEN** an action has expected opening atoms but no records, or records for only some expected atoms
- **THEN** the action total is unknown and the absent atoms are named
- **AND** a present atom with known work, known prerequisites and matching measured service retains its numeric result

#### Scenario: A completed or inapplicable atom

- **WHEN** its owner reports a known completion or confirms the atom does not apply
- **THEN** the atom contributes no remaining work

### Requirement: Owner measurement for pending range merging

The existing readiness calculation SHALL receive measured range-merging work
from the priority-map resolution owner when the original action requires a
pending merge with known input ranges. Work is measured in input ranges and
the rate in input ranges per second. The rate SHALL come from timing the same
synchronous merge operation on the current owner clock. A prior sample
SHALL retain its provenance and can price the current work only for the
same raw range array, piece length and source lifetime. The forecast SHALL
serialize pending merges on the shared proxy main-thread service lane, each
with its own compatible measured rate. The forecast SHALL
reject pending work from an incompatible action, output or map revision.
It SHALL retain unknown work separately for each still-unmapped required
input for which the owner cannot provide a matching record. The result of the opening calculation SHALL be observable when its
known or unknown inputs change. The owner SHALL make current queued required
merges available from the update of its demand projection until each
operation resolves or is withdrawn. Lookup SHALL inspect only the requested
segment and its available cache facts without starting a source read or
adding a yield.

#### Scenario: A pending merge has compatible evidence

- **WHEN** a required segment for the current action has known ranges awaiting the merge and the owner has a compatible positive-duration measurement
- **THEN** the readiness calculation retains a numeric result for that atom
- **AND** the full opening time remains unknown when other required atoms lack evidence

#### Scenario: A pending merge lacks compatible evidence

- **WHEN** ranges are unknown, the pending operation is obsolete or the prior sample is incompatible with its input
- **THEN** the forecast names the corresponding unknown work or service and does not infer a rate from the enclosing pass duration

#### Scenario: Nonblocking demand and cache hits

- **WHEN** a known merge is already cached, or a segment is not required by the current opening decision
- **THEN** it adds no pending work to that opening

#### Scenario: An independently required input is missing evidence

- **WHEN** the current action has a measured pending merge for video and no owner record for an independently required, still-unmapped audio input
- **THEN** the video result retains its measured value and the audio input remains explicitly unknown
- **AND** the full opening time remains unknown

#### Scenario: An opening merge waits behind other queued work

- **WHEN** a required segment is queued in the current projection with known ranges and compatible measured service, even before its own turn
- **THEN** the forecast exposes that measured pending work without advancing or delaying the pass
- **AND** an obsolete or already-attempted unresolved segment is withdrawn from the current pass rather than reported as a pending merge

#### Scenario: The active turn has pinned its inputs

- **WHEN** a segment's turn has already retained the exact ranges it will merge
- **THEN** lookup uses those retained ranges, not new cache contents
- **AND** a source read already underway without its result remains unknown
### Requirement: Observe synchronous opening work at the pending owner edge

The proxy SHALL observe a real pending range merge before it executes when
that merge belongs to the current opening's first segment of the selected
output. The observation SHALL use the owner's existing live pending record
and the same opening-work scheduler used for readiness. It SHALL retain the
current operation and prior compatible measurement identities independently.
It SHALL NOT retain already completed work as pending or delay the work for
an observation. The owner event SHALL be separate from readiness responses
and SHALL NOT imply coverage of other opening work.

#### Scenario: The merge ends before the first readiness request

- **WHEN** a current first segment has an actual pending merge with a compatible positive measurement of its exact raw input
- **THEN** the owner's synchronous pending observation contains a numeric scheduled atom before that merge executes
- **AND** the full opening forecast remains unknown when other required work is absent

#### Scenario: The owner does not have compatible evidence

- **WHEN** a first segment has known pending ranges but lacks compatible service evidence
- **THEN** its owner observation has an unknown service instead of a numeric finish

#### Scenario: No genuine first-segment pending operation exists

- **WHEN** work is already merged, belongs only to a later segment, or the opening is inactive or obsolete
- **THEN** the owner does not report it as pending opening work

### Requirement: Operation-independent opening-work scheduling

The scheduler SHALL schedule work from a value-only owner record with
logical work identity, current action and operation identity, remaining
unit and amount, predecessors, service lane, rate-consistency scope,
immutable capture identity and a current-work binding of measured service.
The scheduler SHALL validate identities, units, amount, rate, capture
validity, clock and binding without interpreting any operation-specific
identity, owner, unit, observation or provenance fields. It SHALL keep
consistent rate evidence per scope and serialize work per service lane,
independently. The readiness caller SHALL supply its opening atom coverage;
the scheduler SHALL NOT own a process inventory.

#### Scenario: An operation supplies a measured service

- **WHEN** unrelated operation owners supply valid positive records with
  matching service bindings and separate scopes
- **THEN** their work on one lane is serialized
- **AND** work on different lanes can overlap subject to actual predecessors
- **AND** the same immutable sample with differing valid age remains consistent

#### Scenario: Service evidence is inconsistent

- **WHEN** a required positive work record lacks valid measurement identity,
  matching binding, clock, amount, unit or rate, or conflicts with another
  record in its rate scope or immutable capture identity
- **THEN** the scheduler reports unknown service or invalid identity
- **AND** the opening time is not numeric

#### Scenario: Positive work cannot be represented as a scheduled time

- **WHEN** a positive amount divided by its measured rate is not a finite,
  positive duration, or adding it to the scheduled start does not produce a
  finite, strictly later finish
- **THEN** the scheduler reports the affected work as unknown
- **AND** work depending on that finish, including following positive work on
  its serial lane, remains blocked
- **AND** independent finite finishes are retained, but the total is unknown

### Requirement: The operation owner supplies required opening-work records

The operation owner SHALL establish live pending operation identity and
decide whether a prior measured sample is compatible before binding service
to that operation. For range merges it SHALL retain exact raw-array identity,
source lifetime, piece length, pass, revision, current action/output/demand,
pinned or unresolved inputs, measurement clock and provenance checks. The
same owner SHALL construct the identity, unit and unknown representation
for a required input when no current live record can be returned. The
progress route SHALL consume the owner's matching record and SHALL NOT
reconstruct the operation identity, unit or sample compatibility.
The owner-edge observation SHALL use only the live pending record.

#### Scenario: A distinct prior operation is compatible

- **WHEN** a current required merge has a compatible positive measurement of
  the exact raw range array from an earlier distinct operation
- **THEN** the owner issues a service binding for the current operation
- **AND** the prior capture retains its own original measured identity and provenance
- **AND** both the progress forecast and pending owner edge use the same scheduler

#### Scenario: A required input is missing owner evidence

- **WHEN** one required input has compatible evidence and another has no
  current matching operation, compatible measurement, or timeline identity
- **THEN** the measured atom remains numeric and the other required input
  remains separately and explicitly unknown
- **AND** missing geometry is not replaced with an invented identity
- **AND** the owner edge does not present an unknown fallback as live work

#### Scenario: Diagnostic evidence changes

- **WHEN** a current operation or its immutable service capture changes but
  the numeric rate does not change
- **THEN** the changed diagnostic is observable
- **AND** sample age alone does not count as changed evidence
- **AND** the displayed readiness and ETA remain unaffected

#### Scenario: A deployed opening executes a compatible pending merge

- **WHEN** an actual current first-segment merge has compatible measured
  service on the deployed proxy
- **THEN** its owner observation reports a numeric atom before that merge
  completes, with current and previous operation identities and the measured
  rate
- **AND** the scheduler names other uncovered required atoms as unknown
- **AND** observing the operation starts no reads, adds no yield or delay and
  does not alter download demand or first-segment selection
