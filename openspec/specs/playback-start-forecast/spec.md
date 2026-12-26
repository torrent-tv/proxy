# playback-start-forecast Specification

## Purpose
TBD - created by archiving change forecast-state. Update Purpose after archive.

Terms: a *run* is one computation of the start forecast for one viewer on one output, from the read of
the viewer's report to the forecast's result (`ViewerRequests.#playbackReadinessFor`). A *request* is a
progress request (`GET /api/transcode-sessions/:id/progress`) that names the viewer. An *action* is the
viewer's generation (`generationOfRequest`), or none for a viewer with no assignments. The *input* is the
object the forecast's `predict` is called with. A *mark* is a leaf of the input that
`predictPlaybackReadiness` (and the code it calls) reads to compute `ready`, `delaySeconds` or `reason`, and whose value is a fact of the
viewing, changed by an event; *noise* is a leaf it does not read, or reads only as a clock age of an identified event or as a progress or
rate it extrapolates in time (the read rule, design.md "The forecast's inputs"). A
*kept result* is the forecast's result the proxy stores for a viewer's output. The *phase* is `waiting`, `playing` or paused, as the viewer's report states it.

## Requirements

### Requirement: One run at a time for a viewer's output and action

While a run is in progress for a viewer, an output and an action, a request for the same viewer, output and
action SHALL NOT read the source statistics, SHALL NOT call the forecast and SHALL NOT change any measurement
the run reads. It SHALL be answered `200` with the progress the proxy states without the forecast, and with
`playbackReadiness` equal to `{ version: 1, ready: false, delaySeconds: null, bufferedSeconds: null,
reserveSeconds: null, neededSeconds: null, reason: "forecast-running", preparedSegments: null,
bufferedAtStartSeconds: null, subtitles }`, where `subtitles` is the term the forecast states for the viewer's
chosen subtitle. That answer SHALL carry no snapshot mark and no `inputCaptures`, and SHALL NOT authorise
playback. A request that finds no run SHALL begin one. A request that names no viewer, or a viewer the proxy
does not hold, SHALL compute as it does now and keep no state.

#### Scenario: A request arrives while a run waits for the source statistics

- **GIVEN** a viewer on a picture output whose `getSourceStats` does not answer until released
- **WHEN** a request is made, and a second request for the same viewer and output is made before the
  statistics are released
- **THEN** the second is answered at once with `reason: "forecast-running"`, `ready: false`, `version: 1`,
  `delaySeconds: null`, and the cheap fields of the progress (`state`, `processedSeconds`, `inputBytes`,
  `outputMbps`)
- **AND** `getSourceStats` was called once for the picture and the forecast has not been called
- **WHEN** the statistics are released
- **THEN** the first request is answered with the forecast's own `playbackReadiness`, which has a
  `snapshotAtProxyMs`, and the forecast was called once

#### Scenario: Another viewer of the same output

- **GIVEN** a run in progress for viewer A on an output
- **WHEN** viewer B, on the same output, makes a request
- **THEN** B's request begins B's own run and is answered with B's forecast

#### Scenario: The soundtrack is part of its viewer's run

- **GIVEN** an output whose soundtrack is delivered separately, and a run in progress for the viewer
- **WHEN** the viewer's request is made
- **THEN** it is answered `forecast-running`; the soundtrack's statistics are not read again

#### Scenario: A request that names no viewer

- **WHEN** two overlapping requests name no consumer
- **THEN** each computes as before and no state is kept after either ends

### Requirement: A reading that arrives during a run enters the next run

A report the viewer sends while a run is in progress SHALL NOT change the link readings or the link transfers of
that run, which are those the viewer's reports had given at its start, and SHALL enter the run that begins after it
ends. The transfers of every report received between two runs SHALL enter the next run; of the link samples, the
newest report's.

#### Scenario: A link sample arrives during a run

- **GIVEN** a run in progress that read the viewer's report with link sample S1
- **WHEN** the viewer reports a link sample S2, and the run ends, and a request begins the next run
- **THEN** the first run's `linkReadings` hold S1 and not S2, and the next run's hold S2

#### Scenario: A transfer arrives during a run

- **GIVEN** a run in progress that read one media transfer
- **WHEN** the viewer reports a second, and the run ends, and a request begins the next run
- **THEN** the first run's `linkTransfers` hold one and the next run's hold both

#### Scenario: A transfer does not end a kept result

- **GIVEN** a kept result
- **WHEN** a request arrives whose input differs from the run's only in `linkTransfers`
- **THEN** the answer is served from the kept result

### Requirement: A run ends however it ends

