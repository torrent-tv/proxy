# host-load-availability Specification

## Purpose
TBD - created by archiving change forecast-inputs-known. Update Purpose after archive.

## Requirements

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

### Requirement: One previous sample of the machine serves both paths of the reading

`HostLoad` SHALL keep one previous sample of the machine for the tick that finds encoders running and the tick that finds
none. Each tick SHALL compute the share from the previous tick's sample, whichever path either tick took, and SHALL
NOT discard the previous sample when it changes path. A sample in which a run has gone and the ended-children time does not
hold what was counted of it yet SHALL NOT become the previous sample: the one before it stays.

#### Scenario: A path switch keeps the machine known (AC-28)
- **GIVEN** a `HostLoad` with fake readers that give a valid `/proc/stat` reading and a fake clock, and ticks that find
  encoders running, running, none running, running, running
- **WHEN** each tick's `reportHostLoad` has finished
- **THEN** `hostAvailability.known` is true after every tick from the second, and `ProcessorBudget.leftKnown()` over
  it is a finite number at each of them

#### Scenario: An ended run that is not booked yet
- **GIVEN** 4 cores and readings of 6.3, 5.1 and 4.4 s, the system busy for 0.99, 0.99 and 0.90 of them, a run at 19.12 s of CPU in the
  first, gone in the second with the ended-children time still 104 s, and that time at 125.82 s in the third, beside a new run at 0.05 s
- **WHEN** the third tick has finished
- **THEN** its line says `over=9.5s` and `ffmpeg=7%`, no reading is refused and `forEncoders` is 0.124

### Requirement: The first tick determines nothing

The first tick, which has no previous sample, SHALL leave `hostAvailability` as it is, on either path.

#### Scenario: The first tick on either path determines nothing (AC-28)
- **GIVEN** a new `HostLoad`
- **WHEN** its first tick runs, with encoders running in one case and none in the other
- **THEN** `hostAvailability` is unset after it and `leftKnown()` over it is null

### Requirement: An interval that crosses a switch counts the runs it saw

The encoders' CPU over an interval whose two ticks took different paths SHALL be counted as `encoderCpuBetween` counts it
for two ticks of one path: runs in both samples by their counters, runs started after the first sample by their whole
counter, runs ended between them by the ended-children time. A run told to stop, or suspended, SHALL be read like a live one until
its process ends, also one first seen in a reading that did not become the previous sample, and the ended-children time SHALL be read before the runs' counters,
which SHALL be asked for together with `/proc/stat`. An interval whose count is not complete
(`encoderCpuBetween` answers `complete: false`) SHALL leave `hostAvailability` as it is, on either path. A tick that keeps the availability so writes, where it writes a machine line, the
line with `(a run was not read; availability kept)`, on either path.

#### Scenario: A run that is gone and not booked yet leaves the availability as it is (AC-28)
- **GIVEN** a tick that found a run with pid 11 alive and set `hostAvailability`, and the next tick that finds none
  running and no process 11 while the process's ended-children time has not advanced by that run's counter
- **WHEN** the second tick has finished
- **THEN** `hostAvailability` is the one the first tick set
- **AND** while the source is watched, the second tick's machine line says `(a run was not read; availability kept)`

#### Scenario: A run that ended between a running tick and an idle tick is counted (AC-28)
- **GIVEN** a tick that found a run with pid 11 alive, and the next tick that found none, with the process's
  ended-children time advanced by that run's counter
- **WHEN** the share of the second tick is computed
- **THEN** the encoders' share equals the run's counter over the interval, as for two ticks on the running path

#### Scenario: A stopping run whose process does not exit
- **GIVEN** 4 cores, ticks 5 s apart with the system busy for 0.9 of them, and a run told to stop whose counter goes on by 1 s a tick
- **WHEN** three ticks have run
- **THEN** each says `ffmpeg=5%`, none says that a run was not read, and `forEncoders` is 0.15

### Requirement: A refused share of the encoders leaves the last availability

