## MODIFIED Requirements

### Requirement: A direct request follows the same rule

A request that the data channel did not forward SHALL be judged by the same promises and at the same moments. With no
room it SHALL be answered `409` with the problem `no-capacity`, `reason: "memory"` and `figures: null`; with a body of
no stated length, `411`. A body that is not complete within `PARTIAL_REQUEST_TTL_MS` SHALL end with its connection.

#### Scenario: No room
- **WHEN** a direct request states a body that free memory does not hold
- **THEN** it is answered `409` before its body is read, and no route runs

#### Scenario: No room any more
- **WHEN** the free memory falls below the need while a direct body arrives, or when it is whole
- **THEN** it is answered `409`, the body is not joined and no route runs

#### Scenario: An answer before the body is read
- **WHEN** a direct request is answered before its body was read, and its connection is kept
- **THEN** the next request on that connection is answered, and nothing is promised to the first

#### Scenario: An answer before the body is read, and the rest is not sent
- **WHEN** a direct request is answered before its body was read, and the rest of the body is not sent
- **THEN** its connection ends when `PARTIAL_REQUEST_TTL_MS` has passed

#### Scenario: No stated length
- **WHEN** a direct request sends its body in chunks without a length
- **THEN** it is answered `411` and no route runs

### Requirement: A torrent without room is answered as a body without room

A torrent refused for memory SHALL be answered `409` with the problem `no-capacity`, `reason: "memory"` and
`figures: null`, and SHALL register nothing. The `[body]` line of its values, taken or refused, SHALL also name the
heap they need and the heap that is left. A text that cannot be counted SHALL be answered as one that cannot be
parsed.

#### Scenario: No room for its values
- **WHEN** a torrent is refused for its values
- **THEN** the page gets the `409` with the three fields, over a data channel and directly, and the source is not known

#### Scenario: A text that is cut
- **WHEN** a torrent's text ends before its last container does
- **THEN** it is answered as one that cannot be parsed, and no memory is asked for
