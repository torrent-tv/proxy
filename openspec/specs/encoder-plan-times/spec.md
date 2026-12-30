# encoder-plan-times Specification

## Purpose

The plan of the encoders counts film in the seconds of the output's own pieces, so that the length of the pieces does not
decide whether a missing piece counts as late.

## Requirements

### Requirement: The plan takes the times of the output's own pieces

Every time the plan of the encoders computes SHALL be taken from where the output's own pieces begin and end, as the
output's timeline publishes them: when a piece is due, when an encoder reaches it, what fetching made film again costs,
where two encoders share a stretch, the speed an encoder's deadlines ask for, and the film an encoder has left to make.
No nominal length and no mean SHALL stand for them, also where the pieces are of unequal length. `planEncoders` SHALL
be told them as `startOf(index)`: the second of the film at which piece `index` begins, and for the number of pieces
the second at which the last one ends. Where the pieces are all of one length the plan's decisions SHALL be those it
made before.

#### Scenario: An encoder reaches a piece after the film between them
- **GIVEN** pieces #0..#9 of 20 s, an encoder at #0 at 1x, and #10 due in 60 s
- **WHEN** the plan is made
- **THEN** an encoder is put at #10; with pieces of 1 s and #10 due in 30 s none is

#### Scenario: A piece is due when the film before it has been watched
- **GIVEN** #0..#4 of 20 s made, #5..#10 of 1 s missing, and an encoder at #5 at 0.1x
- **WHEN** the viewer is at #0
- **THEN** no other encoder is placed, #10 being made in 60 s and due in 105 s; with the viewer at #4 one is

#### Scenario: Made film is fetched again at the price of its seconds
- **GIVEN** an encoder at #0, #1..#9 made and 40 s each, a second of film costing a second to fetch, #10 due in 100 s
- **WHEN** the plan is made
- **THEN** an encoder is put at #10; with made pieces of 0.5 s and #10 due in 20 s none is

#### Scenario: Two encoders share a stretch by its film
- **GIVEN** #0..#49 of 2 s and #50..#99 of 18 s, none made, and two encoders allowed
- **WHEN** the plan is made
- **THEN** the second begins where the film on either side differs by no more than two of the longest pieces

#### Scenario: Who has the processor is decided over the same times
- **GIVEN** outputs whose pieces are 10 s long
- **WHEN** the speed an encoder's deadlines ask for, and the film an encoder has left, are compared with what was measured
- **THEN** both are counted over those pieces

#### Scenario: An output cut into no pieces yet
- **GIVEN** an output whose timeline has no boundaries, the film's length being unknown, and a viewer on it
- **WHEN** the plan is made
- **THEN** no window is stated and no encoder is placed

### Requirement: A piece nobody makes is later than every deadline

In the plan's score a piece no encoder reaches SHALL count as made later than every deadline the windows state, and
later than any encoder of the arrangements compared can reach it, whatever the pieces' lengths and the speeds.

#### Scenario: The field's picture and soundtrack
- **GIVEN** the windows, ready pieces, costs and speed of the plan logged on 2026-12-30, a start whose input reaches one
  piece, and no encoder running
- **WHEN** the plan is made
- **THEN** an encoder is started at #425 of the picture and at #217 of the soundtrack

#### Scenario: A film opened again
- **GIVEN** a copied picture of 300 pieces of 10 s whose first 200 are made, whole on the proxy's disk or read from a copy
- **WHEN** it is opened again from its start with 125 s buffered, in the same process or in one that adopted the pieces
  of a killed one and has copied nothing
- **THEN** an encoder is started at #200 and the forecast answers `ready: true`
