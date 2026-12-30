## ADDED Requirements

### Requirement: A question of the server is answered in the store

For each id in `questions` of a server process the proxy SHALL write one entry in `verdicts` of its store for that process: the heights it could serve by copy and by encoding, or null when it cannot say. It
SHALL compute a verdict once while the question stands, and `verdicts` SHALL hold no id that `questions` does not have. It SHALL answer from its own measurements, adding no torrent and starting no process.

#### Scenario: Many questions (AC 5.1)
- **WHEN** 10 000 questions are asked and leave, one after another
- **THEN** the merge content of the proxy's store has at most 1 byte more than after one

#### Scenario: The tunnel is renewed (AC 5.1)
- **WHEN** the connection a question came on closes while another connection to the same process is open
- **THEN** the verdict reaches that process

#### Scenario: A question that fails (AC 5.1)
- **WHEN** computing a verdict throws
- **THEN** the verdict is null, one line is written, and the other questions are answered

### Requirement: A question names only what the answer uses

`contract/asyncapi.json` SHALL describe a question, closed, with `width`, `height`, `fps`, `bitrateKbps`, `codec`, `bitDepth`, `sourceKey` and `fileIndex`, and a verdict as `copy` and `transcode` or null.

#### Scenario: A further field (AC 5.1)
- **WHEN** a question with `audioTracks` is written
- **THEN** it is left out with one line `[sync] left out`
