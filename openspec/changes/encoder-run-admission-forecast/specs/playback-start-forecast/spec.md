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
- **THEN** the tail has one run; `copySplitAt` was called with one entry per
  piece whose union is `[40000000, 43999999]`; the run costs
  1.5 s + max(5 s, 4 s) = 6.5 s and the tail's production finishes
  6.5 s + 4 s / 10 = 6.9 s after the track's previous production; the delay of
  that tail is published (replaced 2026-12-21 by `unmapped-tail-delay`,
  torrent-tv/meta#239, which removed the rule that withheld it) and these
  figures are in it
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

### Requirement: A copy run is charged the bytes it copies before its answer and no others

For a copied original input the forecast SHALL ask `copySplitAt` for the run's
own bytes as a set: every range its pieces read, as stated, several per source,
and the ranges of the pieces its stretch passes over (made, with no work, or,
in the tail, held by a live run, between the run's first and last piece; the
near window's run stops at a live run's piece still to make, so a piece inside
it there is a made one or one with no work). `copySplitAt` SHALL unite them with the
container's common ranges, as the container builds the input it hands to the
run (`unionInclusive` of the common ranges and the stretch's range), and split
the union (`copySplitOf`). The forecast SHALL NOT replace a piece's ranges by
their hull: the ranges registered for a piece include the container's common
ranges (the file's head, its index and its last 1 MiB), so their hull is the
whole file and every run would be charged the whole file before its answer. A
run SHALL be charged before its answer the bytes of the union's ranges but the
largest, and no others. The figures below are those of the field log
`meta-259-field-20261219T173756Z-v2.108.20/proxy-window.log` (The Cat Returns,
copied hevc video, file 4 082 865 596 bytes, 615 pieces).

#### Scenario: A piece that registers both file edges is charged its own copy (AC-5)
- **GIVEN** `EncodeInputs` as in "New run's header bytes at its own start"
  (file of 6 000 000 bytes, `commonRanges` `[[0, 999999], [5500000, 5999999]]`,
  resolved once), and `scene` of `test/no-torrent/run-admission-forecast.test.js`
  with `pieces: 2`, `pieceBytes: 3 * MB`, the viewer at 1 s with the page
  holding piece 0 (`clientRanges` 0 to 1 s), open 5 s, copy rate 1 MB/s, stretch
  bound 3 MB, whose piece 1 registers, as `{ start, end }` with `end` exclusive,
  `[0, 1000000]`, `[2000000, 4000000]` and `[5500000, 6000000]` (the common
  ranges and its own bytes), and `copySplitAt` of that `EncodeInputs` through
  `admissionOf`
- **THEN** `copySplitAt` was called with
  `[{ sourceId: "film:0", first: 0, last: 999999 }, { sourceId: "film:0", first: 2000000, last: 3999999 }, { sourceId: "film:0", first: 5500000, last: 5999999 }]`
  and answered
  `{ headerBytes: 1500000, deferredBytes: 2000000, singleRange: false }`; the first
  required stage has admission 0 s, header copy 1.5 s, open 5 s, stretch copy 2 s,
  production start 6.5 s, complete 7.5 s: the terms of "The forecast asks for
  the split at the run's own start", where the piece registers only its own bytes
- **AND** (the defect) the hull `[0, 5999999]` gives `{ headerBytes: 6000000,
  deferredBytes: 0, singleRange: true }`: header copy 6 s, production start 11 s

#### Scenario: Several ranges of one source are united with the common ranges (AC-5)
- **GIVEN** `EncodeInputs` as above and the stretch entries
  `{ sourceId: "film:0", first: 2000000, last: 2999999 }` and
  `{ sourceId: "film:0", first: 3000000, last: 3999999 }`
- **WHEN** `copySplitAt(output, entries)` is asked
- **THEN** it returns `{ headerBytes: 1500000, deferredBytes: 2000000, singleRange: false }`,
  as for the one entry `first: 2000000, last: 3999999`
- **AND WHEN** the entries are a common range itself, `first: 0, last: 999999`,
  and `first: 2000000, last: 3999999`
- **THEN** it returns the same answer
- **AND GIVEN** an entry naming a source that has no common ranges
- **THEN** it returns null

#### Scenario: Field-shaped scene, 614 runs each charged the common bytes (AC-6)
- **GIVEN** a source of `fileLength` 4 082 865 596 bytes and a `EncodeInputs`
  (fake `resolve`, as above) whose `commonRanges` are the head `[0, 1999999]`,
  the index `[4072000000, 4072695613]` and the last 1 MiB
  `[4081817020, 4082865595]` (3 744 190 bytes together); 615 pieces of
  4 505.2 s of media; piece `k` registers the common ranges and its own bytes
  `[8000000 + k * 6600000, 8000000 + (k + 1) * 6600000 - 1]` (every gap between
  two registered ranges is longer than the source's `pieceLength` of 4 MiB, so
  no joined gap is added); the page holds piece 0; open 0.67 s; copy track at
  14.57x; copy rate 40 MB/s; stretch bound 4 000 000 bytes, so each piece is a
  run of its own; every byte held
- **WHEN** the forecast runs with the real `copySplitAt` of that `EncodeInputs`
- **THEN** every one of the 614 runs asks for its split and is answered
  `{ headerBytes: 3744190, deferredBytes: 6600000, singleRange: false }`
- **AND** `delaySeconds` equals that of the same scene whose `copySplitAt`
  answers `{ headerBytes: 3744190, deferredBytes: 6600000, singleRange: false }`
  to every run; no figure depends on the file length
- **AND** (replay, informative) with the hull the same scene gave 63 392.07 s,
  each run being charged `4 082 865 596 / 40 000 000 = 102.07 s` before its
  answer; the figures of the scene are 777.56 s after (614 runs of 0.0936 s
  header copy and the longer of 0.67 s and 0.165 s, plus the media work)

#### Scenario: A made piece between two pieces of a run lies in its stretch (AC-8)
- **GIVEN** `EncodeInputs` as in the first scenario of this requirement; three
  pieces of 1 s whose registered ranges are the common ranges and their own
  `[2000000, 3000000]`, `[3000000, 4000000]` and `[4000000, 5000000]`
  (`end` exclusive); piece 1 made (the page holds it), pieces 0 and 2 to make,
  the viewer at 0 s, stretch bound 6 MB, open 5 s, copy rate 1 MB/s
- **THEN** pieces 0 and 2 are one run; `copySplitAt` is asked for the ranges of
  pieces 0, 1 and 2 and answers
  `{ headerBytes: 1500000, deferredBytes: 3000000, singleRange: false }` (the
  stretch `[2000000, 4999999]` is one range, the head and the tail before the
  answer); without piece 1 it would answer `{ headerBytes: 2500000,
  deferredBytes: 1000000, singleRange: false }`, one piece's bytes charged
  before the answer that the run copies while it opens
- **AND** a tail run over pieces with a made piece between them is asked for
  the ranges of the tail's pieces between its first and last in the same way

#### Scenario: The holding line states the run's own header copy (AC-7)
- **GIVEN** the scene of the field-shaped scenario with the viewer at the start
  of piece 300 and nothing made by the page, so that the production of a run
  holds the start
- **THEN** the holding line that `ViewerRequests.#sayHolding` writes contains
  `run new admitted at` and then `header copy 0.09s, open 0.67s, stretch copy 0.17s`
  (3 744 190 / 40 000 000 s = 0.0936 s), not a header copy of the file length
  over the copy rate (`header copy 102.07s`)
- **AND** in the field the same run's `encode input #300..#614 of <output>:
  ready #300..#300, <bytes> bytes, opening part copied in <n>ms, <deferred> bytes
  of the stretch copied while the run opens` line (`EncodeInputs.#prepare`)
  names `<bytes> - <deferred>` as the bytes the run copied before its answer; the
  `header copy` of the holding line times the copy rate agrees with it up to the
  bytes a joined gap adds (design section 7)
