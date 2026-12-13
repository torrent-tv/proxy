# Tasks: Name the uTP connections no peer owns

Parent: torrent-tv/meta#488. Branch `feat/ttv-488-unowned-utp`.

## 1. Test plan (measurement stage)

Written by the test writer. Test files: `test/no-torrent/unowned-utp.test.js` (new) and additions to
`test/no-torrent/dials-against-limit.test.js`. The tests are marked `todo: 'AC-1'`; the commit that writes the
code removes the marks.

### 1.1 Scope and risk

- In scope, with the contract the tests fix:
  1. `services/torrent/worker/held-objects.js` exports `describeUnownedUtp({ dialled, accepted, owned, dialledForDestroyed })`.
     `dialled` and `accepted` are iterables of connections, `owned` is a collection with `has`, `dialledForDestroyed`
     is a collection with `has` (a `WeakSet` in production). A connection is live when `destroyed` is falsy; it is
     unowned when live and not in `owned`. The result is exactly
     `unowned N: dialled D (connected C, ended E, for a destroyed peer X), accepted A (connected C, ended E)`,
     with N = D + A, `connected` counting `_connected`, `ended` counting `_readableState.ended`, X counting the
     unowned dialled connections in `dialledForDestroyed`. Only those three fields are read, and no method is called.
  2. `held-objects.js` exports `trackDialledUtpConnections(utp)`: replaces `utp.connect` with a wrapper that calls
     the original with the same arguments, returns its connection, adds it to a `Set` and deletes it on `close`.
     It returns that `Set`; a second call on the same module changes nothing and returns the same `Set`.
  3. `services/torrent/torrent-pool.js` exports the `WeakSet` `connectionsDialledForDestroyedPeer`. The wrapper
     `limitedDrain` of `limitDialsToConnectionLimit` reads `this._queue[0]` before it calls the original `_drain`;
     if that peer is `destroyed` and has a `conn` afterwards, the `conn` is added to the `WeakSet`. A drain held
     back at the limit adds nothing.
- Out of scope: wiring in `worker.js` `readExtra` and the choice of the owned set (`_peers` plus
  `_connPool._pendingConns`, `utpServer.connections`): they need a client, which `refuse-torrent.cjs` forbids; the
  host reading (AC-1) checks them. A real utp-native socket: never made here; the fake module has only `connect`.
- Depth: pure functions and small wrappers, low risk. Each case is an exact string or an exact set content.
  Torrent safety: no test builds a client, socket or DHT node.

### 1.2 Level and commands

- Unit, two files:
  `timeout 120 node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/unowned-utp.test.js test/no-torrent/dials-against-limit.test.js`
- Exit: `npm test` (lint plus every `no-torrent` test).
- Before the code exists each new test fails: `describeUnownedUtp is not a function`,
  `trackDialledUtpConnections is not a function`, or `connectionsDialledForDestroyedPeer` is `undefined`.

### 1.3 Cases (17 tests)

Clause (`unowned-utp.test.js`):
1. No connections: all counts 0.
2. Owned connections (dialled and accepted) are not counted.
3. Destroyed connections are not live and are not counted, even when ended or in `dialledForDestroyed`.
4. Unowned dialled: not connected, connected, ended, for a destroyed peer, for a destroyed peer and ended: exact split.
5. Unowned accepted: exact split by connected and ended.
6. Total is dialled plus accepted; owned ones are left out of both.
7. A connection that is both owned and in `dialledForDestroyed` is not counted.
8. `dialledForDestroyed` may be a `WeakSet`.

Connect wrapper (`unowned-utp.test.js`):
9. Returns the original's connection, passing its arguments through.
10. Holds each connection until its `close`.
11. Holds nothing after every connection closed.
12. Wrapping twice keeps one wrapper and one `Set`.

Drain wrapper (`dials-against-limit.test.js`):
13. A connection dialled for a destroyed queued peer is in the `WeakSet`.
14. A connection dialled for a live queued peer is not.
15. A destroyed queued peer that gets no connection: nothing noted, no throw.
16. A drain held back at the limit: nothing noted.
17. An empty queue: no throw.

Not covered: a destroyed peer that already had a `conn` before the drain (WebTorrent 2.8.5 `_drain` always makes a
new `Peer` for a queued address); the field reads on objects other than fake connections.
