# encoder-plan-times Specification

## ADDED Requirements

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
