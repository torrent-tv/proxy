# Design: dial-queue measurement (meta#498, AC-1)

## Facts this design rests on

Each fact names where it was read. Line numbers are WebTorrent 2.8.5 `node_modules/webtorrent/lib/`.

1. A queue entry is a `Peer` object pushed by `_addPeer` (`torrent.js:1116`, `this._queue.push(newPeer)`, then
   `this._drain()` at `1117`). `_queue` is created in the constructor (`torrent.js:187`) and set to `null` on
   destroy (`torrent.js:1033`).
2. `_drain` (`torrent.js:2090-2098`) returns while `_numConns >= client.maxConns`, else takes
   `this._queue.shift()`, sets `peer.conn` (`2109-2113`), registers `conn.once('connect')` (`2117`),
   `conn.once('error', err => peer.destroy(err))` (`2118`), `peer.startConnectTimeout()` (`2119`) and a
   `conn.on('close')` handler (`2122`).
3. How a dial ends, and the one place that tells the cases apart:
   - connected: `peer.onConnect()` sets `connected = true` and emits `'connect'` on the peer (`peer.js:72-75`);
   - connect timeout: `peer.destroy(new Error('connect timeout'))` after `CONNECT_TIMEOUT_UTP/TCP = 5_000`
     (`peer.js:7-8`, `254-267`);
   - error: the socket's `error` event calls `peer.destroy(err)` (`torrent.js:2118`);
   - dropped: `peer.destroy()` with no argument, from `removePeer`, `leaveSwarm` or torrent destroy.
   `Peer.destroy(err)` (`peer.js:277-305`) emits no event for a peer that never connected (`280` emits
   `disconnect` only when `connected`), so the error and the timeout reach no listener. The only place that sees
   `err` is `destroy` itself, which is why the design wraps `destroy` on the one dialled peer.
