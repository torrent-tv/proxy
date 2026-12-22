# playback-start-forecast — delta spec (proxy), the page's cut of its request lists

## ADDED Requirements

### Requirement: The page's cut states only what it left out of its lists

The page's `cut` SHALL be `{ open, closed }`, the counts of entries dropped from each list. A report whose `cut` has both
counts SHALL be read whether or not it carries an `identity` field, and the field SHALL NOT make the forecast unavailable:
no `request-demand-invalid` with detail `identity-cut` exists. A repeated `id` among the reported requests SHALL still make
the forecast unavailable (`duplicate-id`), and a cut of `open` still does (`open-cut`).

#### Scenario: A report without an identity field is read (AC-43)
- **GIVEN** a net report whose `requestDemand.cut` is `{ open: 0, closed: 0 }`
- **WHEN** `requestDemandSnapshot` validates it and `demandJobsOf` reads it
- **THEN** the snapshot is kept with `cut` `{ open: 0, closed: 0 }`, and the demand is not unavailable

#### Scenario: An old page's identity field does not refuse the report (AC-43)
- **GIVEN** a report whose `cut` is `{ open: 0, closed: 0, identity: true }`
- **WHEN** `demandJobsOf` reads it
- **THEN** the demand is not unavailable for that cut, and the kept `cut` has no `identity`

#### Scenario: A repeated id is still refused (AC-43)
- **GIVEN** a report that lists two requests with the same `id`
- **WHEN** `demandJobsOf` reads it
- **THEN** the demand is unavailable with reason `request-demand-invalid` and detail `duplicate-id`

#### Scenario: A cut of the open list is still refused (AC-43)
- **GIVEN** a report whose `cut.open` is 1
- **WHEN** `demandJobsOf` reads it
- **THEN** the demand is unavailable with reason `request-demand-invalid` and detail `open-cut`

#### Scenario: A report without a count is malformed (AC-43)
- **GIVEN** a report whose `cut` lacks `open` or `closed`, or holds a negative or fractional count
- **WHEN** `requestDemandSnapshot` validates it
- **THEN** it is dropped as malformed
