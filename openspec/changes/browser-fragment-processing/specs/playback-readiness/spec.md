# playback-readiness — delta spec (proxy)

## ADDED Requirements

### Requirement: A fragment's browser processing is measured from the page's own samples

The forecast SHALL derive one processing rate for the stream from the page's
reported samples of every output track: for every fully buffered media
fragment whose appends
all carry an execute span and an age, its work SHALL be the length of the union
of its parse span and the execute spans of its appends in every SourceBuffer,
each span clipped to start no earlier than the end of its load. An append
that ended after the fragment was buffered belongs to a later load of the same
fragment and SHALL NOT count. The derivation SHALL take time linear in the
number of reported samples, not their product. The stream's work SHALL be
the length of the union of the spans of every used fragment of every track,
and its rate SHALL be that work over the total bytes of those fragments. Time
before a fragment's load ended SHALL NOT count as processing, an append's queue
or block wait SHALL NOT count, and a moment when the page parsed and appended,
appended to two buffers, or worked on the picture and the sound SHALL count
once. Neither parallel nor serial work on the picture and the sound SHALL be
assumed. When any output track has no usable fragment the stream SHALL be
unmeasured.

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

#### Scenario: Samples that do not show the work are not used
- **GIVEN** fragments without a buffered end, without parse marks, with no
  matching append, or with an append lacking its execute span or its age
- **WHEN** the rate is derived
- **THEN** none of them contributes, and with no usable fragment the stream is
  `browser-processing-unmeasured`

#### Scenario: The picture's and the sound's work at the same time counts once
- **GIVEN** a picture fragment of 1000 bytes worked on from 100 to 60 ms before
  the snapshot and a sound fragment of 500 bytes worked on from 90 to 70 ms
  before it
- **WHEN** the rate is derived
- **THEN** the stream's work is 40 ms over 1500 bytes, not 60 ms

#### Scenario: The picture's and the sound's work one after the other counts both
- **GIVEN** the same picture fragment and a sound fragment worked on from 160
  to 140 ms before the snapshot
- **WHEN** the rate is derived
- **THEN** the stream's work is 60 ms over 1500 bytes

#### Scenario: A track without a usable fragment leaves the stream unmeasured
- **GIVEN** a usable picture fragment and no usable sound fragment
- **WHEN** the rate is derived
- **THEN** the stream is `browser-processing-unmeasured`

### Requirement: The schedule charges processing after delivery and before the track's next request

The page's processing SHALL be one queue for every track: each scheduled
fragment SHALL be in the page at the later of its delivery and the end of the
processing scheduled before it, plus its bytes times the stream's rate. The
track's next transfer SHALL NOT start before that time; the shared link SHALL
remain available to the other track meanwhile. The suffix after the near
window SHALL NOT finish a track before its own transfer at the full link rate
plus its own processing, and SHALL NOT finish before the processing of every
track's bytes from the start of its delivery.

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

#### Scenario: The sound's processing waits for the picture's
- **GIVEN** a ready picture fragment and a ready sound fragment of 1 byte
  each, each transferred in 1 s, and a stream rate of 2 s per byte
- **WHEN** the schedule is made
- **THEN** the picture is in the page at 3 s and the sound, delivered at 2 s,
  at 5 s

#### Scenario: The suffix waits for the processing of both tracks' bytes
- **GIVEN** a suffix of 16 bytes per track on two tracks, delivered from now
  over a link that carries each track's bytes in 8 s, and a stream rate of
  1 s per byte
- **WHEN** the schedule is made
- **THEN** the suffix is in the page no earlier than 32 s, not 8 + 16 = 24 s

### Requirement: An unmeasured term is named, not assumed

When the stream is unmeasured the forecast SHALL charge no processing, SHALL
keep computing the start, and SHALL state `browser-processing-unmeasured` for
the stream in its result and log line.

#### Scenario: A cold start before the first fragment is buffered
- **GIVEN** no fragment sample from the page
- **WHEN** the forecast runs
- **THEN** the delay equals the delay without the term and the result names
  the stream as `browser-processing-unmeasured`
