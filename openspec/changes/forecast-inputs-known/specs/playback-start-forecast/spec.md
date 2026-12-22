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
