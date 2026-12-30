## ADDED Requirements

### Requirement: Advice and sessions are described and bounded

`contract/asyncapi.json` SHALL describe, closed, the facts `advice` and `sessions` of `viewing.sync`. `advice` SHALL have `sessionId`, `requestedHeight` and `requestedUrgent`, and may have
`minimumBufferSeconds` and `servingVerdict` with one word of a closed list. `sessions` SHALL be a list of at most 64 ids (chosen). An id SHALL have at most 256 characters (chosen).

#### Scenario: Each bad value (AC 4.1)
- **WHEN** `advice` has no `sessionId`, a negative height, `null` for the buffer, a verdict outside the list or a further field, or `sessions` has 65 ids or an empty one
- **THEN** it is not written, with one line `[sync] left out`, and a replica that gets it is refused
