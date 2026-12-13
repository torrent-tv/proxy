# Tasks: The torrent thread's memory line counts its peers by state

Parent: torrent-tv/meta#477. Branch `feat/ttv-477-peer-census`.

## 1. Code

- [ ] 1.1 `services/torrent/worker/held-objects.js`: a pure census of live torrents' peers, read-only, first-seen
  ages in a `WeakMap`; `describeHeldObjects` prints it.
- [ ] 1.2 `services/torrent/worker/worker.js`: pass the live torrents and the clock to the census.
- [ ] 1.3 A changeset for the proxy (`.changeset/`, lower-case file name).

## 2. Test plan

Written by the test writer. Test file: `test/no-torrent/held-objects.test.js` (extended). The tests are marked
`todo: 'AC-peer-census'`; the commit that writes the census removes the marks.

### 2.1 Scope and risk

- In scope: `services/torrent/worker/held-objects.js` (`describePeerCensus`, and `describeHeldObjects` gaining a
  `peers` input). Level: unit, plain fake objects shaped like WebTorrent 2.8.5's `Torrent` (`_peers` a `Map`, `wires`,
  `_queue`, `_numConns`) and `Peer` (`type`, `conn`, `wire`, `destroyed`).
- Out of scope: `worker.js:788` wiring (task 1.2; it calls the two functions and no test starts the worker, which
  would start a torrent client); WebTorrent's own timeouts (the census only reads).
- Torrent safety: the test imports only `held-objects.js` and `destroyed-torrents.js`; no WebTorrent, pool, DHT,
  tracker or socket; it runs under `refuse-torrent.cjs`. High risk is the age rule (it picks the fix) and the
  per-state counts, so every case of 2.3 covers them.

### 2.2 Level and commands

- Unit, one file (`--expose-gc` is needed by the last case; without it that case is skipped and says so):
  `node --expose-gc --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/held-objects.test.js`
- Exit: `npm test` (lint plus every `no-torrent` test; it does not pass `--expose-gc`, so the GC case is skipped there
  and runs under the command above).

### 2.3 Contract and cases

Contract: `describePeerCensus(torrents, nowMs, firstSeen)` is exported and pure apart from `firstSeen`, a `WeakMap`
the caller owns (peer object to the `nowMs` of the first census that saw it with a connection and no wire).
`torrents` is an array of torrent-shaped objects; `nowMs` is the clock reading. `describeHeldObjects` gains an optional
`peers` string (the census clause): present, it is appended as `; <peers>` after the uTP clause (or after the torrents
clause where uTP is null); absent, the line is unchanged. A peer is counted in exactly one state, tested in this order:
`destroyed`, `wire`, `conn`, else `no connection`; `peers N` counts every entry of `_peers`. A peer is "older" when
`nowMs - firstSeen > 25000` (strictly). The clause, summed over torrents, is exactly:
`peers N (utp-out a, utp-in b, tcp-out c, tcp-in d, other e): with wire W (X in wires), connection without wire C (D older than 25s), no connection Q, destroyed still listed R; numConns K; queue L (M destroyed)`
with `type` mapped `utpOutgoing` to utp-out, `utpIncoming` to utp-in, `tcpOutgoing` to tcp-out, `tcpIncoming` to
tcp-in, anything else to other.

1. Peers in every state (spec scenario 1): six peers, two censuses 20 s and 30 s after the first; expected
   `peers 6 (utp-out 1, utp-in 1, tcp-out 2, tcp-in 1, other 1): with wire 2 (1 in wires), connection without wire 2 (1 older than 25s), no connection 1, destroyed still listed 1; numConns 7; queue 2 (1 destroyed)`.
2. Sum over two torrents: counts and `numConns` and queue add.
3. Boundary of the handshake timeout: exactly 25000 ms is not older, 25001 ms is.
4. No live torrent (spec scenario 2): every count zero; `describeHeldObjects` with a `peers` clause appends it and
   without one is unchanged.
5. The census holds nothing alive (spec scenario 3): a peer seen, then deleted from `_peers`, is gone from a
   `WeakRef` after forced GC (needs `--expose-gc`).
- Not covered: a torrent missing `_queue`, `wires` or `_peers` (WebTorrent 2.8.5 always sets them while live; the
  destroyed torrent sets `_peers` to null and is no longer in `client.torrents`); a peer that gets a wire after being
  seen without one (the spec fixes only the start of the age); the `worker.js` wiring.

### 2.4 Rules and exit

- Expected failure before the code: every case fails with `heldObjects.describePeerCensus is not a function`
  (case 5 only when run with `--expose-gc`); run with the command of 2.2. The earlier tests keep passing.
- No timers or sleeps: the clock is the `nowMs` argument; case 5 yields with `setImmediate` between forced GCs.
