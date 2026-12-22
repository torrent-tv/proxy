# playback-start-forecast — delta spec (proxy), the inputs of the forecast that the proxy measures or states

## ADDED Requirements

### Requirement: The memory room the forecast schedules on is what the budget would grant

`MachineBudget.grantableFor(name)` SHALL answer, for the claimant `name`, the larger of the claimant's current allowed
bytes and the policy allowance of its resource's last measured division less the other claimants' wanted bytes in that
division, or null before a measured division or for a name that is not a claimant.

#### Scenario: Between inputs the claimant is granted what the others leave (AC-30)
- **GIVEN** a `MachineBudget` whose memory allowance is 1 GiB with measured free memory, the claimant
  `admitted encode inputs` holding 0 bytes and wanting 0, and the claimant `pieces in memory` wanting 3 MiB
- **WHEN** the budget has divided and `grantableFor("admitted encode inputs")` is asked
- **THEN** it answers 1 GiB less 3 MiB, while the claimant's current allowed bytes (`allowedFor`) are 0

#### Scenario: What it answers is what an ask is given (AC-30)
- **GIVEN** the budget of the previous scenario
- **WHEN** the claimant then wants exactly the answer of `grantableFor`, and the budget divides again
- **THEN** the claimant is allowed that many bytes

#### Scenario: A larger ask is given at least that much (AC-30)
- **GIVEN** the budget of the first scenario
- **WHEN** the claimant wants twice the allowance, and the budget divides again
- **THEN** the claimant is allowed at least the answer of `grantableFor`

#### Scenario: The others want more than the allowance (AC-30)
- **GIVEN** a division in which the other claimants' wants exceed the allowance, so that the allowance less their wants
  is negative, and the claimant, wanting 5 MiB, was allowed some bytes by the proportional division
- **WHEN** `grantableFor` is asked
- **THEN** it answers exactly the bytes the claimant was allowed (`allowedFor`), never less

#### Scenario: No measured division, an unknown name (AC-30)
- **GIVEN** a budget that has not divided, or a division whose free memory could not be read
- **WHEN** `grantableFor` is asked for a registered claimant
- **THEN** it answers null
- **AND WHEN** it is asked for a name no claimant has, it answers null

### Requirement: The memory ledger states the grantable room

`EncodeInputs.memoryOf()` SHALL state as the ledger's `allowedBytes` the value of its `grantable` source when that is
finite, and otherwise the bytes it was last allowed. The real admissions of `EncodeInputs` SHALL keep reading the bytes
it was last allowed. The proxy SHALL compose the source of the memory of encoder inputs from
`grantableFor("admitted encode inputs")`.

#### Scenario: The ledger states the grantable room (AC-31)
- **GIVEN** an `EncodeInputs` last allowed 0 bytes, with `grantable` answering 1 GiB less 3 MiB
- **WHEN** `memoryOf()` is asked
- **THEN** `ledger.allowedBytes` is 1 GiB less 3 MiB
- **AND GIVEN** `grantable` answering null or not given, `ledger.allowedBytes` is 0, the bytes last allowed

#### Scenario: A real admission still reads what was allowed (AC-31)
- **GIVEN** an `EncodeInputs` last allowed 0 bytes whose `reviseBudget` does not call `allow`, with `grantable`
  answering 1 GiB less 3 MiB
- **WHEN** `acquire` is asked for a stretch of non-zero bytes
- **THEN** it is not admitted, with the result it has when `grantable` is absent

#### Scenario: The field's packet run is not waiting on a release (AC-31)
- **GIVEN** a forecast whose run is fed packet by packet and claims 2623878 bytes of memory, an `EncodeInputs` holding
  nothing and last allowed 0 bytes, and `grantable` answering 1 GiB less 3 MiB
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is finite and the reason is not `encoder-memory-release-unknown`
- **AND GIVEN** `grantable` answering null, the answer is `encoder-memory-release-unknown` as before

#### Scenario: A claim larger than the grantable room is still named (AC-31)
- **GIVEN** the forecast of the previous scenario with a claim larger than the grantable room and nothing held that a
  release could free
- **WHEN** the forecast runs
- **THEN** the answer is `encoder-memory-release-unknown`

