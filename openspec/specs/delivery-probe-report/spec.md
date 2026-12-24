# Delivery probe report specification

## Purpose

Define how the proxy reads browser measurements from a delivery probe echo.

## Requirements

### Requirement: Probe report measurements are finite non-negative numbers

A `link.report` that does not match its schema SHALL be dropped whole, with a
`[contract] dropped` line, and SHALL change no measurement. In a report that
matches, `transportBytesReceived` and the counters of a channel are either a finite
non-negative number or `null`, "not measured": `null` for `transportBytesReceived`
SHALL retain the last measurement of that field, or leave it absent if none has
arrived. `pending` and `loopLagMs` are finite non-negative numbers.

#### Scenario: An echo updates the browser measurements

- **GIVEN** a proxy connection with a delivery probe
- **WHEN** reports arrive with finite non-negative numbers including zero, and one with `transportBytesReceived: null`
- **THEN** the numbers update the measurements, and the `null` keeps the last value

#### Scenario: One wrong measurement

- **GIVEN** a connection whose measurements are known
- **WHEN** a report arrives with one of `pending`, `transportBytesReceived`, `loopLagMs` missing, negative or a text
- **THEN** no measurement of that report is taken, the earlier ones stay, and one line
  `[contract] dropped type=link.report reason=schema` with the path of the field is written
