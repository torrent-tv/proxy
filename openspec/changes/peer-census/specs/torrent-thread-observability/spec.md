## ADDED Requirements

### Requirement: The torrent thread's memory line counts peers by state
The torrent thread's `memory (torrent worker)` line SHALL carry a census of the peers of every live
torrent, summed over torrents, read from WebTorrent's own objects without calling any of their
methods:
- `peers N`, the entries of `torrent._peers`, split by transport as `utp-out`, `utp-in`, `tcp-out`,
  `tcp-in` and `other` (from `peer.type`);
- by state: `with wire` (a `peer.wire`), of them how many are in `torrent.wires`; `connection
  without wire` (a `peer.conn`, no `peer.wire`), of them how many have been so for longer than the
  handshake timeout of 25 s (WebTorrent 2.8.5 `lib/peer.js:10`); `no connection` (no `peer.conn`);
  `destroyed still listed` (`peer.destroyed` while in `_peers`);
- `numConns` (`torrent._numConns`), and `queue` (`torrent._queue.length`) with how many queued
  peers are destroyed.
The age of a peer without a wire SHALL be measured from the first census that saw it so, kept per
peer object in a `WeakMap`, so the census holds no peer alive.

#### Scenario: Peers in every state
- **WHEN** a live torrent lists one peer of each transport, a peer with a wire in `torrent.wires`,
  a peer with a wire not in `torrent.wires`, a peer with a connection and no wire first seen 30 s
  ago, one first seen 10 s ago, a peer with no connection, and a destroyed peer, and its queue
  holds two peers of which one is destroyed
- **THEN** the clause gives each count exactly, with one connection-without-wire peer older than
  25 s

#### Scenario: No live torrent
- **WHEN** the client has no torrent
- **THEN** the clause reads `peers 0` with every count zero, and the rest of the line is unchanged

#### Scenario: The census holds nothing alive
- **WHEN** a peer the census has seen is dropped from `_peers` and from every other reference
- **THEN** after a forced GC its first-seen entry no longer keeps it reachable (a `WeakRef` to it
  reads `undefined`)
