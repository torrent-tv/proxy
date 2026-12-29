# playback-start-forecast Specification delta

An *action* of this specification is the viewer's adopted seek, by its id. The paragraph "Terms" says so when this change is archived.

## MODIFIED Requirements

### Requirement: A kept result is served while it is true

A request that finds a kept result for its viewer, output and action SHALL build its input as every request does
(read the statistics, add the viewer's link sample and the source rate readings) and SHALL NOT call the forecast
when all three hold: the marks of its input equal the marks of the kept result, the room the proxy has now still holds the stock the
kept result stored (the next requirement), and the wait the kept result stated has not passed, measured from the time the run that made it
began. It SHALL be answered with the kept result in
which `delaySeconds` is the stated wait that remains, or the finish of a pending subtitle where that is known and later, `subtitles` is the term the forecast states for the
viewer's chosen subtitle now, `snapshotAtProxyMs`, `snapshotClockEpoch` and `inputCaptures` are absent, and
`stored: { ageMs }` is present, `ageMs` being the age of the run that made it. A fresh answer SHALL NOT carry
`stored`.

A leaf is a mark when the forecast reads it and its value is a fact of the viewing; every other leaf is noise, in one of four
classes. Class "not read": the forecast never reads it (the report's `capture.startedAt`, `capture.completedAt`,
`report.snapshotAt`, the requests' `attempt`, `bufferLimitSeconds`, `requestDemand.report.cut.closed`, which only words the detail of an unavailable answer, never kept, and is echoed as evidence). Class "age": a clock age of an event that another mark identifies
(`requestDemand.receivedAtAgeMs`, `releasedAgeMs`, `closedAgeMs`, the browser services' sample ages). Class "progress": a progress or rate
the forecast extrapolates in time (`now`, the link and source rate readings and summaries, the arrival times of source pieces (whether a
piece has one is a mark), the bytes still missing of planned pieces and the moment they were counted, the processed-seconds figures, the received bytes of an open request, and the pieces the encoder has made, which
only grow). Class "bound": a leaf the forecast reads only to compare it with a quantity of its own result, so that the kept result is true
while the comparison gives what it gave (`sourceStorageBytes`, the proxy's room, compared with the stock the start holds). An input leaf that
is in no class SHALL be a mark. Every noise entry in `stored-forecast.js` SHALL carry its class and, for
"not read", the comment «not read by predict» with the place it is validated or last passed; a test SHALL fail for a "not read" entry
whose leaf, changed alone, changes the forecast's answer or is read, and for a "bound" entry whose leaf, changed to a value that leaves the
comparison as it was, changes the forecast's answer.

#### Scenario: A later page report does not end the kept result (AC 3.2)

- **GIVEN** a kept result and a request whose report carries new capture times and a new `snapshotAt`, aged `releasedAgeMs` and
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

#### Scenario: A room that moves and still holds the stock does not end the kept result

- **GIVEN** a kept result whose stored stock is C and a request whose room is any value not below C, larger or smaller than the room at the run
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

#### Scenario: A pending subtitle later than the kept wait
- **GIVEN** a kept result with 4 s left and a chosen subtitle forecast to be read in 6 s
- **WHEN** a request is answered from the kept result
- **THEN** `delaySeconds` is 6, `stored` is present and the forecast is not called

### Requirement: A new action replaces the run and the kept result of an older one

An action is the viewer's adopted seek, named by its id; none before the first in the source they are on. A seek SHALL count only while the viewer is on the source it was made in, and SHALL count again when they are back on it. A request for an action other than the action of the run in progress SHALL
begin its own run, and the older run's end SHALL NOT remove the new run. A kept result of another action SHALL NOT be served.

#### Scenario: A second film before its first seek (AC 3.2)
- **GIVEN** a viewer with an adopted seek in one source, who registers another source
- **WHEN** progress of a file of the second source is asked for
- **THEN** its `frameForecast` has no `seekId`, and after a seek there it has that one's

#### Scenario: Another source registered during playback, and the first again (AC 3.2)
- **GIVEN** a viewer who plays after an adopted seek and a report of it, so that no forecast is needed
- **WHEN** another source is registered for them, then the first one again, and a report of that seek comes
- **THEN** the seek is theirs as before, and no forecast is needed

#### Scenario: A seek during a run (AC 3.2)

- **GIVEN** a run for seek `a` waiting for the source statistics
- **WHEN** seek `b` is adopted and a request is made
- **THEN** that request begins a run and is not told to wait
- **WHEN** the first run's statistics are released
- **THEN** its request is answered with `seekId` `a`, and the state still holds the run for `b`

#### Scenario: A seek after a kept result (AC 3.2)

- **GIVEN** a kept result for seek `a`
- **WHEN** seek `b` is adopted and a request is made
- **THEN** it calls the forecast and is answered without `stored`

### Requirement: The forecast runs only while the viewer waits

The phase of a viewing is the viewer's own statement: `playing`, `waiting` or neither (paused or ended), as its last
report of the current viewing states them. The proxy SHALL treat the phase as `waiting` when the viewer has not stated
it in the current viewing: before its first report, and after a seek was adopted until a report that names it
arrives. A request whose viewer is not in the phase `waiting` SHALL NOT read the source
statistics, SHALL NOT add a reading to the viewer's measurements, SHALL NOT call the forecast and SHALL NOT call
`notePlaybackStorageDemand`, `noteForecast` or `noteViewerWaiting`. It SHALL be answered `200` with the progress the
proxy states without the forecast, `outputMbps: null`, and `playbackReadiness` equal to `{ version: 1, ready: false,
delaySeconds: null, bufferedSeconds: null, reserveSeconds: null, neededSeconds: null, reason: "viewer-not-waiting",
preparedSegments: null, bufferedAtStartSeconds: null, subtitles }`. That answer SHALL carry no snapshot mark and no
`inputCaptures`, and SHALL NOT authorise playback.

#### Scenario: A playing viewer asks for progress

- **GIVEN** a viewer whose last report of the current viewing states `playing: true, waiting: false`
- **WHEN** a progress request is made
- **THEN** `getSourceStats` and the forecast are not called, the answer has `reason: "viewer-not-waiting"`,
  `ready: false` and the cheap fields (`state`, `processedSeconds`, `inputBytes`, `requestedHeight`,
  `requestedUrgent`, `minimumBufferSeconds`, `servingVerdict`), and no `readiness parts` line is logged

#### Scenario: A paused viewer asks for progress

- **GIVEN** a viewer whose last report states `playing: false, waiting: false`
- **WHEN** a progress request is made
- **THEN** the answer is that of the playing viewer

#### Scenario: A viewer that has not yet stated its phase

- **GIVEN** a viewer with no report
- **WHEN** a progress request is made
- **THEN** the forecast is called

#### Scenario: A seek puts the viewer back in the waiting phase (AC 3.2)

- **GIVEN** a viewer whose report names seek `a` and says `playing: true`
- **WHEN** seek `b` is adopted and a request is made before any report that names `b`
- **THEN** the forecast is called
- **WHEN** a report that names `b` says `waiting: true`, and a later one `playing: true`
- **THEN** a request after the first is computed and a request after the second is answered `viewer-not-waiting`

#### Scenario: A stall during playback

- **GIVEN** a playing viewer
- **WHEN** it reports `playing: false, waiting: true` and then makes a progress request
- **THEN** the forecast is called and the answer carries `playbackReadiness` with the forecast's own fields

#### Scenario: The report that precedes the request has not arrived

- **GIVEN** a viewer whose last report states `playing: true`, which has stalled but not yet reported it
- **WHEN** a progress request is made
- **THEN** it is answered `viewer-not-waiting`, and the request made after the report arrives is computed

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

- **WHEN** a report has an open `media`, `init`, `playlist`, `probe` or `control` request (a progress poll, a release)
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

#### Scenario: A closed request of a route the proxy sizes is not in the input (AC-40, AC 3.2)

- **GIVEN** an open `POST /api/transcode-sessions/<id>/fragment-far` (or a `progress` read) and a
  completed closed request of the same route
- **THEN** the input holds that open request and does not hold the closed one

### Requirement: A stream the page stopped for a seek is released at the proxy's seek answer

A `STOPPED` stream of the page's request demand report that carries `stoppedFor: "seek-restatement"` SHALL be released,
in the forecast, at the time the proxy answered the viewer's adopted seek, when the report names that seek:
`{ kind: "released", at: -(seekAnsweredAgeMs / 1000) }`, `seekAnsweredAgeMs` being how long ago the proxy answered.
The track's entry in the `demand` of the `playback readiness` line SHALL carry `stoppedFor`.

#### Scenario: A seek-stopped stream is released at the answer (AC-32, AC 3.2)
- **GIVEN** a report that names the adopted seek, whose video stream is `STOPPED` with `stoppedFor: "seek-restatement"`, and
  that seek answered 0.2 s before the forecast
- **WHEN** `demandJobsOf` reads it
- **THEN** the stream's release is `{ kind: "released", at: -0.2 }`, the demand is not unavailable, and the stream's
  fact carries `stoppedFor: "seek-restatement"`

### Requirement: A stop without a stated reason stays unavailable

A `STOPPED` stream without `stoppedFor` SHALL be answered `request-release-unavailable` as before, and a stream with
`stoppedFor` and no answered seek SHALL be answered `request-release-unavailable` with detail
`seek-answer-unknown`.

#### Scenario: A stop for another reason is still unavailable (AC-32)
- **GIVEN** the same report without `stoppedFor`
- **WHEN** `demandJobsOf` reads it
- **THEN** the demand is unavailable with reason `request-release-unavailable`, and the stream is not released

#### Scenario: No seek was answered (AC-32, AC 3.2)
- **GIVEN** the same report with `stoppedFor`, and a viewer without an answered seek
- **WHEN** `demandJobsOf` reads it
- **THEN** the demand is unavailable with reason `request-release-unavailable` and detail `seek-answer-unknown`

### Requirement: The proxy keeps the time it answered each viewer's latest seek

The proxy SHALL keep, for each viewer, the id of the adopted seek with the time it was answered, and replace both at each adoption. A
session start SHALL NOT change them: it answers no seek. `ViewerRequests` SHALL give the forecast `seekAnsweredAgeMs`, the age of
that time at the forecast, and null when no seek was adopted.

#### Scenario: The later seek replaces the earlier (AC-32, AC 3.2)
- **GIVEN** seek `a` and later seek `b` adopted
- **WHEN** the record is read
- **THEN** it has the id `b` and the time of its own answer

#### Scenario: The forecast of a seeking viewer (AC-32, AC 3.2)
- **GIVEN** `ViewerRequests` with a fake clock, a viewer whose seek `a` was answered at time T, and a report that names `a`
  with a `STOPPED` stream marked `seek-restatement`, forecast at T + 0.2 s
- **WHEN** the forecast runs
- **THEN** the answer does not have reason `request-release-unavailable`, and the `playback readiness` line's stream fact
  carries `stoppedFor`
- **AND GIVEN** seek `b` answered and the report still naming `a`, the report gives no demand

#### Scenario: A start answers no seek (AC-29, AC 3.2)
- **WHEN** a session is started after seek `a`
- **THEN** the record has the id and the time it had

### Requirement: The proxy sizes the control answers that have no body

An open `control` request of the route `fragment-far` SHALL be sized 0 bytes, because the proxy answers it with 204, which has
no body. The page's closed requests SHALL NOT be read to size it. `seek` and `net-report` are no routes.

#### Scenario: A first request has no twin and is 0 bytes (AC-38, AC 3.2)
- **GIVEN** an open `POST /api/transcode-sessions/<id>/fragment-far #1` and an empty `closed` list
- **WHEN** `demandJobsOf` reads it
- **THEN** its competing job has 0 bits, and the demand is not unavailable

#### Scenario: The page's twin is not read for a route the proxy sizes (AC-38, AC 3.2)
- **GIVEN** an open `POST .../fragment-far` and a completed closed one that reports 900 received bytes
- **WHEN** `demandJobsOf` reads it
- **THEN** the competing job has 0 bits

### Requirement: The proxy sizes a progress read by its own latest progress answer

An open `control` request of the route `progress` SHALL be sized the byte length of the proxy's latest progress answer to
the same consumer, given to the forecast as `requestDemand.controlAnswerBytes.progress`. While the proxy has answered that
consumer no progress, the demand SHALL be unavailable (`competing-demand-size-unavailable`). The page's closed requests
SHALL NOT be read to size it.

#### Scenario: A progress read is sized by the proxy's last progress answer (AC-38)
- **GIVEN** an open `GET .../progress #1`, an empty `closed` list and `controlAnswerBytes.progress` 37309
- **WHEN** `demandJobsOf` reads it
- **THEN** its competing job has 298472 bits

#### Scenario: No progress answered yet (AC-38)
- **GIVEN** the same open request and no `controlAnswerBytes.progress`
- **WHEN** `demandJobsOf` reads it
- **THEN** the demand is unavailable with reason `competing-demand-size-unavailable`

### Requirement: The page's evidence is matched by the address the page named

A run SHALL match everything the page states against the output the progress
request named (the address the page asks by), not against the output on the
viewer's screen (`activeOutputFor`): the buffer capture's `actionId`, the
`appendSessionId` of the page's append and fragment samples, and the output
id the page's request paths are read by (`demandOutputs[].sessionId`). A
capture whose `actionId` is not the named address SHALL be invalid with
`unknownReason` `viewer-session-replaced` (when the report names the adopted seek),
and the page's report SHALL NOT be read. Producer facts (encoder runs, speed
readings, segments, the storage key, the rate state) SHALL stay those of the
output on screen. When the named output is not the output on screen, the
`playback readiness` and `readiness parts` lines SHALL carry
`address=<named id>`; when they are the same output, neither line SHALL carry
`address=`.

#### Scenario: A viewer moved by a preset step up is read under the picture's address (AC-18)
- **GIVEN** a waiting viewer moved from the picture onto an output of the same
  height at a better speed setting, whose page reports under the picture's id
  a valid capture with buffered seconds B and its open request for the next
  fragment
- **WHEN** the viewer asks `getSessionProgress(<picture id>, consumer)`
- **THEN** the forecast's reason is not `request-demand-unavailable`,
  `inputCaptures.buffer.validity` is `valid` and `bufferedSeconds` is B

#### Scenario: A limit move and a height step are read the same way (AC-19)
- **GIVEN** the viewer of the scenario above moved instead to another bitrate
  limit of its height, or to another height
- **WHEN** the viewer asks `getSessionProgress(<picture id>, consumer)`
- **THEN** the forecast reads the page's report as above, and the page's media
  request whose path names the picture's id is placed on the output's track:
  the forecast's demand names that track for the picture's stream, with the
  fragment the page's request names, and no media request is left with no
  track (`competing-demand-size-unavailable` with track `null`)

#### Scenario: A capture under an earlier picture's address is refused (AC-20)
- **GIVEN** a moved viewer whose page reports a capture whose `actionId` is
  another address, an earlier picture's
- **WHEN** the viewer asks `getSessionProgress(<picture id>, consumer)`
- **THEN** `inputCaptures.buffer.validity` is `invalid` with `unknownReason`
  `viewer-session-replaced`, the forecast's reason is
  `request-demand-unavailable` and `bufferedSeconds` is not the reported value

#### Scenario: The readiness lines name the address only when it differs (AC-21)
- **WHEN** a run answers a moved viewer
- **THEN** its `playback readiness` and `readiness parts` lines carry
  `address=<picture id>`
- **WHEN** a run answers a viewer on the picture itself
- **THEN** neither line carries `address=`

### Requirement: The proxy keeps every media transfer of a viewer's link

The proxy SHALL keep, for each viewer and from every page report it accepts, the
media transfers on the viewer's link: when the first and the last byte came, on
the page's clock, and the bytes. A finished transfer SHALL be read from the
page's fragment samples, once however many reports repeat it. The largest `operations` of a track seen in one
`appendEpoch` SHALL be the count the next report is compared with, so a report without its lists, or with smaller
totals, SHALL NOT bring a transfer a second time. A media request
the page has open SHALL be kept from the first report that shows bytes of it to the
newest, with the bytes received between the two. When such a request completes,
its fragment's sample SHALL stand in its place; when a report states that it ended in
any other way, what was seen of it SHALL be kept. What was seen of a request that a
report no longer lists, or whose received bytes went down, SHALL go. Init segments, playlists, probes and control
requests SHALL NOT be kept. What was seen of the open requests SHALL go when a report is of
another reporter (the report's `appendEpoch`), which counts its attempts from 1 again. The proxy SHALL keep the 256 finished transfers that
ended last, and SHALL let all go when the page's clock is another one. The page's
clock SHALL NOT be compared with the proxy's.

#### Scenario: Reports repeat, and one is lost
- **GIVEN** a report at 10,000 ms with one sample (first byte 2,000, last byte
  4,000, 100 bytes) and `operations` 1
- **WHEN** the same samples are reported again, and then a report at 13,000 ms has that
  sample and two more (5,000 to 6,000, 200 bytes; 7,000 to 9,000, 300 bytes) with
  `operations` 3
- **THEN** three transfers are kept, each once

#### Scenario: The totals shrink (AC 3.2)
- **GIVEN** a report with two samples and `operations` 2, and after it one without its lists
- **WHEN** a report of the same `appendEpoch` has the first sample alone and `operations` 1, and the next has both again
- **THEN** two transfers are kept, each once

#### Scenario: A transfer is still open
- **GIVEN** an open request for a media fragment with 0 bytes in the report at
  20,000 ms, 100 at 21,500 and 700 at 24,500
- **WHEN** the transfers are read
- **THEN** one is open, from 21,500 to 24,500 ms, with 600 bytes

#### Scenario: The open transfer completes
- **GIVEN** the open transfer above
- **WHEN** a report lists the request as completed and has the fragment's sample
- **THEN** the sample's transfer is kept and the open one is gone

#### Scenario: The open transfer is cancelled
- **GIVEN** the open transfer above
- **WHEN** a report lists the request as cancelled
- **THEN** the transfer from 21,500 to 24,500 ms with 600 bytes is kept as finished

#### Scenario: The page's reporter starts again
- **GIVEN** an open request with 100 bytes in the report at 1,000 ms and 400 at 2,500,
  both of one `appendEpoch`
- **WHEN** reports of another epoch on the same page clock have the same request id with
  900 bytes at 62,500 ms and 1,500 at 64,000
- **THEN** one transfer is open, from 62,500 to 64,000 ms, with 600 bytes, and none is kept
  as finished

#### Scenario: No forecast runs between the reports
- **GIVEN** three reports with a new sample each and no progress request between them
- **WHEN** a progress request comes
- **THEN** its forecast reads all three transfers

#### Scenario: The page is loaded again
- **GIVEN** kept transfers of one page clock
- **WHEN** a report of another page clock is accepted
- **THEN** only transfers of the new clock are kept

## REMOVED Requirements

### Requirement: A session start states the viewer's generation

**Reason**: a start follows an adopted seek, so the proxy knows the viewing and the place (`viewer-intents`, "A session start places the viewer where their record says").
**Migration**: none; page and proxy are updated together.

### Requirement: A superseded progress request is logged once per pair

**Reason**: no progress request is refused as superseded; its answer names the seek (`viewer-intents`, "A progress answer names the seek it was calculated for").
**Migration**: none.
