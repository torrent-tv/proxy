## MODIFIED Requirements

### Requirement: Each answer has its P4.1 outcome

`result` SHALL end `resolved` with the answer's method; `pending` SHALL end
`source-index-pending` and hold the output; `needs-source` SHALL end
`source-file-unavailable`; step `navigation` SHALL end
`source-navigation-${kind}` and hold the output for `needs-ranges` and
`needs-memory`; step `packets` SHALL end `source-packets-${kind}` and hold it
for `needs-memory` and for a `terminal` that is unexpected (`isUnexpected`); step
`input` SHALL end `segment-input-${kind}`.

#### Scenario: Memory refused

- **WHEN** `packets` is answered `needs-memory`
- **THEN** the zone ends `source-packets-needs-memory`, the output's later
  zones end `waiting-for-output-input`, and another output's zones are still
  resolved

#### Scenario: Packets that could not be read

- **WHEN** `packets` is answered `terminal` with `isUnexpected`
- **THEN** the zone ends `source-packets-terminal` and the output's later zones
  end `waiting-for-output-input`; without `isUnexpected` each zone is asked for

#### Scenario: The file is gone

- **WHEN** the segment's params are `null`
- **THEN** the zone ends `source-file-unavailable` with method
  `container-index-fallback` and the pass goes on
