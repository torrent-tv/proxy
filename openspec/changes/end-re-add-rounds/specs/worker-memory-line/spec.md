## ADDED Requirements

### Requirement: The memory line counts re-adds admitted and refused
The worker `memory:` line SHALL carry, straight after the `queue dials: ...` clause, `queue re-adds: admitted <A>, refused <F>`, summed over the live torrents the worker has measured: `A` re-adds of `limitReAddRounds` that returned a peer, `F` re-adds it refused. With no such torrent both are 0.

#### Scenario: Two torrents
- **WHEN** one torrent admitted 5 re-adds and refused 2, and the other admitted 1 and refused 0
- **THEN** the clause is `queue re-adds: admitted 6, refused 2`

#### Scenario: Nothing measured
- **WHEN** the client has no torrent
- **THEN** the clause is `queue re-adds: admitted 0, refused 0`
