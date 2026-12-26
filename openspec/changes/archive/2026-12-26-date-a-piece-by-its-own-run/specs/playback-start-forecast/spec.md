## ADDED Requirements

### Requirement: An opening delays only what its run and the later ones make

In the rest of the film a piece still to make SHALL be taken as made after the openings of its track's new runs up to and with its own, and the
track's work in film order up to and with the piece. The opening of a later run SHALL NOT delay it. A piece of a live run SHALL be charged no
new opening. The first and the last piece of each run SHALL hold the start as the ends of a stretch do. The last piece is made when all openings and work are done.

#### Scenario: Openings the encoder can afford
- **GIVEN** a film of 3,600 s in pieces of 10 s, position 0, a near window and a page limit of 120 s, a reserve of 4 s, the page holding 0 to 120 s and
  the rest to make by a copied input, one piece a run, at ten times the film's speed, a source that is here, and 1 s of link for a piece
- **WHEN** a run opens in 4 s
- **THEN** `delaySeconds` is 0
- **AND** at 1,800 s, with nothing held or made from there on, it is 6 and `holdingBy.stage` is `window`

#### Scenario: Openings that are too slow
- **GIVEN** that film and page
- **WHEN** a run opens in 12 s
- **THEN** `delaySeconds` is 929
- **AND** with 11 s and only pieces 12 to 71 to make it is 5

#### Scenario: The first piece of a run comes last
- **GIVEN** that film and page, and runs of 6 pieces
- **WHEN** a run opens in 57 s
- **THEN** `delaySeconds` is 104, `holdingBy.atSeconds` 3650 and `holdingBy.aheadSeconds` 3550

#### Scenario: One track opens too slowly
- **GIVEN** that film and page, a soundtrack of a tenth of the bytes, and the picture's runs opening in 4 s
- **WHEN** the soundtrack's runs open in 12 s
- **THEN** `delaySeconds` is 929.1 and `holdingBy.track` is the soundtrack

#### Scenario: A live run makes the first pieces
- **GIVEN** that film and page, runs of 3 pieces that open in 4 s, and a live run of pieces 12 to 14 with 3 s of its opening left
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 0

#### Scenario: The line says what the openings cost
- **GIVEN** the film whose runs open in 12 s
- **WHEN** the line is written
- **THEN** `holdingTail` has `openings` 348, `openingSeconds` 4176, `productionStart` 12 and `finishedAt` 4524

## MODIFIED Requirements

### Requirement: The encoder waits for a late source in the rest of the film

In the rest of the film a track's pieces to make are made in film order. A piece that follows one whose mapped source is
late SHALL NOT be taken as made before that source is here plus the track's work from the late piece to the end of this
one. This SHALL apply only where the track itself has to make the late piece from that source. A copied run SHALL be taken
as opened again once the late source is here; a run fed packet by packet SHALL NOT.

#### Scenario: The source and the encoder are late together
- **GIVEN** a film of 600 s in pieces of 4 s, a limit of 60 s and the page holding 0 to 60 s, pieces 40 to 99 to make at
  half the film's speed, the source of piece 40 here in 150 s, and 1 s of link for a piece
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 235 and `holdingBy.kind` is `production`
- **AND** with piece 40 alone to make it is 0

#### Scenario: A copied run opens again for a late piece
- **GIVEN** a film of 3,600 s in pieces of 10 s, a near window and a limit of 120 s, a reserve of 4 s, the page holding 0 to 120 s, 1 s of link for a piece, and only pieces
  12 to 20 to make at ten times the film's speed, by one copied run that opens in 40 s
- **WHEN** the source of piece 16 is here in 300 s
- **THEN** `delaySeconds` is 140 and `holdingBy.kind` is `production`
- **AND** by a run fed packet by packet it is 135 and `holdingBy.kind` is `source`
