# segment-waited-for Specification delta

## MODIFIED Requirements

### Requirement: No other request ranks a segment

A held request for a segment further back than the one before the viewer's place, or for one at the place or after it, or made
before the adopted seek, SHALL rank nothing.

#### Scenario: A request far behind the place (AC10)
- **GIVEN** a viewer in segment #354
- **WHEN** the player asks for #0, or for #352
- **THEN** the ranks are those of the viewer's place

#### Scenario: Requests ahead of the place (AC10)
- **GIVEN** a viewer whose player holds requests for several segments after the place
- **THEN** the ranks are those of the viewer's place

#### Scenario: Another viewer and another output (AC10)
- **GIVEN** two viewers of one output at the same place, and the sound as an output of its own
- **WHEN** the player of one waits for the picture's segment before the place
- **THEN** the other viewer, and both on the sound's output, are counted from their place

#### Scenario: The log names the wait (AC10)
- **WHEN** a viewer is counted from the segment waited for
- **THEN** one line of the log names the viewer, the output, the segment waited for, the segment of the place and the place
