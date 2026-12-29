## ADDED Requirements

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
