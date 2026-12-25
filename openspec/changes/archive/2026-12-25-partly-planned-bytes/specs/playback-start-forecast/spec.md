# Playback start forecast

## ADDED Requirements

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
