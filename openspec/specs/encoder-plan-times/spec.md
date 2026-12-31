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

### Requirement: An output whose speed is not known gets one encoder where a viewer waits

Where neither the output nor a run on it has a known speed, the plan SHALL keep exactly one encoder on the output while
a piece that a viewer waits for is not made: the piece whose stated time comes first. A running encoder whose road
holds that piece SHALL be kept and none started beside it. Where no running encoder's road holds it, one SHALL be put
at it and no other SHALL go on. No encoder SHALL be placed where no time is stated for a piece that is not made, or
where the machine holds no encoder more. A start the pause rule would pause at once SHALL be held. No number SHALL
stand for the unknown speed. From the moment a run has a speed of its own, or one is stated, the plan SHALL decide by
that speed.

#### Scenario: Nothing makes the piece a viewer waits for
- **GIVEN** an output with no known speed, #0..#41 and #60..#70 made, no encoder running and three allowed
- **WHEN** the plan is made for a viewer at the film's start
- **THEN** one encoder is started, for #42..#59

#### Scenario: An encoder is already making it
- **GIVEN** an encoder on #10..#13 that has measured no speed, and #10 waited for
- **WHEN** the plan is made
- **THEN** it is kept, and none is started beside it

#### Scenario: The viewer moves
- **GIVEN** an encoder on #0..#3 that has measured no speed
- **WHEN** the viewer moves to #50
- **THEN** one encoder stands at #50 and none at #0

#### Scenario: Nobody waits
- **GIVEN** an output with no known speed and no time stated for any piece that is not made
- **WHEN** the plan is made
- **THEN** no encoder is placed

#### Scenario: The run has measured its speed
- **GIVEN** an encoder at #1, pieces of 10 s, and #20 due in 60 s
- **WHEN** the plan is made with the run at 1x, and with the run at 100x
- **THEN** at 1x one encoder stands at #20; at 100x the encoder at #1 goes on

### Requirement: A film starts on a host that measured no speed

The encoder placed without a known speed SHALL lead to a measured one, whether the film is whole on the proxy's disk
or read from a copy, so that the start forecast of a viewer who waits is answered.

#### Scenario: A film opened first
- **GIVEN** a host whose copy speed is null and that has measured no encoding, and a film of 300 pieces of 10 s with a
  copied or a re-encoded picture, whole on disk or read from a copy
- **WHEN** a viewer opens it and its encoders have made what the page buffers, 125 s
- **THEN** the forecast answers `ready: true`

#### Scenario: A film opened again after a restart
- **GIVEN** a copied picture whose first 200 pieces an earlier process made, and a new process that could not measure
  its copy speed
- **WHEN** a viewer opens it from its start with 125 s buffered
- **THEN** one encoder is started at #200, and the forecast answers `ready: true` once its pieces are made

#### Scenario: A soundtrack
- **GIVEN** a host whose copy speed is null, and a copied or a re-encoded soundtrack
- **WHEN** a viewer waits for it
- **THEN** one encoder is started at its first missing piece and its pieces are made

### Requirement: A film whole on disk is answered from its first run

The first run of a film whole on the proxy's disk goes to the film's end. Once that run has closed two pieces, the start
forecast of a viewer who waits SHALL be answered from what the run itself measured, also where the host could not
measure the start of an encoder and where another encoder is at work beside it; it SHALL NOT wait for the run to end.
Beside another encoder the forecast SHALL NOT promise the film sooner than a run beside another encoder makes it.

#### Scenario: The start of an encoder was not measured
- **GIVEN** a host that measured neither a speed nor the start of an encoder, and a film of 300 pieces of 10 s with a
  copied or a re-encoded picture, whole on disk
- **WHEN** its first run has closed two pieces, at 1 s a piece and at 14 s a piece
- **THEN** at 1 s the forecast answers `ready: true`; at 14 s it states a wait of at least what the rest of the film needs

#### Scenario: Another encoder at work beside it
- **GIVEN** the same film, and beside its encoder that of its own soundtrack or of another viewer's film, with each of
  two encoders 1.5 times slower than one alone
- **WHEN** the run has closed two pieces, at 9 s a piece for an encoder alone
- **THEN** the forecast answers `ready: false` with a wait counted at no less than 13.5 s a piece

### Requirement: A film whole on disk is read without a second copy

An encoder SHALL read a file that is whole on the proxy's disk without FFmpeg's `cache:`, and the disk budget SHALL count
no cache for it. What an encoder reads from a copy SHALL still go through `cache:` where that works on the host, and be
counted by the bytes the encoder was given. The shares of a disk SHALL NOT add up to more than its free space and what
the proxy holds on it.

#### Scenario: The film is on disk
- **GIVEN** a film whole on disk on a host where FFmpeg's cache works
- **WHEN** an encoder reads it
- **THEN** its input's address has no `cache:` and 0 bytes are counted for a cache

#### Scenario: The sound is copied from another file
- **GIVEN** a picture whole on disk and its sound in another file that is not
- **WHEN** one encoder reads both
- **THEN** only the sound is read through `cache:`, and only its bytes are counted

#### Scenario: The disk is divided
- **GIVEN** a film of 20 GB on disk that an encoder reads, 30 GB free and 10 GB of segments
- **WHEN** the budget is divided
- **THEN** the shares add up to 60 GB at most

### Requirement: A film fed packet by packet is answered from its first run

A run whose input the proxy writes to it packet by packet SHALL give the output its open as a run that reads an original
file does. Once the first run of such a film has closed two pieces and is at work, the start forecast of a viewer who
waits SHALL be answered, also where the host could measure neither a speed nor the start of an encoder and where another
encoder is at work beside it.

#### Scenario: A film fed packet by packet
- **GIVEN** a host that measured neither a speed nor the start of an encoder, and a film of 300 pieces of 10 s with a
  copied or a re-encoded picture, fed to its encoder packet by packet
- **WHEN** its first run has closed two pieces, alone, beside its soundtrack's encoder or beside another film's
- **THEN** at 1 s a piece the forecast answers `ready: true`; slower than playback it states a wait of at least what the
  rest of the film needs, less one piece

### Requirement: An open that is not measured is never taken as 0 s

For a picture the start forecast SHALL take as the open, in this order: the output's measured open; the startup wait less
the piece's encoding where that is above 0; else the whole time a run of the output took to its first piece; else the
whole startup wait. It SHALL NOT take 0 s because the piece takes longer than the startup wait.

#### Scenario: One piece held
- **GIVEN** a startup wait of 2.5 s, no measured open, and one piece of 10 s held of a film whose next pieces a new run
  makes
- **WHEN** the forecast is asked at 1.1x, at 1.3x and at 1.5x
- **THEN** it states a wait of 2 s, of 1 s and none, in whole seconds, and with two pieces held it states none at 1.1x
