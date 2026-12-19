# playback-start-forecast — delta spec (proxy)

Figures in the scenarios: link rate high enough that delivery adds less than
1 ms; processing rate 1x unless stated; segment work 1 s; copy rate 1 MB/s.
Times are seconds from the forecast snapshot.

## ADDED Requirements

### Requirement: Processing rate is total media work over total active time

The processing service SHALL be the sum of measured media work divided by the
sum of active processing time of the readings in its window, whatever their
partition into pieces.

#### Scenario: Unequal pieces (AC-1, already met)
- **GIVEN** readings of 1 media second in 1 s and 9 media seconds in 3 s
- **WHEN** the rate is forecast with piece weighting
- **THEN** it is 2.5x

### Requirement: A run is opened once, after its admission

A run that does not exist SHALL own no opening before its admission. A new
run SHALL be admitted no earlier than its first segment's source arrival and
the previous production on its track, and SHALL be charged one opening.

#### Scenario: Input at 2 s, one 5 s opening, 1 s of work (AC-1)
- **GIVEN** no live run, a packet input, open 5 s, the first segment's source
  arriving at 2 s
- **WHEN** the forecast runs
- **THEN** the first required stage has admission 2 s, open 5 s, production
  start 7 s and production complete 8 s

### Requirement: A live or prepared run charges only what remains

A segment inside a live run's span SHALL start no earlier than that run's
remaining opening and remaining copy, and SHALL NOT be charged another
admission or opening. Remaining opening SHALL be the open less the run's time
since spawn without stopped time and without copy waits. A segment inside a
prepared (admitted) stretch SHALL be charged the opening once, overlapped with
the stretch's remaining copy. Processed media of live runs SHALL be removed
from remaining work once.

#### Scenario: Producing run with half a segment done (AC-2)
- **GIVEN** a producing live run whose span holds the segment and whose
  processed range covers 0.5 s of its 1 s
- **THEN** production starts at 0 s and completes at 0.5 s; no opening is charged

#### Scenario: Starting run that was stopped for 1 s (AC-2)
- **GIVEN** a starting live run spawned 3 s ago, stopped for 1 s of that,
  no copy waits, open 5 s, source held
- **THEN** its remaining opening is 3 s, production starts at 3 s and completes at 4 s

#### Scenario: Starting run waiting for its input (AC-2)
- **GIVEN** a starting live run spawned 4 s ago whose input waited 2 s for its
  copy, open 5 s, the segment's source arriving at 6 s
- **THEN** remaining opening is 3 s, production starts at 6 s and completes at 7 s

#### Scenario: Prepared stretch, copy done (AC-2)
- **GIVEN** a prepared stretch holding the segment with no copy left, open 5 s
- **THEN** production starts at 5 s and completes at 6 s; no admission or copy before the answer

#### Scenario: Prepared stretch partly copied (AC-2)
- **GIVEN** a prepared stretch whose deferred copy of 8 MB began 2 s ago, open 5 s
- **THEN** remaining copy is 6 s, production starts at 6 s and completes at 7 s

#### Scenario: Produced segment (AC-2)
- **GIVEN** the segment is already produced
- **THEN** it has no work, no admission and no opening

#### Scenario: Starting run before its first rate reading (AC-2)
- **GIVEN** a starting live run spawned 3 s ago, no stopped time, no copy
  waits, open 5 s, source held, and no processing reading yet (the encoder
  rate capture is not valid)
- **THEN** its remaining opening is 2 s and production starts at 2 s; the run
  is not treated as new and no admission or second opening is charged

#### Scenario: Prepared packets input covers every later piece (AC-2)
- **GIVEN** a packets input prepared from piece 0 of a 2-piece film, open 5 s,
  source held
- **THEN** piece 1 is inside the same run: no second admission or opening, and
  the forecast equals the one for a stretch prepared over pieces 0 and 1

### Requirement: Copy and opening overlap only as the admission executes

For a copied original input the forecast SHALL copy every range but the
largest before the admission answers, then open the run while the largest range
is copied; with one range per source the whole stretch SHALL be copied before
the answer. A whole file opened from disk and a packet input SHALL have no copy.
A future run's stretch SHALL end where its source bytes stop being held at its
admission or exceed the stretch bound (`EncodeInputs.targetInputBytes`); with
no bound it SHALL hold one segment.

#### Scenario: Header copied, then opening longer than the stretch copy (AC-3)
- **GIVEN** a copied input with a 1 MB header range, a 4 MB segment, source at
  2 s, open 5 s
- **THEN** admission 2 s, answer 3 s, production start 8 s, complete 9 s

#### Scenario: Stretch copy longer than the opening (AC-3)
- **GIVEN** the same with an 8 MB segment
- **THEN** production start 11 s, complete 12 s

#### Scenario: One range, no overlap (AC-3)
- **GIVEN** a copied input with one range, a 4 MB segment, source at 2 s, open 5 s
- **THEN** answer 6 s, production start 11 s, complete 12 s

#### Scenario: Whole file on disk (AC-3)
- **GIVEN** a whole-file input, source at 2 s, open 5 s
- **THEN** production start 7 s, complete 8 s

#### Scenario: Stretch bound starts a second run (AC-3)
- **GIVEN** a copied input with a 1 MB header range, stretch bound 4 MB, two
  4 MB segments held now, open 5 s
- **THEN** segment 0 starts at 6 s and completes at 7 s; segment 1 is a new run
  admitted at 7 s, answered at 8 s, starting at 13 s and completing at 14 s

