# Proposal: Name the uTP connections no peer owns

Issue: torrent-tv/meta#488 (measurement stage; planner comment 7682419459, "Measurement").

## Why

The worker's memory grows with uTP connections that the `uTP ...` clause counts but no peer of any live
torrent holds. Which of them were dialled or accepted, connected or not, ended by the remote side, or dialled
for a peer destroyed while queued is not visible on the line, so the cause cannot be told apart.

## What changes

- `services/torrent/worker/held-objects.js`: `trackDialledUtpConnections(utp)` wraps `utp.connect`
  (WebTorrent 2.8.5 looks it up at call time, `lib/torrent.js:2110`) and keeps each returned connection
  until `close`. `describeUnownedUtp(...)` words the clause. `describeHeldObjects` puts it straight
  after the `uTP ...` clause.
- `services/torrent/torrent-pool.js`: `limitedDrain` notes in the `WeakSet` `connectionsDialledForDestroyedPeer`
  the connection a drain dialled for a queued peer that was already `destroyed`.
- `services/torrent/worker/worker.js`: installs the wrapper before the client dials; builds `owned` from
  the `conn` of every peer in each live torrent's `_peers` plus `client._connPool._pendingConns`; `accepted`
  is `client._connPool.utpServer.connections` (`utp-native/index.js:19`). Field reads only, no WebTorrent
  method is called.

## Out of scope

Any change of behaviour: nothing is closed or destroyed. The fix follows the reading this clause gives.
