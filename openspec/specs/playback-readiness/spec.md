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

### Requirement: Observations are joined by the page reports that cut both clocks

The proxy SHALL keep, for each viewer and output and over the forecast's
look-ahead, when each page report the forecast read was sent on the page's
clock and received on the proxy's. A report received longer ago than the
look-ahead by the proxy's clock SHALL be let go whatever the page's clock says. An observation made on the page SHALL belong
to the interval between two consecutive reports in which it finished by the
page's clock, and one made on the proxy to the interval in which it finished by
the proxy's. The two clocks SHALL NOT be compared. A joint window SHALL be the
shortest run of consecutive intervals in which every service the completion
rests on finished at least one matching observation; windows SHALL be taken
from the newest report backwards and SHALL share no interval. An observation
matches when it is of the same operation, resource, unit and scope: an
encoder's reading SHALL be of the track's measured running set, and one of the
link SHALL be a finished media transfer of the current page clock, by the moment
its last byte came, or, while the viewer has no finished media transfer, a link
sample of that clock. A transfer still open SHALL NOT be an observation. The
scenario of a window SHALL price the link from the window's own transfers. Reports of another page clock epoch SHALL NOT share
a window.

#### Scenario: Two windows of two reports each
- **GIVEN** reports sent at 10,000, 20,000 and 30,000 ms of the page's clock
  and received at 510,000, 520,050 and 530,020 ms of the proxy's, and one
  matching observation of each service in each of the two intervals
- **WHEN** the windows are made
- **THEN** there are two, 10,000 to 20,000 and 20,000 to 30,000

#### Scenario: An interval without one of the services joins the next
- **GIVEN** four reports, observations of every service in the newest interval,
  and in each of the two older ones all but one, a different one in each
- **WHEN** the windows are made
- **THEN** there are two: the newest interval, and the two older ones together

#### Scenario: An observation is used once
- **GIVEN** an encoder reading that finished at the moment a report was received
- **WHEN** the windows are made
- **THEN** it belongs to the interval that ends with that report and to no other

#### Scenario: The page is loaded again
- **GIVEN** reports of one page clock epoch followed by one of another
- **WHEN** the newest is noted
- **THEN** the earlier ones are let go and no window spans both

#### Scenario: Each window has its own transfers
- **GIVEN** two joint windows, a media transfer of 1,000,000 bytes that took 1 s
  finished in the older and one that took 0.1 s in the newer, and a transfer
  still open
- **WHEN** the scenarios are made
- **THEN** each has the one transfer of its window in `linkTransfers`, and the open
  one is in neither

### Requirement: The first required fragments' completion is enumerated over the joint windows

The forecast SHALL name the services the completion rests on: the processing of
every fragment the page takes from its queue up to and including the last first
required fragment, by the queue's own order; the link's delivery, when a transfer
with bits to send starts before the last of those fragments enters the page,
which can be one ahead in the queue that is still on the link; and every encoder
interval, a priced one under every track encoding in it, run opening, input
copy and download that begins before the link's last choice. The link's last choice SHALL be the latest moment at which a job
became eligible, among the jobs the link had chosen when the last first required
fragment entered the page. A planned arrival SHALL be named when, before that
moment, the schedule first asks whether bytes that wait for it are here: a chain
comes to the piece they are for, or, later than the snapshot, a new run looks at
that piece for its stretch or a run fed packet by packet looks at it as its next.
A piece SHALL count as waiting for the plans of its own bytes alone. The bytes a service brings, those still
missing of its planned pieces first, are one queue whose every moment its rate
moves, so a download priced for a piece of the near window SHALL be named whenever
the link's last choice is later than the snapshot.
A transfer behind the last first required
fragment in the queue, and a service that begins at or after the moment that
bounds it, SHALL NOT be named. A change of the speed of a service that is not
named, or of the time of a plan that is not named, SHALL NOT change the
completion. An immediate completion SHALL name no service, and one that never
comes SHALL name everything the schedule put to work. For each joint
window of those services the same forecast function SHALL run on the same input
with the rates of that window's observations, read by the owners' own
summaries. It SHALL stop once the transfers and the page's queue are scheduled
and SHALL NOT cut any schedule short, so that its completion and its services
equal those the whole forecast gives for the same input. Each window SHALL give
one completion with probability one over the number of windows. Rates of different windows SHALL NOT be combined, no distribution
family SHALL be chosen, and no completed wait SHALL enter. `ready`,
`delaySeconds` and `reason` SHALL be the same as without the support.

