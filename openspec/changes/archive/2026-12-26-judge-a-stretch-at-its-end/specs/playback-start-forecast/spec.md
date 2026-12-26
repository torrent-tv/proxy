## ADDED Requirements

### Requirement: A piece still to make is due when playback reaches it

In the rest of the film the first and the last piece of an unbroken stretch still to make SHALL each hold the start until it is made,
less the film from the position to its start, if the page lacks it, it is not the film's last, and it begins before the
position plus the forward limit or no limit is stated. The position is not before the first picture. Delays to the film's end SHALL stay.

#### Scenario: A stretch ends before the film does
- **GIVEN** a film of 600 s in pieces of 4 s, position 0, a near window of 120 s, the page holding 0 to 60 s, 0.4 s of link for a
  piece, a limit of 120.042 s, and all made but pieces 15 to 30
- **WHEN** the encoder makes them at half the film's speed, and at 0.3 of it
- **THEN** `delaySeconds` is 8 and 93.333, and `holdingBy` names piece 30 with the kind `production` and the stage `tail`

#### Scenario: The first picture is shown after the film's zero
- **GIVEN** that film and page, a limit of 120 s, a first piece whose media starts at 0.042 s, and piece 30 alone to make, in 200 s
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 80.042

#### Scenario: The page holds the piece
- **GIVEN** that film and page, a limit of 120.042 s, a soundtrack held to 124 s, and the soundtrack's piece 30 alone to make, in 200 s
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 0
- **AND** with the soundtrack held to 60 s it is 80 and `holdingBy.track` is the soundtrack
