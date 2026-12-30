# loop-delay Specification

## Purpose

How late the event loop of a proxy thread ran, as each reading of it states: every block of
the loop is counted in one of the windows between readings.

## Requirements

### Requirement: Every block of the event loop is in a reading

The loop delay that a thread reports SHALL be taken over windows that follow one another
without a gap. A block of the loop of at least the sampling interval SHALL be counted in the
window that is read when it ends or in the next one, whatever started the reading.

#### Scenario: The reading waited for the block
- **WHEN** a message, a timer or a file read that asks for the loop delay is served right
  after a block, before the next sample
- **THEN** the greatest delay of that reading is at least the block

#### Scenario: The block follows a reading
- **WHEN** the loop is blocked right after a reading
- **THEN** the greatest delay of the next reading is at least the block

#### Scenario: Two readers
- **WHEN** two monitors run in one thread and one of them is read
- **THEN** the samples of the other are not changed
