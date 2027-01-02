# playback-start-forecast — delta spec (proxy)

Figures in the scenarios: link rate high enough that delivery adds less than
1 ms; source bytes held; no live run unless stated; opening 0 s unless stated;
processor capacity share 1; no background run; penalty 1 for every count
(`measured: false`) unless stated; memory allowance large enough unless stated.
Times are seconds from the forecast snapshot. "Picture" and "soundtrack" are
the two tracks of one viewer, output keys `video` and `audio`.

Memory is stated as `EncodeInputs`' ledger (design §4.2.3): the allowance is
its `allowedBytes`, with `capacityBytes` null; "N MB held by X" is one whole
reservation (`wholes`) of hold X unless its parts are named; a part is pinned
by the holds named, and its file is owned by the tracks reading it. A new
`original-copy` run claims its file's common range and its own media range,
the larger; "header 0, deferred N MB" is such a run whose common range is
already held by a part of its file (charged 0 bytes, read before the answer
0) and whose media range is N MB, read after the answer (design §4.2.3,
`copySplitOf` on two ranges). That part's bytes are added to the stated
allowance, so every stated held and free figure is unchanged. Byte figures in the ledger scenarios are
inclusive ranges.

## ADDED Requirements

### Requirement: Jobs on one resource never receive more than its capacity

Processing stages active at the same time SHALL share the processor: with
intrinsic costs `c`, capacity share `C`, penalty `p` for the other running
jobs and background cost `B`, every active job served at its price SHALL
progress at `C / (p × (Σc + B))` film seconds per second, `Σc` over every active
job, so where all are so served the machine's use never exceeds `C`. Copy stages active at the same time on one copy resource SHALL
share its capacity equally. Stages on different resources SHALL overlap.
Background runs SHALL be only the running runs of outputs that are no
forecast track's. Each live run of a track's output that makes a near-window
piece SHALL be scheduled as that track's work from the snapshot, beside the
track's other runs, and SHALL leave the running set when its last piece is
made; a live run that makes only tail pieces SHALL be part of its track's one
tail processing stage. A suspended live run that makes a near-window piece
SHALL NOT be scheduled on any resource: the forecast SHALL answer
`encoder-run-stopped` naming its track and its first piece to make.

#### Scenario: Two encodes at once (AC-1)
- **GIVEN** picture and soundtrack, each one piece of 2 s of work, costs 0.5 and
  0.5 s/s, no readings in their scope
- **THEN** both pieces complete at 2 s, and `resourceAllocation.maxMachineShare` is 1

#### Scenario: A measured penalty (AC-1)
- **GIVEN** the same two pieces and penalty 1.25 for one other job
- **THEN** both complete at 2.5 s

#### Scenario: A background encoder (AC-1)
- **GIVEN** the picture alone, one piece of 2 s of work, cost 0.5, and one
  background run of another output costing 0.5
- **THEN** the piece completes at 2 s (speed 1 / (0.5 + 0.5) = 1x)

#### Scenario: Different resources overlap (AC-1)
- **GIVEN** the picture producing in a live run, 2 s of work, cost 0.5; the
  soundtrack's new run copying 2 MB before its answer at 1 MB/s, then 1 s of
  work, cost 0.5
- **THEN** the picture completes at 1 s, the soundtrack starts producing at 2 s
  and completes at 2.5 s

#### Scenario: Two copies on one copy service (AC-1)
- **GIVEN** picture and soundtrack new runs, each deferring 2 MB of copy on copy
  resource `torrent-thread-reads` at 2 MB/s, then 1 s of work at cost 0.5
- **THEN** both copies complete at 2 s, and both pieces at 3 s
- **AND GIVEN** the two copies on two different copy resource keys
- **THEN** both copies complete at 1 s, and both pieces at 2 s

#### Scenario: Two runs of one output are alive (AC-1, AC-2)
- **GIVEN** the picture alone with two live runs of its output, both
  producing (opening remaining 0, copy remaining 0): run A over piece 0 only
  and run B from piece 1 on; pieces 0 and 1 in the near window, 1 s and 2 s
  of work, sources arrived; cost 0.5; no reading in scope; running set
  `[video, video]`; penalty 1.25 for one other job (measured)
