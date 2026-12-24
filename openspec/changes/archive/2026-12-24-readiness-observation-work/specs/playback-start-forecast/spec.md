## ADDED Requirements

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

## MODIFIED Requirements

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
piece has one is a mark), the processed-seconds figures, the received bytes of an open request, and the pieces the encoder has made, which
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
