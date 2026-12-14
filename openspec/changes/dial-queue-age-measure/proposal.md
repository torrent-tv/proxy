# Proposal: Measure how long dial-queue entries wait, how their dials end, and what a queued entry costs

Issue: torrent-tv/meta#498, acceptance criterion AC-1 (the measurement). The fix (AC-2, AC-3) is not part of this change.

## Why

The worker's dial queue (`torrent._queue`, WebTorrent 2.8.5) reached 775 entries in 7.1 h and 144 in 3 h 5 min
while a page stayed paused (`queue N` on the worker `memory` line; meta#498 "Problem"). The issue offers
three readings that nothing in the log can tell apart:

1. H1: the oldest queued address is dialled first and connects less often, so refilling connections after a
   pause is slow.
2. H2: the queue has no bound, so on a proxy that keeps a torrent open for days the worker heap grows with it.
3. H0: neither matters to the viewer.

The log has no dial counter and no queue age, so H1 cannot be tested. It has one more gap that decides how the
result is read: the issue says each queued entry is an address "never dialled", but WebTorrent re-adds an
address after every close, unboundedly when uTP is on (`lib/torrent.js:2122-2150`, see design.md "Facts"). If
that is what fills the queue, the age of an entry is the time since its last re-add, not since a source
reported the address, and the dead addresses hold connection slots (dialling 33-40 of 55, connected 15-24 in
the logs). The measurement therefore also records whether a dial is a repeat and when a source last reported
the address.

## What changes

- New `services/torrent/dial-queue.js` (no WebTorrent import, like `dials.js`): `measureDialQueue(torrent, ...)`
  stamps each queue push, records every dial the drain takes (queue age, repeat count, time since a source last
  reported the address, how the dial ended, how long it took), and keeps resume-burst and heap state per
  torrent. It also exports `noteVerifiedForDialQueue`, `reportDialQueue`, `describeQueueDials` and
  `measureQueuedEntryHeap`.
- `services/torrent/torrent-pool.js`: calls `measureDialQueue(added)` after `dropRemovedPeersFromQueue(added)` at
  both `client.add` sites, and `noteVerifiedForDialQueue` in the existing `verified` handler.
- `services/torrent/worker/worker.js`: `readExtra` calls `reportDialQueue` for each live torrent and appends the
  `queue dials: ...` clause of `describeQueueDials` after `describeDials`.
- Log lines: `dial-queue: ... window ...` (the dials settled since the previous memory line, one packed token per
  dial), `dial-queue: ... resume: ...` (three lines per resume burst), `dial-queue: ... heap per queued entry: ...`
  and the memory-line clause.
- A changeset in the implementation commit.

## Out of scope

Any change of behaviour: queue order, dials, limits and `removePeer` stay as they are; the measurement dials
nothing. The fix (AC-2, AC-3), which the numbers choose. `maxConns`. Handshake-stage failures after a connect
(they count as connected; design.md "Not measured").
