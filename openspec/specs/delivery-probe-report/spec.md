# Delivery probe report specification

## Purpose

Define how the proxy reads browser measurements from a delivery probe echo.

## Requirements

### Requirement: Probe report measurements are finite non-negative numbers

For each `probe-echo` report, the proxy SHALL accept `pending`,
`transportBytesReceived` and `loopLagMs` independently, only as finite
non-negative JSON numbers. A missing or invalid `pending` SHALL make the
current pending count unknown. A missing or invalid `transportBytesReceived`
or `loopLagMs` SHALL retain the last valid measurement for that field, or
leave it absent if no valid measurement has arrived.

#### Scenario: An echo updates the browser measurements

- **GIVEN** a proxy connection with a delivery probe
- **WHEN** echoes omit measurements, report invalid values, or report finite non-negative numbers including zero
- **THEN** only valid numbers update the measurements, and missing or invalid fields follow the rules above

Check: `test/no-torrent/delivery-probe-field.test.js`,
`probe echoes update measurements only with finite non-negative numbers`.
