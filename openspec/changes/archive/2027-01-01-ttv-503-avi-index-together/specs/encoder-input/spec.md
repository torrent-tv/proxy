# encoder-input Specification

## ADDED Requirements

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
