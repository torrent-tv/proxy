## ADDED Requirements

### Requirement: The delivery trace has no row for a retry of a session

The rows of the delivery trace SHALL NOT include `SessionRetry`. A record that names it SHALL be refused as a record that names an unknown row. `PlaylistRetry` and `HlsCancel` SHALL be accepted as before.

#### Scenario: The removed row (AC 6)
- **WHEN** a `delivery-edge` record names the row `SessionRetry`
- **THEN** it is refused with the reason of an unknown row

#### Scenario: A reconstructed cut (AC 6)
- **WHEN** a delivery cut is reconstructed
- **THEN** its rows do not include `SessionRetry`
