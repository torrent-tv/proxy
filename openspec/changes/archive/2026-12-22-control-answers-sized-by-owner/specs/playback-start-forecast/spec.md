# playback-start-forecast — delta spec (proxy), the proxy's own control answers

## ADDED Requirements

### Requirement: The proxy sizes the control answers that have no body

An open `control` request of the route `seek`, `net-report` or `fragment-far` SHALL be sized 0 bytes, because the proxy
answers each with 204, which has no body. The page's closed requests SHALL NOT be read to size it.

#### Scenario: A first seek has no twin and is 0 bytes (AC-38)
- **GIVEN** an open `POST /api/transcode-sessions/<id>/seek #1` and an empty `closed` list
- **WHEN** `demandJobsOf` reads it
- **THEN** its competing job has 0 bits, and the demand is not unavailable

#### Scenario: The page's twin is not read for a route the proxy sizes (AC-38)
- **GIVEN** an open `POST .../seek` and a completed closed `POST .../seek` that reports 900 received bytes
- **WHEN** `demandJobsOf` reads it
- **THEN** the competing job has 0 bits

### Requirement: The proxy sizes a progress read by its own latest progress answer

An open `control` request of the route `progress` SHALL be sized the byte length of the proxy's latest progress answer to
the same consumer, given to the forecast as `requestDemand.controlAnswerBytes.progress`. While the proxy has answered that
consumer no progress, the demand SHALL be unavailable (`competing-demand-size-unavailable`). The page's closed requests
SHALL NOT be read to size it.

#### Scenario: A progress read is sized by the proxy's last progress answer (AC-38)
- **GIVEN** an open `GET .../progress?generation=1 #1`, an empty `closed` list and `controlAnswerBytes.progress` 37309
- **WHEN** `demandJobsOf` reads it
- **THEN** its competing job has 298472 bits

#### Scenario: No progress answered yet (AC-38)
- **GIVEN** the same open request and no `controlAnswerBytes.progress`
- **WHEN** `demandJobsOf` reads it
- **THEN** the demand is unavailable with reason `competing-demand-size-unavailable`

### Requirement: The proxy keeps the size of its latest progress answer per viewer

The proxy SHALL keep, for each viewer, the byte length of the body of the latest progress answer it wrote to that viewer's
consumer id, replace it at each answer, and give it to the forecast of that viewer as
`requestDemand.controlAnswerBytes.progress`; before any answer it is null.

#### Scenario: The next forecast carries the last answer's size (AC-39)
- **GIVEN** a viewer to whom the progress route has answered a body of N bytes
- **WHEN** the next forecast input of that viewer is built
- **THEN** `requestDemand.controlAnswerBytes.progress` is N
- **AND GIVEN** a viewer that was answered no progress, it is null

#### Scenario: Another viewer's answer is not used (AC-39)
- **GIVEN** two viewers, only the first answered a progress body of N bytes
- **WHEN** the forecast input of the second is built
- **THEN** its `controlAnswerBytes.progress` is null

### Requirement: The size of a progress answer is not a mark of a kept result

The leaf `requestDemand.controlAnswerBytes` SHALL be listed as noise of class `progress` in the stored forecast's rules, so
that a change of the size of a progress answer alone does not end a kept result.

#### Scenario: A new progress answer keeps the result (AC-40)
- **GIVEN** a kept not-ready result and a forecast input that differs only in `requestDemand.controlAnswerBytes.progress`
- **WHEN** `stillTrue` is asked
- **THEN** the kept result is still true

## MODIFIED Requirements

### Requirement: The forecast's input holds only what the forecast reads of the page's requests

The input of the start forecast SHALL hold, of the page's `requestDemand.report`, every open request except those of kind `other`, and of
the closed requests only the ones the forecast sizes an open request from: for each open request of the input whose size is read from the
closed list (kind `control` of a route the proxy does not size itself, and kind `media` of a session that is none of the forecast's outputs), the newest completed closed request of
the same method, path without its query, and kind. Every other closed request SHALL NOT be in the input. The forecast does not read what the
input does not hold, and a leaf it does not read is not a mark. An open request whose kind cannot be told SHALL stay in the input. The page's
report as the viewer stored it, and the lines that log it, SHALL be unchanged: only the input is cut, by a pure function of the stored report
and the outputs, after the report's own validation and before the forecast, and the closed request kept for an open request SHALL be the one
the forecast's own sizing picks. The answer's `demand.report`, `demand.jobs.open` and `demand.overlap` SHALL count what the forecast read, which
no longer includes the open requests of kind `other`. The forecast SHALL NOT make a job of an open `other` request and SHALL NOT answer
`competing-demand-size-unavailable` for one; an open `other` request that reaches it is answered `request-demand-invalid` with detail
`other-in-report`. An open `control` request of a route the proxy does not size itself (`release`, `warm`) with no completed closed request of its route SHALL be unavailable as before, with or without
the cut.

#### Scenario: The answer does not depend on the page's other traffic

- **GIVEN** two reports of one viewer that differ only in open `other` requests (a log post) and in closed requests that no open request of the
  input is sized from
- **WHEN** the forecast is asked for each
- **THEN** its input is the same, and its answer is equal in every field, `demand` included

#### Scenario: Demand of the viewing stays

- **WHEN** a report has an open `media`, `init`, `playlist`, `probe` or `control` request (a net report, a progress poll)
- **THEN** it is in the input, as a job of the schedule and as a mark: it appearing or leaving ends the kept result

#### Scenario: A closed request that sizes an open control request stays

- **GIVEN** an open `control` request of the route `release` and several completed closed requests of its route
- **THEN** the input holds that open request and the newest completed one of the route, and no other closed request
- **WHEN** a request finds the newest completed one replaced by another
- **THEN** the kept result is not served

#### Scenario: A closed request that sizes nothing is not in the input

- **WHEN** a closed request of any kind is added that no open request of the input is sized from
- **THEN** the input is unchanged and the kept result serves the request

#### Scenario: A control request without a completed twin

- **GIVEN** an open `control` request of the route `release` and no completed closed request of its route
- **THEN** the demand is unavailable (`competing-demand-size-unavailable`), as without the cut

#### Scenario: The kind cannot be told

- **WHEN** an open request's kind cannot be told
- **THEN** it stays in the input, its leaves are marks, and the forecast answers `request-demand-invalid` (`other-in-report`), which is not kept

#### Scenario: A closed request of a route the proxy sizes is not in the input (AC-40)

- **GIVEN** an open `POST /api/transcode-sessions/<id>/seek` (or `net-report`, `fragment-far`, or a `progress` read) and a
  completed closed request of the same route
- **THEN** the input holds that open request and does not hold the closed one
