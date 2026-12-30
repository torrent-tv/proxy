# encoder-plan-times Specification

## ADDED Requirements

### Requirement: A start counts the output's own pieces

The reserve a start keeps, and the time an output takes to its first piece, SHALL be counted over the output's own
pieces, as its timeline publishes them, and not over the length a cut is asked for. The reserve SHALL hold the whole
piece the viewer is in and the longest wait the source's supply has shown. Where the pieces are as long as the cut
asked for, both SHALL be what they were. Where no length of a piece is known, no reserve SHALL be stated.

#### Scenario: Pieces of 10 s
- **GIVEN** an output whose pieces are 10 s long, and a source whose longest wait is 3 s
- **WHEN** its viewer is told the reserve
- **THEN** it is 13 s

#### Scenario: A buffer that runs dry
- **GIVEN** pieces of 10 s made at 2x, a start that costs nothing, a link too thin for the stream, and a report a second
- **WHEN** the viewer's buffer ends in 5 s, and when it ends in 7 s
- **THEN** a smaller picture is asked for at 5 s and not at 7 s

#### Scenario: Pieces of 4 s
- **GIVEN** an output whose pieces are 4 s long
- **WHEN** its viewer is told the reserve
- **THEN** it is 4 s, and 7 s where the longest wait is 3 s
