## ADDED Requirements

### Requirement: File, source and active replies identify the same first-frame endpoint

For a scoped video request the proxy SHALL report the first advancing audio-ready frame endpoint with the viewer action, revision, selected source file, generation and phase. A request without an established file selection SHALL NOT establish one for the viewer. The proxy SHALL constrain the reference to the current viewer and output. A newer unavailable result SHALL convey the missing fact explicitly. A continuity delay, fragment processing point or subtitle finish SHALL NOT become a first-frame point. The page owns browser prerequisites.

#### Scenario: Discovery through active playback
- **WHEN** a scoped file list, a pending then populated source statistics read and active progress describe one selected video
- **THEN** the replies identify the same endpoint and action, each with its own request revision and phase
- **AND** missing metadata or browser work leaves the full point absent while the component facts retain their meanings

#### Scenario: An asynchronous answer loses its viewer
- **WHEN** the viewer is replaced during the source read or the generation changes while progress is calculated
- **THEN** the old request cannot publish a forecast for the replacement or record its evidence against the replacement

#### Scenario: A required output fails during a deferred progress read
- **WHEN** a terminal input failure of the picture or selected separate soundtrack arrives while the proxy reads source statistics
- **THEN** the progress reply states the current failed output and its error and clears the frame contribution as `output-failed`
- **AND** the reply carries no warmup for the failed viewing

#### Scenario: The fragment calculation finishes
- **WHEN** joint observations support a finite first-fragment completion while browser service remains unknown
- **THEN** the log still identifies the fragment result and no answer presents it as a complete first-frame prediction

### Requirement: A frame input states its original capture interval

The proxy SHALL preserve owner clock epochs and the original start and completion marks with request receipt and response preparation. Missing, invalid and reused captures SHALL NOT acquire a fresh origin from serialization.

#### Scenario: A worker read spans several instants
- **WHEN** source statistics are read inside a request
- **THEN** both worker marks reach the page unchanged, and the request interval encloses them

#### Scenario: Progress uses retained work
- **WHEN** a kept answer states a remaining safe delay at a new instant
- **THEN** the stated delay retains its own origin and no new capture of the original evidence is claimed
