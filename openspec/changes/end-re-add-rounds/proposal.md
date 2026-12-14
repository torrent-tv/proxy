# Proposal: End WebTorrent's re-add of a failed address after one round, until a source reports it again

Issue: torrent-tv/meta#498, AC-2 and AC-3. The measurement (AC-1) is the change `dial-queue-age-measure`; its result is
meta#498 comment 7712976387. The numbers below are from that run's log
(`logs/session-logs-2026-12-14-ttv498-ac1/proxy-ac1.log`, the pause 17:13:55-20:13:36 UTC); design.md gives each anchor.

## Why

While a page stays paused, the torrent worker's dial queue grows by 137.9 entries per hour and never shrinks, and 99.5% of
its dials are repeats of an address dialled before. The cause is in WebTorrent 2.8.5 `lib/torrent.js:2122-2150`: when a
dialled connection closes, the address is queued again after 1, 5 and 15 s; after the third retry, with uTP on, it is
queued again over TCP with `retries = 0` (`2125-2128`), and that peer's close starts the whole round again. With uTP on
(73 206 of 95 145 dials in the pause were uTP) an address that never answers is dialled for as long as the torrent
lives, whether or not any tracker, DHT or PEX source still reports it. So every address WebTorrent ever accepted stays
in circulation: in the pause the address records grew by 441 and the queue by 416.

Whether a dial connects depends on how long ago a source last reported the address, not on how long it waited in the
queue: 0.128 of dials reported within 33 s connect, 0.0017 of those last reported more than 2 h before. The older half
of the queue dials connects less often (0.0264 against 0.0386) only because older entries are more often stale; within
each band of time since the last report the older half is not lower.

## What changes

- `services/torrent/dial-queue.js`: new export `limitReAddRounds(torrent)`. It wraps the torrent's `_addPeer` and refuses
  WebTorrent's re-add of an address whose last dial was WebTorrent's TCP fallback (the only re-add with `retries = 0`),
  failed, and was not followed by a report of the address from a source. The refused address leaves the torrent and its
  record is deleted; the next source report queues it as a new address, with a new round. A peer that connects, and an
  address a source keeps reporting, are re-added exactly as WebTorrent does today.
- New export `describeQueueReAdds(torrents)`: the memory-line clause `queue re-adds: admitted <A>, refused <F>`.
- `services/torrent/torrent-pool.js`: calls `limitReAddRounds` after `measureDialQueue` at both `client.add` sites.
- `services/torrent/worker/worker.js`: appends the new clause after `queue dials: ...`.
- The measurement stays: AC-2 and AC-3 are read from its `window` lines and the memory line.
- A changeset in the implementation commit.

## Out of scope

Queue order (the numbers show age is not the factor). `maxConns` and the dial limit. WebTorrent's retry waits and its
uTP-to-TCP fallback inside a round. A change to `node_modules`. Handshake-stage failures after a connect.
