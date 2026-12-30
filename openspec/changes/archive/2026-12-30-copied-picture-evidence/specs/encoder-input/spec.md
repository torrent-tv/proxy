# The encoder's input

## MODIFIED Requirements

### Requirement: The reservation covers the bytes given to the encoder

The admission SHALL reserve, before a byte is read, the bytes of the input's ranges, or the bytes of its packets together where
those are more, and 17 bytes for each picture of a copied track, and nothing else. What is reserved for the pictures SHALL stay
reserved after the input is released, until their piece is published or its run has ended, where the piece needs a proof. `claimOf` of a packets input SHALL state the bytes of its ranges, for converted PCM too.

#### Scenario: Packets that share bytes
- **WHEN** 1000 pictures of 1 000 000 bytes each name one place of the file
- **THEN** 1 000 000 000 bytes are asked for, and where they are not free the input waits or is refused as one whose
  pictures lie apart

#### Scenario: Converted PCM
- **WHEN** a packets input of 3 bytes of 8-bit PCM is admitted
- **THEN** 3 bytes are reserved, the source buffer is unchanged, and the converted bytes are written

#### Scenario: The forecast of converted PCM
- **WHEN** the last input of an output converted a PCM track and `claimOf` is asked for a stretch of 2000 source bytes
- **THEN** it answers `{ kind: "whole", bytes: 2000 }`

#### Scenario: A sample cut in two
- **WHEN** a packet of converted PCM ends inside a sample
- **THEN** the admission is refused before the encoder is started, and the reservation is given back

#### Scenario: A copied picture
- **WHEN** an input of 96 copied pictures that share no bytes is admitted
- **THEN** its bytes and 1632 more are reserved

#### Scenario: The evidence of a piece that is not published yet
- **WHEN** the input of a copied piece that needs a proof is released
- **THEN** 17 bytes for each of its pictures stay reserved, and none once the piece is published or refused or the run has ended
