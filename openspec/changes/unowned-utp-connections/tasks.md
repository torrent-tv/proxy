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
- Out of scope: the wiring in `worker.js` `readExtra` and the real client; they need a client, which
  `refuse-torrent.cjs` forbids; the host reading (AC-1) checks them. `collectOwnedConnections(client)` and
  `describeHeldObjects` need no client: they read fields of a plain object, so they are tested here with a fake
  client (section 2.3). A real utp-native socket: never made here; the fake module has only `connect`.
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

## 2. Test plan (fix stage, AC-2)

Written by the test writer. Test file: `test/no-torrent/removed-peers-leave-queue.test.js` (new); additions to
`test/no-torrent/unowned-utp.test.js`. The AC-2 tests are marked `todo: 'AC-2'`; the commit that writes the code
removes the marks.

### 2.1 Cause and contract

- WebTorrent 2.8.5 `removePeer` (`lib/torrent.js:1220-1236`) destroys the peer, deletes it from `_peers`, calls
  `_drain()` and leaves the peer in `_queue`. `_drain` (`2090-2115`) shifts `_queue[0]` and dials it without
  checking `destroyed`; nothing closes that connection (`lib/peer.js:73,263-265,278`). The connection is owned by
  nobody.
- `services/torrent/torrent-pool.js` exports `dropRemovedPeersFromQueue(torrent)`, installed beside
  `limitDialsToConnectionLimit` at the same two sites (the ordinary add and the replacement add). It wraps the
  torrent's own `removePeer` once. The wrapper resolves the peer as the original does (a peer, or an id looked up
  in `_peers`), removes that peer from `_queue` by identity, and only then calls the original, whose own `_drain`
  would otherwise dial a removed head of the queue. A second call on the same torrent changes nothing.

### 2.2 Cases (AC-2, `removed-peers-leave-queue.test.js`)

The fake torrent copies the cited lines: peers in `_peers` and `_queue`, `removePeer` for a peer or an id,
`_drain` dialling through a fake `utp.connect`. The count is the production `describeUnownedUtp` over
`trackDialledUtpConnections` and `collectOwnedConnections`.

1. Removed head of the queue: no connection is unowned, the removed peer has no connection, the next live peer is
   dialled. Before the fix: `unowned 1: dialled 1 (... for a destroyed peer 1)`.
2. Removed peer behind others, then the queue is drained: `unowned 0`, the removed peer is never dialled.
3. Removed by its id: same result.
4. The queue after removal holds the others in their order.
5. Three removed peers (peer and id), then a drain: the three have no connection, the three live ones are dialled.
6. Installing twice wraps `removePeer` once; the original runs once per call.
7. Source check: every `this.client.add(` result is passed to `dropRemovedPeersFromQueue` (as the dial limit is).

Guards, not marked: a removed peer that is not queued leaves the queue as it was and still leaves `_peers`; an
unknown id or `undefined` changes nothing and does not throw; a live queued peer is still dialled.

### 2.3 Tests of code already on main (not marked, pass now)

In `unowned-utp.test.js`, with a fake client (`_connPool._pendingConns`, `torrents[]._peers` Map with `conn`):
`collectOwnedConnections` collects the peers' connections of every torrent and the pool's pending ones; a peer
without `conn` owns nothing; a client, torrent or pool without the fields gives an empty set; a connection held
by both is counted once; the set makes the clause leave out an owned connection. `describeHeldObjects` puts the
unowned clause right after the `uTP ...` clause and before the peer census, and after the torrents clause when
there is no `uTP` clause; without the clause the line is unchanged.

### 2.4 Run

`timeout 180 node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/removed-peers-leave-queue.test.js test/no-torrent/unowned-utp.test.js`