4. A closed connection is re-added. The `close` handler (`torrent.js:2122-2150`) calls `_addPeer` again after
   `RECONNECT_WAIT = [1_000, 5_000, 15_000]` ms (`torrent.js:93`); after three retries it calls
   `_addPeer(peer.addr, 'tcp', ...)` with `retries = 0` when `client.utp` is on (`2125-2128`), whose own close
   restarts the cycle. Reading, not measured: with uTP on, a dead address is dialled again for as long as the
   torrent lives. A re-add calls `_addPeer`, not `addPeer`; a source report (tracker `torrent.js:434`, PEX
   `1362`, manual `408`, the pool's rejoin) calls `addPeer` (`torrent.js:1036`, which calls `_addPeer` at `1066`).
   That difference tells a re-add from a source report.
5. Dials per hour, from the two logs (read with grep and counts; nothing copied):
   - `dialling N` on the worker `memory` line (`countDialsInProgress`, `services/torrent/dials.js:43-51`), mean per
     hour: AC-1 run hours 01-07: 39.3 to 40.6; AC-3 run 2 hours 11-14: 33.0 to 35.4.
   - A dial in progress lasts at most `CONNECT_TIMEOUT` = 5 s (fact 3), so Little's law gives a rate of at least
     (mean dialling) / 5 s: 7.9-8.1 per second (28 300 to 29 200 per hour) for AC-1, 6.6-7.1 per second (23 800 to 25 500 per
     hour) for AC-3. This is a bound that assumes `dialling` counts exactly the dials in flight; the measurement
     replaces it with a count.
   - `held back N dial(s)` lines (`torrent-pool.js:642-646`, one about every 60 s) sum to about 36 000 per hour in
     the AC-1 run (hours 01-06: 35 787 to 36 880) and about 28 600 per hour in AC-3 run 2 (hours 12-13).
     Each is a drain call that found the limit full, i.e. mostly a queue push (fact 1).
   - The queue grew by about 94 per hour (AC-1: 153 at 01:14 to 749 at 07:36, 6.4 h), 0.26% of the 36 000 held drain calls per hour.
     Trackers report 22-44 peers per announce (`announce ...: seeders=40 leechers=4` lines). So most pushes are
     not new addresses; they are the same addresses again (reading; the measurement counts them).
6. The log is 38.1 MB for 7.1 h (AC-1) and 21.6 MB for 3.1 h (AC-3 run 2): 5.4 and 7.0 MB per hour, 184 424 and
   92 993 lines. Its longest line is 48 564 characters (AC-3 run 2); a grep of `utils/logger.js` for
   `slice(0`, `maxLine`, `MAX_LINE` and `truncate` finds no line limit.
7. Memory line cadence: `startMemoryReport` writes a line when the heap moved by `changeBytes` or `quietMs`
   (60 s) passed (`services/storage/memory-report.js:435-449,517-518`). The worker's reading is taken every
   `WORKER_MEMORY_SAMPLE_MS` = 1 s (`memory-report.js:42`). In the paused hours there are 60 lines per hour.
8. The pool already calls `torrent.on('verified')` (`torrent-pool.js:2027`) and keeps, per verified piece, the time its
   first block was asked (`PieceTimings`, `piece-timing.js`; the log prints `first block asked 3.8s before`).
   AC-3 run 2 has its last `download ... verified piece=` line at 11:40:55 and `downloaded 0.00 MB/s` for the
   remaining 2 h 59 min: the paused page is a gap with no verified piece. It never left the swarm (no `left the swarm`
   line), so a resume is not a `rejoinSwarm`.
9. Local calibration of the heap method (this Mac, Node 24.23.0, scratch objects built with the real `Peer` class and
   `Torrent.prototype._registerPeer`, no client, no socket): 1 139 to 1 196 bytes per entry for 100 to 800 entries,
   first reading 2 807 bytes (one-off warm-up), 5-6 ms for the whole reading, noise between two collections
   -32 264 to 216 bytes. This shows the method is stable; it is not the host figure.
10. What states demand, and what a verified piece therefore implies. The only call of `register.state(` in `services/` is the priority-map
    application (`torrent-pool.js:1716`). Every torrent is added with `deselect: true` (`torrent-pool.js:2261`, `2307`; comment at `2301-2306`:
    "Nothing is fetched until somebody says they want it"), so no piece is requested, and none verified, before a map has stated a window. A
    map zone is stated at `NEAR` (the viewer's cushion: `urgent`, `distance < allowance`, `PriorityMap.js:248`), `AHEAD`, `TAIL` (`deferred`:
    `attenuate = playing === false && urgentReady && viewerCount > 1`, `PriorityMap.js:224`) or `BEHIND`; never `BLOCKED` (`map-zones.js:18-20`,
    `37-50`).
11. `hasUnmetDemand(torrent)` (`download/registry.js:192-195`) is `selection.hasUrgentMissing()` (`SwarmSelection.js:228-237`): true when a window
    stated at `BLOCKED`, `NEAR` or `AHEAD` has a piece that the piece store does not hold (`#isSatisfied`, `SwarmSelection.js:337-350`); `TAIL`
    and `BEHIND` are not counted; false for a torrent nothing is stated about (`registry.js:186-188`). The pool also copies it to the torrent
    property `torrent.hasUnmetDemand` from its own timer (`torrent-pool.js:391`), so that property is as old as the last tick; the live read is
    the function.
12. What a paused page left, measured in AC-3 run 2 (`logs/session-logs-2026-12-14-ttv488-ac3/proxy-ac3-run2.log`, clock as printed in
    the log): the last `verified piece=` is line 14055 (11:40:55.701); line 14138 (11:40:57.472) is `upload limit -> 8 KB/s (nothing anybody asked
    for is missing ...)`, the reason returned only when every active torrent has `hasUnmetDemand === false` (`torrent-pool.js:455-457`), and the
    line is written only when the limit changes (`torrent-pool.js:1838-1843`); no later `upload limit ->` line exists. The last
    `the swarm is told, for "Firefly.S01E01...": ahead 4 zone(s) 2622MB` is line 19043 (11:44:21.285), written on change
    (`torrent-pool.js:1764-1766`), and no `nobody wants file` line follows it (the last of them is line 13990, 11:40:54.126, before the last verified piece): the
    page's windows stayed stated. All 2064 `downloaded N MB/s` lines after line 19043 say `0.00`. So a paused single-viewer page leaves windows
    stated and all of them held: `hasUnmetDemand` false. Not measured: a page paused while its `NEAR` windows are still partly missing (the
    signal is true until they are held, by the code in fact 11), and a paused page beside a second viewer (its windows become `TAIL`, not counted).
13. How WebTorrent decides an address is accepted (`lib/torrent.js`, 2.8.5): `addPeer` (`1036-1074`) returns `false` for an address that
    `addrToIPPort` rejects (`1045-1049`) or that the blocklist holds (`1056-1060`), else returns `!!_addPeer(...)`; `_addPeer` (`1076-1120`)
    returns `null` for a destroyed torrent (`1077-1080`), an address `_validAddr` rejects (`1081-1085`), an id already in `_peers` (`1087-1092`)
    and a paused torrent (`1093-1098`), and only after these builds the `Peer`, registers it and pushes it (`1116`). A push to `_queue` is
    therefore the one point at which an address is known to be accepted; the string passed to `addPeer` is not.

## Decisions

### D1. Where the code lives

A new module `services/torrent/dial-queue.js` with no WebTorrent import, called from `torrent-pool.js` at the two
sites where the other two wrappers are installed. `torrent-pool.js` is 2 741 lines; `dials.js` is the precedent for a
file the worker's memory line reads before the pool loads (its header). The wrappers take the torrent as an argument.
Logging goes through a `log` argument (default none) so the module imports no logger and tests pass a fake.
The clock is an argument `now` (default `() => performance.now()`).

### D2. What is stamped, and how

Per torrent, `measureDialQueue(torrent, { log, now, collect, heapUsed, viewerWaits })` (once per torrent, a `WeakSet` guard like
`limitDialsToConnectionLimit`) installs:

1. `torrent._queue.push`: an own-property wrapper on the array that, for every pushed `Peer`, records in a `WeakMap<Peer, { at, origin }>`
   the clock reading `at` and `origin`, and, when the peer's `addr` is a string, creates the address record in `addresses` if it has none. `origin`
   is `s` while a wrapped `addPeer` call is on the stack (a source report), else `r` (a WebTorrent re-add, fact 4); for `s` the record's
   `reportedAt` is set to `at`. Exact, because `_addPeer` pushes synchronously and only for an accepted address (facts 1 and 13). This is the
   only place that creates a record on a push, so an address WebTorrent refused never gets one.
2. `torrent.addPeer`: an own-property wrapper that, for a string address, reads the clock `at` before the call, calls the original with
   `origin = 's'` set for the call, and, when the original returned `false` (WebTorrent refused it: invalid, blocked, duplicate, paused,
   fact 13) and the address already has a record, sets that record's `reportedAt = at`. A source repeating a known address is a report, and the
   fix candidate "dropped when no source repeated it" needs that time; the reason for the refusal is not told apart. A refused address with no
   record makes none, and no time is kept for it.
3. `torrent._drain`, installed after `limitDialsToConnectionLimit` and `dropRemovedPeersFromQueue`, so it is the
   outermost wrapper: it reads `next = this._queue?.[0]` and `destroyedBefore = next?.destroyed`, calls the inner
   `_drain`, and treats the call as a dial taken exactly when `next`, not `destroyedBefore`, now has `conn`
   (`_drain` sets `peer.conn` and nothing else does, fact 2). A held-back or refused drain leaves `conn` unset and
   records nothing. After the call it also runs the burst check of D5.

A dial taken is recorded as: `ageMs = takenAt - stamp.at` (null when the entry has no stamp), `before` = the number of
earlier dials of this address in `addresses` (then incremented; since meta#498 `end-re-add-rounds` D2 a refused re-add deletes the record, so it counts the dials since the latest record was made), `sinceReportMs = takenAt - reportedAt` (null when no
source ever reported it), the `origin`, the transport (`peer.type`: `utpOutgoing` is `U`, `tcpOutgoing` is `T`), and
`takenAt`. The record of the address is looked up at the take, and created there only for an entry that was queued before the install (it was
accepted by WebTorrent too, fact 13).

### D3. How a dial's outcome is observed

At the moment the dial is recorded, the wrapper adds to that one `Peer` object (it is dialled once; a re-add is a new
object): `peer.once('connect', ...)` and an own-property `peer.destroy` that records the outcome then calls the original.
One outcome per dial (a `settled` flag):

| Outcome | Code | Seen as |
| --- | --- | --- |
| connected | `c` | the peer's `connect` event (`peer.js:75`) |
| connect timeout | `o` | `destroy(err)` before any connect with `err.message === 'connect timeout'` (`peer.js:264`) |
| error | `e` | `destroy(err)` before any connect with any other `err`; the code is `err.code ?? err.message` |
| dropped | `d` | `destroy()` before any connect with no `err` (removal, leave, torrent destroy): not a verdict on the address |

`dialMs = settledAt - takenAt`. A `destroy` after `connect` changes nothing (the dial already settled as `c`). The
outcome is taken from `destroy`'s own argument, so the record is made before the original runs `removePeer` and its
`_drain`; the next dial therefore starts after the failed one is recorded.

### D4. Log form: one line per memory-line write, not one line per dial

Fact 5: at least 23 800 dials per hour (AC-3 run 2) and 28 300 (AC-1 run). One line per dial doubles the log (fact 6: 26 000
lines per hour in AC-1, 92 993 lines in 3.1 h). One counter line cannot give "the success share split at the median queue
age", which needs each dial's age. So:

- Each dial that settles adds a packed token to a per-torrent window list. `reportDialQueue(torrent)` runs inside the
  worker's `readExtra` (so it runs exactly when the memory line is written, fact 7, with no new timer) and writes one
  `dial-queue: ... window` line carrying the counts and all tokens, then empties the list. An empty window writes nothing.
- Token: `age.since.before.code.dur` where `age` and `since` are integer milliseconds (`-` when null), `before` is the
  count, `code` is three letters, origin (`s` or `r`) then transport (`U` or `T`) then outcome (`c`, `o`, `e`, `d`), and
  `dur` is `dialMs`. Example: `97412.10800123.2.rUo.5003`.
- Size: a token is `7 + a + s + b + d` characters, where `a`, `s`, `b`, `d` are the digit counts of `age`, `since`, `before` and `dur` (`-` counts 1),
  the 7 being four dots and three letters. It has no fixed upper bound: `age` and `since` are milliseconds on the torrent's own clock. For
  `age` and `since` below 10^8 ms (27.8 h), `before` below 100 and `dur` below 10^4 ms (a dial in progress lasts at most 5 s, fact 3) it is at most
  `7 + 8 + 8 + 2 + 4 = 29` characters, 30 with the separating space; one more digit in any field adds one character. The AC-1 pause is
  3 h 5 min = 1.11 x 10^7 ms, 8 digits. At the lower bound of fact 5 (23 800 per hour) that is 0.71 MB per hour (23 800 x 30 bytes), 10% of the
  7.0 MB per hour of AC-3 run 2; for 3 h 5 min about 2.2 MB. The window list holds the dials of one memory-line interval (60 s in the paused
  hours, fact 7), at the lower bound 400 entries (23 800 / 3 600 x 60 = 397).
- Cumulative counters (taken, per outcome, repeats, address records) go on the memory line (spec `worker-memory-line`); two
  consecutive memory lines give the dial rate without parsing tokens.

### D5. Resume burst: the rule and the three lines

A resume is an event of the data, not of a clock: the torrent verifies a piece after a gap that is longer than every earlier
gap between two verified pieces of that torrent in this worker. No threshold is chosen: the pause of AC-1 is the longest gap by
construction, shorter stalls before it are earlier records and write a line too (a few; the count of records of n gaps grows
like ln n), and the analysis takes the line with the largest gap.

State per torrent: `lastVerifiedAt` (null until the first verified piece), `connsAtLastVerified`, `longestGapMs` (0), `burst`.

`noteVerifiedForDialQueue(torrent, { askedAgoMs })`, called from the pool's existing `verified` handler with
`pieceTiming?.askedAgoMs ?? 0`:

1. If `lastVerifiedAt !== null` and `gap = now - lastVerifiedAt > longestGapMs`: a resume. If an earlier `burst` is still
   open, write its `resume: the previous burst never reached` line. Open a new `burst` with `target = connsAtLastVerified`,
   `startedAt = max(lastVerifiedAt, now - askedAgoMs)` (the piece's first block was asked then; the viewer's demand cannot be
   earlier than that), `peak = torrent._numConns`. Write the `resume: first piece after` line. Check the target at once.
   Set `longestGapMs = gap`.
2. Always: `lastVerifiedAt = now`, `connsAtLastVerified = torrent._numConns`.

The target is checked, and `peak` raised, in the outer `_drain` wrapper (D2, runs on every peer added or removed), in the `connect`
listener of each dialled peer (D3), at the start of `noteVerifiedForDialQueue` (the verified handler, before a burst is replaced) and when
`openBurst` opens a burst ("Check the target at once" above). The first time `torrent._numConns >= target` the `resume: connected count reached` line is written
with `T = now - startedAt` and the burst closes. Connections that arrive incoming and raise `_numConns` are seen at the next of those
two points (the resolution of the reading).

While a burst is open, every window line carries `resume +T s` (`T = now - startedAt`), so the dials of the burst can be selected.

Pre-pause count: `connsAtLastVerified` is the `_numConns` at the last verified piece before the gap, which is the "connection count seen
before the pause" of AC-1 (one reading at the moment data stopped; the memory lines before it give the spread, 12-28 in the first
26 minutes of the AC-1 run).

