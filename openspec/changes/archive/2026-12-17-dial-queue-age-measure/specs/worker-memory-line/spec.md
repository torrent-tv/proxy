## ADDED Requirements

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
