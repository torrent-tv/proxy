# tunnel-connection Specification

## Purpose
TBD - created by archiving change remove-proxy-display-name. Update Purpose after archive.

## Requirements

### Requirement: The proxy has no display name

The tunnel connection of the proxy SHALL send no `x-proxy-name` header. The
proxy command line SHALL have no `--name` option, and `bin/cli.js` and
`services/transport/tunnel-client.js` SHALL have no `clientName` and no
display-name option or property.

#### Scenario: The handshake
- **WHEN** the proxy opens its tunnel connection
- **THEN** the request headers have no `x-proxy-name` and still carry
  `x-proxy-id`, `x-proxy-token`, `x-proxy-base-url` and `x-proxy-follows-moves`

#### Scenario: A renewal connection
- **WHEN** the proxy opens the second connection after `leaving` of the server has become `true`
- **THEN** that request has no `x-proxy-name` either

#### Scenario: The option
- **WHEN** the proxy is started with `--name kitchen`
- **THEN** startup fails with the unknown-option error of `commander`, and
  `--help` does not list `--name`

#### Scenario: The code and the docs
- **WHEN** `bin/cli.js`, `services/transport/tunnel-client.js` and `README.md`
  are searched for `clientName`, `x-proxy-name` and `--name`
- **THEN** nothing is found
