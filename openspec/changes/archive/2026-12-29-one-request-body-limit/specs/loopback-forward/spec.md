# loopback-forward

## ADDED Requirements

### Requirement: Both ways in take a body of one size

The proxy's HTTP server SHALL refuse a request whose body is larger than a relayed request may carry, 32 MiB, before the route
of the request runs.

#### Scenario: A larger body with its length stated
- **WHEN** a request to the HTTP server states a body of more than 32 MiB
- **THEN** it is answered 413 and its route does not run

#### Scenario: A larger body without a stated length
- **WHEN** a request sends more than 32 MiB in chunks
- **THEN** it is answered 413 and its route does not run

#### Scenario: A body of the largest size
- **WHEN** a request carries 32 MiB
- **THEN** its route runs
