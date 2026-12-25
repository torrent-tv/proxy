# playback-readiness — delta spec (proxy)

## ADDED Requirements

### Requirement: Observations are joined by the page reports that cut both clocks

The proxy SHALL keep, for each viewer and output and over the forecast's
look-ahead, when each page report the forecast read was sent on the page's
clock and received on the proxy's. A report received longer ago than the
look-ahead by the proxy's clock SHALL be let go, whatever the page's clock says. An observation made on the page SHALL belong
to the interval between two consecutive reports in which it finished by the
page's clock, and one made on the proxy to the interval in which it finished by
the proxy's. The two clocks SHALL NOT be compared. A joint window SHALL be the
shortest run of consecutive intervals in which every service the completion
rests on finished at least one matching observation; windows SHALL be taken
from the newest report backwards and SHALL share no interval. An observation
matches when it is of the same operation, resource, unit and scope: an
encoder's reading SHALL be of the track's current running set, a link reading
of the current page clock. Reports of another page clock epoch SHALL NOT share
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

### Requirement: The first required fragments' completion is enumerated over the joint windows

The forecast SHALL name the services the completion rests on: the processing of
every fragment the page takes from its queue up to and including the last first
required fragment, by the queue's own order, and every other service that begins
before the last of those fragments enters the page, which can be one ahead in
the queue that is still on the link. A transfer behind the last first required
fragment in the queue, and a service that begins at or after that entry, SHALL
NOT be named. For each joint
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

#### Scenario: A price that begins while the page processes the last required fragment
- **GIVEN** the worked example with two `audio` pieces, the page holding `audio`
  from 0 to 4 s, and in both windows `video` 2x, link 4 Mbit/s, 1,000 ms of
  processing for a `video` fragment and 10 ms for an `audio` fragment
- **WHEN** `audio` runs at 0.9x and so ends at 4.44 s, after `video` #0 entered the
  page at 4 s
- **THEN** the intrinsic price of `video` is not named, and both completions are
  4 s + 1,000,000 bytes at 1,010 ms / 1,100,000 bytes = 4.918 s
- **AND WHEN** `audio` runs at 1.25x and so ends at 3.2 s
- **THEN** there is no point and the intrinsic price of `video` is named

#### Scenario: An opening that ends while its run waits for bytes
- **GIVEN** a live run whose opening has 1 s left and whose first piece's bytes
  arrive at 2 s
- **WHEN** the shared resources are scheduled
- **THEN** the opening is noted at 2 s, when the run came to it, and is named when
  the last first required fragment enters the page later than that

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
its track or source where it has one, and the reason. An encoder's price
outside its measured running set, a run's opening, an input copy and a planned
piece arrival that the completion rests on SHALL always be so named. A
track whose page processing is unmeasured SHALL be named and SHALL NOT count as
0. A forecast that has no answer SHALL give its own reason and the term it
named.

#### Scenario: A track ends and leaves the other alone
- **GIVEN** the worked example with one `audio` piece
- **WHEN** the support is asked for
- **THEN** there is no point and `encoding` of `video` on `processor` with the
  term `intrinsic-cost` is named, reason `no-matching-sample`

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
- **GIVEN** two joint windows, and rates in the older one at which one track's
  last piece is made before the completion, which the forecast's own rates and
  the newer window's do not
- **WHEN** the support is asked for
- **THEN** there is no point, and the intrinsic price is named with the older
  window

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
