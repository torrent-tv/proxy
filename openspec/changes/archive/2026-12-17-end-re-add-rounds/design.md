# Design: end WebTorrent's endless re-add of a failed address (meta#498, AC-2 and AC-3)

## Facts

Line numbers are WebTorrent 2.8.5 `node_modules/webtorrent/lib/`. "The pause" is the AC-1 window of meta#498 comment
7712976387: last verified piece 17:13:55.280 to resume 20:13:36.113 UTC, log
`logs/session-logs-2026-12-14-ttv498-ac1/proxy-ac1.log` (on the owner's Mac). "Tokens" are the dial tokens of the
`dial-queue: ... window` lines whose time minus their window is not before the pause start and whose time is not after its end
(design D8 of `dial-queue-age-measure`); outcome `d` is left out, as in D8. 95 145 tokens, the same count as the comment.

1. Re-add after a close (`torrent.js:2122-2150`). `_drain` registers `conn.on('close')` on every dial. On close, when
   `peer.retries < RECONNECT_WAIT.length` (`RECONNECT_WAIT = [1_000, 5_000, 15_000]`, `torrent.js:93`) it calls
   `_addPeer(peer.addr, type, peer.source)` after `RECONNECT_WAIT[peer.retries]` ms and sets `newPeer.retries = peer.retries + 1`
   (`2147-2149`), with `type` `utp` for an IPv4 host when `client.utp` is on (`2146`). When `peer.retries >= 3` and `client.utp`
   is on it calls `_addPeer(peer.addr, 'tcp', peer.source)` at once and sets `newPeer.retries = 0` (`2125-2128`). Only with uTP
   off does it stop (`2129-2133`, "will not re-add (max 3 attempts)").
2. So with uTP on a round is: the dial of a reported address (retries 0), three re-adds (retries 1, 2, 3), one TCP fallback
   (retries 0); the fallback's close re-adds with retries 1 and the round repeats without end. The fallback (`2128`) is the
   only re-add that leaves `retries` at 0; `peer.js:231` also sets `retries = 0`, but only on a received handshake, i.e. after a
   connect.
3. A `Peer` starts with `retries = 0` (`peer.js:59`). `addPeer` (`1036-1074`) is what every source calls: tracker and DHT
   through the discovery `peer` event (`434`), PEX (`1362`), manual addresses (`408`) and the pool's rejoin
   (`services/torrent/torrent-pool.js:872`). The close handler calls `_addPeer` directly (`2127`, `2148`). The measurement already
   tells these apart: origin `s` inside a wrapped `addPeer`, else `r` (`services/torrent/dial-queue.js`, `wrapPush`, `wrapAddPeer`).
4. `_addPeer` returns `null` for a duplicate, a paused or a destroyed torrent and an invalid address (`1076-1098`); both re-add
   sites only act on a non-null result (`2128`, `2149`). When the close handler runs, the peer has already left `_peers`:
   `Peer.destroy` calls `swarm.removePeer` (`peer.js:304`), which deletes it (`torrent.js:1230-1231`).
5. uTP is on in the proxy: 73 206 of the 95 145 tokens are uTP (`U`), 21 939 TCP (`T`). Re-adds fill the dials: 92 405 tokens
   have origin `r`, 2 740 origin `s`.
6. Memory lines at the pause bounds: 17:13:55.274 `numConns 20`, `queue 51`, `dialling 35 in all`, `address records 146`;
   20:13:11.330 `numConns 22`, `queue 467`, `dialling 33 in all`, `address records 587`. Records grew by 441, the queue by
   416; `held back ... at the connection limit 55` (17:14:06.850). Queue growth 137.9 per hour (comment, item 4).
7. Success share `c/(c+o+e)` of the tokens by time since a source last reported the address (`since`), split at the lower median
   of queue age over all tokens (33 483 ms, comment item 2). Band edges are quantiles of `since` (10%, 25%, 50%), not chosen
   values.

   | since (ms) | younger half | older half |
   | --- | --- | --- |
   | 0 - 32 724 | 766/6 244 = 0.1227 | 454/3 267 = 0.1390 |
   | 32 725 - 372 111 | 599/9 234 = 0.0649 | 417/5 032 = 0.0829 |
   | 372 112 - 1 853 465 | 290/16 904 = 0.0172 | 184/6 885 = 0.0267 |
   | above 1 853 465 | 179/15 192 = 0.0118 | 199/32 387 = 0.0061 |

   By `before` (earlier dials of the address) the share is flat: 0.0256 (0) to 0.0310 (100-199) and 0.0401 (200 and more).
8. Tokens with `since` at most one round span (8): 13 378 dials, 1 673 connected (0.1251); split at their own lower median age
   (29 745 ms): younger 798/6 689 = 0.1193, older 875/6 689 = 0.1308. Tokens with `since` above it: 81 767 dials, 1 415
   connected (0.0173).
9. One round span: the waits `1 + 5 + 15 = 21 s` (fact 1) plus five dials, each at most 5 560 ms (largest `dur` of the pause,
   comment item 5): 48.8 s, plus time in the queue.
10. Discovery cadence in the pause: each of the five trackers announced 179-180 times in 2.99 h (`announce http://...` lines),
    one announce per 60 s, all five within 0.1 s of each other (16:51:56.566-.652); the tracker answers `seeders=40 leechers=4`.
    DHT re-announces every 15 min plus up to 20% (`torrent-discovery` 11.0.21 `index.js:31,202`), PEX sends every 65 s
    (`ut_pex` 4.0.4 `index.js:8`). `bittorrent-tracker` 11.2.3 keeps no announce interval as a number: `tracker.js:20` stores the
    timer handle, `http-tracker.js:193` passes the answer's `interval` straight to `setInterval`.

The token counts above were computed from the log with a one-off script that parses the window lines as D8 says; it is not kept.

## Root cause (5 Whys)

1. Why does the queue grow while the connection count holds at about 18? Because nearly every address WebTorrent accepted
   stays in it: records +441, queue +416, connected plus dialling 55 at both ends (fact 6). The queue is the accepted addresses
   minus the few connected, dialling or waiting to be re-added.
2. Why does an accepted address stay? Each dial that ends closes its connection, and the close re-queues the address
   (fact 1): one push per dial taken, so dialling does not shrink the queue, and new addresses from DHT add to it.
3. Why does the re-queueing never end? With uTP on, the round ends in a TCP fallback with `retries = 0`, and its close
   starts the next round (fact 2). The stop at `2129-2133` exists only for uTP off; the proxy has uTP on (fact 5).
4. Why does no source information stop it? A source report of an address that is queued is refused as a duplicate
   (`torrent.js:1087-1092`); nothing in WebTorrent compares an address with what the sources report now.
5. Why is the older half less successful, and 99.5% of dials repeats? Because the dials are mostly re-adds of addresses no
   source has reported for a long time; success falls with `since` from 0.1227 to 0.0061 (fact 7), and old queue entries are
   more often stale (32 387 older against 15 192 younger tokens above 1 853 465 ms). Within each `since` band the older half
   is not lower in the three bands where most connects are, so queue age itself is not the cause.

Root cause: `torrent.js:2125-2128` re-adds the TCP fallback with `retries = 0`, which turns WebTorrent's bounded retry round into
an endless loop for every address it ever accepted, independent of whether any source still reports it.

## Decision

### D1. Refuse the re-add that would start a second round, until a source reports the address again

`limitReAddRounds(torrent)` in `services/torrent/dial-queue.js` wraps the torrent's own `_addPeer` once. A call is a re-add when
its first argument is a string and no wrapped `addPeer` call is on the stack (the measurement's `reporting` flag, fact 3).
For a re-add of address `A` it reads `A`'s record and refuses when the torrent is neither destroyed nor paused, `_peers` has no
entry for `A`, `roundEndedAt` is set and no source reported `A` after it (`reportedAt === null || reportedAt < roundEndedAt`).
The first three conditions keep the refusal to calls WebTorrent would accept: `_addPeer` itself refuses a destroyed or paused
torrent and an address `_peers` holds (`lib/torrent.js` 1076-1120). The wrapper leaves those calls to WebTorrent, so the
refusal count and the address's record follow only re-adds that would start a round (review of torrent-tv/proxy#97,
finding 1). With the close handler and reports alone, a second peer of `A` in `_peers` after `A`'s round end is not reached
(test writer, round 2): two interleaved chains end with one refused and the other passed through with no record; the
`_peers` condition is still needed: an incoming connection puts its `remoteAddress:remotePort` into `_peers`
(`lib/conn-pool.js` 138-150, `_addIncomingPeer` at `lib/torrent.js` 1171-1178, `lib/peer.js` 390-392), and the uTP server
listens on the TCP port (`lib/conn-pool.js` 61-68), so a remote client that sends uTP from its listening port gives an
incoming peer whose id equals `A` (assumption, not measured; review round 2 of torrent-tv/proxy#97). A re-add while that
peer is connected passes through and keeps `A`'s record. A re-add of an address with no record passes through. A refusal returns `null` without calling the original, deletes `A`'s
record, and counts one `refused`. Otherwise it calls the original and returns its result; a non-null result counts one
`admitted`. Reports and anything that is not a string go to the original untouched.

`roundEndedAt` is set when a dial settles as connect timeout (`o`) or error (`e`) and the dialled peer had origin `r` and
`retries === 0` when it settled: WebTorrent's TCP fallback (fact 2). It is set to the time that dial was taken. It is
cleared when a dial of `A` connects. A report sets `reportedAt` as the measurement already does (accepted push of origin `s`,
or a refused `addPeer` of an address with a record). A dial that settles as dropped (`d`) changes nothing (not a verdict).

`retries` is read at the settle, not at the take: `_addPeer` may dial synchronously inside the call, before the close handler
assigns `retries` (`2128`, `2149`); a dial settles later, on a timer or a socket event.

Why this is the root-cause fix: it removes exactly the restart of fact 2 and nothing else. A reported address keeps WebTorrent's
full round: four uTP dials and the TCP fallback, with the 1, 5 and 15 s waits. A peer that connected keeps being re-added after
each close, as today. An address a source reports again (a tracker every 60 s, fact 10) gets a new round from that report.
The rule needs no number: the end of a round is WebTorrent's own marker (`retries = 0` on a re-add), and the start of the next
is an event, the report.

### D2. A refused address leaves the torrent with its record

After a refusal nothing in the torrent holds `A`: the peer left `_peers` before the close handler ran (fact 4), D1 refuses only
while `_peers` has no other entry for `A`, so the queue holds no entry for it, and its record is deleted. Its next report finds no record and no `_peers` entry, so WebTorrent accepts it,
the push creates a new record (origin `s`) and the round starts again. So `address records` on the memory line counts the
addresses in a round or connected, not every address ever accepted. Consequence for the measurement: the token field `before`
counts the dials since the address's record was made, not since the torrent was added.

### D3. The field line

The memory line gets the clause `queue re-adds: admitted <A>, refused <F>`, summed over the live torrents, after
`queue dials: ...`. The fix works in a paused run when `refused` grows while `queue <N>` and `address records <R>` stay
flat; without the fix `refused` stays 0. Two memory lines give the refusal rate. No line per refusal: refusals follow dial
ends, which ran at 31 851 dials per hour in the pause (comment item 5).

## Why the fix meets AC-2 and AC-3

AC-2 (older half not below 0.0386). After the fix, an address whose dials fail is dialled only inside a round that a report
started, so its `since` at a dial is at most one round span plus queue time (fact 9). In AC-1 those dials (fact 8) connected
at 0.1308 in the older half and 0.1193 in the younger; in the two lowest-`since` bands of fact 7 the lowest half is 0.0649
(n 9 234; se `sqrt(0.0649 * 0.9351 / 9234)` = 0.0026), 10 se above 0.0386. The dials of addresses above that span, 81 767
at 0.0173 (fact 8), are the ones the fix removes, except re-adds of a peer that connected (kept, D1).
Assumption, not measured: the success share of re-adds of a peer that connected before. The tokens do not carry the previous
outcome. The AC-2 run settles it: the older half's share is read directly.

AC-3 (queue at the end of the pause not above its highest in the first 30 min). An entry is in the queue only inside a round
started by a report or a connect (D1), so the queue holds at most the addresses reported or connected within the last round
span plus queue time; the term that grew it, addresses ever accepted (fact 6, +441 in the pause), no longer enters. With no
growth term, the end reading is one more draw of the same steady level the first 30 minutes sampled, and the pause starts
with the backlog left by playback (`queue 51` at 17:13:55), which the fix drains in its first rounds.
Risk, said as a risk: a steady level still fluctuates; DHT answers arrive every 15-18 min (fact 10) and each starts rounds for
the addresses it reports. If the last memory line of the pause falls in such a burst and no memory line of the first 30 min
did, AC-3 can fail with no growth; the AC-3 check then shows it as one high reading against a flat series, and the series of
`queue N` over the pause is reported beside the verdict.

## Alternatives, by the five answers

| Option | What the viewer gets | Cost to build | Cost to maintain | Numbers | Undo |
| --- | --- | --- | --- | --- | --- |
| D1 (chosen) | queue stops growing; dials go to addresses reported within a round, 0.1251 success in AC-1 against 0.0325 for all | one wrapper and two state fields in `dial-queue.js`, two calls in the pool, one clause | pinned to `torrent.js:2122-2150` and `peer.js:59,231` by a test that reads the installed source | AC-2: 0.1193/0.1308 halves (fact 8); AC-3: no growth term | remove the two pool calls |
| Dial the newest addresses first (LIFO) | the re-add of a just-failed address is the newest push, so it is dialled first; stale addresses are still kept | wrap `_drain` to pop | low | within each `since` band age does not lower the share (fact 7), so LIFO does not raise it; the queue still grows 137.9/h: fails AC-3 | remove the wrapper |
| Drop an entry no source repeated within its announce interval | as D1 for tracker addresses (60 s); a DHT-only address is kept 18 min | per-source interval: tracker intervals are not kept as numbers (fact 10), the discovery `peer` event does not name the tracker; a time check per drain | three libraries' internals | dials with `since` 372 112-1 853 465 ms that this keeps have an older half of 0.0267, below 0.0386: AC-2 at risk | remove the wrapper |
| Bound the queue to the addresses the sources still report | "still" needs a definition: by interval it is the row above; by event it is D1 | - | - | - | - |
| Refuse every re-add after a failed dial | loses the TCP fallback inside a round: fresh TCP dials connected at 0.1848 (219/1 185, `since <= age`) | as D1 | as D1 | removes connects D1 keeps | as D1 |
| Patch `torrent.js:2125-2128` in `node_modules` | as D1 | a patch step the repository does not have; the measurement's report times are not visible there | re-applied per WebTorrent version | as D1 | remove the patch |

## Risks

1. Connection count during a pause and at resume. The 81 767 stale dials of AC-1 gave 1 415 connects (fact 8), 46% of the
   pause's 3 088. D1 keeps those whose previous dial connected; how many that is, is not measured. If the pause's median
   `numConns` falls below AC-1's 18, refill after a resume may take longer. The AC-2 run reports the median `numConns` of the
   pause and, when a resume burst occurs, its `resume: connected count reached ... after <T>s` line, beside AC-1's.
2. A later WebTorrent version may change the round. A test reads the installed `lib/torrent.js` and `lib/peer.js` and fails
   when `RECONNECT_WAIT`, the fallback with `retries = 0`, or the `retries = 0` reset change.
3. The wrapper sits on `_addPeer`, which `addPeer` also calls. A report passes through unchanged because the `reporting` flag
   is set for the whole `addPeer` call (fact 3).

## Not measured

1. The success share of re-adds of a peer that connected before (AC-2 run).
2. How long a round takes in the queue after the fix (the token `age` of the AC-2 run gives it).
