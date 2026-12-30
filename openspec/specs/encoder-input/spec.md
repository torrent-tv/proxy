# encoder-input Specification

## Purpose

How the packets of an interval are planned, admitted and written to the encoder, so that the bytes written are those of the source.

## Requirements

### Requirement: An input's packets are read one at a time

The packets SHALL be read one at a time from the table that states them, whose memory
the index memory has admitted.

#### Scenario: Many packets in one run of bytes
- **WHEN** an interval of a soundtrack has 192 000 packets that adjoin in the file
- **THEN** it is planned, admitted and written with at most a few packets alive at a time, whichever table states them: runs of
  an MP4, records, or the joined readings of a Matroska track

#### Scenario: The table is let go of
- **WHEN** an index is disposed of after an interval was planned
- **THEN** the packets of that interval are read as they were planned

#### Scenario: The next input
- **WHEN** an input was written and released and the next one is awaited
- **THEN** its source bytes are not held, and what is kept to recognise repeated packets is the place of its packets in the
  table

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

### Requirement: PCM is converted in parts

PCM that Matroska states in another byte form SHALL be converted in parts of whole samples and at most 64 KiB, each written
before the next is made, whatever number of samples a packet holds.

#### Scenario: A packet of many samples
- **WHEN** a packet of 32-bit big-endian float PCM holds 100 000 000 bytes
- **THEN** it is written converted, no part is longer than 64 KiB, and the thread is offered back after
  each 64 KiB written, by the turns of `utils/take-turns.js`

### Requirement: A packet is written once

A packet that the input before already held SHALL be passed over, and every other packet SHALL be written. Packets of one time
and other bytes, or of the same bytes at another time, are different packets.

#### Scenario: Inputs that overlap
- **WHEN** an input begins at the decode start or the sound before a cut, inside the input before
- **THEN** the packets of both are written once, in the order in which one input of both intervals gives them

#### Scenario: Pictures shown out of decode order
- **WHEN** the two inputs share packets whose presentation times go back
- **THEN** each shared packet is passed over and no other

#### Scenario: Copied pictures that meet at a sync record
- **WHEN** a copied picture is given piece after piece and pictures before a sync record have its presentation time
- **THEN** every picture is written once, in decode order

#### Scenario: Inputs that do not overlap
- **WHEN** no packet of the later input is in the earlier one
- **THEN** all are written

### Requirement: The admission leaves the thread to other work

The admission SHALL give the thread back while it goes through the packets, and finding where a packet lies SHALL take work
that grows with the logarithm of the number of ranges.

#### Scenario: Other work during an admission
- **WHEN** an input of 192 000 packets is admitted
- **THEN** other work runs between its parts

#### Scenario: Packets in many ranges
- **WHEN** the number of ranges of an input grows 16 times
- **THEN** the work of its admission grows in proportion and not with the square

### Requirement: Valid inputs keep their bytes and their name

The bytes written to the encoder, the fingerprint of an input, its time origin and the ends of its tracks SHALL NOT depend on
how its packets are read.

#### Scenario: The fingerprint is hashed in parts
- **WHEN** the text that states the packets is hashed in parts
- **THEN** the fingerprint is that of the whole text

#### Scenario: A packet at another address
- **WHEN** the bytes at a packet's address do not match the hash stated for it
- **THEN** the admission answers `packet-address-does-not-match-payload` with the track and the ranges of that packet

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
