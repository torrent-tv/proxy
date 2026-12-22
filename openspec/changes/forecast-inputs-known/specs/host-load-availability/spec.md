# host-load-availability — delta spec (proxy)

## ADDED Requirements

### Requirement: A share of the machine is a fraction of the interval its own counters state

`shareOfMachine` SHALL divide the system, iowait and process shares of two readings by the machine seconds the two `system`
readings themselves state, `Δbusy + Δidle + Δiowait`, and not by the wall time between the readings' `takenAt` times
multiplied by the cores. A machine-seconds value that is not positive SHALL give `null`.

#### Scenario: A reading whose `takenAt` lags its `/proc/stat` read is not rejected (AC-27)
- **GIVEN** 4 cores, two readings whose `takenAt` differ by 4.5 s, `system` counters that advance by `busy` 19.2 s,
  `idle` 0.1 s and `iowait` 0.1 s (together 19.4 s, which is 4.85 s of each core), and a process that advanced by 2.0 s
- **WHEN** `shareOfMachine` is asked
- **THEN** `systemShare` is 19.2 / 19.4, `processShare` is 2.0 / 19.4, `rejected` is empty and `elapsedSec` is 4.5
- **AND** the divisor `elapsedSec × cores` would have given a system share of 1.067 and rejected it as `system=107%`

#### Scenario: The same counters over the true interval give the same share (AC-27)
- **GIVEN** the counters of the previous scenario and `takenAt` values 4.85 s apart
- **WHEN** `shareOfMachine` is asked
- **THEN** the shares are equal to those of the previous scenario

#### Scenario: A quarter of the machine (AC-27)
- **GIVEN** 4 cores, `takenAt` values 4.5 s apart and `system` counters that advance by `busy` 4.85 s and `idle` 14.55 s
- **WHEN** `shareOfMachine` is asked
- **THEN** `systemShare` is 0.25 and `rejected` is empty

### Requirement: What does not move with the divisor

`elapsedSec` SHALL stay the wall time between the readings, and the tick allowance and the rejection of a share outside
0 to 1 beyond it SHALL be unchanged. Where either reading has no `system`, the process share SHALL keep
`elapsedSec × cores` as its divisor and the system and iowait shares SHALL be null.

#### Scenario: Without system counters the process share keeps its divisor (AC-27)
- **GIVEN** 4 cores, two readings 1 s apart with `system: null`, and a process that advanced by 1 s
- **WHEN** `shareOfMachine` is asked
- **THEN** `processShare` is 0.25 and `systemShare` and `iowaitShare` are null

#### Scenario: A counter that goes back is still refused (AC-27)
- **GIVEN** `system` counters whose `busy` falls between the readings
- **WHEN** `shareOfMachine` is asked
- **THEN** `systemShare` is null and `rejected` names `system`
