## ADDED Requirements

### Requirement: A closed uTP socket frees every native struct it allocated
When a `UTP` socket of the installed `utp-native` has closed, the spare connection struct it
allocated for an incoming connection SHALL have been freed, whether or not the socket ever accepted
a connection, and its token SHALL read as a null pointer.

#### Scenario: Outgoing connections to a closed port
- **WHEN** N sockets are opened with `UTP.connect(port, "127.0.0.1")` to a port where nothing
  listens, each connection is destroyed and each socket has emitted `close`
- **THEN** every socket's `_nextConnection` token reads `0n` with `readBigUInt64LE(0)`, and every
  connection's own `_handle` token read before closing also reads `0n`

#### Scenario: A listening socket that accepted nothing
- **WHEN** a `UTP` socket listens on 127.0.0.1, accepts no connection and is closed
- **THEN** after `close` its `_nextConnection` token reads `0n`
