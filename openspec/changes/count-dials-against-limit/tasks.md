# Tasks: Dials in progress count against the connection limit

Parent: torrent-tv/meta#477. Branch `fix/ttv-477-count-dials`.

## 1. Code

- [x] 1.1 `services/torrent/torrent-pool.js`: export `countDialsInProgress(torrent)` and
  `limitDialsToConnectionLimit(torrent)`; the pool calls the second when it adds a torrent.
- [x] 1.2 The worker memory line (`services/torrent/worker/held-objects.js`) reports the dials in progress.
- [x] 1.3 A changeset for the proxy (`.changeset/`, lower-case file name).

## 2. Test plan

Written by the test writer. Test file: `test/no-torrent/dials-against-limit.test.js` (new). The tests are marked
`todo: 'AC-2'` (meta#477: "AC-2: a regression test reproduces the growth before the fix and passes after
it."); the commit that writes the code removes the marks.

### 2.1 Scope and risk

- In scope: `torrent-pool.js` (`limitDialsToConnectionLimit`, `countDialsInProgress`). Unit level; the torrent is a
  fake object (`client.maxConns`, `_numConns`, `_peers`, `_queue`, and an original `_drain` that, like WebTorrent's,
  dials one queued address per call only while `_numConns < maxConns`).
- Out of scope: `held-objects.js` text (no contract fixed here); a real WebTorrent `_drain` (cannot run here; the
  fake follows `torrent.js:2091`); wiring in `addTorrent` (needs a client).
- Torrent safety: the file imports only `torrent-pool.js`, whose `webtorrent` import `refuse-torrent.cjs` replaces
  by a class that throws; no client, DHT, tracker or socket is built. High risk: the limit arithmetic, so each case
  is an exact count.

### 2.2 Level and commands

- Unit, one file:
  `timeout 120 node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/dials-against-limit.test.js`
- Exit: `npm test` (lint plus every `no-torrent` test).

### 2.3 Cases (11 tests)

1. 25 connected, 200 queued, 200 drains: 30 dials in progress, 170 queued.
2. No `maxConns` on the client: limit 55 (5 connected, 50 dials).
3. The client's own limit (10, with 4 connected: 6 dials).
4. A dial ends: exactly one more starts.
5. Churn (dials connect or end, connected peers leave) over 100 rounds: connected plus dials never above 55.
6. Boundary: connected peers fill the limit: no dial; an empty queue: no dial.
7. Incoming peers with a socket and not connected are not dials.
8. `countDialsInProgress`: counts only outgoing, with a socket, not connected; 0 for no peers, no map, `null`,
   `undefined`; follows the dials the wrapped drain starts.

### 2.4 Rules and exit

- Expected failure before the code: `pool.limitDialsToConnectionLimit is not a function` (ten tests) and
  `pool.countDialsInProgress is not a function`. With the wrapper doing nothing, the tests fail on the reason of the
  AC: `200 !== 30` dials in progress.
- No timers or sleeps; every test has a 10 s bound as a backstop.
