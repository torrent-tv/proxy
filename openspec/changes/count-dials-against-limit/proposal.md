# Proposal: Dials in progress count against the connection limit

Issue: torrent-tv/meta#477 (cause: comment 7676680113).

## Why

The proxy's memory grows while a paused page stays connected. WebTorrent 2.8.5 `Torrent._drain`
(`node_modules/webtorrent/lib/torrent.js:2091`) dials the next queued peer unless
`this._numConns >= this.client.maxConns`. `_numConns` grows only on a peer's `connect` event
(`torrent.js:1204-1210`), so dials in progress are not counted. A queue of 200 addresses is dialled
at once; each uTP dial holds 0.25 MiB and a UDP socket until it connects or its 5 s timeout ends.

## What changes

- `services/torrent/torrent-pool.js`: `limitDialsToConnectionLimit(torrent)` wraps the torrent's
  `_drain` when the torrent is added, so it does not dial when `_numConns` plus the dials in
  progress is at or above the client's `maxConns` (55 when the client states none,
  `WEBTORRENT_DEFAULT_MAX_CONNS`). `countDialsInProgress(torrent)` returns the number of dials in
  progress; the worker memory line reads it.
- A dial in progress is a peer in `torrent._peers` of type `tcpOutgoing` or `utpOutgoing` that has
  `conn` set and `connected === false`.

## Out of scope

The memory line clause itself (`worker.js` passes the live torrents to `describeDials` in
`held-objects.js`, which words it as `dialling N in all; busiest torrent connected C + dialling D of limit L`
(`dialling 0` with no torrent), after the census clause; its text is not
specified here); WebTorrent's own code.
