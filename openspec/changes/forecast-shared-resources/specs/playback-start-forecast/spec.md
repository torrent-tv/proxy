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
jobs and background cost `B`, every active job SHALL progress at
`C / (p × (Σc + B))` film seconds per second, so the machine's use never
exceeds `C`. Copy stages active at the same time on one copy resource SHALL
share its capacity equally. Stages on different resources SHALL overlap.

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

#### Scenario: Two runs of one output are alive (AC-1)
- **GIVEN** the picture alone, one piece of 2 s of work at cost 0.5, no reading
  in scope, and the running set `[video, video]`: two runs of the picture's
  output alive
- **THEN** `resources.processor.background` is `{ outputs: ["video"],
  costSecondsPerSecond: 0.5 }`, `penalties` has entries for 0 and 1 others, and
  the piece completes at 2 s (speed 1 / (0.5 + 0.5) = 1x)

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
- **GIVEN** a `packets` output whose last input converted a PCM track
  (`pcmNormalization`), and an `original-copy` output whose sources state no
  common ranges
- **THEN** `claimOf` answers `{ unavailable: "pcm-normalization" }` and
  `{ unavailable: "common-ranges" }`; the forecast of the first, its new run due,
  is `encoder-memory-charge-unavailable` with `unavailableResource`
  `{ resource: "memory", term: "pcm-normalization", trackId: "video" }`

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
unchanged in an interval whose running set equals that scope, and intrinsic
costs otherwise; it SHALL never apply a penalty, an availability share or a
capacity division to a measured rate. A soundtrack's own cost learned beside
other encoders SHALL be the reading's cost with the penalty removed, less the
others' costs, and a reading taken beside others SHALL NOT be kept as an alone
speed. The copy service's capacity SHALL be the bytes copied over each busy
period.

#### Scenario: Measured together, used together, then alone (AC-3)
- **GIVEN** picture and soundtrack readings of 1.28x, both with scope
  `{audio, video}`; costs 0.5 and 0.125; penalty 1.25 for one other job; the
  picture 2.56 s of work, the soundtrack 1.28 s
- **THEN** the soundtrack completes at 1 s; the picture completes at 1.64 s
  (1.28 s at 1.28x, then 1.28 s alone at 1 / 0.5 = 2x)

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
resource, the term and the track, when a scheduled interval needs an intrinsic
cost or a background cost that is not known, when no processor facts are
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
