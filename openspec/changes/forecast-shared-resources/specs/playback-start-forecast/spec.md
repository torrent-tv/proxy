# playback-start-forecast — delta spec (proxy)

Figures in the scenarios: link rate high enough that delivery adds less than
1 ms; source bytes held; no live run unless stated; opening 0 s unless stated;
processor capacity share 1; no background run; penalty 1 for every count
(`measured: false`) unless stated; memory allowance large enough unless stated.
Times are seconds from the forecast snapshot. "Picture" and "soundtrack" are
the two tracks of one viewer, output keys `video` and `audio`.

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

#### Scenario: The tail shares the processor (AC-1)
- **GIVEN** picture and soundtrack with no near-window work and 10 s of tail
  work each, costs 0.5 and 0.5
- **THEN** both tails finish at 10 s

### Requirement: Completion releases capacity and memory admits runs

When a job completes, the jobs still active SHALL be given the released
capacity from that moment. A new run SHALL be admitted only when the memory
room — the allowance less the bytes held, plus what this schedule's runs have
released, less what they hold — holds at least its first piece; its stretch
SHALL be the pieces that fit that room. A run's hold SHALL be released when its
last piece is made. A request refused for memory with a stated minimum SHALL be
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
  deferred 3 MB); penalty 1 for every count, capacity share 1; `heldBytes`
  8 MB, all of it the picture run's `heldInputs` of pieces 0 and 1, 4 MB each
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

#### Scenario: Memory only a foreign output could free (AC-2, AC-4)
- **GIVEN** allowance 10 MB, 6 MB held by output `other`, which is not a
  forecast track, and the picture's new run needing 5 MB
- **THEN** the reason is `encoder-memory-release-unknown` with
  `unavailableResource` `{ resource: "memory", term: "release", trackId: "video" }`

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

#### Scenario: Busy-period copy capacity (AC-3)
- **GIVEN** a copy of 4 MB from 0 to 2 s and a copy of 2 MB from 1 s to 2 s
- **THEN** one copy capacity sample of 3000 bytes/ms is kept

### Requirement: A missing cost, capacity, identity or release is named

The forecast SHALL be unavailable, with `unavailableResource` naming the
resource, the term and the track, when a scheduled interval needs an intrinsic
cost or a background cost that is not known, when no processor facts are
given, when two copies overlap without a copy resource identity, or when the
resource facts are absent; no such quantity SHALL become 0.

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

#### Scenario: No resource facts (AC-4)
- **GIVEN** a forecast input without `resources`
- **THEN** the reason is `resource-facts-unavailable`
