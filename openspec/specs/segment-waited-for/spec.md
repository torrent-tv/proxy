# segment-waited-for Specification

## Purpose
A player's request for the segment just before the one that holds its viewer's place is served: while it is held, that segment is made
first for that output. No other request ranks a segment, and the viewer's place keeps its one writer.

## Requirements

### Requirement: The segment a player waits for just before its viewer's place is made first

While a player's request for the segment just before the one that holds its viewer's place is held, that segment SHALL be ranked for that
output, and its bytes for the files the output reads, as the place itself is, with the segments after it in their order. The viewer's
place SHALL not be changed by it.

#### Scenario: A place just after a boundary (AC10)
- **GIVEN** segments of which #104 starts at 779.947 s, and a viewer who seeks to 780 s, with neither #103 nor #104 made
- **WHEN** the player asks for #103
- **THEN** #103 has the highest rank, #104 and the ones after it rank no higher and in their order, and the encoders are planned again at once

#### Scenario: The request comes before the seek (AC10)
- **GIVEN** a player that asks for #103 before its seek to 780 s reaches the proxy
- **WHEN** the seek arrives
- **THEN** the request is still held, and #103 has the highest rank

#### Scenario: The wait ends (AC10)
- **GIVEN** a viewer counted from the segment waited for
- **WHEN** the request is served or cancelled, or the viewer seeks to another place
- **THEN** the film is ranked by the viewer's place again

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

### Requirement: A place at the end of the film is in its last segment

A viewer whose place is at or after the end of an output SHALL be counted on it from the start of its last segment,
unless the segment before that one is waited for.

#### Scenario: A seek to the very end (AC10)
- **GIVEN** a film of exactly 1420 s, with its last segment not made
- **WHEN** the viewer seeks to 1420 s
- **THEN** the last segment has the highest rank, for the output and for the files it reads

#### Scenario: A sound shorter than the picture (AC10)
- **GIVEN** a sound output that ends before the picture, and a place after its end
- **THEN** the viewer is counted on the sound from the start of its last segment, and on the picture from the place
