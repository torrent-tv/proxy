# worker-memory-line Specification

## Purpose

TBD - created by archiving change dial-queue-age-measure. Update Purpose after archive.

## Requirements

### Requirement: The memory line counts the dials taken from the queue
The worker `memory:` line SHALL carry, straight after the `dialling N in all; busiest torrent ...` clause, the clause
`queue dials: taken <T> (connected <C>, connect timeout <O>, error <E>, dropped <D>, unsettled <U>), repeat <R>, address records <A>`,
summed over the live torrents the worker has measured. `T` counts dials taken since the torrent was added; `C`, `O`, `E` and `D` the outcomes
settled; `U` is `T` minus their sum; `R` the dials taken that were not the first dial of their address; `A` the addresses the measurement keeps a
record of (only addresses WebTorrent accepted). With no measured torrent every figure is 0. The clause reads the measurement's counters only.

#### Scenario: Two torrents
- **WHEN** one torrent has taken 10 dials (3 connected, 5 connect timeout, 1 error, 0 dropped, 4 repeats, 7 addresses) and the other 2 dials (0, 2, 0, 0, 0 repeats, 2 addresses)
- **THEN** the clause is `queue dials: taken 12 (connected 3, connect timeout 7, error 1, dropped 0, unsettled 1), repeat 4, address records 9`

#### Scenario: Nothing measured
- **WHEN** the client has no torrent
- **THEN** the clause is `queue dials: taken 0 (connected 0, connect timeout 0, error 0, dropped 0, unsettled 0), repeat 0, address records 0`

### Requirement: The memory line counts re-adds admitted and refused
The worker `memory:` line SHALL carry, straight after the `queue dials: ...` clause, `queue re-adds: admitted <A>, refused <F>`, summed over the live torrents the worker has measured: `A` re-adds of `limitReAddRounds` that returned a peer, `F` re-adds it refused. With no such torrent both are 0.

#### Scenario: Two torrents
- **WHEN** one torrent admitted 5 re-adds and refused 2, and the other admitted 1 and refused 0
- **THEN** the clause is `queue re-adds: admitted 6, refused 2`

#### Scenario: Nothing measured
- **WHEN** the client has no torrent
- **THEN** the clause is `queue re-adds: admitted 0, refused 0`

### Requirement: The memory line counts the copies of a description
The worker `memory:` line SHALL carry the clause `descriptions: held by <N> wire(s), <C> with a copy of their own`,
summed over the live torrents: `N` wires that hold the complete info dictionary, `C` those of them whose bytes are not the torrent's own.
With no torrent both are 0.

#### Scenario: Shared
- **WHEN** a torrent has three wires that refer to its description and one that is still fetching it
- **THEN** the clause is `descriptions: held by 3 wire(s), 0 with a copy of their own`

#### Scenario: A copy
- **WHEN** one of two complete wires holds bytes that are not the torrent's own
- **THEN** the clause is `descriptions: held by 2 wire(s), 1 with a copy of their own`

#### Scenario: No torrent
- **WHEN** the client has no torrent
- **THEN** the clause is `descriptions: held by 0 wire(s), 0 with a copy of their own`
