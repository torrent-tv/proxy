## MODIFIED Requirements

### Requirement: The proxy states the largest torrent it takes now

`metrics` of the fact `state` (`server-stores`) SHALL hold `takesBodyBytes`, the longest request body, and `takesValues`, the
most values of a torrent's text, that the proxy would take at the moment the state is described, each asked for alone. Both SHALL be read from what decides whether a body or the values of a torrent are
taken: the measured points, the free memory, the heap and the promises. Stating them SHALL promise nothing and write no `[body]` line.

#### Scenario: What the values are counted without
- **WHEN** `takesValues` is stated
- **THEN** it leaves out the need of the text's own length and of names

#### Scenario: The smallest numbers
- **WHEN** no memory is free
- **THEN** neither number is below what a body of 262144 bytes, which is always taken, has room for

#### Scenario: The stated numbers are the edge of the decision
- **WHEN** the proxy states its numbers and then, with the same free memory and promises, is asked to take a body of
  `takesBodyBytes`, one a byte longer, a torrent of `takesValues` values whose
  length and names add nothing to its need, and one of a value more
- **THEN** the first and the third are taken, the second and the fourth are refused

#### Scenario: A body in progress
- **WHEN** a body in progress was promised memory
- **THEN** both numbers are those of a proxy whose free memory is less by what was promised

#### Scenario: No memory is free
- **WHEN** the free memory reads 0
- **THEN** `takesBodyBytes` is 262144, the body that is always taken, and `takesValues` is 8144, the values that
  have the need of that body; a torrent of as many values is refused when its own length adds to the need

#### Scenario: Free memory changes with no other event
- **WHEN** only the free memory of the machine changes
- **THEN** the state sent at the next reading of the load, at most 5 s later, holds the new numbers
