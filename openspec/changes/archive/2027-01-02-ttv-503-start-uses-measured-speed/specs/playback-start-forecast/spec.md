## ADDED Requirements

### Requirement: A measured speed serves every interval its reading covers

A reading SHALL cover an interval when the interval's running set, one entry per run and the background's included, is
contained in the reading's. The forecast SHALL serve a track at its measured speed, unchanged, in every interval its reading
covers, and at the price only in the others, each track on its own. An unknown cost, penalty or capacity SHALL be named only
where a track is served at the price; there the cost of every encoding track is needed, a measured one's too.

#### Scenario: Read beside more sound runs than are forecast
- **GIVEN** a picture measured at 1.16x beside two sound runs, and a price that gives 0.39x
- **WHEN** the forecast serves the picture beside one sound run, and alone
- **THEN** it serves it at 1.16x in both

#### Scenario: A picture measured below real time
- **GIVEN** a picture measured at 0.8x beside the sound, and a price that gives 2x alone
- **WHEN** the sound ends
- **THEN** the picture is still served at 0.8x and the start is held

#### Scenario: An encoder the reading did not have
- **GIVEN** a picture and a sound measured beside each other
- **WHEN** another film's encoder runs in the interval
- **THEN** both are served at the price

#### Scenario: Measured alone, then beside the sound
- **GIVEN** a picture measured alone at 1.58x and a sound measured beside it
- **WHEN** both run
- **THEN** the picture is served at the price and the sound at its measured speed
- **AND** the picture is served at 1.58x once the sound has ended

#### Scenario: A measured track without a cost beside a priced one
- **GIVEN** a picture read alone and a sound read beside it, the picture's cost 0.5 and the sound's not known
- **WHEN** both run
- **THEN** the forecast is unavailable, `processor-cost-unavailable`, and names the intrinsic cost of the sound
- **AND GIVEN** the picture read beside the sound too
- **THEN** no cost is named

#### Scenario: A reading of another rendition
- **GIVEN** a reading of the same film's picture in another rendition
- **WHEN** the forecast serves the chosen one, which has no reading
- **THEN** it is served at the price

### Requirement: A piece without a source map weighs its share of the file

Where the rest of the film is cut into encoder runs, a piece with no source map SHALL count the bytes of the file's density
over it, whether other pieces have a map or not. No run SHALL hold more bytes than the stretch bound unless it is one piece.

#### Scenario: Only the first pieces have a map
- **GIVEN** a film of 3,600 s in pieces of 10 s and 1 MB, the first 11 made, a near window of 120 s, copied at 1 MB/s in runs
  of at most 4 MB, opened in 1 s and encoded at 4x
- **WHEN** the first 4 of the 348 pieces past the window have a source map
- **THEN** the delay is 0 s, as with all of them mapped and with none