- **THEN** `resources.processor.background` is `{ outputs: [],
  costSecondsPerSecond: 0 }` and `penalties` has entries for 0, 1 and 2 others
  (running set 2 + tracks 1 − 1)
- **AND** both runs produce from 0 s at 1 / (1.25 × (0.5 + 0.5)) = 0.8x: piece 0
  completes at 1 / 0.8 = 1.25 s with 2 running; piece 1 then has
  2 − 1.25 × 0.8 = 1 s of work left, made alone at 1 / 0.5 = 2x, and
  completes at 1.75 s with 1 running (one chain with the second run as
  background, as at fa8e6a4d, gave 1.25 s and 1.25 + 2 / 0.8 = 3.75 s)

#### Scenario: A suspended run of a track's output is named, not scheduled (AC-1)
- **GIVEN** the figures of "Two runs of one output are alive" with run B
  suspended (fact `state` `"stopped"`): running set `[video]`, so `penalties`
  has entries for 0 and 1 others (running set 1 + tracks 1 − 1)
- **THEN** the forecast is unavailable with reason `encoder-run-stopped` and
  `unavailableRun` `{ trackId: "video", segmentIndex: 1 }`, not
  `processor-allocation-unavailable` for a penalty of 2 others (run A, run B and
  the main chain would be 3 chains with a table of 0..1)
- **AND GIVEN** a third piece of 1 s after run B's stretch
- **THEN** the answer is the same
- **AND GIVEN** run A suspended and run B producing
- **THEN** the answer is `encoder-run-stopped` with `segmentIndex` 0

#### Scenario: Background is only other outputs' runs (AC-1)
- **GIVEN** forecast tracks `video` and `audio`, running set
  `[video, other, video, audio, other]` and `other` priced 0.25
- **THEN** `resources.processor.background` is `{ outputs: ["other", "other"],
  costSecondsPerSecond: 0.5 }` and `penalties` has entries for 0 to 6 others
  (running set 5 + tracks 2 − 1)

#### Scenario: A handoff of the picture does not hold the soundtrack's tail (AC-1)
- **GIVEN** picture and soundtrack; near-window pieces 0 and 1, 1 s each, made
  and held by the page; tail pieces 2 to 11, 1 s each, none made, on both
  tracks; the picture's tail in two live runs of its output, A over pieces 2
  and 3 and B from piece 4 to the end; the soundtrack's tail in one live run
  from piece 2; all three runs with opening remaining 0, copy remaining 0 and
  nothing of the tail processed; costs 0.1 (picture) and 0.5 (soundtrack);
  capacity share 0.75; penalty 1.25 for one other job and 1.5 for two
  (measured); running set `[video, video, audio]`; sources held; the film's
  end 12 s after the position; reserve 1 s
- **THEN** the background is empty; each tail is one processing stage of 10 s,
  both from 0 s at 0.75 / (1.25 × (0.1 + 0.5)) = 1x, both finishing at 10 s,
  before 12 − 1 = 11 s: no tail holds the start (with run A as background
  through the schedule, as at fa8e6a4d: 0.75 / (1.5 × 0.7) = 0.7143x, both
  tails at 14 s and a hold of 14 − 11 = 3 s, the field's 1707 s of design
  §1.3 in small)

#### Scenario: The tail shares the processor (AC-1)
- **GIVEN** picture and soundtrack with no near-window work and 10 s of tail
  work each, costs 0.5 and 0.5
- **THEN** both tails finish at 10 s

### Requirement: Completion releases capacity and memory admits runs

