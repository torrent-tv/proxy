## ADDED Requirements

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