#### Scenario: Two encoders that trade speed
- **GIVEN** the worked example of the design, section 9: a film of 40 s in
  pieces of 4 s, `video` pieces of 1,000,000 bytes and `audio` pieces of
  100,000 bytes, both encoded by live runs, and two joint windows, one with
  `video` 2x, `audio` 1x, link 4 Mbit/s and page 1e-7 s per byte, the other with
  `video` 1x, `audio` 2.5x, link 8 Mbit/s and page 2e-7 s per byte
- **WHEN** the support is asked for
- **THEN** it is 4.21 s and 5.2 s with probability 1/2 each and nothing else;
  the point is 4.21 s, the immediate probability 0, the support count 2

#### Scenario: The fragments are already held
- **GIVEN** a viewer whose page holds the first required fragment of every
  required track
- **WHEN** the support is asked for
- **THEN** the point is 0, the immediate probability 1, and no scenario runs

#### Scenario: A scenario gives what the whole forecast gives
- **GIVEN** the worked example with a near window of 8 s, so that each track has
  two pieces in it and eight in its tail, and a page forward limit of 30 s
- **WHEN** the forecast runs whole and stopped after the first required
  fragments, at the rates of each window
- **THEN** both give 4.21 s for the older window and 5.2 s for the newer one, and
  the same services; the stopped one has no `delaySeconds`, no `ready` and no
  tail

#### Scenario: The rest of the film does not fit the room
- **GIVEN** a window at whose rates the whole forecast refuses with
  `cushion-exceeds-storage`
- **WHEN** its scenario runs
- **THEN** its completion is the one the whole forecast gives for the same input
  with room enough

#### Scenario: A fragment behind the last required one in the page's queue
- **GIVEN** the worked example with, in both windows, `video` 2x, `audio` 0.95x,
  link 4 Mbit/s and 1,000 ms of processing for a `video` fragment; the page
  holds `audio` from 0 to 4 s, and none of its fragments was measured
- **WHEN** the support is asked for
- **THEN** `video` #0 enters the page at 4 s and is processed until 5 s, `audio`
  #1 enters at 4.41 s, `page-processing` of `audio` is not named, and both
  completions are 5 s

#### Scenario: A fragment ahead of the last required one in the page's queue
- **GIVEN** the same with `audio` 2.5x, so that `audio` #1 enters the page at
  1.8 s
- **WHEN** the support is asked for
- **THEN** there is no point and `page-processing` of `audio` is named, reason
  `browser-processing-unmeasured`

#### Scenario: A fragment still on the link is ahead of the last required one
- **GIVEN** the worked example with both first pieces made, the picture's wholly
  received and being parsed, the soundtrack's requested earlier with 50,000 of
  its 100,000 bytes received
- **WHEN** the support is asked for
- **THEN** `delivery` on `link` is among the services, the completions are
  0.21 s (0.1 s on the link, 0.01 s and 0.1 s in the page) and 0.27 s (0.05 s,
  0.02 s and 0.2 s), and without a link observation there is no point and
  `delivery` is named, reason `no-matching-sample`
- **AND** no `encoding` is among the services

#### Scenario: Two fragments enter the page at the same moment
- **GIVEN** `video` #0 (1,000,000 bytes, required) and `audio` #1 (100,000 bytes,
  the page holding `audio` from 0 to 4 s), both fully received at the snapshot,
  and a page rate of 1e-7 s per byte
- **WHEN** the page released the request of `audio` #1 first
- **THEN** the completion is 0.11 s and the page processing of both tracks is
  named
- **AND WHEN** it released the request of `video` #0 first
- **THEN** the completion is 0.1 s and the page processing of `video` alone is
  named

#### Scenario: A track ends and the other's reading covers it alone
- **GIVEN** the worked example with two `audio` pieces, the page holding `audio`
  from 0 to 4 s, and in both windows `video` 2x, link 4 Mbit/s, 1,000 ms of
  processing for a `video` fragment and 10 ms for an `audio` fragment
