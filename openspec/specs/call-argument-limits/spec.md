# call-argument-limits Specification

## Purpose
TBD - created by archiving change growing-lists-not-spread. Update Purpose after archive.

## Requirements

### Requirement: A list that grows with the film, the stream or a period is not passed as call arguments

Code in `services/` and `utils/` SHALL NOT spread (`...list`) into the arguments of `Math.max`, `Math.min`,
`Array.prototype.push` or any other call a list whose length grows with the pieces, segments, packets or byte ranges
of a film, or with the events of a reporting period. A list bounded by a count of tracks, viewers, sources or by a
named constant MAY be spread; the bound is stated where the design table names it.

#### Scenario: A tail of more pieces than a call accepts as arguments (AC-14)
- **GIVEN** a fully mapped tail whose distinct source pieces are twice the argument limit of the running Node
  (found by doubling a list until `Math.max(0, ...list)` throws), every piece measured as arriving in time
- **WHEN** the forecast predicts the start
- **THEN** it returns an answer with a finite `delaySeconds` and the same `reason` as the same film with one piece
  per segment, the delay equals the constraint its `holdingBy` names, and it does not throw

#### Scenario: Other lists that grow (AC-15)
- **GIVEN** a track of more segments than the argument limit, an output store of more stored segments, an input of
  more byte ranges, a reporting period of more samples, and an encoder rate window of more captures, each than the
  limit
- **WHEN** the track's segment count, the store's last proven number, the segment input's ranges, the download-map
  `largest`, the processor `describeShares` and the encoder capture's start and end are asked
- **THEN** each returns the value the same code gives for a short list of the same shape (the largest, the least
  start, the ranges in order, the figure printed) and none throws
