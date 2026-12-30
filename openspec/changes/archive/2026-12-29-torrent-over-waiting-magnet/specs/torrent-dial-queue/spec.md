# Torrent dial queue

## REMOVED Requirements

### Requirement: The pool limits re-add rounds on every torrent it adds
**Reason**: it names two `client.add` sites, and one is left.
**Migration**: none; the requirement below takes its place.

## ADDED Requirements

### Requirement: The pool limits re-add rounds where it adds a torrent
At the one `client.add` site of `services/torrent/torrent-pool.js` the pool SHALL call `limitReAddRounds(torrent)` right after `measureDialQueue(torrent, ...)`, before any peer is added.

#### Scenario: The add site
- **WHEN** the source of `torrent-pool.js` is read
- **THEN** each `measureDialQueue(` call is followed by `limitReAddRounds(` on the same torrent