### Requirement: A stream the page stopped for a seek is released at the proxy's seek answer

A `STOPPED` stream of the page's request demand report that carries `stoppedFor: "seek-restatement"` SHALL be released,
in the forecast, at the time the proxy answered the `/seek` of the viewer's current generation:
`{ kind: "released", at: -(seekAnsweredAgeMs / 1000) }`, `seekAnsweredAgeMs` being how long ago the proxy answered.
The track's entry in the `demand` of the `playback readiness` line SHALL carry `stoppedFor`.

#### Scenario: A seek-stopped stream is released at the answer (AC-32)
- **GIVEN** a request demand report whose video stream is `STOPPED` with `stoppedFor: "seek-restatement"`, the viewer's
  current generation, and a seek of that generation answered 0.2 s before the forecast
- **WHEN** `demandJobsOf` reads it
- **THEN** the stream's release is `{ kind: "released", at: -0.2 }`, the demand is not unavailable, and the stream's
  fact carries `stoppedFor: "seek-restatement"`

### Requirement: A stop without a stated reason stays unavailable

A `STOPPED` stream without `stoppedFor` SHALL be answered `request-release-unavailable` as before, and a stream with
`stoppedFor` and no seek answer of the current generation SHALL be answered `request-release-unavailable` with detail
`seek-answer-unknown`.

#### Scenario: A stop for another reason is still unavailable (AC-32)
- **GIVEN** the same report without `stoppedFor`
- **WHEN** `demandJobsOf` reads it
- **THEN** the demand is unavailable with reason `request-release-unavailable`, and the stream is not released

#### Scenario: A seek that was never answered at this generation (AC-32)
- **GIVEN** the same report with `stoppedFor`, and no seek answer of the current generation
- **WHEN** `demandJobsOf` reads it
- **THEN** the demand is unavailable with reason `request-release-unavailable` and detail `seek-answer-unknown`

### Requirement: `stoppedFor` is accepted only as the page states it

The proxy SHALL accept `stoppedFor` in a stream of the request demand report only with the value `seek-restatement`
and only on a stream whose state is `STOPPED`; any other report SHALL be refused as a malformed one.

#### Scenario: A malformed `stoppedFor` is refused (AC-32)
- **GIVEN** a report whose stream is `STOPPED` with `stoppedFor: "error"`, and one whose stream is `IDLE` with
  `stoppedFor: "seek-restatement"`
- **WHEN** `requestDemandSnapshot` reads each
- **THEN** each is refused as malformed (null)

#### Scenario: A report without `stoppedFor` is read as before (AC-32)
- **GIVEN** a report whose stream is `STOPPED` and has no `stoppedFor`
- **WHEN** `requestDemandSnapshot` reads it
- **THEN** the snapshot is kept, its stream without `stoppedFor`

### Requirement: The proxy keeps the time it answered each viewer's latest seek

The proxy SHALL keep, for each viewer, the time of the latest `/seek` that stated an integer generation, as
`{ generation, at }`, replace it at each such seek whose generation is not below the viewer's current one, leave it as it
is at a seek of an older generation (a seek that arrives after a later one), and read it only when its generation is the
viewer's current one.
`ViewerRequests` SHALL give the forecast `seekAnsweredAgeMs`, the age of that time at the forecast, and null when no
record of the current generation exists.

#### Scenario: The proxy records its answer by generation (AC-32)
- **GIVEN** a viewer, and `requestSeek` called with generation 4 and later with generation 5
- **WHEN** the record of the seek answer is read for generation 4 and for generation 5
- **THEN** generation 4 has no record and generation 5 has the time of its own call
- **AND GIVEN** a seek that states no integer generation, no record is made

#### Scenario: The forecast of a seeking viewer (AC-32)
- **GIVEN** `ViewerRequests` with a fake clock, a viewer whose `requestSeek` for generation 3 ran at time T, and the
  viewer's report of generation 3 with a `STOPPED` stream marked `seek-restatement`, forecast at T + 0.2 s
- **WHEN** the forecast runs
- **THEN** the answer does not have reason `request-release-unavailable`, and the `playback readiness` line's stream fact
  carries `stoppedFor`
- **AND GIVEN** the same report one seek later (generation 4 answered, the report still of generation 3), the report
  does not count, as before
