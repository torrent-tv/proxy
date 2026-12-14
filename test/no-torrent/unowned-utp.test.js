/**
 * The worker's memory line says which uTP connections no peer owns, so the
 * growth of torrent-tv/meta#488 can be told apart by cause: dialled or
 * accepted, connected or not, ended by the remote side, dialled for a peer
 * that was already destroyed. Fake connections carry only the three fields
 * the clause reads (`destroyed`, `_connected`, `_readableState.ended`); no
 * socket and no torrent are made here.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import * as heldObjects from "../../services/torrent/worker/held-objects.js";

// Read at call time, so a missing export fails each test, not the whole file.
const describeUnownedUtp = (...args) => heldObjects.describeUnownedUtp(...args);
const trackDialledUtpConnections = (...args) => heldObjects.trackDialledUtpConnections(...args);

function conn({ destroyed = false, connected = false, ended = false } = {}) {
  const c = new EventEmitter();
  c.destroyed = destroyed;
  c._connected = connected;
  c._readableState = { ended };
  return c;
}

function describe({ dialled = [], accepted = [], owned = [], dialledForDestroyed = [] } = {}) {
  return describeUnownedUtp({
    dialled: new Set(dialled),
    accepted: new Set(accepted),
    owned: new Set(owned),
    dialledForDestroyed: new Set(dialledForDestroyed)
  });
}

test("no connections gives unowned 0 with every count 0", { timeout: 10_000 }, () => {
  assert.equal(
    describe(),
    "unowned 0: dialled 0 (connected 0, ended 0, for a destroyed peer 0), accepted 0 (connected 0, ended 0)"
  );
});

test("connections that a peer owns are not counted", { timeout: 10_000 }, () => {
  const a = conn({ connected: true });
  const b = conn({ connected: true });
  assert.equal(
    describe({ dialled: [a], accepted: [b], owned: [a, b] }),
    "unowned 0: dialled 0 (connected 0, ended 0, for a destroyed peer 0), accepted 0 (connected 0, ended 0)"
  );
});

test("destroyed connections are not live and are not counted", { timeout: 10_000 }, () => {
  const d = conn({ destroyed: true, connected: true, ended: true });
  const a = conn({ destroyed: true, connected: true });
  assert.equal(
    describe({ dialled: [d], accepted: [a], dialledForDestroyed: [d] }),
    "unowned 0: dialled 0 (connected 0, ended 0, for a destroyed peer 0), accepted 0 (connected 0, ended 0)"
  );
});

test("an unowned dialled connection is split by connected, ended and dialled for a destroyed peer", { timeout: 10_000 }, () => {
  const notConnected = conn();
  const connected = conn({ connected: true });
  const ended = conn({ connected: true, ended: true });
  const forDestroyed = conn({ connected: true });
  const forDestroyedEnded = conn({ ended: true });
  assert.equal(
    describe({
      dialled: [notConnected, connected, ended, forDestroyed, forDestroyedEnded],
      dialledForDestroyed: [forDestroyed, forDestroyedEnded]
    }),
    "unowned 5: dialled 5 (connected 3, ended 2, for a destroyed peer 2), accepted 0 (connected 0, ended 0)"
  );
});

test("an unowned accepted connection is split by connected and ended", { timeout: 10_000 }, () => {
  assert.equal(
    describe({
      accepted: [conn(), conn({ connected: true }), conn({ connected: true, ended: true })]
    }),
    "unowned 3: dialled 0 (connected 0, ended 0, for a destroyed peer 0), accepted 3 (connected 2, ended 1)"
  );
});

test("the total is dialled plus accepted, and owned ones are left out of both", { timeout: 10_000 }, () => {
  const ownedDialled = conn({ connected: true });
  const ownedAccepted = conn({ connected: true });
  const dialled = conn({ connected: true });
  const accepted = conn({ ended: true });
  assert.equal(
    describe({ dialled: [ownedDialled, dialled], accepted: [ownedAccepted, accepted], owned: [ownedDialled, ownedAccepted] }),
    "unowned 2: dialled 1 (connected 1, ended 0, for a destroyed peer 0), accepted 1 (connected 0, ended 1)"
  );
});

test("a connection in the destroyed-peer set that a peer owns is not counted", { timeout: 10_000 }, () => {
  const c = conn({ connected: true });
  assert.equal(
    describe({ dialled: [c], owned: [c], dialledForDestroyed: [c] }),
    "unowned 0: dialled 0 (connected 0, ended 0, for a destroyed peer 0), accepted 0 (connected 0, ended 0)"
  );
});

test("the clause accepts a WeakSet of destroyed-peer dials, which has no iterator", { timeout: 10_000 }, () => {
  const c = conn({ connected: true });
  const weak = new WeakSet([c]);
  assert.equal(
    describeUnownedUtp({ dialled: new Set([c]), accepted: new Set(), owned: new Set(), dialledForDestroyed: weak }),
    "unowned 1: dialled 1 (connected 1, ended 0, for a destroyed peer 1), accepted 0 (connected 0, ended 0)"
  );
});

/** A fake `utp-native` module: `connect` returns a fresh fake connection and remembers it. */
function fakeUtp() {
  const made = [];
  return {
    made,
    connect(...args) {
      const c = conn();
      c.args = args;
      made.push(c);
      return c;
    }
  };
}

test("the connect wrapper returns the connection the original made, with its arguments", { timeout: 10_000 }, () => {
  const utp = fakeUtp();
  trackDialledUtpConnections(utp);
  const c = utp.connect(4242, "10.0.0.1");
  assert.equal(c, utp.made[0]);
  assert.deepEqual(c.args, [4242, "10.0.0.1"]);
});

