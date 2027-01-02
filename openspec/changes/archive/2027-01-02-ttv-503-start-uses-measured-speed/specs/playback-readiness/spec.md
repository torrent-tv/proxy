## MODIFIED Requirements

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