#### Scenario: Tail charges one opening per run (AC-3)
- **GIVEN** a tail of 40 media seconds at 10x on a copied input of more than one
  range with `headerBytes` 0, 16 MB of tail source bytes, stretch bound 4 MB, open 5 s,
  tail start outside every live run
- **THEN** the tail has 4 runs and its production finishes 4 × 5 s + 4 s = 24 s
  after the track's previous production

#### Scenario: New run's header bytes at its own start (AC-3)
- **GIVEN** `EncodeInputs` over a fake `resolve` (as in
  `test/no-torrent/original-input-stretch.test.js`) whose original input for
  output source `film:0` (file of 6 000 000 bytes) carries
  `commonRanges` `[[0, 999999], [5500000, 5999999]]`, resolved once
- **WHEN** `copySplitAt(output, [{ sourceId: "film:0", first: 2000000, last: 3999999 }])`
- **THEN** it returns `{ headerBytes: 1500000, deferredBytes: 2000000, singleRange: false }`
- **AND WHEN** the stretch is `first: 500000, last: 2499999` (it touches the
  first common range)
- **THEN** it returns `{ headerBytes: 500000, deferredBytes: 2500000, singleRange: false }`
- **AND GIVEN** no input resolved yet for the output, or one whose sources carry
  no `commonRanges`
- **THEN** it returns null

#### Scenario: The forecast asks for the split at the run's own start (AC-3)
- **GIVEN** `scene` of `test/no-torrent/run-admission-forecast.test.js` with
  `pieces: 2`, `pieceBytes: 2 * MB`, source held, open 5 s, no live run, the
  viewer at 1 s (`positionSeconds: 1`, so piece 1 is the first required piece),
  and `copied({ stretchBytes: 2 * MB, copySplitAt })` where `copySplitAt` records
  its argument and answers `{ headerBytes: 1.5 * MB, deferredBytes: 2 * MB, singleRange: false }`
- **THEN** piece 1 is a new run: `copySplitAt` was called with
  `[{ sourceId: "source", first: 2000000, last: 3999999 }]`; the first required
  stage has admission 0 s, header copy 1.5 s, open 5 s, stretch copy 2 s,
  production start 6.5 s, complete 7.5 s
- **AND GIVEN** the same with `copySplitAt` answering null
- **THEN** `ready` is false, `delaySeconds` is null, reason
  `copy-service-unavailable`, `unavailableRun`
  `{ trackId: "video", segmentIndex: 1, term: "header-bytes" }`

#### Scenario: An unmapped tail run asks for the split at its estimated range (AC-3)
- **GIVEN** a source of `fileLength` 60 000 000 bytes, no `bytesPerMediaSecond`,
  a film of 60 s (density 1 000 000 bytes per media second), a copied input with
  copy rate 1 MB/s, stretch bound 4 MB, open 5 s, processing 10x, and a tail
  whose only unproduced pieces are 40–42 s and 42–44 s with no `sourceInputs`,
  outside every live run; `copySplitAt` records its argument and answers as the
  real one would for `commonRanges` `[[0, 999999], [59500000, 59999999]]`:
  `{ headerBytes: 1500000, deferredBytes: 4000000, singleRange: false }`
- **THEN** the tail has one run; `copySplitAt` was called with
  `[{ sourceId: "source", first: 40000000, last: 43999999 }]`; the run costs
  1.5 s + max(5 s, 4 s) = 6.5 s and the tail's production finishes
  6.5 s + 4 s / 10 = 6.9 s after the track's previous production; the forecast
  stays unavailable with reason `tail-source-addresses-unavailable` (today's
  rule) and these figures are in `diagnosticDelaySeconds`
- **AND GIVEN** the same with `copySplitAt` answering null
- **THEN** reason `copy-service-unavailable`, `unavailableRun.term` `header-bytes`

Forecast-level scenarios above that state a header range or `headerBytes`
(the 1 MB header, the stretch bound, the tail) give `copySplitAt` a fake that
answers those figures: header bytes as stated, the stretch as `deferredBytes`.

### Requirement: Unknown admission facts are explicit

The forecast SHALL be unavailable, with the reason below and the track and
segment, when a required segment's run:

- is stopped: `encoder-run-stopped`;
- waits for memory (`needs-memory`): `encoder-memory-admission-pending`;
- has no known open: `run-open-unavailable`;
- has no resolved input path: `encoder-input-path-unknown`;
- reads a copied input with no measured copy rate or unknown ranges:
  `copy-service-unavailable`.

No unknown SHALL be replaced by 0.

#### Scenario: Memory refusal stays pending (AC-3)
- **GIVEN** the output's input request for the required segment answered `needs-memory`
- **THEN** `ready` is false, `delaySeconds` is null, reason `encoder-memory-admission-pending`

#### Scenario: Unknown copy service (AC-3)
- **GIVEN** a copied input and no measured copy rate
- **THEN** reason `copy-service-unavailable`

#### Scenario: Unknown open (AC-3)
- **GIVEN** no measured open and no startup reading
- **THEN** reason `run-open-unavailable`, not a production start without an opening

### Requirement: The log names each run's terms

When production holds the start, the holding line SHALL state the run's state,
admission, header copy, opening and stretch copy, `?` for unknown; each
unavailable reason above SHALL be logged once per change with track and segment.

#### Scenario: Holding line (AC-L)
- **GIVEN** the scenario "Header copied, then opening longer than the stretch copy" holds the start
- **THEN** the line contains `run new admitted at 2.00s, header copy 1.00s, open 5.00s, stretch copy 4.00s`
