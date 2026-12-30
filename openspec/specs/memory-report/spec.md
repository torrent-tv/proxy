# memory-report Specification

## Purpose
The proxy's log shows how its memory moves, at a cost that does not reach the viewer.

## Requirements

### Requirement: The mappings are walked for a new height only

The process's memory line SHALL break its anonymous memory down by mapping when that memory is, by the step that earns
a line, above the most that was broken down before, and otherwise once in the quiet interval.

#### Scenario: Memory swings below a height already seen
- **GIVEN** a breakdown at 600 MiB of anonymous memory
- **WHEN** it falls to 500 MiB and rises to 600 MiB again within the quiet interval
- **THEN** the lines are written and the mappings are not read

#### Scenario: A new height
- **GIVEN** a breakdown at 600 MiB
- **WHEN** it rises to 625 MiB
- **THEN** the next line has the mappings

#### Scenario: A quiet interval
- **WHEN** the quiet interval has passed since the last breakdown
- **THEN** the next line has the mappings

### Requirement: Readings do not overlap

A reading of the memory report SHALL not begin while the one before it is not finished.

#### Scenario: A slow reading
- **WHEN** a reading waits longer than the report's interval
- **THEN** no second one begins, and the next interval after it ends begins one
