# playback-start-forecast — delta spec (proxy), the delay is the largest constraint however many there are

## ADDED Requirements

### Requirement: The delay is the largest of the constraints, for any number of them

The forecast's `delaySeconds` SHALL be the largest of 0 and every constraint value it computes, however many there
are. The count SHALL NOT limit it. A constraint value that is not a number SHALL give the value it gives today.

#### Scenario: The field film with small pieces (AC-14)
- **GIVEN** the film of the field check (`fileLength` 812 021 394, 792 segments), a piece length of 1000 bytes, a
  fully mapped tail, and a source that arrives faster than the film plays
- **WHEN** the forecast predicts the start at position 0
- **THEN** it answers with a finite `delaySeconds` equal to the largest constraint, and logs its usual
  `playback readiness` line

#### Scenario: The same maximum as before below the limit (AC-14)
- **GIVEN** any existing forecast scene with a few constraints
- **WHEN** the forecast predicts the start
- **THEN** `delaySeconds`, `reason` and `holding` are those the existing tests state (no existing expectation changes)
