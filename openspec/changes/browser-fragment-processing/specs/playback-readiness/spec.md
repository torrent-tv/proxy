# playback-readiness — delta spec (proxy)

## ADDED Requirements

### Requirement: The browser's processing is measured from the page's own samples, jointly for all tracks

The forecast SHALL derive the page's processing rate from the page's reported
samples of every output track together: for every fully buffered media
fragment whose appends all carry an execute span and an age, its parse span and
the execute spans of its appends in every SourceBuffer, each span clipped to
start no earlier than the end of its load, are intervals of the page's work.
The page's work SHALL be the length of the union of the intervals of all those
fragments of all tracks, on the page's one clock, and the page's rate SHALL be
that work over the total bytes of those fragments. A moment when the picture's
and the soundtrack's processing overlapped SHALL count once, a moment when they
did not SHALL count as it happened, and no overlap SHALL be assumed. An append
that ended after the fragment was buffered belongs to a later load of the same
fragment and SHALL NOT count. A fragment whose parse started longer ago than
the page keeps its samples (30 s) SHALL NOT be used, because an append of it
may have left the report. The derivation SHALL take time linear in the number
of reported samples, apart from one sort of the used intervals. Time before a
fragment's load ended SHALL NOT count as processing, an append's queue or block
wait SHALL NOT count, and a moment when the page parsed and appended, or
appended to two buffers, SHALL count once.

#### Scenario: Parse that started during the load is clipped
- **GIVEN** a fragment of 1500 bytes whose load ended 1000 ms before the
  snapshot, whose parse started 1100 ms and ended 900 ms before it, and whose
  one append executed from 900 ms to 850 ms before it
- **WHEN** the rate is derived
- **THEN** its work is 100 + 50 = 150 ms and the rate is 0.1 ms per byte

#### Scenario: An append that executes while the parse runs counts once
- **GIVEN** a fragment of 1000 bytes whose load ended and parse started 100 ms
  before the snapshot, whose parse ended 60 ms before it, and whose one append
  executed from 70 ms to 20 ms before it
- **WHEN** the rate is derived
- **THEN** its work is 80 ms, not 40 + 50 = 90 ms

#### Scenario: An append of a later load of the fragment is not charged
- **GIVEN** a fragment whose load ended 1000 ms before the snapshot, parsed
  from 1000 to 990 ms and buffered 950 ms before it, with its own append
  executed from 960 to 950 ms, and a second append under the same fragment
  identity executed from 40 to 10 ms before the snapshot
- **WHEN** the rate is derived
- **THEN** its work is 20 ms, not 50 ms

#### Scenario: A muxed fragment appends to two buffers in parallel
- **GIVEN** a main fragment whose load ended and parse started 100 ms before
  the snapshot and whose parse ended 90 ms before it, with appends executed
  from 90 to 70 ms and from 70 to 40 ms before it on the picture buffer and
  from 90 to 75 ms before it on the sound buffer
- **WHEN** the rate is derived
- **THEN** its work is 60 ms

#### Scenario: Processing of the two tracks that overlapped counts once
- **GIVEN** a picture fragment of 1000 bytes whose load ended and parse started
  100 ms before the snapshot, whose parse ended 60 ms before it, and whose one
  append executed from 60 to 20 ms before it, and a sound fragment of 500 bytes
  whose load ended and parse started 120 ms before the snapshot, whose parse
  ended 90 ms before it, and whose one append executed from 90 to 70 ms before
  it
- **WHEN** the page's rate is derived from both tracks' samples
- **THEN** the page worked from 120 to 20 ms before the snapshot, 100 ms, not
  80 + 50 = 130 ms, and the rate is 0.1 s over 1500 bytes

#### Scenario: Processing of the two tracks that did not overlap adds up
- **GIVEN** the picture fragment above and a sound fragment of 500 bytes whose
  load ended and parse started 200 ms before the snapshot, whose parse ended
  160 ms before it, and whose one append executed from 160 to 150 ms before it
- **WHEN** the page's rate is derived from both tracks' samples
- **THEN** the page worked 80 + 50 = 130 ms and the rate is 0.13 s over 1500
  bytes

#### Scenario: A fragment whose append may have left the report is not used
- **GIVEN** a muxed fragment whose parse started 30 001 ms before the snapshot,
  whose load ended 29 995 ms before it and whose parse ended 29 990 ms before
  it, with one append executed from 29 990 to 29 950 ms before it on the
  picture buffer, the sound buffer's append having left the page's 30 s window
