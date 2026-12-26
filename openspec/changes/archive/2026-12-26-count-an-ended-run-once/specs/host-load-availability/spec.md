## ADDED Requirements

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

## MODIFIED Requirements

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
