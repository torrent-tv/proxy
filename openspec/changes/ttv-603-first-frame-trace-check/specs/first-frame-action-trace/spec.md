## ADDED Requirements

### Requirement: Offline trace verification independently checks every inventory operation

The proxy SHALL publish an on-demand offline checker for bounded sanitized
saved traces or fixtures. It SHALL preserve the 179 historical audit rows and
178 raw identifiers, both B4 contexts, originally retired P15, and the later
SessionRetry retirement. It SHALL derive conditional required occurrences
from independent inputs or decisions, not the presence of the target event.
It SHALL report unmapped producer paths and orphan requirements. It SHALL not
start or connect to a player, torrent, or network.

The on-demand version-1 command SHALL accept `--scenario`, `--browser`,
`--proxy`, optional `--relay`, and optional paired `--page` and
`--action` selectors. Its results SHALL contain `version`, `verdict`,
`inventory`, `actions`, `physical`, `coverage`, and `diagnostics`.
The scenario SHALL specify version, producerVersions, captures and actions.
Each action SHALL preserve retrospective `actual.operations` separately
from `cuts[].facts.operations`; the latter SHALL contain only admissible
as-of evidence. Exit 0 denotes complete evidence, exit 1 denotes incomplete
or contradictory evidence, and exit 2 denotes invalid input/usage or limit
refusal. The JSON contract and diagnostic codes are specified in the design.

#### Scenario: An independently required operation emits nothing

- **WHEN** an input or witnessed decision requires an operation and all of its
  records, including both ends, are absent
- **THEN** the checker SHALL diagnose the missing occurrence and name the
  independent witness, even if the remaining stream sequence is complete.

#### Scenario: The path legitimately excludes an operation

- **WHEN** a current exact cache proof, independent negative decision, declared
  external wait, or retirement applies
- **THEN** the checker SHALL retain that specific status and SHALL NOT invent
  service, completion, or a zero duration for unknown work.

### Requirement: Actual critical-path evidence is causal and resource-aware

The checker SHALL identify actions and physical jobs by exact owner, lifecycle,
revision, attempt and scoped lineage. It SHALL reconstruct actual predecessors,
alternatives, and parallel occupancy from validated exact evidence without
subtracting unrelated clock epochs, inventing causal edges from adjacency, or
double-counting a shared job, nested envelope, duplicate counter, or overlapping
interval. It SHALL account for canonical frame or explicit terminal from
intent within measured resolution and transit bounds and report any otherwise
unexplained portion.

#### Scenario: Two viewers share an executing job

- **WHEN** two current actions share one physical job and one cancels its
  demand
- **THEN** the checker SHALL account for the one job and remaining action's
  dependency, preserve the cancelled outcome, and report only measured work
  under valid resource and clock bounds.

#### Scenario: The final predecessor may be either of two

- **WHEN** exact dependency edges are known but cross-clock timing permits
  either of two predecessors to be last
- **THEN** the checker SHALL preserve both as alternatives with bounded
  placement and report any unresolved interval rather than choose by timestamp.

### Requirement: As-of evidence is prefix-stable and independently scored

The checker SHALL expose immutable action, applicable first-second, earlier
render, changed-evidence and terminal cuts. It SHALL retain the facts,
compatible service and gaps actually available at the cut, with later facts
and retrospective reconciliation reported separately. It SHALL report logging,
measurement, calculation and integration coverage independently for all
baseline rows and the work-only subset, and separate completeness from
measurement readiness, playback outcome and estimate evaluation.

#### Scenario: A late observation refers to a pre-cut physical event

- **WHEN** a later observation attributes work or confirms an earlier frame
- **THEN** changing or removing the later observation SHALL NOT change the
  earlier cut facts, although it MAY change retrospective conclusions.

#### Scenario: The trace is complete with an unavailable number

- **WHEN** every applicable operation has validated trace evidence or an
  observed reason for unknown work but no compatible measured service or
  numeric estimate is available
- **THEN** the evidence SHALL NOT be called missing merely because a value is
  unavailable, and the unavailable value SHALL NOT count as a successful
  calculation or estimate.
