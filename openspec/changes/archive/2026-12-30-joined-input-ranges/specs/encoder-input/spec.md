# The encoder's input

## ADDED Requirements

### Requirement: A gap is read only where it costs less than a range of its own

The ranges of an interval SHALL be ascending, with every gap of 458 bytes (`RANGE_COST_BYTES`) or less inside a range and every
two ranges further apart than that, whatever order the file states the packets in, whatever the container and whatever the pieces
of the torrent. While the list is built it SHALL NOT hold an element for each packet where their union is shorter.

#### Scenario: Packets a range's cost apart
- **WHEN** two packets of an interval lie 458 bytes apart
- **THEN** they are one range

#### Scenario: Packets further apart
- **WHEN** two packets of an interval lie 459 bytes apart
- **THEN** they are two ranges, and the bytes between them are not read

#### Scenario: A soundtrack alone in a large film
- **WHEN** a soundtrack alone is read from a film of 80 Mbit/s
- **THEN** the picture between its packets is not read

#### Scenario: Packets out of file order
- **WHEN** consecutive packets lie in turn in two distant parts of the file
- **THEN** the interval states two ranges, and no list with an element for each packet is built

#### Scenario: The bytes of a gap
- **WHEN** an input is read with a gap inside one of its ranges
- **THEN** the gap's bytes are reserved with the range and the encoder is given the packets alone

### Requirement: The claim of a packets stretch is its source bytes

`claimOf` of a packets input SHALL state the source bytes the forecast gives it, for converted PCM too: those of the ranges
joined within pieces. The reservation SHALL be over that claim by no more than 458 bytes for each range of the claim, beside the
records of copied pictures and the bytes packets share.

#### Scenario: An input of one stretch
- **WHEN** an input of one range of 10 000 bytes is claimed by the forecast and then admitted
- **THEN** the claim states 10 000 bytes and 10 458 are reserved

## MODIFIED Requirements

### Requirement: The reservation covers the bytes given to the encoder

The admission SHALL reserve, before a byte is read, the bytes of the input's ranges, or the bytes of its packets together where
those are more, 17 bytes for each picture of a copied track, 458 bytes for each range of each source, and nothing else. What is
reserved for the pictures SHALL stay reserved after the input is released, until their piece is published or its run has ended,
where the piece needs a proof.

#### Scenario: Packets that share bytes
- **WHEN** 1000 pictures of 1 000 000 bytes each name one place of the file
- **THEN** 1 000 000 458 bytes are asked for, and where they are not free the input waits or is refused as one whose
  pictures lie apart

#### Scenario: Converted PCM
- **WHEN** a packets input of 3 bytes of 8-bit PCM in one range is admitted
- **THEN** 461 bytes are reserved, the source buffer is unchanged, and the converted bytes are written

#### Scenario: The forecast of converted PCM
- **WHEN** the last input of an output converted a PCM track and `claimOf` is asked for a stretch of 2000 source bytes
- **THEN** it answers `{ kind: "whole", bytes: 2000 }`

#### Scenario: A sample cut in two
- **WHEN** a packet of converted PCM ends inside a sample
- **THEN** the admission is refused before the encoder is started, and the reservation is given back

#### Scenario: A copied picture
- **WHEN** an input of 96 copied pictures that share no bytes is admitted
- **THEN** its bytes, 458 for each of its ranges and 1632 more are reserved

#### Scenario: The evidence of a piece that is not published yet
- **WHEN** the input of a copied piece that needs a proof is released
- **THEN** 17 bytes for each of its pictures stay reserved, and none once the piece is published or refused or the run has ended