When a job completes, the jobs still active SHALL be given the released
capacity from that moment. A new run SHALL be admitted only when the ledger
rule of `EncodeInputs` admits the claim of its first piece on the ledger as the
schedule has changed it; its stretch SHALL be the pieces whose claim the rule
still admits. What an admission is charged and what a release frees SHALL be
the rule's answers, never bytes the forecast computes: a range a part already
holds is not charged again, a file read from disk is not charged, the common
ranges of a file that has an owner are not freed, and a range another hold
pins is freed only when that hold ends. A run's hold SHALL be released when its
last piece is made, and a packets input's hold, a prepared one included, when
its piece is made. A request refused for memory with a stated minimum SHALL be
scheduled the same way.

#### Scenario: The soundtrack ends first (AC-2)
- **GIVEN** the picture with 3 s of work and the soundtrack with 1 s, costs 0.5
  and 0.5
- **THEN** the soundtrack completes at 1 s and the picture at 2 s

#### Scenario: Admission waits for a release (AC-2)
- **GIVEN** allowance 10 MB, 6 MB held by the soundtrack's live run over its
  pieces 0 and 1 (1 s of work each, cost 0.5); the picture's new run on the
  `original-copy` path needing 5 MB (header 0, deferred 5 MB) at 5 MB/s,
  opening 0.5 s, then 1 s of work, cost 0.5
- **THEN** the soundtrack completes at 1 s; the picture is admitted at 1 s,
  starts producing at 2 s and completes at 2.5 s; `holdingRun.memoryWaitSeconds`
  for the picture's first piece is 1 when it holds the start

#### Scenario: A packets run holds the input ahead (AC-2)
- **GIVEN** allowance 10 MB; the picture's live `packets` run over pieces 0, 1
  and 2, each 4 MB of input and 1 s of work at cost 0.5, sources arrived; the
  soundtrack's new run on the `original-copy` path needing 3 MB (header 0,
  deferred 3 MB); penalty 1 for every count, capacity share 1; the ledger
  holds 8 MB, all of it the picture run's `heldInputs`: the holds of pieces 0
  and 1, 4 MB each
- **THEN** the picture holds pieces 0 and 1 from 0 s and pieces 1 and 2 from
  0.5 s (8 MB, 2 MB free), and piece 2 alone from 1 s; the soundtrack is
  admitted at 1 s, not at 0 s as a hold of one piece would give

#### Scenario: The input ahead does not fit (AC-2)
- **GIVEN** allowance 10 MB; 5 MB held by output `other` (not a forecast
  track); the picture's live `packets` run over pieces 0 and 1, holding only
  piece 0's input (4 MB), each piece 4 MB of input and 1 s of work at cost 0.5,
  sources arrived; opening 0.5 s for a new run
- **THEN** piece 1's input (4 MB, 1 MB free) is not admitted at 0 s; at 0.5 s
  piece 0 is made and its input released (5 MB free), piece 1's input is taken
  then and piece 1 is made by the same run from 0.5 s to 1 s, with no opening

#### Scenario: A second run on a file whose header is held (AC-2)
- **GIVEN** allowance 10 MB; the ledger holds file `f`'s common range of 2 MB,
  pinned by no hold, `f` owned by `video`; the picture's new run on the
  `original-copy` path over piece 0 reads that common range and its own range
  of 7 MB of `f`; copy service 7 MB/s; opening 0 s; 1 s of work at cost 0.5
- **THEN** the run is admitted at 0 s and charged 7 MB; it copies 0 bytes before
  its answer and 7 MB beside its opening, done at 1 s; the piece completes at
  1.5 s (charging the 2 MB header again, 9 MB against 8 MB of room, would wait
  for a release that never comes)

#### Scenario: Shared ranges with two owners (AC-2)
- **GIVEN** allowance 10 MB; picture and soundtrack read one file `f`, owned by
  both; the ledger holds `f`'s common range of 2 MB and its range S of 4 MB,
  each pinned by holds `L1` and `L2` (6 MB held); the picture's live run (hold
  `L1`) makes piece 0, 1 s of work at cost 0.5; the soundtrack's live run (hold
  `L2`) makes piece 0, 3 s of work at cost 0.5; the picture's piece 1 begins a
  new `original-copy` run over the common range and its own range of 7 MB,
  copy service 7 MB/s, opening 0 s, 1 s of work at cost 0.5, source arrived
