# playback-start-forecast — delta spec (proxy), the marks of one forecast input have a bounded cost

## ADDED Requirements

### Requirement: The marks of one forecast input cost a bounded amount of work per node

`forecastMarks(input)` SHALL compute the marks of one forecast input with an amount of work per node of the input that is
bounded and does not depend on the number of noise rules: a notation (the node's path with `[]` for an array index) SHALL
be tested against the noise rules once per call, however many nodes have it. What is remembered between nodes SHALL
live only for that call; no cache outlives it. The marks SHALL be those of the proxy 2.108.58 for every input.

#### Scenario: The marks are those of 2.108.58 (AC-1)
- **GIVEN** every forecast input the no-torrent scenes capture and the input of a film of 3092 segments
- **WHEN** `forecastMarks` is called on each
- **THEN** its result is deep-equal to the result of the 2.108.58 `marksOf` on the same input

#### Scenario: A film of 3092 segments (AC-2)
- **GIVEN** the input of one progress answer of a waiting viewer of a film of 3092 segments with a soundtrack output
- **WHEN** `forecastMarks` and the 2.108.58 `marksOf` are each timed five times on it, in one process
- **THEN** the median time of `forecastMarks` is at most one tenth of the median time of the 2.108.58 `marksOf`

### Requirement: The readiness parts line states the cost of the marks

The `readiness parts` line of a progress request SHALL state the time `forecastMarks` took, in whole milliseconds, as
`marks <n>ms` between `start forecast <n>ms` (or `start forecast 0ms (kept)`) and `in all <n>ms`. `docs/logs.md` SHALL
describe the field.

#### Scenario: A computed run (AC-3)
- **GIVEN** a waiting viewer of a film of 3092 segments
- **WHEN** a progress request computes the forecast
- **THEN** the log holds one line `readiness parts <session> consumer=<id>: … start forecast <n>ms, marks <n>ms, in all <n>ms`

#### Scenario: A request answered from a kept result (AC-3)
- **GIVEN** a kept result that is still true
- **WHEN** a progress request is answered from it
- **THEN** its `readiness parts` line reads `start forecast 0ms (kept), marks <n>ms, in all <n>ms`