- **WHEN** `audio` runs at 0.9x, 1.25x or 2x and so ends at 4.44 s, 3.2 s or 2 s,
  with `video` #0 made and chosen by the link at 2 s
- **THEN** no price is named, and both completions are
  4 s + 1,000,000 bytes at 1,010 ms / 1,100,000 bytes = 4.918 s
- **AND WHEN** `audio` runs at 2.1x and so ends at 1.905 s, before that choice
- **THEN** no price is named, `audio` #1 takes the link first, for 0.2 s, and both
  completions are 5.023 s

#### Scenario: A price that begins while the page processes the last required fragment
- **GIVEN** the same with `audio` 0.95x, `video` read alone, and `audio` #1 waiting for
  1,000,000 bytes at a download rate that brings them at 4.44 s, after `video` #0,
  made and chosen by the link at 2 s, entered the page at 4 s
- **WHEN** the support is asked for
- **THEN** no intrinsic price is named, and both completions are 4.918 s
- **AND WHEN** the bytes come at 3.2 s, while `video` #0 is on the link, or at 2 s, at
  the choice itself
- **THEN** the same holds
- **AND WHEN** they come at 1.9 s
- **THEN** there is no point, and the intrinsic prices of `video` and of `audio`, whose
  cost is part of that price, are named

#### Scenario: An opening that ends while its run waits for bytes
- **GIVEN** a live run whose opening has 1 s left and whose first piece's bytes
  arrive at 2 s
- **WHEN** the shared resources are scheduled
- **THEN** the opening is noted at 2 s, when the run came to it, and is named when
  the link's last choice is later than that

#### Scenario: Everything first required is made while other work runs
- **GIVEN** the worked example with both first pieces made and nothing of them
  received, both live runs making later pieces at their price, which no
  reading covers; in one window link 4 Mbit/s and page 1e-7 s per byte, in
  the other 8 Mbit/s and 2e-7 s per byte
- **WHEN** the support is asked for
- **THEN** only `delivery` and the page processing of both tracks are named, the
  support is 2.21 s and 1.22 s with probability 1/2 each, and the point is 1.22 s

#### Scenario: A made fragment waits for its init
- **GIVEN** the worked example with link 4 Mbit/s, page 1e-7 s per byte, `video`
  #0 made and wholly received, its init of 100,000 bytes ready at 3 s, and the
  page holding `audio` from 0 to 4 s
- **WHEN** `audio` runs at 2x
- **THEN** the completion is 3.3 s and `encoding` of `audio` is named
- **AND WHEN** `audio` #1 takes 2.9 s to make, so that it is on the link when the
  init is ready
- **THEN** the completion is 3.4 s and `encoding` of `audio` is named

#### Scenario: A plan that could come early is named
- **GIVEN** the worked example with link 4 Mbit/s and page 1e-7 s per byte, both
  encoders served by a price of 0.5 machine seconds per film second, the page
  holding `audio` from 0 to 4 s, and `audio` #1 waiting for bytes planned at 10 s
- **WHEN** the forecast runs
- **THEN** the completion is 4.1 s and `planned-arrival` is named
- **AND WHEN** the same bytes are planned at 1 s
- **THEN** the completion is 5.1 s

#### Scenario: A download does not queue behind a plan
- **GIVEN** the same with the page holding `audio` from 0 to 8 s, `video` #1
  waiting for 1,000,000 bytes planned at 10 s and 1,000,000 bytes at the measured
  rate of 10,000,000 bytes per second, and `audio` #2 for 1,000,000 bytes of the
  same source at that rate
- **WHEN** the forecast runs
- **THEN** the bytes of `audio` #2 come at 0.2 s, the completion is 5.9 s,
  `download` is named and `planned-arrival` is not
- **AND WHEN** the planned bytes are planned at 0.5 s
- **THEN** the same holds
- **AND WHEN** they are planned at 10 s and all 1,000,000 are still missing
  (`plannedBytes`)
- **THEN** the bytes of `audio` #2 come at 0.3 s, the completion is 5.8 s and the
  same services are named

