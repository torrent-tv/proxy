# encoder-plan-times Specification

## ADDED Requirements

### Requirement: An encoder that has made its last piece takes no place

An encoder that has made the last piece of its input SHALL NOT be counted among those that work on an output or on the
machine, also while its process is still there. No encoder at work SHALL be stopped or moved for a start that finds a place
without it, and that start SHALL NOT wait for the process to end. No start SHALL be held back and no encoder at work SHALL be
paused as less urgent than an encoder that has made its last piece, and that encoder SHALL NOT be paused. An encoder between two
pieces of an input that goes on SHALL be counted. The pieces an order names SHALL be those of the encoder it starts.

An encoder that makes its last piece SHALL have the plan made again, once, without waiting for its process to end. Where that
process is still there when an encoder of the same output that was started later makes its first piece, it SHALL be stopped;
while somebody watches the output it SHALL NOT be stopped before that. An encoder that has not made its last piece SHALL NOT be
stopped for this.

#### Scenario: The next piece of one viewer, and an encoder just started for the other
- **GIVEN** three encoders allowed, one that has made #208, its last piece, and whose process is still there, one at work at
  #594, one started at #596 7.9 s ago that has made nothing, and #209 wanted with an input that reaches #211
- **WHEN** the plan is made
- **THEN** one is started at #209, the order's road is #211, and the two at #594 and #596 go on

#### Scenario: The plan is made again before the process is gone
- **GIVEN** the same, with the encoder at #209 started
- **WHEN** the plan is made again
- **THEN** no fourth is started and none of the three is stopped

#### Scenario: The machine has room for two
- **GIVEN** room for two encoders on the whole machine, two at work on the output, and one that has made its last piece
- **WHEN** the plan is made, before its process is gone and after it
- **THEN** two are at work

#### Scenario: The one that has ended stands at a more urgent piece
- **GIVEN** one place, #0 to #19 made, and an encoder that has made #12, its last piece, and whose process is still there
- **WHEN** the plan is made
- **THEN** one is started at #20, and one already at work at #20 is not paused

#### Scenario: The last piece is made and nothing else happens
- **GIVEN** one place, an encoder that makes #10 to #13, and #20 wanted next
- **WHEN** it makes #13
- **THEN** one is started at #20 while its process is still there

#### Scenario: A process that does not end after the last piece
- **GIVEN** an encoder that has made #13, its last piece, whose process is still there, and one started after it at #20
- **WHEN** the one at #20 makes #20
- **THEN** the process of the first is told to end, and was not told before; one that ended by itself is told nothing
