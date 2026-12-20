# playback-start-forecast: delta spec (proxy)

Terms as in the synced spec. The *room* is `input.sourceStorageBytes` (the proxy's limit minus the stock other viewers' starts reserve). The
*stock* is `cushionBytes` of a forecast result, the bytes the start has to hold. Neither leaves the proxy (requirement "No figure of the
proxy's room leaves the proxy").

## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: A kept result is served while it is true

A request that finds a kept result for its viewer, output and action SHALL build its input as every request does
(read the statistics, add the report's link sample and the source rate readings) and SHALL NOT call the forecast
when all three hold: the marks of its input equal the marks of the kept result, the room the proxy has now still holds the stock the
kept result stored (the next requirement), and the wait the kept result stated has not passed, measured from the time the run that made it
began. It SHALL be answered with the kept result in
which `delaySeconds` is the stated wait that remains, `subtitles` is the term the forecast states for the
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