#### Scenario: A download begins at the snapshot whatever is planned
- **GIVEN** the worked example with link 4 Mbit/s and page 1e-7 s per byte,
  `video` 2x, the page holding `audio` to the end, and `video` #1 reading
  1,000,000 bytes planned at 3 s and 1,000,000 bytes at the measured rate of
  10,000,000 bytes per second
- **WHEN** the forecast runs
- **THEN** the completion is 4.1 s, `download` is named and `planned-arrival` is not

#### Scenario: A plan that a new run's stretch asks for
- **GIVEN** the run of the design, section 3.7, admitted at 1 s for a piece whose
  bytes come then, the next piece's bytes planned at 50 s
- **WHEN** the forecast runs
- **THEN** the completion is 4.11 s and `planned-arrival` is named
- **AND WHEN** the next piece's bytes are planned at 0.9 s
- **THEN** the stretch takes both pieces and the completion is 5.11 s

#### Scenario: A plan first asked for at the link's last choice
- **GIVEN** the worked example with link 4 Mbit/s and page 1e-7 s per byte,
  `video` 2x, the page holding `audio` to the end, and `video` #1 waiting for
  bytes planned at 10 s
- **WHEN** the forecast runs
- **THEN** `video` #0 is made at 2 s, when its run first comes to `video` #1, the
  completion is 4.1 s and `planned-arrival` is not named
- **AND WHEN** the bytes are planned at 0.5 s
- **THEN** the same holds

#### Scenario: The plan of an earlier piece is not named with a later one
- **GIVEN** the worked example with link 4 Mbit/s and page 1e-7 s per byte,
  `video` 2x, the page holding `audio` from 0 to 8 s, `video` #1 waiting for
  1,000,000 bytes of the source `late` planned at 10 s, first asked for at 2 s,
  the link's last choice, and `audio` #2 for 1,000,000 bytes of the source
  `other`, of another torrent, planned at 10 s and asked for at 0
- **WHEN** the forecast runs
- **THEN** the completion is 4.1 s and `planned-arrival` is named for `other` and
  not for `late`

#### Scenario: A piece waits for planned bytes and for bytes with no plan
- **GIVEN** the worked example with link 4 Mbit/s and page 1e-7 s per byte, both
  encoders served by a price of 0.5 machine seconds per film second, the page
  holding `audio` from 0 to 4 s, and `audio` #1 reading one range of 2,000,000
  bytes of a source in torrent pieces of 1,000,000 bytes, the first planned at
  10 s, the second with no plan, at a measured rate of 10,000,000 bytes per second
- **WHEN** the forecast runs
- **THEN** the completion is 4.1 s and `planned-arrival` and `download` are named
- **AND WHEN** the first is planned at 1 s
- **THEN** the completion is 5.1 s and both are named

#### Scenario: What is not named does not move the completion
- **GIVEN** any input with a positive completion
- **WHEN** a service that is not named, or all of them at once, runs faster or
  slower, or an unnamed plan comes earlier or later
- **THEN** the completion is the same

### Requirement: The point follows the support and its uncertainty comes from it alone

The point SHALL be the median of the support weighted by probability over
completion when every completion is positive, 0 when every completion is 0, and
absent, with the immediate probability, when both occur. The answer SHALL carry
the support count, every completion with its window and probability, the least
and the most completion, and the expected absolute relative error of the point
over the support. That error SHALL be null without a point, for a point of 0
and for a support of one completion.

#### Scenario: Positive support
- **GIVEN** a support of 4.21 s and 5.2 s with probability 1/2 each
- **WHEN** the answer is made
- **THEN** the point is 4.21 s, the least 4.21, the most 5.2 and the expected
  relative error 0.5 × 0.99 / 5.2 = 0.0952

#### Scenario: Only immediate completions
- **GIVEN** a support of two completions of 0
- **WHEN** the answer is made
- **THEN** the point is 0, the immediate probability 1, the support count 2 and
  the expected relative error null

#### Scenario: Immediate and positive completions
- **GIVEN** a support of 0 with probability 1/4 and 2 s with probability 3/4
- **WHEN** the answer is made
- **THEN** there is no point, the immediate probability is 0.25, the least is 0
  and the most 2, and the expected relative error is null