### D6. Heap bytes per queued entry

Method: a controlled allocation of clones of the real queue entries, read with `v8.getHeapStatistics().used_heap_size` between
full collections. Three reasons not to take a heap snapshot: a snapshot stops the thread for as long as it takes to write
(`memory-report.js:496-501`: 524 MB stopped the thread 4.4 s), attributes a peer that sits in both `_peers` and `_queue` to the torrent
by dominator (no retained size for the queue alone), and needs an offline analyser to turn into a number. Dividing the whole heap
is what the issue forbids.

`measureQueuedEntryHeap(torrent, { collect, heapUsed, now })`, all synchronous (nothing else runs on the thread between the
readings, so the delta is the clones):

1. `collect(); a = heapUsed(); collect(); b = heapUsed();` (`b - a` is the noise: two collections with nothing between).
2. Build `scratch = { _peers: new Map(), _queue: [], _peersLength: 0, _numConns: 0 }`. For each entry of `torrent._queue` (M of them):
   `Peer = entry.constructor`; `make = entry.type === 'utpOutgoing' ? Peer.createUTPOutgoingPeer : Peer.createTCPOutgoingPeer`;
   `addr` is a fresh copy of `entry.addr` (`Buffer.from(entry.addr, 'latin1').toString('latin1')`, so the string is counted);
   `peer = make(addr, scratch, torrent.client.throttleGroups, entry.source)`; `torrent._registerPeer.call(scratch, peer)`;
   `scratch._queue.push(peer)`. This is `_addPeer` (`torrent.js:1076-1117`) without the `_drain`, so the clone holds what a queued entry
   holds: the `Peer`, its listeners (`_registerPeer`, `1183-1214`), the address string, one `_peers` slot, one `_queue` slot. It starts no
   timer and no socket; the `_drain` that dials is never called on it.