- **THEN** the picture's piece 0 completes at 1 s and releasing `L1` frees
  0 bytes; its new run asks at 1 s for 7 MB against 4 MB of room and waits; the
  soundtrack's piece completes at 2 s and releasing `L2` frees S, 4 MB (the
  common range stays: `f` is owned); the picture's run is admitted at 2 s
  (`memoryWaitSeconds` 1), its copy ends at 3 s and piece 1 completes at 3.5 s
  (a release of each run's whole 6 MB input would admit it at 1 s)

#### Scenario: A prepared packets input is given back with its piece (AC-2)
- **GIVEN** allowance 10 MB; the picture on the `packets` path with a prepared
  input for piece 0 (hold `p0`, 4 MB, no copy remaining), opening 0 s; the
  picture's pieces 0 and 1, each 4 MB of input and 1 s of work at cost 0.5,
  piece 0's source arrived and piece 1's arriving at 3 s; the soundtrack's new
  `original-copy` run needing 7 MB (header 0, deferred 7 MB), copy service
  7 MB/s, 1 s of work at cost 0.5
- **THEN** the picture's piece 0 completes at 0.5 s and `p0` is released then;
  the soundtrack is admitted at 0.5 s, its copy ends at 1.5 s and its piece
  completes at 2 s; the picture takes piece 1's input at 3 s and completes it
  at 3.5 s (held to the chain's end, `p0` would admit the soundtrack at 3.5 s)

#### Scenario: Memory only a foreign output could free (AC-2, AC-4)
- **GIVEN** allowance 10 MB, 6 MB held by output `other`, which is not a
  forecast track, and the picture's new run needing 5 MB
- **THEN** the reason is `encoder-memory-release-unknown` with
  `unavailableResource` `{ resource: "memory", term: "release", trackId: "video" }`

### Requirement: Encoder-input memory has one owner

`EncodeInputs` SHALL state its memory read-only as a ledger (`memoryOf()`): the
allowance, the policy capacity, each whole reservation by hold, each charged
part of the shared store in its order with the holds pinning it, and the files
that have an owner; and SHALL answer by one pure rule, which the shared store
itself runs, what a claim is charged (`admit`) and what a hold frees when it
ends (`release`). `admissionOf(output).claimOf` SHALL state the claim of a
stretch: a packets input its piece's bytes, an original input the ranges it
holds per copied file, none for a file read from disk, and a named term where
it cannot.

#### Scenario: A release frees only what no one else keeps (AC-2)
- **GIVEN** a ledger with allowance 100 bytes, file `f` owned, its parts
  [0, 19] common and [100, 139], each pinned by `L1` and `L2`
- **THEN** `release(L1)` frees 0 bytes and `release(L2)` then frees 40, leaving
  [0, 19] charged with no pin
- **AND GIVEN** the same ledger with `f` owned by no one
- **THEN** `release(L1)` frees 0 bytes and `release(L2)` then frees 60

#### Scenario: A claim is charged only the ranges not held (AC-2)
- **GIVEN** allowance 100 bytes and file `f` owned, with part [0, 19] common
  and pinned by no hold; a shared claim of `f` with ranges [0, 19] and
  [140, 209], common range [0, 19], for hold `N`
- **THEN** `admit` charges 70 bytes with copy `headerBytes` 0 and
  `deferredBytes` 70; parts [0, 19] and [140, 209] are pinned by `N`; 90 bytes
  are held

#### Scenario: A claim of one range is read before the answer (AC-2)
- **GIVEN** allowance 100 bytes and nothing held; a shared claim of file `g`
  with the one range [0, 59], no common range, for hold `M`
- **THEN** `admit` charges 60 bytes with copy `headerBytes` 60 and
  `deferredBytes` 0

#### Scenario: A refused whole reservation keeps its trim in the schedule (AC-2)
- **GIVEN** allowance 100 bytes, a whole hold of 70 bytes, and file `f` owned
  with part [0, 19] common and pinned by no hold (90 held); the scheduler asks
  `fits` for a whole claim of 40 bytes
- **THEN** the claim is refused (30 free after the trim, 40 needed) and the
  scheduler's ledger afterwards holds 70 bytes, part [0, 19] discarded, as
  the store's `#hold` leaves it

#### Scenario: Unused shared parts make room only for a whole reservation (AC-2)
- **GIVEN** allowance 100 bytes and file `f` owned, with part [0, 19] common and
  pinned by no hold
- **THEN** a shared claim of 90 bytes of file `g` is refused (90 against
  100 − 20); a whole claim of 90 bytes is admitted, the part [0, 19] discarded
  first, and 90 bytes are held

#### Scenario: A file read from disk is not charged (AC-2)
- **GIVEN** output `video` whose last input read source `a:0` from disk and
  copied source `b:1` with common range [0, 9]
- **THEN** `claimOf` of the stretch `a:0` [0, 3999] and `b:1` [100, 149] names
  only `b:1`, ranges [0, 9] and [100, 149], and on an empty ledger with
  allowance 100 bytes `admit` charges 60 bytes; a stretch of `a:0` alone is
  charged 0

#### Scenario: A claim that cannot be stated is named (AC-2, AC-4)
- **GIVEN** an output that has no resolved input, and an `original-copy` output
  whose sources state no common ranges
- **THEN** `claimOf` answers `{ unavailable: "input-path" }` and
  `{ unavailable: "common-ranges" }`; the forecast of the first, its new run due,
  is `encoder-memory-charge-unavailable` with `unavailableResource`
  `{ resource: "memory", term: "input-path", trackId: "video" }`

#### Scenario: The ledger answers as the store admits (AC-2)
- **GIVEN** `EncodeInputs` with fake reads and clock, allowance 100 bytes, and
  `video`'s earlier run on file `f` released, its common range [0, 19] kept
  (`f` owned by `video`); a request of `video` whose input is [0, 19] and
  [140, 209]
- **THEN** `memoryOf()` states part [0, 19] with no pin and `f` owned;
  `admit` of the request's claim charges 70 bytes, and the real admission
  reserves 70 (`reservedMemoryBytes` of its `encode input selection` line)
- **AND GIVEN** allowance 85 bytes
- **THEN** `admit` refuses the claim and the real request answers
  `needs-memory`
- **AND** each hold the ledger names is the `hold` of the input that made it:
  an original input's, a packets input's, and each `heldInputs` entry
  `{ piece, hold }` of a live packets run

### Requirement: An effective rate is used only in its own scope

A speed reading SHALL carry the running set it was taken in, or no scope when
that set changed during it. The forecast SHALL use a track's measured rate
unchanged in an interval whose running set, one entry per run, is contained in
that scope, and intrinsic costs for a track with no such rate; it SHALL never apply a penalty, an availability share or a
capacity division to a measured rate. A soundtrack's own cost learned beside
other encoders SHALL be the reading's cost with the penalty removed, less the
others' costs, and a reading taken beside others SHALL NOT be kept as an alone
speed. The copy service's capacity SHALL be the bytes copied over each busy
period.

#### Scenario: Measured together, used together, then alone (AC-3)
- **GIVEN** picture and soundtrack readings of 1.28x, both with scope
  `{audio, video}`; costs 0.5 and 0.125; penalty 1.25 for one other job; the
  picture 2.56 s of work, the soundtrack 1.28 s
- **THEN** the soundtrack completes at 1 s; the picture completes at 2 s
  (1.28 s at 1.28x, then 1.28 s alone at the same 1.28x, which its reading
  covers)

#### Scenario: A soundtrack's own cost (AC-3)
- **GIVEN** `EncodeCost` with penalty 1.25 for one other job, share left 1, the
  picture priced 0.5 s/s, and a soundtrack reading of 1.28x with 2 encoders
  running
- **THEN** `loadOfOutput(soundtrack).costSec` is 0.125

#### Scenario: Readings of one scope only (AC-3)
- **GIVEN** an output's readings 2x with scope `{video}`, then 1.28x with scope
  `{audio, video}`, then 1.3x with no scope
- **THEN** the forecast's track rate is the summary of the 1.28x reading alone,
  with scope `{audio, video}`

#### Scenario: Readings of no scope keep the run's measured progress (AC-3)
- **GIVEN** the picture's measured readings of 1.5x, each with a valid capture on
  the performance clock and scope null; a projected seed of 1.2x; a live run
  started at 0 s that has processed to 10 s
- **THEN** the track's readings are the seed's 1.2x with `readingScope` null;
  its encoder capture is measured and valid, `processedSeconds` is 10 and
  `processingRanges` is `[{ start: 0, end: 10 }]`

#### Scenario: Busy-period copy capacity (AC-3)
- **GIVEN** a copy of 4 MB from 0 to 2 s and a copy of 2 MB from 1 s to 2 s
- **THEN** one copy capacity sample of 3000 bytes/ms is kept

### Requirement: A missing cost, capacity, identity or release is named

The forecast SHALL be unavailable, with `unavailableResource` naming the
resource, the term and the track, when a scheduled interval that serves any
track at its price lacks the intrinsic cost of any track encoding in it or a
background cost, when no processor facts are
given, when two copies overlap without a copy resource identity, when the
memory facts are not given and an admission is asked, when a memory claim
cannot be stated, or when the resource facts are absent; no such quantity
SHALL become 0, and a release SHALL NOT make an unknown memory known.

#### Scenario: Soundtrack cost unknown (AC-4)
- **GIVEN** picture and soundtrack producing at once, no readings in scope, the
  picture's cost 0.5 and the soundtrack's cost null
- **THEN** the reason is `processor-cost-unavailable` with
  `unavailableResource` `{ resource: "processor", term: "intrinsic-cost", trackId: "audio" }`

#### Scenario: Background cost unknown (AC-4)
- **GIVEN** the picture producing with no reading in scope and background
  output `other` with cost null
- **THEN** the reason is `processor-cost-unavailable` with term
  `background-cost` and `outputs` `["other"]`

#### Scenario: Copies without identity (AC-4)
- **GIVEN** two overlapping copy stages, one with no copy resource key
- **THEN** the reason is `copy-resource-unavailable` with term `resource-identity`

#### Scenario: Unknown memory stays unknown after a release (AC-4)
- **GIVEN** the scheduler with no memory facts (`memory` null) and one chain that
  releases hold `h`, then asks an admission
- **THEN** the reason is `encoder-memory-unavailable` with term `capacity` and
  that chain's id; no admission is granted

#### Scenario: No resource facts (AC-4)
- **GIVEN** a forecast input without `resources`
- **THEN** the reason is `resource-facts-unavailable`

#### Scenario: An unknown share of the machine is named (AC-4)
- **GIVEN** `ProcessorBudget` whose latest reading is `{ share: 1,
  forEncoders: 1, known: false }` (as after a `host-load: ignored a reading …
  not a share of the machine` line); the picture alone, one piece of 2 s of
  work at cost 0.5, no reading in scope
- **THEN** `leftKnown()` is null and `left()` is 1; the forecast's
  `capacityShare` is null and `capacityKnown` false; the reason is
  `processor-allocation-unavailable` with `unavailableResource` `{ resource:
  "processor", term: "capacity", trackId: "video", segmentIndex: 0 }` (at
  fa8e6a4d: capacity 1, the piece at 1 s)
- **AND GIVEN** the same budget; picture and soundtrack readings of 1.28x, both
  with scope `{audio, video}`; running set `[video, audio]`; 1.28 s of work each
- **THEN** both complete at 1 s, every interval effective, and the forecast
  answers with `capacityShare` null
- **AND GIVEN** a reading `{ share: 0.6, forEncoders: 0.3, known: true }`
- **THEN** `leftKnown()` and `left()` are 0.3

### Requirement: The holding line says which stage holds the start and what it rests on

A hold SHALL say whether it is of the near window or of the tail
(`holdingBy.stage`). A tail hold SHALL name the tail's first piece not made, or
no piece where none is mapped, and SHALL NOT be described by a window piece's
run; a tail hold by production SHALL give the tail's processing stage: its
work, start, finish, processor model, speed, running count and the
background. A hold by production SHALL tell the encode orchestrator the
piece it waits for at either stage (`noteViewerWaiting`): a tail hold, the
tail's first piece not made, or no piece where none is mapped. The
`playback readiness` line SHALL state the background, each
track's reading scope with the count of its readings by scope, and the
seconds of the schedule served by each processor model.

#### Scenario: A tail hold names the tail (AC-L)
- **GIVEN** picture and soundtrack; near-window pieces 0 and 1, 1 s each, made
  and held by the page; the picture's tail made; the soundtrack's tail pieces
  2 to 13, 1 s each, none made, in one live run from piece 2 (opening
  remaining 0, copy remaining 0, nothing processed), cost 0.5; capacity share
  0.25; running set `[audio]`; sources held; the film's end 14 s after the
  position; reserve 1 s
- **THEN** the soundtrack's tail is 12 s of work at 0.25 / 0.5 = 0.5x from 0 s to
  24 s; `holdingBy` is `{ kind: "production", stage: "tail", track: "audio",
  segment: 2, atSeconds: 24, aheadSeconds: 14, requiresSource: false }`, the
  delay 24 − (14 − 1) = 11 s (the tail's delivery constraint is also 11 s and,
  said after it, does not replace it); `holdingTail` is `{ work: 12,
  productionStart: 0, finishedAt: 24, processorModel: "intrinsic",
  processorSpeed: 0.5, runningOutputs: 1, background: [] }`; there is no
  `holdingRun`
- **AND** the held line reads `playback held <session> consumer=<consumer>:
  delay 11.00s by the production of the tail of audio from #2 in 24.00s
  against 14.00s of media before it; tail work 12.00s from 0.00s to 24.00s;
  processor intrinsic 0.50x with 1 running; background none; buffered
  <buffered>s; rates <rates>; download <download>` (at fa8e6a4d: "the
  production of audio #1 …", the window's last piece, with that piece's run
  clause when it was not made)
- **AND GIVEN** the same with no tail piece mapped
- **THEN** `segment` is null and the line says `the production of the tail of
  audio in 24.00s`

#### Scenario: A tail hold is the wait the encode orchestrator is told (AC-L)
- **GIVEN** the figures of "A tail hold names the tail", through
  `ViewerRequests` with the soundtrack's output `audio`
- **THEN** the host's `noteViewerWaiting` is told `{ address: "audio", index:
  2 }`, the tail's first piece not made (at fa8e6a4d: index 1, the window's
  last piece, made and held by the page, which no live run covers)
- **AND** `forecast.holdingTail` and `forecast.holdingRun` are not in the
  answer given to the page
- **AND GIVEN** the same with no tail piece mapped
- **THEN** `noteViewerWaiting` is told `{ address: "audio", index: null }`,
  which the encode orchestrator keeps as no wait

#### Scenario: The readiness line states what the processor model rests on (AC-L)
- **GIVEN** the figures of "Measured together, used together, then alone",
  running set `[video, audio]`; the picture's readings in order: 2x with scope
  `{video}`, 1.28x with scope `{audio, video}`, then two of 1.3x with no
  scope; the soundtrack's one reading of 1.28x with scope `{video, audio}`
- **THEN** `resourceAllocation.effectiveSeconds` is 2 and `intrinsicSeconds`
  0; `background` is `{ outputs: [], costSecondsPerSecond: 0 }`; the
  picture's track entry has `readingScope` `["audio", "video"]` and
  `readingsByScope` `{ summarized: 1, otherScope: 1, noScope: 2 }`; the
  soundtrack's `["audio", "video"]` and `{ summarized: 1, otherScope: 0,
  noScope: 0 }`