#### Scenario: One window
- **GIVEN** one joint window with a completion of 5.2 s
- **WHEN** the answer is made
- **THEN** the point is 5.2 s, the support count 1 and the expected relative
  error null

### Requirement: A service without a joint observation is named and gives no number

When a service the completion rests on has no matching observation, or none
between the kept reports, or a scenario rests on a service with no observation
in its window or has no finite completion, the answer SHALL have no point, an
empty support, and a list of the unsupported services, each with its resource,
its track or source where it has one, and the reason. An encoder's price,
a run's opening, an input copy and a planned piece arrival that the completion rests
on SHALL always be so named. A
track whose page processing is unmeasured SHALL be named and SHALL NOT count as
0. A forecast that has no answer SHALL give its own reason and the term it
named.

#### Scenario: A track ends and leaves the other alone
- **GIVEN** the worked example with one `audio` piece
- **WHEN** the support is asked for
- **THEN** no service is unsupported: the readings of `video` beside `audio` cover it
  alone. The support is 4.21 s and 5.2 s and the point is 4.21 s

#### Scenario: A track no reading covers
- **GIVEN** the worked example with two `audio` pieces, the page holding `audio` from 0
  to 4 s, `video` read alone, and `audio` #1 waiting for bytes that come at 1 s
- **WHEN** the support is asked for
- **THEN** there is no point, and `encoding` of `video` and of `audio` on `processor`
  with the term `intrinsic-cost` are named, reason `no-matching-sample`

#### Scenario: No transfer was observed
- **GIVEN** the worked example without the link readings of the page's clock
  between the kept reports, one older reading remaining
- **WHEN** the support is asked for
- **THEN** there is no point and `delivery` on `link` is named, reason
  `no-shared-window`

#### Scenario: A track has no processed fragment
- **GIVEN** the worked example without the `audio` fragment samples
- **WHEN** the support is asked for
- **THEN** there is no point and `page-processing` of `audio` on `page` is
  named, reason `browser-processing-unmeasured`

#### Scenario: Only one scenario needs an unobserved service
- **GIVEN** the example of "A track no reading covers" with `video` 1x and `audio` 2.5x in
  the older window, `video` 2x and `audio` 1x in the newer one, and the bytes of `audio`
  #1 coming at 3.5 s: before the link's last choice at the older window's rates, and not at
  the newer one's or at the forecast's own
- **WHEN** the support is asked for
- **THEN** there is no point, and the intrinsic prices of `video` and of `audio` are
  named with the older window

#### Scenario: A track the completion does not rest on was observed at another time
- **GIVEN** a soundtrack held to the end, a picture with two joint windows, and
  soundtrack fragments the page processed in one of them only
- **WHEN** the support is asked for
- **THEN** the completion of the other window is at the picture's own page rate

#### Scenario: The page processes a tail fragment before the completion
- **GIVEN** a track held to the end of the near window whose tail is delivered
  before the other track's first required fragment, and no fragment of it
  measured
- **WHEN** the support is asked for
- **THEN** there is no point and `page-processing` of that track is named,
  reason `browser-processing-unmeasured`

#### Scenario: The forecast has no answer
- **GIVEN** a forecast that answers `processor-cost-unavailable` and names a track
- **WHEN** the support is asked for
- **THEN** the unsupported entry has that reason and that term, and no scenario runs

### Requirement: The support is said in the log and the request does not wait for it

The request SHALL NOT wait for a scenario of the support, and the answer to the
page SHALL be the same as without it. The support SHALL be made after a fresh
forecast's answer is determined and never for a kept result, one at a time for a
viewer and output; when no scenario runs, its line MAY be written before the
answer leaves. Each scenario SHALL run in a turn of the event loop of its own,
and none SHALL run after the viewer's action changed or the viewer left, or when
the forecast itself names an unsupported service. Scenarios SHALL run only for
the first support of an action that has windows and for one that has at least
twice the windows of the last support begun for the action, whether that one was
completed, refused, failed or ended unsaid; when they are not to run, no
scenario SHALL run and no line be written. The `completion support` line SHALL
carry the answer, how many scenarios ran and how long they took. It SHALL be
written for every support that ran a scenario and was still wanted at its end,
and for one that ran none when the action or the list of unsupported services
differs from the last line's or the last line had scenarios. An error in
the support SHALL be said in the log and SHALL reach neither the answer nor the
process.

