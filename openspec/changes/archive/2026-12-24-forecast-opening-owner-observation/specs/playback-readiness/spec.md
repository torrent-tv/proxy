## ADDED Requirements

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
