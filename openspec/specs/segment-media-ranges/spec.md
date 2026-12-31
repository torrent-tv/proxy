# segment-media-ranges Specification

## Purpose
What is kept of a stored piece's samples, how long, and when a piece is read for the
forecast.

## Requirements

### Requirement: What was read at a piece's closing is kept with it

The ranges read of a piece at its closing SHALL be kept while the piece's bytes are the same, past the
clearing up after any run.

#### Scenario: A run ends (AC 5.16)
- **WHEN** a run of an output is cleared up
- **THEN** the pieces published before are answered without reading them again

### Requirement: The progress answer reads no whole piece

A viewer's progress answer SHALL NOT read or walk a whole stored piece. A piece with nothing kept SHALL be
read outside that answer, in turns with other work, once; until then the forecast treats it as unknown.

#### Scenario: A piece of an earlier life of the process (AC 5.16)
- **WHEN** the progress answer needs a piece with nothing kept
- **THEN** the answer does not read it, and a later answer has its ranges

#### Scenario: A piece whose format reads nothing (AC 5.16)
- **WHEN** such a piece has been read once
- **THEN** it is not read again while its bytes are the same