A run SHALL leave no run state when it returns a result, when it throws and when it returns null (the progress
is no longer the viewer's, or its action was replaced). A run that throws SHALL give its error to the request
that began it and to no other request, and the next request SHALL begin a new run.

#### Scenario: The forecast throws

- **GIVEN** a forecast that throws on its first call and answers on its second
- **WHEN** a request is made, then another request after it ended
- **THEN** the first request is rejected with the error, the state holds no run, and the second request is
  answered with the forecast's result

#### Scenario: The progress stops being the viewer's during the run

- **GIVEN** a run waiting for the source statistics
- **WHEN** the output is disposed, then the statistics are released
- **THEN** the request is answered as it is today (no progress), and the state holds nothing for the viewer or
  the output

### Requirement: A finished not-ready result with a stated wait is kept

When a run computes a result with `ready === false` and a `delaySeconds` that is a positive finite number, the
proxy SHALL keep it for the viewer, output and action, with the marks of the input it was computed from and the
time the run began. It SHALL NOT keep a result with `ready === true`, nor one whose `delaySeconds` is null. A new
kept result SHALL replace the old; a result that is not kept SHALL clear it.

#### Scenario: Only a not-ready result with a stated wait is kept

- **WHEN** a run computes a result with `ready: false` and `delaySeconds: 40`, then a request finds the marks
  unchanged
- **THEN** the second request is answered from the kept result
- **WHEN** a run computes `ready: true`, and then another request is made
- **THEN** that request calls the forecast
- **WHEN** a run computes `ready: false` with `delaySeconds: null`, and then another request is made
- **THEN** that request calls the forecast

### Requirement: A kept result is served while it is true

A request that finds a kept result for its viewer, output and action SHALL build its input as every request does
(read the statistics, add the report's link sample and the source rate readings) and SHALL NOT call the forecast
when all three hold: the marks of its input equal the marks of the kept result, the room the proxy has now still holds the stock the
kept result stored (the next requirement), and the wait the kept result stated has not passed, measured from the time the run that made it
began. It SHALL be answered with the kept result in
which `delaySeconds` is the stated wait that remains, or the finish of a pending subtitle where that is known and later, `subtitles` is the term the forecast states for the
viewer's chosen subtitle now, `snapshotAtProxyMs`, `snapshotClockEpoch` and `inputCaptures` are absent, and
`stored: { ageMs }` is present, `ageMs` being the age of the run that made it. A fresh answer SHALL NOT carry
`stored`.

A leaf is a mark when the forecast reads it and its value is a fact of the viewing; every other leaf is noise, in one of four
classes. Class "not read": the forecast never reads it (the report's `capture.revision`, `capture.startedAt`, `capture.completedAt`,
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

### Requirement: A kept result is true of its stock while the room still holds it

The raw room SHALL NOT be a mark of a kept result. The forecast reads the room in one place only, to refuse a start whose stock does not fit
(`cushion-exceeds-storage`). So a kept result SHALL store, apart from the answer it serves, the stock its forecast computed (null when the
forecast computed none: no tail part, or no finite wait), and SHALL be untrue when the room of the request does not hold that stock. "Does
not hold" SHALL be decided by the forecast's own comparison, one function that the forecast and this check both call: the stock is a finite
number, the room read as the forecast reads it (`Number(sourceStorageBytes)`, so null is 0) is a finite number not below zero, and the
stock is strictly greater than the room, with no tolerance. A result stored with no stock SHALL have no room condition. A room that is
larger, or smaller but not below the stock, SHALL NOT end the kept result. The stock SHALL NOT be part of any answer, message or log line:
the stored stock is in the kept record only, `servedFrom` does not carry it, and the ended line names the room by name only,
`a mark changed: sourceStorageBytes`, with no number. When the result is untrue by the room, the request SHALL compute, and a stock larger
than the room is refused as `no-capacity` exactly as without the kept result. When a mark and the room both differ, the ended line SHALL
name the mark (the marks are compared first, the room second, the wait last).

#### Scenario: The room falls and still holds the stock

- **GIVEN** a kept result whose stored stock is C, and a request whose room is smaller than at the run but not below C
- **WHEN** the request is answered
- **THEN** the kept result serves it and the forecast is not called

#### Scenario: The room rises

- **GIVEN** a kept result whose stored stock is C and a request whose room is larger than at the run
- **THEN** the kept result serves it

#### Scenario: The room falls below the stock

- **GIVEN** a kept result whose stored stock is C and a request whose room is below C
- **WHEN** the request is answered
- **THEN** the forecast is called, and a stock the fresh forecast finds larger than the room is answered `409` `no-capacity` as without the kept result
- **AND** the log holds one `forecast kept … ended after … ; a mark changed: sourceStorageBytes` line with no figure

#### Scenario: The room is the stock

- **GIVEN** a kept result whose stored stock is C and a request whose room is exactly C
- **THEN** the kept result serves it

#### Scenario: A result with no stock

- **GIVEN** a kept result stored with no stock
- **WHEN** the room is any value, or null
- **THEN** the kept result serves it

#### Scenario: A mark and the room differ together

- **GIVEN** a kept result whose stored stock is C and a request whose room is below C and whose buffered seconds also differ
- **THEN** the ended line names `bufferedAheadSeconds`

#### Scenario: No figure leaves

- **WHEN** a kept result is stored, served, or ended by the room
- **THEN** no answer, message or log line of the kept result carries the stock or the room, in any key or text

### Requirement: A kept result never authorises playback

An answer made from a kept result SHALL have `ready: false`. The proxy SHALL NOT set `ready: true` on any
answer it did not obtain from a call of the forecast in that request's own run.

#### Scenario: The next fresh run would release

- **GIVEN** a kept result with `delaySeconds: 40`
- **WHEN** a segment becomes ready and the forecast, called again, returns `ready: true`
- **THEN** the request that sees the new segment calls the forecast and is answered `ready: true`; no request
  before it was answered `ready: true`

#### Scenario: The logged sequences

- **GIVEN** the fixture of logged answers (`test/no-torrent/fixtures/forecast-kept-replay.json`)
- **WHEN** the rule is applied to each consecutive pair whose first answer is not ready with a stated wait
- **THEN** it serves no pair whose second answer is ready

### Requirement: A new action replaces the run and the kept result of an older one

A request for an action other than the action of the run in progress SHALL begin its own run, and the older
run's end SHALL NOT remove the new run. A kept result of another action SHALL NOT be served.

#### Scenario: A seek during a run

- **GIVEN** a run for generation 0 waiting for the source statistics
- **WHEN** the viewer's generation becomes 1 and a request for generation 1 is made
- **THEN** that request begins a run and is not told to wait
- **WHEN** the first run's statistics are released
- **THEN** its request is answered as superseded, and the state still holds the run for generation 1

#### Scenario: A seek after a kept result

- **GIVEN** a kept result for generation 0
- **WHEN** the generation becomes 1 and a request for generation 1 is made
- **THEN** it calls the forecast and is answered without `stored`

### Requirement: The state ends with its viewer or its output

`forgetViewer`, `forgetViewerOutput` and `forgetOutput` of `ViewerPlaybackState` SHALL drop the run and the kept
result they concern. A late end of a dropped run SHALL create no state.

#### Scenario: The viewer departs

- **GIVEN** a run in progress, then a kept result
- **WHEN** the viewer departs
- **THEN** `viewerCount()` is 0, and a late end of the run creates nothing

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

### Requirement: The forecast runs only while the viewer waits

The phase of a viewing is the viewer's own statement: `playing`, `waiting` or neither (paused or ended), as its last
report of the current viewing states them. The proxy SHALL treat the phase as `waiting` when the viewer has not stated
it in the current viewing: before its first report, and after the viewer's generation has risen until a report made in
the new generation arrives. A request whose viewer is not in the phase `waiting` SHALL NOT read the source
statistics, SHALL NOT add a reading to the viewer's measurements, SHALL NOT call the forecast and SHALL NOT call
`notePlaybackStorageDemand`, `noteForecast` or `noteViewerWaiting`. It SHALL be answered `200` with the progress the
proxy states without the forecast, `outputMbps: null`, and `playbackReadiness` equal to `{ version: 1, ready: false,
delaySeconds: null, bufferedSeconds: null, reserveSeconds: null, neededSeconds: null, reason: "viewer-not-waiting",
preparedSegments: null, bufferedAtStartSeconds: null, subtitles }`. That answer SHALL carry no snapshot mark and no
`inputCaptures`, and SHALL NOT authorise playback.

#### Scenario: A playing viewer asks for progress

- **GIVEN** a viewer whose last report of the current viewing states `playing: true, waiting: false`
- **WHEN** a progress request is made for its generation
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

#### Scenario: A seek puts the viewer back in the waiting phase

- **GIVEN** a viewer that reported `playing: true` in generation 0
- **WHEN** its generation becomes 1 and a request for generation 1 is made before any report of generation 1
- **THEN** the forecast is called
- **WHEN** the viewer reports `waiting: true` in generation 1, and again `playing: true` in generation 1
- **THEN** a request after the first is computed and a request after the second is answered `viewer-not-waiting`

#### Scenario: A stall during playback

- **GIVEN** a playing viewer
- **WHEN** it reports `playing: false, waiting: true` and then makes a progress request
- **THEN** the forecast is called and the answer carries `playbackReadiness` with the forecast's own fields

#### Scenario: The report that precedes the request has not arrived

- **GIVEN** a viewer whose last report states `playing: true`, which has stalled but not yet reported it
- **WHEN** a progress request is made
- **THEN** it is answered `viewer-not-waiting`, and the request made after the report arrives is computed

### Requirement: Leaving the waiting phase clears what the waiting phase said

When a report moves a viewer out of the waiting phase, the proxy SHALL once say `noteViewerWaiting(consumerId, null)`
and drop the viewer's kept forecast results and any run record. It SHALL NOT call `notePlaybackStorageDemand` again
while the viewer is outside the waiting phase. The storage demand last noted SHALL stand until the viewer or
output leaves or a new waiting phase notes another (the owner's decision of 2026-12-20).

#### Scenario: The viewer starts playing

- **GIVEN** a waiting viewer whose forecast noted a storage demand of B bytes and a holding encoder
- **WHEN** a report states `playing: true`
- **THEN** `noteViewerWaiting` was called with null once, the kept result is dropped, and
  `PlaybackStorageDemand.bytes()` is still B
- **WHEN** progress requests are made while it plays
- **THEN** `notePlaybackStorageDemand` is not called
- **WHEN** the viewer leaves
- **THEN** `PlaybackStorageDemand.bytes()` is 0

### Requirement: The proxy tells the page the quality advice when it changes

The proxy SHALL send the viewer, on the data channel that carries it, `{ type: "viewing-advice", sessionId,
requestedHeight, requestedUrgent, minimumBufferSeconds, servingVerdict }`, the values taken from the functions the
progress answer takes them from, after each judgement of the viewer's report, when and only when the four values differ
from those last sent for that viewer and session, and once when the viewer is named on a connection (by the `viewer` message of that
connection, and by no other path: a route that presents the viewer, such as the source or the playback plan, SHALL NOT send it). It SHALL send
`{ type: "session-gone", sessionId }` to each viewer present on a session the proxy disposes. A viewer with no channel
at the moment SHALL get the advice again when it is named on a connection.

#### Scenario: The proxy asks for a lower height

- **GIVEN** a viewer in automatic quality with a stated report
- **WHEN** its judgement sets a standing ask of 720
- **THEN** one `viewing-advice` message with `requestedHeight: 720` is sent to that viewer
- **WHEN** the next report is judged with the same ask
- **THEN** no message is sent
- **WHEN** the ask is dropped
- **THEN** a message with `requestedHeight: 0` is sent

#### Scenario: A viewer connects again

- **WHEN** a viewer is named on a new connection
- **THEN** one `viewing-advice` message with the current values is sent on it

#### Scenario: A route presents the viewer

- **GIVEN** a viewer on a connection that was sent its advice
- **WHEN** the viewer posts a source or a playback plan, or is otherwise presented by a route
- **THEN** no `viewing-advice` message is sent, whether or not the four values changed since the naming

#### Scenario: An encoder fails with a viewer present

- **WHEN** the proxy disposes the outputs of a failed encoder while a viewer is on one
- **THEN** that viewer is sent `session-gone` with the id it addressed, and a viewer on no disposed output is sent none

### Requirement: No figure of the proxy's room leaves the proxy

"Room" is what the proxy may keep pieces in under its limits minus what other viewers' starts require (`sourceStorageBytes`). No answer or
message the proxy sends to the page or to the server SHALL carry `storageBytes`, `sourceStorageBytes`, `cushionBytes`, the byte figures of the
forecast's `tail` stock, or any number derived from the room, whatever the reason of the forecast; none SHALL carry the reason
`cushion-exceeds-storage` or a word of storage, disk, room, stock or space about the room. The forecast SHALL still compute with the figures and
keep its own reason, and the proxy's own log MAY print them.

#### Scenario: A normal answer

- **GIVEN** a machine budget whose room is S and another output's stock reserve is R
- **WHEN** a progress request is answered
- **THEN** no key of `playbackReadiness`, at any depth, is named `storageBytes`, `sourceStorageBytes`, `cushionBytes`, `tail`, `freeBytes` or
  `capacityBytes`, and the serialised answer contains none of the numbers S, S - R, R

#### Scenario: The start stock does not fit the room

- **GIVEN** a film whose forecast stock C exceeds S - R, and a viewer that is waiting
- **WHEN** a progress request is answered
- **THEN** the answer is the refusal of the next requirement, with no key named as above, no value `cushion-exceeds-storage`, and none of S,
  S - R, R, C
- **AND** the forecast function itself still returns `cushion-exceeds-storage` (the proxy's own decision and log are unchanged)
- **AND** `PlaybackStorageDemand.bytes()` holds C for the viewer, as before

#### Scenario: Other messages

- **WHEN** the tunnel `proxy-state` description, the `409` refusals, `/health` and the `viewing-advice` message are built
- **THEN** none has a key named as above and none contains S, S - R, R

### Requirement: A wait whose start stock does not fit the room is refused as no-capacity

A progress request that is answered from a forecast whose finding is that the stock the start needs exceeds the room SHALL be answered with the
existing refusal: status `409`, body `{error, outcome: "no-capacity", reason, figures: null}`, with no `playbackReadiness`, no number and no
word of storage, disk, room, stock or space, `reason` saying only that the film downloads slower than it plays. This holds for every wait that
asks (start, seek hold, stall wait, reconnect probe) of a viewer the proxy holds. A request that names no viewer has no link reading, so
its forecast ends at `link-rate-unavailable` before the stock is compared (`playback-readiness.js:477`); it finds no stock, so it SHALL NOT be refused.
A request answered without a forecast (the stub of a viewer that is not waiting) SHALL NOT be refused. The proxy SHALL NOT let the viewer go at the refusal: its output, its stock reserve and its
run state stay until the page's release or the closing of its connection. No result SHALL be kept for the finding, and no refusal SHALL authorise
playback. No answer SHALL carry the reason `download-slower-than-playback`.

#### Scenario: A waiting viewer and a stock that does not fit

- **GIVEN** a waiting viewer and a film whose stock C exceeds the room S - R
- **WHEN** a progress request of the viewer is answered
- **THEN** the answer is `409` with `outcome: "no-capacity"`, `figures: null`, a `reason` and an `error` free of numbers and of the words above
- **AND** the viewer still watches the output, `PlaybackStorageDemand.bytes()` still holds C for it, and the release route has not been called

#### Scenario: The same finding on every request

- **WHEN** the next request of the same wait meets the same finding
- **THEN** it is refused again, no result is kept and none is served

#### Scenario: A viewer that is not waiting

- **GIVEN** a viewer that reports it is playing, or paused
- **WHEN** a progress request is answered
- **THEN** the answer is the stub of the phase rule, not the refusal

#### Scenario: A viewer that stalls while it plays

- **GIVEN** a viewer that was playing and now reports `waiting`
- **WHEN** the forecast finds the stock not fitting
- **THEN** the answer is the refusal, and the output it plays from is still served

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

### Requirement: Remaining work without a source map is priced by density and published

When an unfinished segment after the near window has no usable source map, the forecast SHALL price the whole
remaining work of that source by the file's measured density (`fileLength / durationSeconds`) at the source's
measured rate, and SHALL publish the result as `delaySeconds` with the reason it computes for any tail. No answer
SHALL carry the reason `tail-source-addresses-unavailable` or the fields `diagnosticDelaySeconds`,
`unavailableTailSources` or `unavailableTailTracks`.

#### Scenario: An unmapped tail is priced and published (AC-1)
- **GIVEN** a film whose tail segments have no `sourceInputs` and whose source has an identity
  (`variableDensityFilm({ mapTail: false })`)
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is finite, the reason is `minimum-safe-delay` or `trajectory-safe-now`, and the value
  equals the density-priced constraint derived in the test from `docs/forecast-source-continuity.md`
- **AND** the source's one `tail` entry has `addressed: false`, `estimatedAddress: "file-density"`,
  `missingBytes > 0`, `mappedSegments: 0` and `unmappedSegments` equal to the unfinished tail segments

#### Scenario: The field film (AC-2)
- **GIVEN** a film of 3164 s with one source of `fileLength` 812 021 394 bytes, 792 segments, the near window mapped
  through 120 s and the tail unmapped, position 0, the page holding 0–19.92 s, the source at 396 856 B/s, and every
  other service (encoder, run opening, link, page processing, the page's requests) measured fast enough not to hold
  the start
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 0 and `ready` is true (field: `diagnosticDelaySeconds` 0 at 14:04:49.866)
- **AND GIVEN** the same film with the source at 200 000 B/s
- **THEN** `delaySeconds` is finite, greater than 0 and equal to the density-priced constraint derived in the test

### Requirement: A density-priced source is one tail entry that counts its maps

A source priced by density SHALL have exactly one `tail` entry, with `addressed: false`,
`estimatedAddress: "file-density"`, `mappedSegments` (its unfinished tail segments that have a usable map) and
`unmappedSegments` (those that do not), summed over the tracks that read it; its bytes SHALL NOT also be charged as
addressed pieces. A source whose every unfinished tail segment has a usable map SHALL be scheduled by its exact
pieces, `addressed: true`.

#### Scenario: A partly mapped source stays one estimate (AC-3)
- **GIVEN** a source of which some unfinished tail segments are mapped and some are not
- **WHEN** the forecast runs
- **THEN** the source has exactly one `tail` entry, `addressed: false`, with `mappedSegments + unmappedSegments`
  equal to the unfinished tail segments, and no `addressed: true` entry for that source
- **AND GIVEN** every unfinished tail segment mapped
- **THEN** the entries of that source are `addressed: true`

### Requirement: A tail track without any source identity makes the forecast unavailable

When a track has unfinished tail segments and neither the track nor any of its tail segments names a source, the
forecast SHALL answer `ready: false`, `delaySeconds: null`, reason `source-measurement-unavailable`, with
`unavailableSource` naming the track (`trackId`), its first unfinished tail segment (`segmentIndex`) and
`phase: "tail"`.

#### Scenario: No source identity (AC-4)
- **GIVEN** `variableDensityFilm({ identifySource: false, mapTail: false })`
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is null, the reason is `source-measurement-unavailable`,
  `unavailableSource.phase` is `"tail"` and `unavailableSource.trackId` is `"track-0"`

### Requirement: The storage check applies to density-priced tails

A density-priced tail's held and arriving bytes SHALL count in the stock the start must hold, and a stock larger
than `sourceStorageBytes` SHALL answer `cushion-exceeds-storage` as for a mapped tail.

#### Scenario: A density-priced tail too large for the room (AC-5)
- **GIVEN** an unmapped tail whose held-plus-arriving stock at the computed delay exceeds `sourceStorageBytes`
- **WHEN** the forecast runs
- **THEN** the reason is `cushion-exceeds-storage` with `cushionBytes` and `storageBytes`

### Requirement: The readiness line is written when a source's pricing changes

The `playback readiness` log line SHALL also be written when the set of sources priced by density
(`addressed: false`) in a freshly computed answer differs from that of the last fresh answer for the viewer. An
answer served from the kept result SHALL NOT change that set. A newly resolved tail map SHALL end a kept result,
so the next request computes afresh.

#### Scenario: Live path, kept result and log edge (AC-6)
- **GIVEN** the live `ViewerRequests` path (`waitingViewerScene`) with the map of piece 34 of a 40-piece film
  missing (`pieces: 40`, `missingMapAt: 34`, a tail segment: segment 4 lies inside the 120 s near window) and a captured logger
- **WHEN** the viewer asks
- **THEN** `playbackReadiness.delaySeconds` is finite, the answer has no `tail` key, and the `playback readiness`
  line's `tail` entry for `torrent:abc:0` is `addressed: false` with `unmappedSegments` 1
- **AND WHEN** the answer's wait is positive and the viewer asks again with nothing changed
- **THEN** the answer is served from the kept result (`stored` present) and no new `playback readiness` line is
  written
- **AND WHEN** the map of piece 34 resolves and the viewer asks again
- **THEN** the forecast is computed afresh, exactly one new `playback readiness` line is written, and its `tail`
  entry for `torrent:abc:0` is `addressed: true`

### Requirement: The delay is the largest of the constraints, for any number of them

The forecast's `delaySeconds` SHALL be the largest of 0 and every constraint value it computes, however many there
are. The count SHALL NOT limit it. A constraint value that is not a number SHALL give the value it gives today.

#### Scenario: The field film with small pieces (AC-14)
- **GIVEN** the film of the field check (`fileLength` 812 021 394, 792 segments), a piece length of 1000 bytes, a
  fully mapped tail, and a source that arrives faster than the film plays
- **WHEN** the forecast predicts the start at position 0
- **THEN** it answers with a finite `delaySeconds` equal to the largest constraint, and logs its usual
  `playback readiness` line

#### Scenario: The same maximum as before below the limit (AC-14)
- **GIVEN** any existing forecast scene with a few constraints
- **WHEN** the forecast predicts the start
- **THEN** `delaySeconds`, `reason` and `holding` are those the existing tests state (no existing expectation changes)

### Requirement: The memory room the forecast schedules on is what the budget would grant

`MachineBudget.grantableFor(name)` SHALL answer, for the claimant `name`, the larger of the claimant's current allowed
bytes and the policy allowance of its resource's last measured division less the other claimants' wanted bytes in that
division, or null before a measured division or for a name that is not a claimant.

#### Scenario: Between inputs the claimant is granted what the others leave (AC-30)
- **GIVEN** a `MachineBudget` whose memory allowance is 1 GiB with measured free memory, the claimant
  `admitted encode inputs` holding 0 bytes and wanting 0, and the claimant `pieces in memory` wanting 3 MiB
- **WHEN** the budget has divided and `grantableFor("admitted encode inputs")` is asked
- **THEN** it answers 1 GiB less 3 MiB, while the claimant's current allowed bytes (`allowedFor`) are 0

#### Scenario: What it answers is what an ask is given (AC-30)
- **GIVEN** the budget of the previous scenario
- **WHEN** the claimant then wants exactly the answer of `grantableFor`, and the budget divides again
- **THEN** the claimant is allowed that many bytes

#### Scenario: A larger ask is given at least that much (AC-30)
- **GIVEN** the budget of the first scenario
- **WHEN** the claimant wants twice the allowance, and the budget divides again
- **THEN** the claimant is allowed at least the answer of `grantableFor`

#### Scenario: The others want more than the allowance (AC-30)
- **GIVEN** a division in which the other claimants' wants exceed the allowance, so that the allowance less their wants
  is negative, and the claimant, wanting 5 MiB, was allowed some bytes by the proportional division
- **WHEN** `grantableFor` is asked
- **THEN** it answers exactly the bytes the claimant was allowed (`allowedFor`), never less

#### Scenario: No measured division, an unknown name (AC-30)
- **GIVEN** a budget that has not divided, or a division whose free memory could not be read
- **WHEN** `grantableFor` is asked for a registered claimant
- **THEN** it answers null
- **AND WHEN** it is asked for a name no claimant has, it answers null

### Requirement: The memory ledger states the grantable room

`EncodeInputs.memoryOf()` SHALL state as the ledger's `allowedBytes` the value of its `grantable` source when that is
finite, and otherwise the bytes it was last allowed. The real admissions of `EncodeInputs` SHALL keep reading the bytes
it was last allowed. The proxy SHALL compose the source of the memory of encoder inputs from
`grantableFor("admitted encode inputs")`.

#### Scenario: The ledger states the grantable room (AC-31)
- **GIVEN** an `EncodeInputs` last allowed 0 bytes, with `grantable` answering 1 GiB less 3 MiB
- **WHEN** `memoryOf()` is asked
- **THEN** `ledger.allowedBytes` is 1 GiB less 3 MiB
- **AND GIVEN** `grantable` answering null or not given, `ledger.allowedBytes` is 0, the bytes last allowed

#### Scenario: A real admission still reads what was allowed (AC-31)
- **GIVEN** an `EncodeInputs` last allowed 0 bytes whose `reviseBudget` does not call `allow`, with `grantable`
  answering 1 GiB less 3 MiB
- **WHEN** `acquire` is asked for a stretch of non-zero bytes
- **THEN** it is not admitted, with the result it has when `grantable` is absent

#### Scenario: The field's packet run is not waiting on a release (AC-31)
- **GIVEN** a forecast whose run is fed packet by packet and claims 2623878 bytes of memory, an `EncodeInputs` holding
  nothing and last allowed 0 bytes, and `grantable` answering 1 GiB less 3 MiB
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is finite and the reason is not `encoder-memory-release-unknown`
- **AND GIVEN** `grantable` answering null, the answer is `encoder-memory-release-unknown` as before

#### Scenario: A claim larger than the grantable room is still named (AC-31)
- **GIVEN** the forecast of the previous scenario with a claim larger than the grantable room and nothing held that a
  release could free
- **WHEN** the forecast runs
- **THEN** the answer is `encoder-memory-release-unknown`

### Requirement: A stream the page stopped for a seek is released at the proxy's seek answer

A `STOPPED` stream of the page's request demand report that carries `stoppedFor: "seek-restatement"` SHALL be released,
in the forecast, at the time the proxy answered the `/seek` of the viewer's current generation:
`{ kind: "released", at: -(seekAnsweredAgeMs / 1000) }`, `seekAnsweredAgeMs` being how long ago the proxy answered.
The track's entry in the `demand` of the `playback readiness` line SHALL carry `stoppedFor`.

#### Scenario: A seek-stopped stream is released at the answer (AC-32)
- **GIVEN** a request demand report whose video stream is `STOPPED` with `stoppedFor: "seek-restatement"`, the viewer's
  current generation, and a seek of that generation answered 0.2 s before the forecast
- **WHEN** `demandJobsOf` reads it
- **THEN** the stream's release is `{ kind: "released", at: -0.2 }`, the demand is not unavailable, and the stream's
  fact carries `stoppedFor: "seek-restatement"`

### Requirement: A stop without a stated reason stays unavailable

A `STOPPED` stream without `stoppedFor` SHALL be answered `request-release-unavailable` as before, and a stream with
`stoppedFor` and no seek answer of the current generation SHALL be answered `request-release-unavailable` with detail
`seek-answer-unknown`.

#### Scenario: A stop for another reason is still unavailable (AC-32)
- **GIVEN** the same report without `stoppedFor`
- **WHEN** `demandJobsOf` reads it
- **THEN** the demand is unavailable with reason `request-release-unavailable`, and the stream is not released

#### Scenario: A seek that was never answered at this generation (AC-32)
- **GIVEN** the same report with `stoppedFor`, and no seek answer of the current generation
- **WHEN** `demandJobsOf` reads it
- **THEN** the demand is unavailable with reason `request-release-unavailable` and detail `seek-answer-unknown`

### Requirement: `stoppedFor` is accepted only as the page states it

The proxy SHALL accept `stoppedFor` in a stream of the request demand report only with the value `seek-restatement`
and only on a stream whose state is `STOPPED`; any other report SHALL be refused as a malformed one.

#### Scenario: A malformed `stoppedFor` is refused (AC-32)
- **GIVEN** a report whose stream is `STOPPED` with `stoppedFor: "error"`, and one whose stream is `IDLE` with
  `stoppedFor: "seek-restatement"`
- **WHEN** `requestDemandSnapshot` reads each
- **THEN** each is refused as malformed (null)

#### Scenario: A report without `stoppedFor` is read as before (AC-32)
- **GIVEN** a report whose stream is `STOPPED` and has no `stoppedFor`
- **WHEN** `requestDemandSnapshot` reads it
- **THEN** the snapshot is kept, its stream without `stoppedFor`

### Requirement: The proxy keeps the time it answered each viewer's latest seek

The proxy SHALL keep, for each viewer, the time of the latest `/seek` that stated an integer generation, as
`{ generation, at }`, replace it at each such seek whose generation is not below the viewer's current one, leave it as it
is at a seek of an older generation (a seek that arrives after a later one), and read it only when its generation is the
viewer's current one. A session start that states a generation SHALL NOT make or replace that record: it answers no
seek.
`ViewerRequests` SHALL give the forecast `seekAnsweredAgeMs`, the age of that time at the forecast, and null when no
record of the current generation exists.

#### Scenario: The proxy records its answer by generation (AC-32)
- **GIVEN** a viewer, and `requestSeek` called with generation 4 and later with generation 5
- **WHEN** the record of the seek answer is read for generation 4 and for generation 5
- **THEN** generation 4 has no record and generation 5 has the time of its own call
- **AND GIVEN** a seek that states no integer generation, no record is made

#### Scenario: The forecast of a seeking viewer (AC-32)
- **GIVEN** `ViewerRequests` with a fake clock, a viewer whose `requestSeek` for generation 3 ran at time T, and the
  viewer's report of generation 3 with a `STOPPED` stream marked `seek-restatement`, forecast at T + 0.2 s
- **WHEN** the forecast runs
- **THEN** the answer does not have reason `request-release-unavailable`, and the `playback readiness` line's stream fact
  carries `stoppedFor`
- **AND GIVEN** the same report one seek later (generation 4 answered, the report still of generation 3), the report
  does not count, as before

#### Scenario: A start answers no seek (AC-29)
- **GIVEN** a viewer that no seek has stated a generation for
- **WHEN** a start places it in generation 3, and a later start in generation 4
- **THEN** the record of the seek answer has nothing for generation 3 or for generation 4

### Requirement: The proxy keeps the audio stream's wait states by name

The proxy SHALL keep the stream states `WAITING_INIT_PTS` and `WAITING_TRACK` of the page's request demand report as
stated, and SHALL keep any state it does not list as `OTHER`.

#### Scenario: The names survive the intake (AC-36)
- **GIVEN** a net report whose audio stream state is `WAITING_INIT_PTS`
- **WHEN** `requestDemandSnapshot` validates it
- **THEN** the kept stream's state is `WAITING_INIT_PTS`; a state name the proxy does not list is kept as `OTHER`

### Requirement: An audio fragment waiting for the picture's first timestamps is delivered

In the forecast, a stream in `WAITING_INIT_PTS` whose `sn` is the fragment the forecast requires of its track, with no
open media request of the current viewing for it, SHALL be a delivered job: released at 0, of 0 bits, class `completed`.
A stream in `WAITING_INIT_PTS` whose `sn` is another fragment, or null, SHALL be `request-release-unavailable`.

#### Scenario: The audio stream holds the required fragment, waiting for the picture (AC-36)
- **GIVEN** a request demand report whose audio stream is `WAITING_INIT_PTS` with `sn` 0, the track's required fragment 0
  and no open request for it
- **WHEN** `demandJobsOf` reads it
- **THEN** the track's job is delivered (`release: { kind: "released", at: 0 }`, 0 bits), the stream's fact has class
  `completed`, and the demand is not unavailable

#### Scenario: The stream holds another fragment (AC-36)
- **GIVEN** the same report with the audio stream's `sn` 1, or null, and the required fragment 0
- **WHEN** `demandJobsOf` reads it
- **THEN** the demand is unavailable with reason `request-release-unavailable`, and the detail names state
  `WAITING_INIT_PTS`

### Requirement: An audio stream waiting for its track is released as one waiting for a level

A stream in `WAITING_TRACK` SHALL be released as a stream in `WAITING_LEVEL` is: through an open playlist request of its
track of known size, else `playlist-release-unavailable`.

#### Scenario: The audio stream waits for its track's playlist (AC-36)
- **GIVEN** a report whose audio stream is `WAITING_TRACK`, an open playlist request of that track and a known playlist
  size
- **WHEN** `demandJobsOf` reads it
- **THEN** the track's job has release `dependency` on the playlist request, and no unavailable reason

#### Scenario: A playlist of unknown size (AC-36)
- **GIVEN** the report of the previous scenario with no known playlist size
- **WHEN** `demandJobsOf` reads it
- **THEN** the demand is unavailable with reason `playlist-release-unavailable`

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

### Requirement: The page's cut states only what it left out of its lists

The page's `cut` SHALL be `{ open, closed }`, the counts of entries dropped from each list. A report whose `cut` has both
counts SHALL be read whether or not it carries an `identity` field, and the field SHALL NOT make the forecast unavailable:
no `request-demand-invalid` with detail `identity-cut` exists. A repeated `id` among the reported requests SHALL still make
the forecast unavailable (`duplicate-id`), and a cut of `open` still does (`open-cut`).

#### Scenario: A report without an identity field is read (AC-43)
- **GIVEN** a net report whose `requestDemand.cut` is `{ open: 0, closed: 0 }`
- **WHEN** `requestDemandSnapshot` validates it and `demandJobsOf` reads it
- **THEN** the snapshot is kept with `cut` `{ open: 0, closed: 0 }`, and the demand is not unavailable

#### Scenario: An old page's identity field does not refuse the report (AC-43)
- **GIVEN** a report whose `cut` is `{ open: 0, closed: 0, identity: true }`
- **WHEN** `demandJobsOf` reads it
- **THEN** the demand is not unavailable for that cut, and the kept `cut` has no `identity`

#### Scenario: A repeated id is still refused (AC-43)
- **GIVEN** a report that lists two requests with the same `id`
- **WHEN** `demandJobsOf` reads it
- **THEN** the demand is unavailable with reason `request-demand-invalid` and detail `duplicate-id`

#### Scenario: A cut of the open list is still refused (AC-43)
- **GIVEN** a report whose `cut.open` is 1
- **WHEN** `demandJobsOf` reads it
- **THEN** the demand is unavailable with reason `request-demand-invalid` and detail `open-cut`

#### Scenario: A report without a count is malformed (AC-43)
- **GIVEN** a report whose `cut` lacks `open` or `closed`, or holds a negative or fractional count
- **WHEN** `requestDemandSnapshot` validates it
- **THEN** it is dropped as malformed

### Requirement: The marks of one forecast input cost a bounded amount of work per node

`forecastMarks(input)` SHALL compute the marks of one forecast input with an amount of work per node of the input that is
bounded and does not depend on the number of noise rules: a notation (the node's path with `[]` for an array index) SHALL
be tested against the noise rules once per call, however many nodes have it. What is remembered between nodes SHALL
live only for that call; no cache outlives it. The marks SHALL be those of the proxy 2.108.58 for every input.

#### Scenario: The marks are those of 2.108.58 (AC-1)
- **GIVEN** every forecast input the no-torrent scenes capture and the input of a film of 3092 segments
- **WHEN** `forecastMarks` is called on each
- **THEN** its result is deep-equal to the result of the 2.108.58 `marksOf` on the same input

#### Scenario: A film of 3092 segments (AC-2)
- **GIVEN** the input of one progress answer of a waiting viewer of a film of 3092 segments with a soundtrack output
- **WHEN** `forecastMarks` and the 2.108.58 `marksOf` are each timed five times on it, in one process
- **THEN** the median time of `forecastMarks` is at most one tenth of the median time of the 2.108.58 `marksOf`

### Requirement: The readiness parts line states the cost of the marks

The `readiness parts` line of a progress request SHALL state the time `forecastMarks` took, in whole milliseconds, as
`marks <n>ms` between `start forecast <n>ms` (or `start forecast 0ms (kept)`) and `in all <n>ms`. `docs/logs.md` SHALL
describe the field.

#### Scenario: A computed run (AC-3)
- **GIVEN** a waiting viewer of a film of 3092 segments
- **WHEN** a progress request computes the forecast
- **THEN** the log holds one line `readiness parts <session> consumer=<id>: … start forecast <n>ms, marks <n>ms, in all <n>ms`

#### Scenario: A request answered from a kept result (AC-3)
- **GIVEN** a kept result that is still true
- **WHEN** a progress request is answered from it
- **THEN** its `readiness parts` line reads `start forecast 0ms (kept), marks <n>ms, in all <n>ms`

### Requirement: A speed reading covers only working time without the run's open

A speed reading of an encoder run SHALL cover only working time that holds no
run open. A reading between two closed pieces of one run holds none. The first
piece of a run (the piece whose baseline is the run's start) SHALL give no
reading when the output is a picture, because the run's open is derived from
that piece. For an audio-only output it SHALL give a reading with the run's open
taken off, where that open is the host's audio reading of the codec and
operation (`startupSeconds`, the open the forecast adds for it): with that open
`o` and working time `w > o`, the reading is the film of the piece over `w - o`,
with `fromClosedPiece: false` and `openTakenOffSeconds: o`. With no such open, or
with `w <= o`, an audio-only first piece gives no reading. The run SHALL keep no
`speedReading` and SHALL NOT call `onSpeedMeasured` for a first piece that gives
none. The forecast, the learned costs (`EncodeCost.learnFrom`) and the output's
latest speed reading SHALL read only these readings.

#### Scenario: A picture's first piece gives no reading, the second gives one (AC-11)
- **GIVEN** an `EncodeRun` of a picture output, #0..#1 with a fake process and
  clock, whose pieces are 4 s of film, that names #0 closed at 3.750 s of its own
  work and #1 at 5.750 s
- **WHEN** each is named closed
- **THEN** after #0 `speedReading` is null and nobody was told a speed; after
  #1 `onSpeedMeasured` has been called once, for #1, with speed 2.00 (4 s of film
  over 2.000 s)

#### Scenario: The readers see open-free readings only (AC-12)
- **GIVEN** the run of the previous scenario, in the output's runs
- **WHEN** #0 and then #1 are named closed
- **THEN** `EncodeCost.latestSpeedReadingOf` is null after #0 and 2.00 after
  #1, `learnFrom` writes no `decodes at` and no `prediction` line for #0, and
  `openSpeedOf` of the run returns 2.00 with source `run`

#### Scenario: An audio first piece keeps a reading with the open taken off (AC-13)
- **GIVEN** an audio-only `mp3` copy output, a host audio reading of `mp3->copy`
  with `startupSeconds` 0.152, and a one-piece run that names #0 (4.000 s of film)
  closed at 0.281 s of its own work
- **WHEN** #0 is published
- **THEN** the run gives one reading of 31.01x (4.000 over 0.129 s) with
  `openTakenOffSeconds` 0.152 and `fromClosedPiece: false`; `learnFrom` files it
  as the audio cost; and the start forecast of a scene with that output has a
  finite `delaySeconds`

#### Scenario: An audio first piece with no working time after the open gives none (AC-13)
- **GIVEN** the same run with #0 closed at 0.152 s
- **WHEN** #0 is published
- **THEN** it gives no reading and logs the picture's first-piece line

#### Scenario: Without an audio reading the audio first piece gives none (AC-13)
- **GIVEN** a host with no audio reading for the codec
- **WHEN** the one-piece run's #0 is published
- **THEN** it gives no reading, logs the picture's first-piece line, and the
  forecast answers `run-open-unavailable`, as before this change

#### Scenario: A picture output of one-piece runs keeps a rate (AC-13)
- **GIVEN** an encoded picture output whose runs make one piece each, on a host
  with a startup calibration
- **WHEN** the forecast reads the rate of the output
- **THEN** the output has no speed reading, `trackRateReadings` returns the
  summary of its predicted speed, else of its projected speed, and the start
  forecast has a finite `delaySeconds`

#### Scenario: A first piece with no known end leaves the baseline at the start (AC-15)
- **GIVEN** a picture run whose #0 has no known end and whose #1 and #2 close at
  5.750 s and 7.750 s of its own work
- **WHEN** each is named closed
- **THEN** #0 gives no reading and no first-piece line; #1, whose baseline is
  still the run's start, is the first piece: no reading and the first-piece line;
  #2 gives 2.00

#### Scenario: A first piece with no working time leaves the baseline at the start (AC-15)
- **GIVEN** a picture run whose #0 closes with no working time since its start
- **WHEN** #0 and the next piece are named closed
- **THEN** #0 gives no reading and no first-piece line, and the next piece is the
  run's first piece

#### Scenario: A piece published when the next is named is dated by its close
- **GIVEN** a run whose pieces are published when the next one is named, that
  named #4, #5 and #6 closed at 2.0 s, 3.0 s and 4.5 s of its own work
- **WHEN** #6 is named, which publishes #5
- **THEN** the reading is the film between the ends of #4 and #5 over the 1.0 s
  between their closes, dated at the close of #5

### Requirement: The first piece of a run is logged with what it holds

Each run SHALL log once, at its first piece that gives a measurable interval:
for a picture, or for an audio-only first piece that gives no reading,
`encode-run #<from>..#<to> on <address>: first piece after <s>s of its own work,
the run's open included; <s>s of film; <s>s waiting for input or stopped left
out`; for an audio-only first piece that gives a reading,
`encode-run #<from>..#<to> on <address>: first piece <x>x — <s>s of film over
<w>s of its own work less the run's open of <o>s; <s>s waiting for input or
stopped left out`. No line of a run SHALL call a first piece a `speed reading`.

#### Scenario: The line is said once (AC-11)
- **GIVEN** a run that publishes three pieces
- **WHEN** each is published
- **THEN** the line is logged once, for the first piece, and the readings are
  those of the second and third

### Requirement: A first piece's close marks the running set

`EncodeRuns` SHALL record the set of running outputs at the close of every first
piece, also when it gives no reading, so that the scope of the next reading (the
outputs running when it was taken, or none when that set changed since the run's
previous mark) is compared from the close it is measured from.

#### Scenario: The second piece's reading states a set
- **GIVEN** a run built by `EncodeRuns` that closes two pieces while no output
  starts or stops
- **WHEN** the second piece is published
- **THEN** its reading carries the set of running outputs, not none

### Requirement: The page's evidence is matched by the address the page named

A run SHALL match everything the page states against the output the progress
request named (the address the page asks by), not against the output on the
viewer's screen (`activeOutputFor`): the buffer capture's `actionId`, the
`appendSessionId` of the page's append and fragment samples, and the output
id the page's request paths are read by (`demandOutputs[].sessionId`). A
capture whose `actionId` is not the named address SHALL be invalid with
`unknownReason` `viewer-session-replaced` (when its generation is current),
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

### Requirement: A session start states the viewer's generation

`POST /api/transcode-sessions` SHALL carry `generation`, the page's current generation of the viewing. A start whose
`generation` is missing, or is not a JSON number that is a safe integer of 0 or more (a negative number, a fraction or a
string), SHALL be answered 400 with `generation must be a whole number of 0 or more.` before any output is opened,
and SHALL place no viewer.
When the start admits the viewer to an output, whether it puts the viewer on it or finds the viewer already on it, the
proxy SHALL take the stated generation as the viewer's own (`Assignments.joinedIn`): monotonic, as a seek's is, so a
stated generation below the one held leaves the held one; the generation left is marked with the moment it stopped
being current, so its acceptance window applies to it. A start SHALL NOT record a seek answer. On a start that puts the
viewer on the output or raises its generation, the proxy SHALL log
`viewer <consumer> placed on <output id> in generation <stated> (held <held before the start>)`; a start that does
neither SHALL log no such line.

#### Scenario: A viewer the proxy does not hold starts in a raised generation (AC-27)
- **GIVEN** a proxy that does not hold the viewer, and a page whose generation is 3
- **WHEN** the page starts a session with `generation: 3`
- **THEN** the viewer is held in generation 3
- **AND** a following progress request with `generation=3` is not answered 409

#### Scenario: A start without a valid generation is refused (AC-28)
- **GIVEN** a start whose `generation` is missing, -1, 1.5 or the string `"3"`
- **WHEN** the route reads it
- **THEN** it answers 400 with `generation must be a whole number of 0 or more.`, opens no output and holds no viewer

#### Scenario: A start does not take the viewer back (AC-29)
- **GIVEN** a viewer held in generation 5 by a seek
- **WHEN** a start states generation 3
- **THEN** the viewer stays in generation 5, and the seek's answer stays as it was

#### Scenario: A start says where the viewer was placed (AC-31)
- **GIVEN** a viewer the proxy holds in generation 1, not on the picture
- **WHEN** a start with `generation: 4` places it on the picture
- **THEN** the log has the line `viewer <consumer> placed on <picture id> in generation 4 (held 1)`

#### Scenario: A start for a viewer already on the output raises its generation (AC-27, AC-31)
- **GIVEN** a viewer a start put on the picture in generation 1
- **WHEN** a start with `generation: 4` and then one with `generation: 2` find it on the picture
- **THEN** the viewer is held in generation 4 after both, and the log has `placed on <picture id> in generation 4 (held 1)`
  for the first and no placement line for the second

### Requirement: A superseded progress request is logged once per pair

When a progress request is answered as superseded (its stated generation is not the one the proxy holds for its
consumer), the proxy SHALL log
`progress refused <output id> consumer=<consumer>: superseded, stated generation=<stated> held=<held|none>`, `none` when
the proxy holds no generation for that consumer. The line SHALL be written once for each change of the pair (stated,
held) of a consumer, not once per request. What is remembered of the pairs said SHALL be bounded: a held viewer's last
pair is kept on its viewer record and goes with it; for consumers the proxy does not hold, each output keeps at most the
last (consumer, pair), so a stream of distinct consumer ids grows no memory.

#### Scenario: Three requests with the same pair log one line, a changed pair logs again (AC-30)
- **GIVEN** a viewer held in generation 0
- **WHEN** three progress requests state generation 2, two state generation 3, and after a seek to generation 1 one
  more states generation 3
- **THEN** each is answered 409, and the log has exactly three refusal lines: `stated generation=2 held=0`,
  `stated generation=3 held=0` and `stated generation=3 held=1`

#### Scenario: A consumer the proxy does not hold (AC-30)
- **GIVEN** a consumer the proxy does not hold
- **WHEN** three progress requests state generation 2
- **THEN** each is answered 409 and the log has one line ending `stated generation=2 held=none`

#### Scenario: Unheld consumers are remembered one at a time per output (AC-30)
- **GIVEN** a held viewer and an output
- **WHEN** a consumer the proxy does not hold is refused, then other unheld consumers, then the first one again with the
  same pair; and the held viewer is refused before and after them with the same pair
- **THEN** the first unheld consumer's line is written again, and the held viewer's line is written once; a viewer that
  has gone and comes back is a new record, and its line is written again

#### Scenario: A request in the held generation logs no refusal
- **GIVEN** a viewer held in generation 0
- **WHEN** a progress request states generation 0
- **THEN** it is answered 200 and no refusal line is written

### Requirement: Missing source bytes require a delivering peer

If the torrent worker reports zero delivering peers, the forecast SHALL price no future source arrival from historical download rates or earlier queued arrivals, for the near window or tail. A missing required byte SHALL keep readiness false and its wait unknown (service-not-advancing). Bytes currently held, and pieces already produced or held by the viewer, SHALL NOT require a peer. An unobserved peer count is not evidence that a swarm has no peer. A transition in the observed availability SHALL invalidate a kept forecast; when a delivering peer returns, the current capture and measured service SHALL again be used.

#### Scenario: The last delivering peer disappears

- **GIVEN** a positive measured rate and a queued estimate for a missing piece
- **WHEN** a capture reports zero delivering peers
- **THEN** the missing piece has no stated arrival and the wait is unknown
- **AND** a previous finite kept wait is not served

#### Scenario: A delivering peer returns

- **WHEN** a new capture reports a delivering peer
- **THEN** missing source bytes may again be forecast from measured service

#### Scenario: Source bytes are held locally

- **GIVEN** no delivering peer and every required source byte is held
- **THEN** the absence of a peer does not block the readiness calculation

### Requirement: A pending chosen subtitle states when it is read or what is not known

While the subtitle the viewer chose inside the file being played has not been read where they stand, the answer's
`subtitles` SHALL be `{ fileIndex, trackIndex, ready: false, finishSeconds, unknown }` with exactly one of the last two
null. `finishSeconds` SHALL be the latest forecast arrival of the bytes of the cue packets not yet decoded plus those
packets divided by the measured packets per second, and 0 when no packet remains. `unknown` SHALL name the first missing
fact: `subtitle-read-not-started`, `subtitle-tracks-pending`, `subtitle-media-info-pending`, `subtitle-packets-pending`,
`subtitle-arrival-not-read` (the answer carries no forecast), `subtitle-source-measurement-unavailable`, `subtitle-source-not-delivering`, `subtitle-source-arrival-unknown`,
`subtitle-cue-service-unmeasured`. An unknown
fact SHALL NOT be stated as 0. No chosen subtitle SHALL be `null`; a track read or refused SHALL be `ready: true` with
neither field.

#### Scenario: The bytes come and a prior read is measured (AC1)
- **GIVEN** 4 undecoded packets whose last piece is forecast in 3 s and a prior read of the track at 8 packets per second
- **WHEN** the answer is made
- **THEN** `finishSeconds` is 3.5 and `unknown` is null

#### Scenario: No read of the track was measured (AC1)
- **GIVEN** the same packets and no measured read of that track
- **WHEN** the answer is made
- **THEN** `finishSeconds` is null and `unknown` is `subtitle-cue-service-unmeasured`

#### Scenario: The packet index is still being read (AC1)
- **GIVEN** a chosen track whose packet read has not ended
- **WHEN** the answer is made
- **THEN** `unknown` is `subtitle-packets-pending`

#### Scenario: A missing piece has no forecast arrival (AC1)
- **GIVEN** a required piece that is missing and whose `availableAt` is null or has passed
- **WHEN** the answer is made
- **THEN** `unknown` is `subtitle-source-arrival-unknown`

#### Scenario: No cue in the interval (AC1)
- **GIVEN** an indexed interval of the chosen track with no packets, whose cue read has not ended
- **WHEN** the answer is made
- **THEN** `finishSeconds` is 0 and `ready` is false

#### Scenario: Nothing is required (AC1)
- **WHEN** no subtitle is chosen, subtitles are off, the chosen one is a file beside the video, or the chosen track was
  read or refused
- **THEN** `ready`, `delaySeconds` and `reason` are the media's

### Requirement: The start waits for the later of the media and the chosen subtitle

A pending chosen subtitle SHALL keep `ready: false`. When the media is ready, the reason SHALL be `subtitles-pending` and
`delaySeconds` SHALL be `finishSeconds`, null when it is unknown. When the media has a finite delay and `finishSeconds` is
known, `delaySeconds` SHALL be the larger of the two, with the reason `subtitles-pending` when the subtitle is later. In
every other case the media's `delaySeconds` and `reason` SHALL stay. `predictedStartAt` SHALL be the start the answer states,
null while `finishSeconds` of a pending subtitle is null. The line `playback held` SHALL state the media's own delay beside the
media piece that causes it.

#### Scenario: The cues are later than the media (AC1)
- **GIVEN** a media delay of 2 s and `finishSeconds: 5`
- **THEN** `delaySeconds` is 5 and the reason is `subtitles-pending`

#### Scenario: The stated start follows the later cues (AC1)
- **GIVEN** a media delay of 2 s and `finishSeconds: 5` at the moment T, in a fresh or a kept answer
- **THEN** `predictedStartAt` is T plus 5,000 ms, and the line `playback held` says 2 s for its media piece

#### Scenario: The stated start is not known (AC1)
- **GIVEN** a media delay of 2 s and an unknown cue service
- **THEN** `predictedStartAt` is null

#### Scenario: The media is later than the cues (AC1)
- **GIVEN** a media delay of 5 s and `finishSeconds: 2`
- **THEN** `delaySeconds` is 5 and the reason is the media's

#### Scenario: The cues are unknown and the media is not ready (AC1)
- **GIVEN** a media delay of 2 s and an unknown cue service
- **THEN** `delaySeconds` is 2, the reason is the media's and `subtitles.unknown` names the service

#### Scenario: A kept result and a pending subtitle (AC1)
- **GIVEN** a kept result with 4 s left and `finishSeconds: 6` at this request
- **THEN** the answer states `delaySeconds: 6` with `stored`, and the forecast is not called

### Requirement: An answer states the moment its delay counts from

`snapshotTransport.delayStatedAtProxyMs` SHALL be the proxy's monotonic time `delaySeconds` and `finishSeconds` count from:
the start of the calculation in a fresh answer and the moment of serving in a kept one. It SHALL be null in an answer
without a forecast.

#### Scenario: The statistics are slow (AC2)
- **GIVEN** a fresh forecast whose source statistics take 300 ms
- **THEN** `delayStatedAtProxyMs` is before `snapshotAtProxyMs` by at least those 300 ms

#### Scenario: A kept answer (AC2)
- **WHEN** a request is answered from a kept result
- **THEN** `delayStatedAtProxyMs` lies between the request's receipt and the answer's preparation

### Requirement: A pending subtitle read belongs to one choice at one position

The pending read, its packets and its finish SHALL be those of the viewer's current choice, file and position. A read of
another choice, file or position SHALL NOT enter an answer. A measured read SHALL price only reads of the same track of
the same source, and SHALL end when the source is forgotten.

#### Scenario: The viewer chooses another track (AC4)
- **GIVEN** a pending read of track 1 with a known finish
- **WHEN** the viewer chooses track 2 before it ends
- **THEN** the next answer names track 2 with `subtitle-read-not-started` or its own step, and nothing of track 1

#### Scenario: The viewer turns subtitles off (AC4)
- **GIVEN** the media ready and a pending subtitle
- **WHEN** the viewer turns subtitles off
- **THEN** the next answer is ready with `subtitles: null`

#### Scenario: The viewer seeks (AC4)
- **GIVEN** a pending read at 100 s and a measured earlier read of that track
- **WHEN** the viewer seeks to 900 s
- **THEN** the packets are those at 900 s and the earlier measurement prices them

#### Scenario: The source is forgotten (AC4)
- **WHEN** the source is forgotten and opened again
- **THEN** the first pending read states `subtitle-cue-service-unmeasured` once its bytes are placed

### Requirement: The wait for a chosen subtitle is logged

The proxy SHALL log a pending subtitle's step, remaining packets, finish or unknown fact when the step, the fact or the
measurement changes, and once more, with the time it took and the finish first stated, when it is read or refused. It
SHALL log the packets, bytes and milliseconds of each completed cue read that read a packet.

#### Scenario: Polls of an unchanged wait (AC1)
- **WHEN** three requests find the same step, fact and measurement
- **THEN** one line is written

### Requirement: A piece waits for every source byte it reads

A piece's source arrival SHALL be no earlier than the latest planned arrival among
the bytes it reads, and no earlier than the moment the bytes neither held nor
planned come at the measured rate. The bytes a download service brings SHALL be
one queue at its measured rate, for all its sources, in the near window and in the
tail: first the bytes still missing of its planned pieces (`plannedBytes`), from
the moment they were counted, once for the service; then the bytes without a plan,
each download starting when the one before it ends, none before the forecast's
moment. The time of a plan SHALL NOT move that queue, whatever range, piece or
source it is for, and the planned bytes SHALL NOT delay the pieces they are
planned for beyond their plan. Without a valid `plannedBytes`, an integer of 0 or
more with a finite `measuredAt`, the queue SHALL begin at the forecast's moment.
Bytes the source's residence holds SHALL be read as held, never as planned,
whatever arrival time the torrent thread states for them.

The scenarios share one scene: a film of 8 s at position 0, `video` pieces #0 and
#1 of 4 s and 40 bytes each, encoded at 2x, #0 made, a link of 320 bit/s, a
reserve of 0; #1 reads bytes 4 to 8 of a source of 8 bytes in torrent pieces of 2
bytes; bytes 0 to 4 are held, bytes 4 to 6 are planned, bytes 6 to 8 have no plan
and take 0.5 s at the measured rate of 4 bytes per second. `plannedBytes` is 0
where a scenario does not state it.

#### Scenario: The planned part comes last
- **GIVEN** bytes 4 to 6 planned at 10 s
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 9 and `holdingBy` is the delivery of #1 with
  `sourceArrivalSeconds` 10 and `sourcePlanned` true

#### Scenario: A start is not stated before the planned part
- **GIVEN** the same, the page holding 4 s
- **WHEN** the forecast runs
- **THEN** `ready` is false and `delaySeconds` is 9, less the 3 microseconds by
  which a page's buffered range is taken to reach the next fragment

#### Scenario: The rest comes last and does not queue behind the plan
- **GIVEN** a reserve of 4 s and bytes 4 to 6 planned at 0.25 s
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 2.5 and `holdingBy` is the production of #1 with
  `sourceArrivalSeconds` 0.5 and `sourcePlanned` false

#### Scenario: A range after a partly planned one does not queue behind the plan
- **GIVEN** a source of 10 bytes, #1 reading the ranges 4 to 8 and 8 to 10, bytes
  4 to 6 planned at 10 s and bytes 6 to 10 with no plan
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 9 and `holdingBy` is the delivery of #1 with
  `sourceArrivalSeconds` 10 and `sourcePlanned` true

#### Scenario: A range after one planned whole does not queue behind the plan
- **GIVEN** #1 reading the ranges 4 to 6 and 6 to 8, bytes 4 to 6 planned at 10 s
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 9, `holdingBy` is the delivery of #1 with
  `sourceArrivalSeconds` 10 and `sourcePlanned` true, and the answer has no
  `partlyPlanned`

#### Scenario: Another source of the same service does not queue behind the plan
- **GIVEN** #1 reading bytes 4 to 6, planned at 10 s, and the 2 bytes of a second
  source of the same download service, which have no plan
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 9 and `holdingBy` is the delivery of #1 with
  `sourceArrivalSeconds` 10 and `sourcePlanned` true

#### Scenario: A torrent piece of the tail does not queue behind the plan
- **GIVEN** a film of 12 s with a look-ahead of 8 s and a source of 12 bytes, bytes
  0 to 8 held, #2 of 4 s in the tail reading bytes 8 to 12, bytes 8 to 10 planned
  at 20 s and bytes 10 to 12 with no plan
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 8 and `holdingBy` is the source of tail piece #2 with
  `sourceArrivalSeconds` 20 and `sourcePlanned` true

#### Scenario: The planned bytes are brought before the bytes without a plan
- **GIVEN** a reserve of 4 s, #1 reading the ranges 4 to 6 and 6 to 8, bytes 4 to 6
  planned at 0.5 s and `plannedBytes` 2
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 3 and `holdingBy` is the production of #1 with
  `sourceArrivalSeconds` 1 and `sourcePlanned` false
- **AND WHEN** #1 reads them as one range
- **THEN** the same holds

#### Scenario: Bytes planned for another file or viewer take the same capacity
- **GIVEN** a reserve of 4 s, no planned bytes in the source and `plannedBytes` 8
- **WHEN** the forecast runs
- **THEN** bytes 4 to 8, which take 1 s, begin at 2 s: `delaySeconds` is 5 and
  `sourceArrivalSeconds` of #1 is 3
- **AND WHEN** the bytes were counted 1 s before the forecast's moment
- **THEN** `delaySeconds` is 4 and `sourceArrivalSeconds` 2

#### Scenario: Two files of one torrent carry the planned bytes once
- **GIVEN** a reserve of 4 s, #1 reading bytes 4 to 6, planned at 0.5 s, and the 2
  bytes of a second source of the same service, both sources with `plannedBytes` 8
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 4.5 and `sourceArrivalSeconds` of #1 is 2.5

#### Scenario: Planned bytes do not delay the piece they are planned for
- **GIVEN** a reserve of 4 s, bytes 4 to 8 planned at 0.5 s and `plannedBytes` 40
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 2.5 with `sourceArrivalSeconds` 0.5 and
  `sourcePlanned` true

#### Scenario: The tail begins after the planned bytes
- **GIVEN** a film of 12 s with a look-ahead of 8 s and a source of 12 bytes at 0.25
  bytes per second, bytes 0 to 8 held, #2 of 4 s in the tail reading bytes 8 to 12
  with no plan, and `plannedBytes` 8
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 36 with `sourceArrivalSeconds` 48; with `plannedBytes`
  0 it is 4 with 16

#### Scenario: Held bytes with a later time are held
- **GIVEN** bytes 0 to 6 held, and the torrent thread stating bytes 4 to 6 for 3 ms
  after the forecast's moment, or for 10 s after it
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 1 and the answer has no `partlyPlanned`

#### Scenario: Nothing is planned
- **GIVEN** no planned bytes, bytes 4 to 8 priced at the measured rate
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 1 and the answer has no `partlyPlanned`

### Requirement: The torrent thread states the bytes still missing of planned pieces

The arrival forecast of a torrent SHALL state, beside `measuredAt` and the ranges,
`plannedBytes`: the bytes not yet received at `measuredAt` of the pieces that had a
planned arrival then, whatever file or viewer they were asked for, each block
counted once. A piece with a missing block that is not asked for has no plan and
SHALL add nothing: its bytes are the start forecast's to estimate. A piece that
arrived since SHALL stay in the count, because the count is of `measuredAt`; a piece
whose planned time passed without it SHALL leave the count, because it has no plan
any more. The value SHALL reach the forecast of every file of the torrent as
stated, though the ranges are cut to the file, and each source entry of the
`playback readiness` line SHALL carry it. With no arrival forecast it is 0.

The scenarios share one torrent: pieces of two blocks of 16,384 bytes, all wanted,
one peer.

#### Scenario: Only the missing blocks of planned pieces count
- **GIVEN** both blocks of piece 2 asked for, and one of the two missing blocks of
  piece 1
- **WHEN** the arrivals are forecast
- **THEN** `plannedBytes` is 32,768
- **AND WHEN** instead the first block of piece 1 is received and its second is all
  that is asked for
- **THEN** it is 16,384

#### Scenario: Another viewer's file counts
- **GIVEN** both blocks of piece 1 asked for, and a last piece of 16,484 bytes of a
  second file, wanted by another viewer, asked for whole
- **WHEN** the arrivals are forecast
- **THEN** `plannedBytes` is 49,252

#### Scenario: A plan that did not come leaves the count
- **GIVEN** one planned piece of 16,384 bytes due 1 s after `measuredAt`
- **WHEN** the forecast is read 1 ms after that time and the piece is missing
- **THEN** the piece has no time and `plannedBytes` is 0
- **AND WHEN** it is read before that time and the piece has arrived
- **THEN** `plannedBytes` is 16,384

#### Scenario: A progress request charges bytes planned for another file
- **GIVEN** a progress request whose torrent delivers 50,000,000 bytes per second
  and whose only planned range is of another file, with `plannedBytes` 10,000,000
- **WHEN** it is answered
- **THEN** `delaySeconds` is 0.2 s longer than with `plannedBytes` 0, and the line's
  source entry carries `plannedBytes` 10,000,000

### Requirement: The readiness line counts the partly planned ranges

The forecast SHALL count the ranges read by pieces of the near window that have
both planned bytes and bytes neither held nor planned, once for each piece and
range. Bytes that an earlier piece in media order reads have its estimated
arrival, so a later piece that reads the same range SHALL NOT be counted. When there is one or more, a `playback readiness` line of an answer that
states `delaySeconds` SHALL carry `partlyPlanned: { intervals, largestMoveSeconds }`: the
count, and the most seconds by which the latest plan of one piece with such a
range comes after everything the piece reads that has no plan, 0 when none does.
Without such a range the line SHALL NOT carry `partlyPlanned`. The answer to the
page SHALL NOT carry it.

#### Scenario: The plan moved the piece
- **GIVEN** the scene of the requirement above, bytes 4 to 6 planned at 10 s
- **WHEN** the forecast runs
- **THEN** `partlyPlanned` is `{ intervals: 1, largestMoveSeconds: 9.5 }`
- **AND WHEN** `plannedBytes` is 2
- **THEN** it is `{ intervals: 1, largestMoveSeconds: 9 }`

#### Scenario: The plan moved nothing
- **GIVEN** the same scene, bytes 4 to 6 planned at 0.25 s
- **WHEN** the forecast runs
- **THEN** `partlyPlanned` is `{ intervals: 1, largestMoveSeconds: 0 }`

#### Scenario: The plan of one piece leaves the queue to the next
- **GIVEN** the same scene with a source of 14 bytes and a third piece, #2, of 4 s;
  #1 reading the ranges 4 to 8 and 8 to 10, #2 the range 10 to 14; bytes 4 to 6
  planned at 10 s, bytes 10 to 12 at 20 s
- **WHEN** the forecast runs
- **THEN** the bytes of #2 with no plan come at 1.5 s, and `partlyPlanned` is
  `{ intervals: 2, largestMoveSeconds: 18.5 }`

#### Scenario: A held piece is stamped later than the request
- **GIVEN** a progress request that waits 13 ms for the source's statistics, which
  hold the first torrent piece, state it available at the torrent thread's clock
  at the answer, and state no time for any other
- **WHEN** it is answered
- **THEN** its `playback readiness` line has no `partlyPlanned`, and the delay is the
  one without any stated time

#### Scenario: The line has it and the page's answer has not
- **GIVEN** a progress request whose forecast has such a range
- **WHEN** it is answered
- **THEN** its `playback readiness` line carries `partlyPlanned` and the answer
  does not

### Requirement: The proxy keeps every media transfer of a viewer's link

The proxy SHALL keep, for each viewer and from every page report it accepts, the
media transfers on the viewer's link: when the first and the last byte came, on
the page's clock, and the bytes. A finished transfer SHALL be read from the
page's fragment samples, once however many reports repeat it. A media request
the page has open SHALL be kept from the first report that shows bytes of it to the
newest, with the bytes received between the two. When such a request completes,
its fragment's sample SHALL stand in its place; when a report states that it ended in
any other way, what was seen of it SHALL be kept. What was seen of a request that a
report no longer lists, or whose received bytes went down, SHALL go. Init segments, playlists, probes and control
requests SHALL NOT be kept. What was seen of the open requests SHALL go when a report is of
another reporter (`requestDemand.epoch`), which counts its attempts from 1 again. The proxy SHALL keep the 256 finished transfers that
ended last, and SHALL let all go when the page's clock is another one. The page's
clock SHALL NOT be compared with the proxy's.

#### Scenario: Reports repeat, and one is lost
- **GIVEN** a report at 10,000 ms with one sample (first byte 2,000, last byte
  4,000, 100 bytes) and `operations` 1
- **WHEN** the same samples are reported again, and then a report at 13,000 ms has that
  sample and two more (5,000 to 6,000, 200 bytes; 7,000 to 9,000, 300 bytes) with
  `operations` 3
- **THEN** three transfers are kept, each once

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
  both of one `requestDemand.epoch`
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

### Requirement: The link's next bytes take as long as its last ones

The forecast SHALL price the viewer's link by the time the same number of bytes took
last: going back from the newest moment over the time during which at least one kept
transfer was on the link, each transfer's bytes spread evenly over its own time,
until that many bytes are covered. Time shared by several transfers SHALL count
once. Bytes beyond those kept SHALL be priced at the overall rate of the kept ones.
The transfers the link serves one after another SHALL be priced as one run of
bytes: each takes the time of all bytes up to its end less the time of all bytes
before it, and the rest of the film follows the last of them. While the viewer has
no kept media transfer with bytes, the newest link sample SHALL be the price.

#### Scenario: A small fast transfer after a large slow one
- **GIVEN** 14,720,457 bytes from 0 to 13,624 ms and 168,817 bytes from 13,700 to
  13,729 ms
- **WHEN** 11,647,973 bytes are priced
- **THEN** they take 10.653 s (within 0.001)

#### Scenario: The start is not stated on the small one
- **GIVEN** 4 s of media in the page, the next piece made and 40 bytes long, a link
  sample of 320 bits per second, and transfers of 40 bytes from 0 to 8,000 ms
  and 5 bytes from 8,000 to 8,010 ms
- **WHEN** the forecast runs
- **THEN** `ready` is false and `delaySeconds` is 3.01
- **AND WHEN** there is no transfer
- **THEN** `ready` is true

#### Scenario: The open transfer is the slow one
- **GIVEN** the same scene with 40 bytes from 0 to 1,000 ms and an open transfer with
  40 bytes from 1,000 to 9,000 ms
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 4

#### Scenario: Two transfers side by side
- **GIVEN** 4,000,000 bytes from 0 to 4,000 ms and 1,000,000 bytes from 1,000 to
  2,000 ms
- **WHEN** 3,000,000, 5,000,000 and 10,000,000 bytes are priced
- **THEN** they take 2.5 s, 4 s and 8 s

#### Scenario: Cutting the work into pieces does not make it faster
- **GIVEN** 40 bytes from 0 to 2,000 ms and 10 bytes from 2,000 to 2,100 ms, and two
  jobs of 10 bytes each
- **WHEN** the link serves them
- **THEN** they are delivered at 0.1 s and 0.6 s

#### Scenario: The link brings nothing
- **GIVEN** 10 bytes from 0 to 1,000 ms and an open transfer with no new byte from 1,000
  to 2,000 ms
- **WHEN** 1 byte and 10 bytes are priced
- **THEN** they take 1.1 s and 2 s

### Requirement: A wait is not counted for the link once the page is full

The page asks for no media that begins at or beyond the position plus its forward
limit (`requestDemand.forwardLimitSeconds`) until playback advances: after a wait of w seconds
it asks for a piece that begins d seconds after the position at w + d - limit. A longer
wait therefore helps such a piece only while the piece is not ready by then, or the link is still
busy with what came late before it.

The page SHALL be taken as full when the last transfer of the media it still asks for before
that limit, its processing included, is complete; at once when there is none. Each stream stops at the limit by
itself, so the link time of a piece at or beyond the limit SHALL NOT be part of that moment, whichever track is ahead. For a piece
that begins at or beyond the limit two times SHALL be compared:
- when it is in the page as forecast. That is not before any earlier or equal piece beyond the limit, of any
  track, is made and its source is here, nor before the page is full, plus the time the link and the
  page take from there for all the media of all tracks from that piece to this one;
- when it would be in the page, counted from the start of playback, if the page were full, every
  piece were made and the link had finished what is open for anything but media.

The delay for the piece SHALL be the first time less the larger of the second one and the media
before the piece. This SHALL hold for delivery, processing, production and source, for the pieces of
the near window and for the rest of the film, and whatever the link was priced from. The
delays for media before the limit SHALL NOT change. A film that the link brings slower than it
plays can stop later; a wait longer than this one makes those stops no shorter. When the
page states no limit, no delay changes.

Once the page holds media from the position on, it asks for the piece at the end of that media, never for the one
that ends at the position. A piece that ends within the player's seek tolerance before the position SHALL then have no
part in the forecast, unless the page names it as the one it loads.

A `playback readiness` line that states `delaySeconds` SHALL carry, when this made a positive delay smaller,
`pageFull: { atSeconds, linkDelaySeconds }`: when the page is full, and the largest delay made
smaller, as it was before. The answer to the page SHALL NOT carry it.

The scenarios have a film of 600 s in pieces of 4 s and 4,000,000 bytes, all made and
their source held, position 0, a reserve of 4 s, a near window of 120 s, an idle loader, one
kept transfer of 4,000,000 bytes from 0 to 8,000 ms, and no measured page processing.

#### Scenario: The page is full
- **GIVEN** a limit of 120 s and the page holding 0 to 120 s
- **WHEN** the forecast runs
- **THEN** `ready` is true, `delaySeconds` is 0 and `pageFull` is
  `{ atSeconds: 0, linkDelaySeconds: 364 }`

#### Scenario: The page fills
- **GIVEN** a limit of 120 s and the page holding 0 to 40 s
- **WHEN** the forecast runs
- **THEN** `ready` is false, `delaySeconds` is 160 and `pageFull` is
  `{ atSeconds: 160, linkDelaySeconds: 524 }`

#### Scenario: The limit lies inside the near window
- **GIVEN** a limit of 60 s
- **WHEN** the page holds 60 s, 40 s and nothing
- **THEN** `delaySeconds` is 0, 40 and 120

#### Scenario: One track is ahead of the other
- **GIVEN** a film of 7200 s with a soundtrack a tenth of the picture's size, a limit of 30 s, the page holding 28 s of
  the picture and 4 s of the soundtrack, and a kept transfer from 0 to 4,000 ms
- **WHEN** the forecast runs
- **THEN** `pageFull.atSeconds` is 6.8, the time of one piece of the picture and seven of the soundtrack, and `delaySeconds` is 4.8

#### Scenario: The link keeps up
- **GIVEN** a limit of 120 s, the page holding 0 to 40 s, and the kept transfer from 0 to
  3,800 ms
- **WHEN** the forecast runs
- **THEN** `ready` is true and there is no `pageFull`

#### Scenario: The film ends before the limit
- **GIVEN** a film of 120 s, a limit of 120 s and the page holding 0 to 40 s
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 44 and there is no `pageFull`

#### Scenario: Media beyond the limit comes late
- **GIVEN** a film of 3600 s, the page holding 0 to 120 s, a limit of 120 s, a kept transfer from 0 to
  4,400 ms, and the source of the piece at 120 s here in 150 s
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 150 and `holdingBy.kind` is `source`
- **AND** with the late piece at 144 s it is 123.6, and with that piece here in 20 s it is 0

#### Scenario: The wait prevents every stop
- **GIVEN** a limit of 60 s, the page holding 0 to 60 s, a kept transfer from 0 to 4,400 ms, and the
  source of the piece at 60 s here in 100 s
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 98.2

#### Scenario: The last piece is made and then brought
- **GIVEN** films of 120 s and 180 s, a limit of 60 s, the page holding 0 to 60 s, the first 15 pieces made, an
  encoder at half the film's speed and a kept transfer from 0 to 3,000 ms
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 7 and 67

#### Scenario: The page lacks the piece that ends at the position
- **GIVEN** a film of 800 s, position 200, a limit of 60 s, the page holding exactly 200 to 260 s, and a kept transfer
  from 0 to 4,400 ms
- **WHEN** the source of the piece at 280 s is here in 100 s
- **THEN** `delaySeconds` is 76.2, as when the page holds 196 to 260 s
- **AND** with a kept transfer from 0 to 1,000 ms, and only the source of the piece at 196 s late, by 300 s, it is 0

#### Scenario: Production over a full page
- **GIVEN** the full page, only the first 40 pieces made and an encoder at half the film's
  speed
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 0, as the link is slower than the encoder and a wait makes no stop shorter
- **AND** with a kept transfer from 0 to 4,400 ms it is 288.4 and `holdingBy.kind` is `production`

#### Scenario: The newest sample is the price
- **GIVEN** the full page, no kept transfer and a link sample of 4 Mbit/s
- **WHEN** the forecast runs
- **THEN** `ready` is true

### Requirement: A piece still to make is due when playback reaches it

In the rest of the film the first and the last piece of an unbroken stretch still to make SHALL each hold the start until it is made,
less the film from the position to its start, if the page lacks it, it is not the film's last, and it begins before the
position plus the forward limit or no limit is stated. The position is not before the first picture. Delays to the film's end SHALL stay.

#### Scenario: A stretch ends before the film does
- **GIVEN** a film of 600 s in pieces of 4 s, position 0, a near window of 120 s, the page holding 0 to 60 s, 0.4 s of link for a
  piece, a limit of 120.042 s, and all made but pieces 15 to 30
- **WHEN** the encoder makes them at half the film's speed, and at 0.3 of it
- **THEN** `delaySeconds` is 8 and 93.333, and `holdingBy` names piece 30 with the kind `production` and the stage `tail`

#### Scenario: The first picture is shown after the film's zero
- **GIVEN** that film and page, a limit of 120 s, a first piece whose media starts at 0.042 s, and piece 30 alone to make, in 200 s
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 80.042

#### Scenario: The page holds the piece
- **GIVEN** that film and page, a limit of 120.042 s, a soundtrack held to 124 s, and the soundtrack's piece 30 alone to make, in 200 s
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 0
- **AND** with the soundtrack held to 60 s it is 80 and `holdingBy.track` is the soundtrack

### Requirement: An opening delays only what its run and the later ones make

In the rest of the film a piece still to make SHALL be taken as made after the openings of its track's new runs up to and with its own, and the
track's work in film order up to and with the piece. The opening of a later run SHALL NOT delay it. A piece of a live run SHALL be charged no
new opening. The first and the last piece of each run SHALL hold the start as the ends of a stretch do. The last piece is made when all openings and work are done.

#### Scenario: Openings the encoder can afford
- **GIVEN** a film of 3,600 s in pieces of 10 s, position 0, a near window and a page limit of 120 s, a reserve of 4 s, the page holding 0 to 120 s and
  the rest to make by a copied input, one piece a run, at ten times the film's speed, a source that is here, and 1 s of link for a piece
- **WHEN** a run opens in 4 s
- **THEN** `delaySeconds` is 0
- **AND** at 1,800 s, with nothing held or made from there on, it is 6 and `holdingBy.stage` is `window`

#### Scenario: Openings that are too slow
- **GIVEN** that film and page
- **WHEN** a run opens in 12 s
- **THEN** `delaySeconds` is 929
- **AND** with 11 s and only pieces 12 to 71 to make it is 5

#### Scenario: The first piece of a run comes last
- **GIVEN** that film and page, and runs of 6 pieces
- **WHEN** a run opens in 57 s
- **THEN** `delaySeconds` is 104, `holdingBy.atSeconds` 3650 and `holdingBy.aheadSeconds` 3550

#### Scenario: One track opens too slowly
- **GIVEN** that film and page, a soundtrack of a tenth of the bytes, and the picture's runs opening in 4 s
- **WHEN** the soundtrack's runs open in 12 s
- **THEN** `delaySeconds` is 929.1 and `holdingBy.track` is the soundtrack

#### Scenario: A live run makes the first pieces
- **GIVEN** that film and page, runs of 3 pieces that open in 4 s, and a live run of pieces 12 to 14 with 3 s of its opening left
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 0

#### Scenario: The line says what the openings cost
- **GIVEN** the film whose runs open in 12 s
- **WHEN** the line is written
- **THEN** `holdingTail` has `openings` 348, `openingSeconds` 4176, `productionStart` 12 and `finishedAt` 4524

### Requirement: The encoder waits for a late source in the rest of the film

In the rest of the film a track's pieces to make are made in film order. A piece that follows one whose mapped source is
late SHALL NOT be taken as made before that source is here plus the track's work from the late piece to the end of this
one. This SHALL apply only where the track itself has to make the late piece from that source. A copied run SHALL be taken
as opened again once the late source is here; a run fed packet by packet SHALL NOT.

#### Scenario: The source and the encoder are late together
- **GIVEN** a film of 600 s in pieces of 4 s, a limit of 60 s and the page holding 0 to 60 s, pieces 40 to 99 to make at
  half the film's speed, the source of piece 40 here in 150 s, and 1 s of link for a piece
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 235 and `holdingBy.kind` is `production`
- **AND** with piece 40 alone to make it is 0

#### Scenario: A copied run opens again for a late piece
- **GIVEN** a film of 3,600 s in pieces of 10 s, a near window and a limit of 120 s, a reserve of 4 s, the page holding 0 to 120 s, 1 s of link for a piece, and only pieces
  12 to 20 to make at ten times the film's speed, by one copied run that opens in 40 s
- **WHEN** the source of piece 16 is here in 300 s
- **THEN** `delaySeconds` is 140 and `holdingBy.kind` is `production`
- **AND** by a run fed packet by packet it is 135 and `holdingBy.kind` is `source`

### Requirement: The encoder's work left for the rest of the film is counted once

The work an encoder has left for the media after the near window SHALL be that of the pieces not made. What a
live run has processed (`processingRanges`) SHALL be taken off only inside pieces not made: a made piece is
already out of the work left.

#### Scenario: A live run is past the near window
- **GIVEN** a film of 600 s in pieces of 4 s, position 0, a near window of 120 s, a page that holds 0 to 120 s and
  states a limit of 120 s, the first 50 pieces made by a live run from 0 that has processed 200 s, an encoder at half
  the film's speed, a reserve of 4 s, and a kept transfer of one piece in 1,000 ms
- **WHEN** the forecast runs
- **THEN** `holdingTail.work` is 400 and `delaySeconds` is 205
- **AND** with 202 s processed they are 398 and 201

### Requirement: The readiness line states what the link was priced from

A `playback readiness` line of a forecast that priced the link and states
`delaySeconds` SHALL carry `linkReplay`: null when the newest link sample was the price, else
`{ transfers, open, heldBytes, busySeconds, scheduledBytes, scheduledSeconds }`: how
many transfers were read and how many of them were open, their bytes and the time
at least one was on the link, and the bytes of the scheduled transfers with the
time they were priced at. The answer to the page SHALL NOT carry it. A forecast
that ends before the link is priced (`client-buffer-covers-end`) has no `linkReplay`.

#### Scenario: The line has it and the page's answer has not
- **GIVEN** a progress request of a viewer whose reports have one finished media
  transfer
- **WHEN** the line is written
- **THEN** `linkReplay.transfers` is 1 and `linkReplay.open` is 0, and the answer has no
  `linkReplay`
