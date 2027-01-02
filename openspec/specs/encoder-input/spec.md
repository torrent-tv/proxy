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

### Requirement: A held segment's line names what its input waits for

Where no encoder of the output runs, the line that explains a held segment SHALL name what the input of that segment waits for: the file's
index, bytes of the film, memory, the source file, its preparation, or that none is asked for. It SHALL say that the encoder has not moved only
where one runs.

#### Scenario: The index is missing
- **GIVEN** no run, and an input whose index lacks 2 ranges
- **WHEN** segment #0 is held
- **THEN** the line holds `no encoder runs: its input waits for the file's index, 2 range(s) of` and does not hold `the encoder has not moved`

#### Scenario: The index is missing at a seek
- **GIVEN** no run, and an input whose first parts are held and whose target lies in a later one
- **WHEN** its segment is held
- **THEN** the line holds `its input waits for the file's index,`

#### Scenario: Bytes of the film are missing
- **WHEN** the input knows its ranges and their bytes are not there
- **THEN** the line holds `no encoder runs: its input waits for bytes of the film,`

#### Scenario: Memory is missing
- **WHEN** the input was refused memory
- **THEN** the line holds `no encoder runs: its input waits for memory,` and the bytes asked for

#### Scenario: A file that is no numbered segment
- **GIVEN** no run
- **WHEN** the init file is held
- **THEN** the line ends with `no encoder runs`, and names no input

#### Scenario: A run that has produced nothing
- **WHEN** a live run covers the segment and has not moved
- **THEN** the line holds `the encoder has not moved, so it is waiting on its input`

### Requirement: The super index FFmpeg reads states only the parts its input holds

Where the input of a run holds only the first parts of an OpenDML index, the bytes answered to FFmpeg SHALL state that number of parts in each stream's super index, and 0 for a stream that is neither
picture nor sound. This SHALL hold with and without FFmpeg's `cache:`, and for a file read whole from disk. Stored bytes SHALL stay unchanged.

#### Scenario: The first segment
- **GIVEN** a generated AVI with picture and sound, 8 parts a stream, and an input that holds the first part of each
- **WHEN** FFmpeg makes segment #0, with `cache:` and without it
- **THEN** no read is refused, and pictures and sound equal those made from the whole file

#### Scenario: Two runs with different parts
- **WHEN** two live inputs of one file hold 1 and 3 parts and share the header's bytes
- **THEN** each is answered its own number

#### Scenario: FFmpeg ends early
- **WHEN** a run ends with exit 0 before its last piece
- **THEN** it is recorded as short and the film is not taken for finished

### Requirement: Refused metadata memory is asked for until it is given

A reader that keeps a refusal of media metadata memory SHALL state the total its file must hold each time it asks whether the bytes fit and they
do not. It SHALL NOT count, reserve or build its table again before they fit. A refused read SHALL be tried again when the allowance changes, and when a release
by any other read, of the same file too, leaves room for what it still needs. Its own release SHALL NOT wake it.

#### Scenario: The index goes on growing after the sound was refused
- **GIVEN** the growth of an AVI's sound table refused, and index parts of the same file admitted after it until the index is whole
- **WHEN** the sound is asked for and the budget, which has room, is revised after each ask
- **THEN** the budget is asked for the bytes held plus that growth, and the sound is answered

#### Scenario: Two needs refused together
- **GIVEN** two reservations of one file refused, and a budget with room for both
- **WHEN** the budget is revised and each asks again when woken
- **THEN** both are given

#### Scenario: Room under an unchanged allowance
- **GIVEN** a refused reservation, and another holder that releases enough for it while the allowance stays the same
- **WHEN** the release is done
- **THEN** the waiting reads are woken once, and the reservation is given

#### Scenario: Another read of the same file releases
- **GIVEN** the download map holding parts of a file's index, and the sound table of that file refused because of them
- **WHEN** the map's read ends and releases those parts
- **THEN** the sound is tried again and given its bytes, with no change of the allowance

#### Scenario: A refused read gives back what it took
- **GIVEN** a read whose second reservation is refused
- **WHEN** it releases its first
- **THEN** no read is woken

#### Scenario: Many readers of one refusal
- **WHEN** a hundred readers ask for a sound table that does not fit
- **THEN** one reservation is attempted

#### Scenario: The file is forgotten
- **WHEN** a file with a refused need is forgotten
- **THEN** its need is no longer asked of the budget, and a later ask of it is refused and states nothing

### Requirement: Files short of metadata memory do not keep each other waiting

Reads that give memory back when refused SHALL run one at a time while their files are short of it. No other read SHALL take that turn or wait for it.
A refusal SHALL state its need to the budget again when more is wanted than at the last revision.

#### Scenario: Two files that refuse each other
- **GIVEN** two files whose reads each reserve, leave the event loop, are refused the next bytes and give back the first, under an allowance with room for one
- **WHEN** both are tried again after each wake
- **THEN** they run one after the other, and the wakes and reads end

#### Scenario: Another file used the room given for a need
- **GIVEN** a refused need that the budget made room for, and another file that took that room first
- **WHEN** the read is refused again at the same total
- **THEN** the budget is revised again, and the read is answered if the budget has room

#### Scenario: A chapter walk of a short file
- **GIVEN** a file short of memory, whose chapters are found by walking the whole file
- **WHEN** its picture, or that of another short file, is asked for during the walk
- **THEN** the picture is answered without waiting for the walk

#### Scenario: A scan that keeps what it has read
- **WHEN** a Matroska walk or an FFprobe scan of a short file is under way
- **THEN** reads of other short files do not wait for it

#### Scenario: A file that is not short
- **WHEN** a file with no refused need is read while others wait for memory
- **THEN** its read does not wait for theirs

### Requirement: Metadata larger than the whole memory budget ends the input

An urgent input whose file must hold more media metadata than the whole memory budget SHALL end as `terminal` with the reason
`media-metadata-exceeds-memory-capacity`, the bytes and the capacity. One that is not urgent SHALL wait until it is.

#### Scenario: The piece is urgent
- **GIVEN** a capacity of 1000 bytes and a refusal whose file must hold 2000
- **WHEN** the input of an urgent piece is prepared
- **THEN** it ends `terminal` with that reason, `bytes` 2000 and `capacity` 1000, and the output has failed

#### Scenario: The piece becomes urgent later
- **GIVEN** the same refusal for a piece that is not urgent, which waits
- **WHEN** it becomes urgent
- **THEN** it ends `terminal` with that reason

#### Scenario: The budget has grown
- **GIVEN** a capacity of the last division below what the file must hold
- **WHEN** the budget, revised, is at least that large
- **THEN** the input waits for memory

#### Scenario: The budget is large enough
- **WHEN** the file must hold no more than the capacity
- **THEN** the input waits for memory

### Requirement: A refusal's line names its owner

The `encode input` line of an input that waits for memory SHALL name the owner that refused and give that owner's held and allowed bytes.

#### Scenario: The metadata refused
- **WHEN** the input is answered `needs-memory` with the figures of the media metadata
- **THEN** the line holds `needs-memory <n> bytes (media metadata held <h> of <a> allowed; for #`

#### Scenario: The inputs' own allowance refused
- **WHEN** the input's own reservation is refused
- **THEN** the line holds `(admitted encode inputs held <h> of <a> allowed; for #`
