## ADDED Requirements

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
