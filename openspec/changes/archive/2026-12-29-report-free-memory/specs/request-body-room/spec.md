# request-body-room — delta spec

## ADDED Requirements

### Requirement: The proxy states the largest torrent it takes now

`metrics` of `proxy-state` SHALL hold `takesBodyBytes`, the longest request body, and `takesValues`, the
most values of a torrent's text, that the proxy would take at the moment the state is described, each asked for alone:
the values without the need of the text's own length, of names and of keys that are numbers. Both
SHALL be read from the measured points, the free memory, the heap and the promises that decide whether a body or the
values of a torrent are taken, and neither SHALL be below what a body of 262144 bytes, which is always taken, has room for. Stating them SHALL promise nothing and write no
`[body]` line.

#### Scenario: The stated numbers are the edge of the decision
- **WHEN** the proxy states its numbers and then, with the same free memory and promises, is asked to take a body of
  `takesBodyBytes`, one a byte longer, a torrent of `takesValues` values whose
  length, names and keys add nothing to its need, and one of a value more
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