#### Scenario: The answer does not wait
- **GIVEN** a fresh forecast with two joint windows and an event-loop turn that
  does not come
- **WHEN** the page asks for its progress
- **THEN** it is answered, and a second request is not told `forecast-running`

#### Scenario: A turn before each scenario
- **GIVEN** two joint windows
- **WHEN** the support is made
- **THEN** a turn of the event loop is awaited before each of the two runs

#### Scenario: One support at a time
- **GIVEN** a support being made
- **WHEN** another fresh forecast is made for the same viewer and output
- **THEN** no second support starts

#### Scenario: Supports of a growing number of windows
- **GIVEN** four fresh forecasts of one action, each after the support before it
  ended, with 1, 2, 3 and 4 joint windows
- **WHEN** their supports are asked for
- **THEN** 1, 2, 0 and 4 scenarios run and three lines are written; 20 fresh
  forecasts with 0 to 19 windows run 31 scenarios, for 1, 2, 4, 8 and 16 windows

#### Scenario: The same windows again
- **GIVEN** a support of two joint windows that ended, with a line, by an error or
  refused by a scenario
- **WHEN** another fresh forecast of the action has two joint windows
- **THEN** no scenario runs and no line is written

#### Scenario: A new action
- **GIVEN** a support of 16 joint windows
- **WHEN** a fresh forecast of the viewer's next action has one
- **THEN** its scenario runs and its line is written

#### Scenario: The viewer seeks while scenarios run
- **GIVEN** a support being made for one action
- **WHEN** the viewer's action changes before it ends
- **THEN** no further scenario runs and no `completion support` line is written
  for it

#### Scenario: The support fails
- **GIVEN** a scenario whose forecast throws
- **WHEN** the support is made
- **THEN** the log says so and the page's answer is as without the support

#### Scenario: The page's answer
- **GIVEN** a forecast with a support
- **WHEN** the progress answer is written
- **THEN** it has neither the support nor the list of services

### Requirement: File, source and active replies identify the same first-frame endpoint

For a scoped video request the proxy SHALL report the first advancing audio-ready frame endpoint with the viewer action, revision, selected source file, id of the viewer's adopted seek (none before the first in that source) and phase. A request without an established file selection SHALL NOT establish one for the viewer. The proxy SHALL constrain the reference to the current viewer and output. A newer unavailable result SHALL convey the missing fact explicitly. A continuity delay, fragment processing point or subtitle finish SHALL NOT become a first-frame point. The page owns browser prerequisites.

#### Scenario: Discovery through active playback
- **WHEN** a scoped file list, a pending then populated source statistics read and active progress describe one selected video
- **THEN** the replies identify the same endpoint and action, each with its own request revision and phase
- **AND** missing metadata or browser work leaves the full point absent while the component facts retain their meanings

#### Scenario: An asynchronous answer loses its viewer
- **WHEN** the viewer is replaced during the source read or another seek is adopted while progress is calculated
- **THEN** the old request cannot publish a forecast for the replacement or record its evidence against the replacement

#### Scenario: A required output fails during a deferred progress read
- **WHEN** a terminal input failure of the picture or selected separate soundtrack arrives while the proxy reads source statistics
- **THEN** the progress reply states the current failed output and its error and clears the frame contribution as `output-failed`
- **AND** the reply carries no warmup for the failed viewing

#### Scenario: The fragment calculation finishes
- **WHEN** joint observations support a finite first-fragment completion while browser service remains unknown
- **THEN** the log still identifies the fragment result and no answer presents it as a complete first-frame prediction

### Requirement: A frame input states its original capture interval

The proxy SHALL preserve owner clock epochs and the original start and completion marks with request receipt and response preparation. Missing, invalid and reused captures SHALL NOT acquire a fresh origin from serialization.

#### Scenario: A worker read spans several instants
- **WHEN** source statistics are read inside a request
- **THEN** both worker marks reach the page unchanged, and the request interval encloses them

#### Scenario: Progress uses retained work
- **WHEN** a kept answer states a remaining safe delay at a new instant
- **THEN** the stated delay retains its own origin and no new capture of the original evidence is claimed
