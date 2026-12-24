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
