# piece-completeness Specification

## Purpose
TBD - created by archiving change unmapped-tail-delay. Update Purpose after archive.

## Requirements

### Requirement: A track's end is stated only by its own packets

The packet index SHALL give an encoder input a `sourceEndSeconds` for a track only when the track is complete and its
end is stated by its own records. A track whose last record took its duration from the container's declared duration
(no later record exists, and the format and the track state none) has no stated end and SHALL give no
`sourceEndSeconds`. A track of any other reader is stated unless that reader marks it.

#### Scenario: An ASF track whose last record states no duration (AC-11)
- **GIVEN** a complete ASF index whose last audio record states no duration, and a container duration later than
  that record's `pts`
- **WHEN** `inputFor` is asked for the last piece (`endsWithSource: true`)
- **THEN** the input has no `sourceEndSeconds`

#### Scenario: An ASF track whose last record states its duration (AC-11)
- **GIVEN** a complete ASF index whose last audio record states a duration
- **WHEN** `inputFor` is asked for the last piece
- **THEN** `sourceEndSeconds` is that record's `pts` plus its duration

#### Scenario: A Matroska track follows the same rule (AC-11)
- **GIVEN** a complete Matroska index whose last audio block states no duration, and the same index with a stated
  duration
- **WHEN** `inputFor` is asked for the last piece
- **THEN** the first input has no `sourceEndSeconds` and the second has `pts` plus its duration

### Requirement: A stated end is compared on the clock of the produced samples

`intervalFailure` SHALL compare a stated source end `sourceEnds[kind]` with the produced samples on the muxer's
clock: `through = min(cut, sourceEnds[kind] + trackShift)`, where `cut = to + trackShift`. For the last piece of a
film (`endsWithSource`) a track whose input states no end for its kind SHALL NOT be refused for stopping before the
cut, only for running past the interval.

#### Scenario: The last audio piece of the field film (AC-11)
- **GIVEN** the interval 3164 to 3164.243 s of the last piece, a shift of -1024/48000 s, one produced range of
  151870976 to 151879568 ticks (timescale 48000, production frame 1024), and `endsWithSource: true`
- **WHEN** `intervalFailure` judges it with no `sourceEnds`
- **THEN** the piece is complete
- **AND GIVEN** `sourceEnds.soun` 3164.179 (the sound's end on the source clock) **THEN** the piece is complete
- **AND GIVEN** `sourceEnds.soun` 3164.243 **THEN** the piece is refused with `segment-end-outside-interval-soun`

#### Scenario: The comparison is on one clock (AC-11)
- **GIVEN** a shift of -2048/48000 s (two frames), an interval whose cut is later than the stated end, a produced
  range that ends where the stated end moved by the shift is, and `endsWithSource: true`
- **WHEN** `intervalFailure` judges it
- **THEN** the piece is complete (compared with the end unmoved, it would be refused for stopping two frames short)

### Requirement: A refused piece's log line names the end it was held to

The warning `encode: not publishing piece <n> of <address>: ...` SHALL, for a piece that has an interval,
end with `sourceEnds=<json>` of the `sourceEnds` the judge was given (`{}` when none).

#### Scenario: The warning carries the ends (AC-12)
- **GIVEN** a last piece refused with a stated end of 3164.243 for sound, and a captured logger
- **WHEN** the piece is judged
- **THEN** the warning ends with `sourceEnds={"soun":3164.243}`
