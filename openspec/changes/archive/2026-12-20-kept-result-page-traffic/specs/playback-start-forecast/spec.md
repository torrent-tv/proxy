# playback-start-forecast: delta spec (proxy)

Terms as in the synced spec. The page's *other traffic* here is its open requests of kind `other` (`demandOfPath` of `request-demand.js`: its
log posts and any path the proxy's grammar does not name); `control`, `probe`, `media`, `init` and `playlist` requests are demand of the link
of the viewing (torrent-tv/meta#259, acceptance criterion 3) and are not this.

## ADDED Requirements

### Requirement: The forecast's input holds only what the forecast reads of the page's requests

The input of the start forecast SHALL hold, of the page's `requestDemand.report`, every open request except those of kind `other`, and of
the closed requests only the ones the forecast sizes an open request from: for each open request of the input whose size is read from the
closed list (kind `control`, and kind `media` of a session that is none of the forecast's outputs), the newest completed closed request of
the same method, path without its query, and kind. Every other closed request SHALL NOT be in the input. The forecast does not read what the
input does not hold, and a leaf it does not read is not a mark. An open request whose kind cannot be told SHALL stay in the input. The page's
report as the viewer stored it, and the lines that log it, SHALL be unchanged: only the input is cut, by a pure function of the stored report
and the outputs, after the report's own validation and before the forecast, and the closed request kept for an open request SHALL be the one
the forecast's own sizing picks. The answer's `demand.report`, `demand.jobs.open` and `demand.overlap` SHALL count what the forecast read, which
no longer includes the open requests of kind `other`. The forecast SHALL NOT make a job of an open `other` request and SHALL NOT answer
`competing-demand-size-unavailable` for one; an open `other` request that reaches it is answered `request-demand-invalid` with detail
`other-in-report`. An open `control` request with no completed closed request of its route SHALL be unavailable as before, with or without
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

- **GIVEN** an open `control` request and several completed closed requests of its route
- **THEN** the input holds that open request and the newest completed one of the route, and no other closed request
- **WHEN** a request finds the newest completed one replaced by another
- **THEN** the kept result is not served

#### Scenario: A closed request that sizes nothing is not in the input

- **WHEN** a closed request of any kind is added that no open request of the input is sized from
- **THEN** the input is unchanged and the kept result serves the request

#### Scenario: A control request without a completed twin

- **GIVEN** an open `control` request and no completed closed request of its route
- **THEN** the demand is unavailable (`competing-demand-size-unavailable`), as without the cut

#### Scenario: The kind cannot be told

- **WHEN** an open request's kind cannot be told
- **THEN** it stays in the input, its leaves are marks, and the forecast answers `request-demand-invalid` (`other-in-report`), which is not kept

## MODIFIED Requirements

### Requirement: A kept result is served while it is true

A request that finds a kept result for its viewer, output and action SHALL build its input as every request does
(read the statistics, add the report's link sample and the source rate readings) and SHALL NOT call the forecast
when both hold: the marks of its input equal the marks of the kept result, and the wait the kept result stated
has not passed, measured from the time the run that made it began. It SHALL be answered with the kept result in
which `delaySeconds` is the stated wait that remains, `subtitles` is the term the forecast states for the
viewer's chosen subtitle now, `snapshotAtProxyMs`, `snapshotClockEpoch` and `inputCaptures` are absent, and
`stored: { ageMs }` is present, `ageMs` being the age of the run that made it. A fresh answer SHALL NOT carry
`stored`.

A leaf is a mark when the forecast reads it and its value is a fact of the viewing; every other leaf is noise, in one of three
classes. Class "not read": the forecast never reads it (the report's `capture.revision`, `capture.startedAt`, `capture.completedAt`,
`report.snapshotAt`, the requests' `attempt`, `bufferLimitSeconds`, `requestDemand.report.cut.closed`, which only words the detail of an unavailable answer, never kept, and is echoed as evidence). Class "age": a clock age of an event that another mark identifies
(`requestDemand.receivedAtAgeMs`, `releasedAgeMs`, `closedAgeMs`, the browser services' sample ages). Class "progress": a progress or rate
the forecast extrapolates in time (`now`, the link and source rate readings and summaries, the arrival times of source pieces (whether a
piece has one is a mark), the processed-seconds figures, the received bytes of an open request, and the pieces the encoder has made, which
only grow). An input leaf that is in no class SHALL be a mark. Every noise entry in `stored-forecast.js` SHALL carry its class and, for
"not read", the comment «not read by predict» with the place it is validated or last passed; a test SHALL fail for a "not read" entry
whose leaf, changed alone, changes the forecast's answer or is read.

#### Scenario: A page report with a new revision does not end the kept result

- **GIVEN** a kept result and a request whose report carries a new `captureRevision` and `snapshotAt`, aged `releasedAgeMs` and
  `receivedBytes` of an open request, and the same position, buffer, loader fragment and pieces
- **WHEN** the request is answered
- **THEN** the kept result serves it and the forecast is not called

#### Scenario: A made piece does not end it, a lost one does

- **GIVEN** a kept result for a track with ready pieces 1 to 4
- **WHEN** a request finds the pieces 1 to 5
- **THEN** the kept result serves it
- **WHEN** a request finds the pieces 1 to 3, or piece 4 with another size
- **THEN** the forecast is called and the log names the changed mark

#### Scenario: A request finds a true kept result

- **GIVEN** a run that ended with `ready: false`, `delaySeconds: 40`, and whose marks are unchanged 5 s later
- **WHEN** a request is made
- **THEN** the forecast is not called again, `getSourceStats` is called once for that request, and the answer
  has `ready: false`, `stored.ageMs` near 5,000, and `delaySeconds` equal to 40 minus the age in seconds
- **AND** the answer carries no `snapshotAtProxyMs` and no `inputCaptures`, and keeps `operations`

#### Scenario: Noise does not end the kept result

- **GIVEN** a kept result
- **WHEN** a request arrives whose input differs from the run's only in the link sample, the source download
  rate readings, `processedSeconds` and the clock
- **THEN** the answer is served from the kept result

#### Scenario: The page's own traffic does not end the kept result

- **GIVEN** a kept result and a request whose report differs from the run's only in open requests of kind `other` that came or went (the
  page's log posts) and in closed requests that no open request of the input is sized from
- **WHEN** the request is answered
- **THEN** the kept result serves it and the forecast is not called

#### Scenario: Each mark ends the kept result

- **GIVEN** a kept result
- **WHEN**, one at a time, the reported position, the reported buffered seconds, a segment becoming ready, a
  source piece changing between having and not having an arrival time, the source's completeness, the chosen
  subtitle track, an open media, init, playlist, probe or control request appearing or leaving, the loader's fragment or the action changes
- **THEN** the request calls the forecast and the answer has no `stored` field

#### Scenario: The stated wait passes

- **GIVEN** a kept result with `delaySeconds: 2` and unchanged marks
- **WHEN** a request arrives 2 s after the run began
- **THEN** the request calls the forecast

### Requirement: The wait and the service of a kept result are logged at their edges

A run that told at least one request to wait SHALL log, once, when it told its first, `forecast run <session>
consumer=<id>: running for <n>ms; a progress request that arrives meanwhile is answered "forecast-running" and
starts no run`, and when it ends, `forecast run <session> consumer=<id>: ended after <n>ms; <k> progress
request(s) were told to wait while it ran`. A run that told at least one request to wait and ends without its own result being logged (it is replaced by a run of a newer action,
or its viewer leaves the waiting phase or departs, or its output ends) SHALL log, once, at that event, `forecast run <session>
consumer=<id>: dropped after <n>ms; <k> progress request(s) were told to wait while it ran; <cause>`, the cause being `the action
changed`, `the viewer left the waiting phase`, `the viewer left` or `the output ended`; the run's own late end then finds no state and logs
nothing. A run that told no request logs neither line. A kept result that answered a request SHALL log, once, `forecast kept
<session> consumer=<id>: answered from the run of <n>ms ago (reason <reason>, wait <s>s)`, and when a request finds
it untrue, whether or not it answered any request, or when its state ends after it answered one, `forecast kept <session>
consumer=<id>: ended after <n>ms and <k> request(s) answered from it; <cause>`, `k` being 0 for a result that answered none, the cause
being `a mark changed: <name>`, `its stated wait passed` or `the action changed`, once for each kept result. `<name>` is the path of
the first leaf of the marks that differs, written as the noise table writes a leaf (`[]` for an array entry: `bufferedAheadSeconds`,
`requestDemand.report.open[]`, `tracks[].made.ready`), or `subtitles`; a list that gained or lost an entry is named by the list. The
`readiness parts` line of a request answered from a kept result SHALL read `start forecast 0ms (kept)`.

#### Scenario: Three requests during one run

- **WHEN** three requests overlap a run that then ends
- **THEN** the log holds one first line and one end line of `forecast run` with `k` = 3, and the `readiness
  parts` line of that run is logged once

#### Scenario: A kept result serves two requests and ends on a mark

- **WHEN** a kept result answers two requests and a third finds the buffered seconds changed
- **THEN** the log holds one `forecast kept … answered from` line and one `forecast kept … ended after … and 2
  request(s) answered from it; a mark changed: bufferedAheadSeconds` line

#### Scenario: A kept result that served none ends on a mark

- **GIVEN** a run that kept a result, and no request answered from it
- **WHEN** the next request finds an open `media` request that the kept result's marks do not have
- **THEN** the log holds one `forecast kept … ended after … and 0 request(s) answered from it; a mark changed: requestDemand.report.open[]` line
- **WHEN** a further request is made while the same untrue result is still held
- **THEN** that line is not written again

#### Scenario: No overlap, nothing kept

- **WHEN** requests follow one another and each computes a result that is not kept
- **THEN** no `forecast run` and no `forecast kept` line is logged