test("the connect wrapper holds each connection it returned until it closes", { timeout: 10_000 }, () => {
  const utp = fakeUtp();
  const dialled = trackDialledUtpConnections(utp);
  const a = utp.connect(1, "10.0.0.1");
  const b = utp.connect(2, "10.0.0.2");
  assert.deepEqual([...dialled], [a, b]);
  a.emit("close");
  assert.deepEqual([...dialled], [b]);
});

test("the connect wrapper holds nothing after every connection has closed", { timeout: 10_000 }, () => {
  const utp = fakeUtp();
  const dialled = trackDialledUtpConnections(utp);
  const all = [1, 2, 3].map((n) => utp.connect(n, "10.0.0.1"));
  for (const c of all) c.emit("close");
  assert.equal(dialled.size, 0);
});

test("wrapping the same module twice keeps one wrapper and one set", { timeout: 10_000 }, () => {
  const utp = fakeUtp();
  const first = trackDialledUtpConnections(utp);
  const wrapped = utp.connect;
  const second = trackDialledUtpConnections(utp);
  assert.equal(utp.connect, wrapped);
  assert.equal(second, first);
  utp.connect(1, "10.0.0.1");
  assert.equal(first.size, 1);
});

// collectOwnedConnections reads fields of a client and calls no method of it, so a plain object
// shaped like WebTorrent 2.8.5's client is enough: `torrents[]._peers` is a Map of peers with `conn`
// (`lib/torrent.js` `_peers`), `_connPool._pendingConns` holds accepted connections not yet given
// to a torrent. Nothing here makes a client.
const collectOwnedConnections = (...args) => heldObjects.collectOwnedConnections(...args);

test("owned connections are the peers' connections of every torrent and the pool's pending ones", { timeout: 10_000 }, () => {
  const a = conn();
  const b = conn();
  const c = conn();
  const pending = conn();
  const client = {
    torrents: [
      { _peers: new Map([["p1", { conn: a }], ["p2", { conn: b }]]) },
      { _peers: new Map([["p3", { conn: c }]]) }
    ],
    _connPool: { _pendingConns: new Set([pending]) }
  };
  assert.deepEqual([...collectOwnedConnections(client)].sort(), [a, b, c, pending].sort());
  assert.equal(collectOwnedConnections(client).size, 4);
});

test("a peer without a connection owns nothing", { timeout: 10_000 }, () => {
  const a = conn();
  const client = {
    torrents: [{ _peers: new Map([["queued", { conn: null }], ["none", {}], ["dialled", { conn: a }]]) }],
    _connPool: { _pendingConns: [] }
  };
  assert.deepEqual([...collectOwnedConnections(client)], [a]);
});

test("a client, torrent or pool that lacks the fields owns nothing and does not throw", { timeout: 10_000 }, () => {
  assert.equal(collectOwnedConnections(null).size, 0);
  assert.equal(collectOwnedConnections(undefined).size, 0);
  assert.equal(collectOwnedConnections({}).size, 0);
  assert.equal(collectOwnedConnections({ torrents: [{}], _connPool: {} }).size, 0);
});

test("a connection a peer holds and the pool also holds is counted once", { timeout: 10_000 }, () => {
  const a = conn();
  const client = { torrents: [{ _peers: new Map([["p", { conn: a }]]) }], _connPool: { _pendingConns: new Set([a]) } };
  assert.equal(collectOwnedConnections(client).size, 1);
});

test("the owned set makes the clause leave out a connection a peer holds", { timeout: 10_000 }, () => {
  const owned = conn({ connected: true });
  const stray = conn({ connected: true });
  const client = { torrents: [{ _peers: new Map([["p", { conn: owned }]]) }], _connPool: { _pendingConns: [] } };
  assert.equal(
    describeUnownedUtp({
      dialled: new Set([owned, stray]),
      accepted: new Set(),
      owned: collectOwnedConnections(client),
      dialledForDestroyed: new Set()
    }),
    "unowned 1: dialled 1 (connected 1, ended 0, for a destroyed peer 0), accepted 0 (connected 0, ended 0)"
  );
});

// describeHeldObjects puts the unowned clause straight after the `uTP ...` clause and before the peer census.
const HELD = { liveTorrents: 2, destroyed: { total: 5, notCollected: 1 } };
const TORRENTS_CLAUSE = "torrents 2 live, 1 destroyed and not collected (5 destroyed in all)";
const UTP_CLAUSE = "uTP 3 socket(s), 4 connection(s), 1 destroyed and still closing";

test("the unowned clause follows the uTP clause and comes before the peer census", { timeout: 10_000 }, () => {
  assert.equal(
    heldObjects.describeHeldObjects({
      ...HELD,
      utp: { sockets: 3, connections: 4, closing: 1 },
      unownedUtp: "unowned 0: X",
      peers: "peers 0: Y"
    }),
    `${TORRENTS_CLAUSE}; ${UTP_CLAUSE}; unowned 0: X; peers 0: Y`
  );
});

test("without the unowned clause the line is as before", { timeout: 10_000 }, () => {
  assert.equal(
    heldObjects.describeHeldObjects({ ...HELD, utp: { sockets: 3, connections: 4, closing: 1 }, peers: "peers 0: Y" }),
    `${TORRENTS_CLAUSE}; ${UTP_CLAUSE}; peers 0: Y`
  );
});

test("the unowned clause follows the torrents clause when there is no uTP clause", { timeout: 10_000 }, () => {
  assert.equal(
    heldObjects.describeHeldObjects({ ...HELD, utp: null, unownedUtp: "unowned 0: X" }),
    `${TORRENTS_CLAUSE}; unowned 0: X`
  );
});
