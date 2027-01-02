## ADDED Requirements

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