A `process` share that `shareOfMachine` rejects, beside a system share it does not, SHALL NOT count as 0. It SHALL leave a known
`hostAvailability` as it is; with none, or an unknown one, the availability SHALL be unknown. The warning SHALL end with `the last
availability stands` in the first case, where the machine line SHALL say `ffmpeg=n/a (refused; availability kept)`. The warning of any other
refused share SHALL say that the availability is unknown only where it is.

#### Scenario: A refused share after a known one
- **GIVEN** 4 cores, ticks 5 s apart with the system busy for 0.9 of them, and a run's counter at 1, 5 and 30 s
- **WHEN** the third tick has finished
- **THEN** `forEncoders` is 0.30, as after the second, and the warning ends `(process=125%); the last availability stands`

#### Scenario: A refused share with none before
- **GIVEN** those ticks and a run's counter at 1 and 26 s
- **WHEN** the second tick has finished
- **THEN** `leftKnown()` is null and `host-load: availability unknown (process=125%)` is written

### Requirement: A change of the availability's known state is logged once

`HostLoad` SHALL write one info line at each entry into the state `known: false` and at each entry into `known: true`, and
none while the state continues. The line for the unknown state SHALL be `host-load: availability unknown (<why>)`,
where `<why>` is the readings `shareOfMachine` rejected (`system=107%`); with none rejected, `no reading of /proc/stat`
when either sample has no `/proc/stat` reading; with both read, `the readings' clock did not advance` when the wall time
between their `takenAt` is not positive, and `/proc/stat counters did not advance` when the machine seconds the two
readings state are not positive. The machine seconds of two readings have one owner, `shareOfMachine`, which `HostLoad`
receives from its host: with both readings present, a null answer means one of the two cases above, and `HostLoad` tells
them apart by the readings' `takenAt` alone, keeping no copy of the machine-seconds formula and importing nothing from
`encode/host-load.js` (the encode layer's import boundary in `biome.json` is unchanged).

#### Scenario: A host without `/proc` says why once (AC-29)
- **GIVEN** a `HostLoad` whose system reader answers `null`, and three ticks
- **WHEN** they have run
- **THEN** exactly one line `host-load: availability unknown (no reading of /proc/stat)` is written

#### Scenario: Counters that did not advance are named as such (AC-29)
- **GIVEN** a `HostLoad` whose system reader answers the same `/proc/stat` counters at every tick, and three ticks
- **WHEN** they have run
- **THEN** exactly one line `host-load: availability unknown (/proc/stat counters did not advance)` is written

#### Scenario: Readings whose clock did not advance are named as such (AC-29)
- **GIVEN** a `HostLoad` whose fake clock gives two samples the same `takenAt`, both with `/proc/stat` readings
- **WHEN** the second tick has run
- **THEN** exactly one line `host-load: availability unknown (the readings' clock did not advance)` is written

#### Scenario: A steady known state writes one line (AC-29)
- **GIVEN** the ticks of the scenario "A path switch keeps the machine known"
- **WHEN** they have run
- **THEN** exactly one availability line is written, `host-load: availability known`, at the second tick

### Requirement: The line that ends an unknown state says how long it lasted

The line for the known state after an unknown one SHALL be `host-load: availability known again after <s>s`, `<s>` being
the seconds from the unknown line to the reading that ends it, with one decimal. The first determination, when it is
known, SHALL write `host-load: availability known`; when it is unknown, the unknown line.

#### Scenario: One rejected reading is one pair of lines (AC-29)
- **GIVEN** a `HostLoad` with fake readers and clock, three ticks with a valid reading, one whose `busy` counter
  goes back (a share below 0 beyond the allowance), and two more valid ones, 5 s apart
- **WHEN** the six ticks have run
- **THEN** exactly one line `host-load: availability unknown (system=...%)` and, 5 s later, one line
  `host-load: availability known again after 5.0s` are written, and no availability line other than the first
  determination's `host-load: availability known`