- **WHEN** the rate is derived
- **THEN** the fragment is not used, and a usable fragment beside it is still
  measured

#### Scenario: A fragment whose parse started exactly a window ago is used
- **GIVEN** the same fragment with its parse started 30 000 ms before the
  snapshot
- **WHEN** the rate is derived
- **THEN** the fragment is used, its work 5 + 40 = 45 ms

#### Scenario: Samples that do not show the work are not used
- **GIVEN** fragments without a buffered end, without parse marks, with no
  matching append, or with an append lacking its execute span or its age
- **WHEN** the rate is derived
- **THEN** none of them contributes, and with no usable fragment the track is
  `browser-processing-unmeasured`

### Requirement: The schedule charges processing on one queue of the page, after delivery and before the track's next request

Each scheduled fragment of a measured track SHALL be in the page at its
delivery time, or when the page has finished the fragments before it if later,
plus its bytes times the page's rate. The page SHALL process one fragment at a
time, for all tracks, in delivery order: one free-at time, not one per track.
The track's next transfer SHALL NOT start before the fragment is in the page;
the shared link SHALL remain available to the other track meanwhile. A fragment
of a track with no measured processing SHALL be charged nothing. The suffix after the near window SHALL NOT finish a
track before its own transfer at the full link rate plus its own processing,
and SHALL NOT finish before the page's processing of the near window and of the
suffix of every track, taken together, is done.

#### Scenario: Transfer and processing are added once
- **GIVEN** a fragment whose transfer ends 2 s from now and whose processing
  takes 1 s
- **WHEN** the schedule is made
- **THEN** it is in the page at 3 s

#### Scenario: The next fragment of the track waits for processing
- **GIVEN** two ready fragments of one track, each transferred in 1 s and
  processed in 0.5 s
- **WHEN** the schedule is made
- **THEN** they are in the page at 1.5 s and 3 s

#### Scenario: The other track uses the link during processing
- **GIVEN** a ready picture fragment and a ready sound fragment, each
  transferred in 1 s, the picture processed in 0.5 s
- **WHEN** the schedule is made
- **THEN** the sound fragment's transfer is not delayed by the picture's
  processing

#### Scenario: The other track's processing waits for the page
- **GIVEN** a ready picture fragment and a ready sound fragment of a page
  whose measured joint rate is 2 s per byte, each of 1 byte transferred in 1 s
- **WHEN** the schedule is made
- **THEN** the picture is in the page at 3 s and the sound, delivered at 2 s,
  starts its processing when the page is free at 3 s and is in the page at 5 s,
  not at 4 s

#### Scenario: The picture waits for the page's processing of the sound
- **GIVEN** two ready fragments of 1 byte on each of the picture and the sound
  track, and a measured joint rate of 2 s per byte
- **WHEN** the schedule is made
- **THEN** the second picture fragment, requested at 3 s and delivered at 4 s,
  is in the page at 7 s, after the sound's first fragment (in the page at 5 s),
  and the second sound fragment is in the page at 9 s

#### Scenario: The suffix counts the page's processing of both tracks together
- **GIVEN** a film longer than the near window with a picture and a sound
  track, whose suffixes are each transferred in 8 s and processed in 16 s at the
  page's joint rate
- **WHEN** the schedule is made
- **THEN** the suffix is not in the page before 32 s, the processing of both
  tracks in series, not at 24 s

#### Scenario: The suffix waits for the near window's processing
- **GIVEN** a near window whose one fragment is delivered at 4 s and in the
  page at 20 s, and a suffix of the one track whose transfer takes 8 s from 4 s
  and whose processing takes 32 s
- **WHEN** the schedule is made
- **THEN** the suffix is not in the page before 52 s (20 + 32), not at 44 s
  (4 + 8 + 32)

### Requirement: An unmeasured term is named, not assumed

When a track has no usable sample the forecast SHALL charge no processing for
it, SHALL keep computing the start, and SHALL state
`browser-processing-unmeasured` for that track in its result and log line.

#### Scenario: One track unmeasured beside a measured one
- **GIVEN** usable fragment samples of the picture and none of the sound
- **WHEN** the forecast runs
- **THEN** nothing is charged for the sound's fragments, the result names the
  sound `browser-processing-unmeasured`, and the picture's rate is not used for
  the sound's bytes

#### Scenario: A cold start before the first fragment is buffered
- **GIVEN** no fragment sample from the page
- **WHEN** the forecast runs
- **THEN** the delay equals the delay without the term and the result names
  the track as `browser-processing-unmeasured`
