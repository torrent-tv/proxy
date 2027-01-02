# playback-resolution Specification

## MODIFIED Requirements

### Requirement: Each answer has its P4.1 outcome

`result` SHALL end `resolved` with the answer's method; `pending` SHALL end
`source-index-pending` and hold the output; `needs-source` SHALL end
`source-file-unavailable`; step `navigation` SHALL end
`source-navigation-${kind}` and hold the output for `needs-ranges` and
`needs-memory`; step `packets` SHALL end `source-packets-${kind}` and hold it
for `needs-memory`, a `terminal` with `isUnexpected` and a
`needs-ranges` with `isIndex`; step
`input` SHALL end `segment-input-${kind}`.

#### Scenario: Memory refused

- **WHEN** `packets` is answered `needs-memory`
- **THEN** the zone ends `source-packets-needs-memory`, the output's later
  zones end `waiting-for-output-input`, and another output's zones are still
  resolved

#### Scenario: The index is missing

- **WHEN** `packets` is answered `needs-ranges` with `isIndex`
- **THEN** the zone ends `source-packets-needs-ranges`, the output's later zones
  end `waiting-for-output-input`, and another output's zones are still resolved

#### Scenario: Packets of a film whose segments lack different bytes

- **WHEN** `packets` is answered `needs-ranges` without `isIndex`
- **THEN** every zone of the output is asked for in the same pass, and the map
  names the missing bytes of each

#### Scenario: Packets that could not be read

- **WHEN** `packets` is answered `terminal` with `isUnexpected`
- **THEN** the zone ends `source-packets-terminal` and the output's later zones
  end `waiting-for-output-input`; without `isUnexpected` each zone is asked for

#### Scenario: The file is gone

- **WHEN** the segment's params are `null`
- **THEN** the zone ends `source-file-unavailable` with method
  `container-index-fallback` and the pass goes on