3. `collect(); c = heapUsed();` then `scratch = null`. Bytes per entry = `(c - b) / M`; the line also gives `c - b`, `M` and `b - a`.

`collect` is `vm.runInNewContext('gc')` after `v8.setFlagsFromString('--expose-gc')` (calibration, fact 9, ran in a worker thread on
Node 24.23.0), with `{ type: 'major', execution: 'sync' }`. Where that gives no function the module writes the `not measured` line once per torrent.

When: at each `reportDialQueue` call (a memory-line write) in which all four hold, tested in this order, the cheap ones first:

1. a piece was verified (`lastVerifiedAt !== null`);
2. the open gap is longer than any earlier one (`now - lastVerifiedAt > longestGapMs`), so the torrent has gone without data for longer than it
   ever has, not merely between two pieces;
3. the queue is not empty;
4. `viewerWaits()` is false: no viewer of any torrent of this worker waits for bytes.

The `not measured` line (no collector) is written under the same four conditions, so it also never appears while a viewer waits.

Conditions 1-3 alone are wrong, and that is why condition 4 exists (review of #95, round 1). `longestGapMs` starts at 0, so right after the first
verified piece condition 2 is true until the second piece arrives, which is the first-frame wait; and a stall during playback is a gap that
sets a new longest one, so conditions 1-3 are true during it too. In both a viewer waits for bytes and the reading (three forced major
collections and the clones, on the thread that serves bytes, 5-6 ms for 800 entries in calibration, fact 9) would be on the viewer's wait.
Conditions 1 and 2 stay, because condition 4 alone is true whenever the cushion is held, also in the middle of playback; the reading is meant
for a torrent that has gone idle on its own data.

The signal, `viewerWaits`, is an option of `measureDialQueue`, a function with no argument that returns a boolean. The pool passes, at both
`client.add` sites, `viewerWaits: () => anyUnmetDemand()`, a new function of `download/registry.js` that is true when any live torrent's
`selection.hasUrgentMissing()` is true (the same question `reconcileAll` asks across `live`, `registry.js:264`; a live read, not the copied
property `torrent.hasUnmetDemand`, fact 11). It asks every torrent, not this one, because the reading stops the one worker thread that serves
every torrent: three forced major collections of the whole isolate heap (`worker.js:797` runs `reportDialQueue` for every torrent), and the
registry's header says this question is not per torrent (`registry.js:9-13`). Review of #96, round 2, correctness. The module imports nothing from the download layer, as for the clock and the collector, so checks
inject a fake. Why this signal, by the facts:

| State of the page (one torrent; with several, the reading runs only when every row is false) | What the register holds | `hasUrgentMissing` of its selection | Reading |
| --- | --- | --- | --- |
| Torrent added, nothing stated yet | empty | false (`registry.js:186-188`) | not reached: no piece is verified before a statement (fact 10), condition 1 |
| First-frame wait, a piece or more verified | `NEAR` zones of the cushion, not all held | true | no |
| Playing, cushion held | windows stated, `NEAR` and `AHEAD` held | false | only if conditions 1-3 hold, i.e. data has stopped for longer than ever |
| Stalled mid-playback (or after a seek) | `NEAR` or `AHEAD` pieces missing | true | no |
| Paused, one viewer | windows stay stated and become held (fact 12) | false | yes |
| Paused beside a second viewer of the same torrent | the paused viewer's windows become `TAIL` (fact 10) | not counted; the other viewer's own windows count | only while the other viewer does not wait |

Limits, said as limits. 1. The signal can be false for a viewer who asks right after the reading started. The reading is synchronous and nothing
changes during it, so that viewer waits at most the reading's own `took ... ms`, which every heap line logs. 2. The signal can be true when
no viewer reads the missing bytes yet (a `NEAR` piece nobody has read); that only skips a reading, and in the pause of AC-1 all windows are
held (fact 12). 3. A stall that has another cause than missing bytes (the encoder) leaves the signal false and the reading runs; the viewer does
not wait for bytes then. Fails closed: when the option is absent the module treats a viewer as waiting and never runs the
reading; when `viewerWaits` throws the reading is skipped and the line `heap per queued entry: failed, <message>` is written, as for a
failure of the reading.

The cost per reading is logged (`took ... ms`): in calibration 5-6 ms for three collections of a 14 MB heap with 800 clones; the host figure comes
from the first lines. The readings repeat each minute of the pause with a growing `M` (153 to 775 in AC-1), so the series also shows whether
`c - b` is linear in `M` (a fixed term would show as a non-zero intercept). The first reading of a worker includes one-off warm-up (fact 9); the
analysis takes the median of all readings.

### D7. What the later fix needs, and what AC-1 therefore logs

| Fix candidate (meta#498 "How it is solved") | Quantity | Where it is logged |
| --- | --- | --- |
| dial the newest addresses first | success per queue age | token `age`, `code` |
| drop an entry no source has repeated within its announce interval | success per time since a source last reported the address; how often sources repeat | token `since`; `s` and `r` tokens |
| bound the queue to the addresses the sources still report | the count of distinct addresses, repeats against first dials | `address records`, token `before`, `origin` |
| stop re-adding dead addresses (fact 4, a reading) | share of dials that are repeats, and their success | token `before`, `origin`, `code` |
| memory (H2) | bytes per queued entry and the queue growth | the heap line, `queue N` of the memory line |

### D8. The AC-1 numbers, exactly

Input: the log of the paused run. The pause is the burst line with the largest `G` in `resume: first piece after <G>s`: it ends
at that line's time and starts `G` seconds before. Use the `dial-queue: ... window` lines whose time minus their `window <S>s` is not
before the pause start and whose time is not after the burst line. Cut tokens out of them.

1. Dial set: tokens with `age` not `-` and outcome `c`, `o` or `e` (`d` is not a verdict on the address and is counted apart).
2. Success share split at the median queue age: sort the ages; `M = ages[floor((n - 1) / 2)]` (lower median); younger half = age <= `M`,
   older half = age > `M`; `share = c / (c + o + e)` in each half; `se = sqrt(p_o(1 - p_o)/n_o + p_y(1 - p_y)/n_y)`. A lower share for the older half
   by more than `se` confirms H1 (meta#498: "A lower success share for the older half confirms H1"; "a fitted term smaller than its own standard error
   is left out", torrent-tv AGENTS.md). Repeat for `before = 0` and `before >= 1` alone and for `origin` `s` and `r` alone, to see whether the
   age or the repeat status carries a difference.
3. Time from resume to the pre-pause connection count: the `resume: connected count reached <p> after <T>s` line that follows the burst
   line, `T` seconds, `p` printed in the burst line; if the burst is replaced or the run ends first, the `never reached` line's highest count and the
   `numConns` of the memory lines after the burst line. Also the same split of step 2 over the tokens of windows tagged `resume +T s`.
4. Heap bytes per queued entry: median of `<per> B per entry` over the `heap per queued entry` lines of the pause. H2 per day:
   `per x (queue growth per hour) x 24`, the growth from the `queue N` of the first and the last memory line of the pause; give it beside the
   worker `heap=` of the memory line. Note: the instrument's own address records (`address records A`, one small object per distinct address)
   are part of the run's heap growth, so the run's heap growth is not comparable with the two earlier runs; H2 uses the clone figure.
5. Rates (checks fact 5): dials per hour from the `taken` counters of two memory lines; mean `dur` and the largest `dur` from the tokens (the bound
   assumed 5 s); the share of repeat dials among `taken`; `address records` against `queue`.

## Alternatives rejected

- One log line per dial: doubles the log (D4).
- Aggregated counters with fixed age buckets: bucket edges are chosen numbers, and the median split is not recoverable.
- Median split computed in the worker per window: a per-window median is not the median of the pause, and a rerun costs 3 h 5 min.
- Heap snapshot, or whole-heap division: D6.
- A resume taken from the viewer's play event: the worker sees no such event in these runs; the data gap is the event it does see
  (fact 8). A periodic poll of `downloaded` would need a chosen period.
- Putting the code in `torrent-pool.js`: size (D1).
- The data gap alone as the gate for the heap reading (the first form of D6): wrong during the first-frame wait and a stall (D6).
- Reading `torrent.hasUnmetDemand`, the property the pool copies on its timer (`torrent-pool.js:391`): as old as the last tick, so it can say
  "no demand" for a viewer that asked after it. The function is a live read.
- Passing the whole `DemandRegister` or `isWanted` to the module: `isWanted` is false for a page that is closed and true for every torrent
  without metadata (`torrent-pool.js:1218-1226`), which is not the question; the module needs one boolean.
- A cap on `addresses`: a chosen number (torrent-tv AGENTS.md, "No chosen weights, thresholds").

## Not measured

1. Whether a connected socket completes the handshake and holds a wire: a handshake-stage failure counts as connected.
2. The source (`tracker`, `dht`, `ut_pex`, `lsd`, `manual`, `rejoin`) of each report: `peer.source` exists (`peer.js:331,407`) but the
   fix candidates above do not need it yet; it is one letter more per token if the numbers ask for it.
3. Time to first byte after resume against the viewer's wait: the existing `verified piece=... first block asked N s before` lines give it.

## Risks

1. The wrappers add own properties to `Peer` and `_queue`. Mitigation: they call the original and return its result; tests pin that queue order, drains and `removePeer` are unchanged.
2. `heapUsed` after a forced collection depends on nothing else allocating on the thread; the readings are synchronous, and the noise term `b - a` is logged beside each reading.
3. The window list is emptied at every memory-line write. The address map holds one record per distinct address WebTorrent accepted into this torrent's
   queue (the push of fact 13), plus an address dialled from an entry queued before the install; an address WebTorrent refused never gets a record. Its
   size was therefore the number of distinct accepted addresses over the torrent's life (since `end-re-add-rounds` D2 it counts the addresses in a retry round or connected: a refused re-add deletes the record), the population H2 studies, and is written as `address
   records` on the memory line. It has no cap (a cap is a chosen number); the growth is that of the accepted addresses, each of which already cost
   WebTorrent a `Peer` in `_peers` when accepted. The per-record cost is not measured here. Whether the module stays after AC-1 is decided with the fix.
4. Records are released with the torrent. All state, the address records included, is reachable only through `states`, a `WeakMap` keyed by the
   torrent (`dial-queue.js`, module level), and through the wrappers that are own properties of the torrent and its `_queue`; the module holds no
   address at module level. WebTorrent sets `_queue` and `_peers` to `null` at destroy (`torrent.js:1030-1033`); the records are collectable once the
   pool and WebTorrent drop the torrent object, and `describeQueueDials` counts only `pool.client.torrents`, so a removed torrent's records leave the
   memory line when it is removed.
5. The signal of the gate can be wrong in the two ways of the limits of D6. Mitigation: the reading's `took` is logged on every line; the heap
   line is written only in a pause, so a viewer would meet it only by asking within `took` of its start.
