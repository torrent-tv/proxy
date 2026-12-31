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
a piece that a viewer waits for is not made: the piece that is served first, by the map's rank, then whether an encoder
stands on it in its turn, then the stated time, then the place in the film. A running encoder whose road holds that
piece SHALL be kept and none started beside it. Where no running encoder's road holds it, one SHALL be put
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

### Requirement: Viewers at different places of one output are served in turn

Where viewers wait at more places of an output than encoders are allowed, every piece a viewer comes to SHALL be made,
and while a viewer stands on a piece that is not made an encoder SHALL work on the output. Of pieces of equal rank and
equal time the one earlier in the film SHALL be made first. The other viewer's wait SHALL be bounded: an encoder ends
the road it was started for, or, where its road is the film's rest, makes the pieces as urgent for the viewer it
serves, and is then put where the other one waits. What one viewer with one encoder gets SHALL NOT change.

#### Scenario: Two viewers wait alike
- **GIVEN** 61 pieces of 10 s, #0..#24 and #29 made, one encoder allowed, and viewers waiting for #25 and #30 with equal
  rank and time
- **WHEN** the plan is made with no encoder running
- **THEN** one is started at #25; once its pieces are made, one is started at #30

#### Scenario: Two viewers watch to the end
- **GIVEN** a film of 600 s in pieces of 4 s or 10 s, viewers at 2 s and at 45 s, 163 s or 305 s, one encoder at 1.2x
  or faster, and an input of one piece, of four or of the film's rest
- **WHEN** both watch to the end
- **THEN** every piece is made, and neither waits longer for a piece than one turn of the other and a start take

#### Scenario: A viewer moves
- **GIVEN** two viewers and one encoder
- **WHEN** one of them moves
- **THEN** they are served where they land, and the other one goes on being served

### Requirement: A started encoder makes its first piece

The plan SHALL NOT stop or move an encoder before it has made the first piece it was started for, unless a viewer has
moved or a more urgent piece has come to be waited for that nobody makes. One whose input goes on is started again at
its own piece to get an end where another is to begin on its road. While a viewer waits for the piece it was started for,
nobody else goes to it and it is not made, that SHALL be done only where another viewer waits at the place the new
encoder begins at.

#### Scenario: The plan is made again at once
- **GIVEN** an encoder started for one of two viewers who wait alike, that has made nothing yet
- **WHEN** the plan is made again with nothing else changed
- **THEN** the encoder is kept

#### Scenario: One viewer and two encoders
- **GIVEN** one viewer, two encoders allowed, and an input of one piece or of four
- **WHEN** the film is played to its end
- **THEN** no encoder is stopped before its first piece

#### Scenario: An encoder without an end on the piece a viewer waits for
- **GIVEN** pieces of 10 s, one viewer who waits for #10, three encoders allowed, an encoder started for #10 6 s to 12 s
  ago whose road has no end, and another at #31
- **WHEN** the plan is made
- **THEN** the encoder goes on with #10, and is not started again with an end at #10 for a third to begin at #11

#### Scenario: An encoder past the end another was ordered to work to
- **GIVEN** pieces of 4 s, two encoders allowed, a viewer who plays #9 and one who has paused at #40, #0..#13 and
  #40..#43 made, an encoder at #14 ordered to work to #39, whose input goes on past it, and another started at #44 2 s
  ago that has made nothing
- **WHEN** the plan is made again
- **THEN** the encoder at #44 is not taken for one whose pieces the other makes, and both are kept

### Requirement: An encoder that goes to the film's end is stopped where nobody misses it

An encoder whose road has no end SHALL NOT be taken for one that ends before the others have opened their inputs. Where the
film is no worse off without it, the plan SHALL stop it, unless it is being moved or still owes the first piece it was
started for.

#### Scenario: The viewer went back
- **GIVEN** pieces of 10 s, a viewer who went back to #13, whose encoder is 5 s old, and the encoder they left at
  #20 or #30, which goes to the film's end and slows the first
- **WHEN** the plan is made with two encoders allowed
- **THEN** the one they left is stopped and the one at #13 is kept

### Requirement: Leave to run another encoder does not lengthen one viewer's wait

With one viewer, a second encoder allowed SHALL NOT make the viewer wait longer in all than one encoder does. Where one
started when the running one ends its input is in time, none SHALL be started sooner for the piece after that input; where
it would be late, one SHALL be. With a third allowed the wait MAY be longer by the making of one piece at most: how much
of the piece in the making is made is not known to the plan.

#### Scenario: The piece after the input
- **GIVEN** pieces of 4 s, one viewer at 4 s, #0 and #1 made, an encoder on #2, the last piece of its input, at 1.6x or
  faster, two encoders allowed, and a start that takes 5 s at the most
- **WHEN** the plan is made
- **THEN** the encoder is kept and none is started for #3

#### Scenario: One viewer watches to the end
- **GIVEN** a film of 400 s, one viewer, and an input of one piece to four or of the film's rest
- **WHEN** it is played with one encoder allowed and with two
- **THEN** the viewer waits no longer in all with two

### Requirement: The encoder a viewer waits for outlives a lower limit

Where fewer encoders are allowed than run, the plan SHALL keep the one that makes the piece a viewer waits for soonest.

#### Scenario: Two encoders and a limit of one
- **GIVEN** four pieces of 10 s, none made, a viewer at 34 s, and encoders that have made nothing at #2 and at #3
- **WHEN** one encoder is allowed
- **THEN** the one at #3 is kept and the other is stopped

### Requirement: Of encoders that cover each other one stays

Where several running encoders would each make the same pieces that are waited for, the plan SHALL keep one of them.

#### Scenario: Two encoders on made film
- **GIVEN** #0..#2 made, encoders at #0 and #1 going to the film's end, and #3 waited for
- **WHEN** the plan is made
- **THEN** one of them goes on to #3 and the other is stopped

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
