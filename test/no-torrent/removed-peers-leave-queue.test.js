/**
 * @file A peer that WebTorrent removes while it is queued leaves the queue
 * too, so the next drain never dials it (torrent-tv/meta#488, AC-2).
 *
 * WebTorrent 2.8.5 `removePeer` (`lib/torrent.js:1220-1236`) destroys the peer,
 * deletes it from `_peers`, then calls `_drain()`; it never touches `_queue`.
 * `_drain` (`2090-2115`) shifts `_queue[0]` and dials it without checking
 * `destroyed`, and nothing closes the connection of a destroyed peer
 * (`lib/peer.js:73,263-265,278`), so the connection is owned by nobody. The
 * fakes below copy those lines: peers are in `_peers` and `_queue` while
 * queued, `removePeer` accepts a peer or its id, `_drain` dials through the
 * module's `utp.connect` looked up at call time. The unowned count is the
 * production clause `describeUnownedUtp` over `trackDialledUtpConnections` and
 * `collectOwnedConnections`. Nothing here makes a client, a socket or a torrent.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import * as pool from "../../services/torrent/torrent-pool.js";
import * as heldObjects from "../../services/torrent/worker/held-objects.js";

const NONE = "unowned 0: dialled 0 (connected 0, ended 0, for a destroyed peer 0), accepted 0 (connected 0, ended 0)";

function conn() {
  const c = new EventEmitter();
  c.destroyed = false;
  c._connected = false;
  c._readableState = { ended: false };
  return c;
}

function fakePeer(addr) {
  return {
    id: addr,
    addr,
    type: "utpOutgoing",
    conn: null,
    destroyed: false,
    destroy() {
      this.destroyed = true;
    }
  };
}

/** A torrent with `count` peers added the way WebTorrent adds them: into `_peers` and onto `_queue`. */
function fakeTorrent(utp, count) {
  const torrent = {
    destroyed: false,
    paused: false,
    client: { maxConns: 55 },
    _numConns: 0,
    _peersLength: 0,
    _peers: new Map(),
    _queue: [],
    originalRemoveCalls: 0,
    removePeer(peer) {
      this.originalRemoveCalls += 1;
      const id = peer?.id || peer;
      if (peer && !peer.id) peer = this._peers?.get(id);
      if (!peer) return;
      peer.destroy();
      if (this.destroyed) return;
      this._peers.delete(id);
      this._peersLength -= 1;
      this._drain();
    },
    _drain() {
      if (this.destroyed || this.paused || this._numConns >= this.client.maxConns) return;
      const peer = this._queue.shift();
      if (!peer) return;
      peer.conn = utp.connect(4242, peer.addr);
    }
  };
  for (let i = 0; i < count; i += 1) {
    const peer = fakePeer(`10.0.0.${i}:1`);
    torrent._peers.set(peer.id, peer);
    torrent._peersLength += 1;
    torrent._queue.push(peer);
  }
  return torrent;
}

/** What production installs at each torrent site, in this order. */
function install(torrent, { dropTwice = false } = {}) {
  pool.limitDialsToConnectionLimit(torrent);
  // Read at call time and tolerated when missing, so before the fix the tests fail on their
  // assertions (the removed peer is still dialled), not on a missing export.
  pool.dropRemovedPeersFromQueue?.(torrent);
  if (dropTwice) pool.dropRemovedPeersFromQueue?.(torrent);
}

function setup(count, options) {
  const utp = {
    connect() {
      return conn();
    }
  };
  const dialled = heldObjects.trackDialledUtpConnections(utp);
  const torrent = fakeTorrent(utp, count);
  const originalRemovePeer = torrent.removePeer;
  install(torrent, options);
  const client = { torrents: [torrent], _connPool: { _pendingConns: new Set() } };
  const clause = () =>
    heldObjects.describeUnownedUtp({
      dialled,
      accepted: new Set(),
      owned: heldObjects.collectOwnedConnections(client),
      dialledForDestroyed: pool.connectionsDialledForDestroyedPeer
    });
  const drainAll = () => {
    for (let i = 0; i < count + 2; i += 1) torrent._drain();
  };
  return { torrent, clause, drainAll, originalRemovePeer };
}

test("removing the peer at the head of the queue leaves no connection unowned, and the next live peer is dialled", { timeout: 10_000, todo: "AC-2" }, () => {
  const { torrent, clause } = setup(3);
  const [head, next] = torrent._queue;
  torrent.removePeer(head);
  assert.equal(head.conn, null, "the removed peer must not be dialled");
  assert.ok(next.conn, "removePeer's own drain dials the next live peer");
  assert.equal(clause(), NONE);
});

test("removing a queued peer behind others, then draining the queue, leaves no connection unowned", { timeout: 10_000, todo: "AC-2" }, () => {
  const { torrent, clause, drainAll } = setup(4);
  const removed = torrent._queue[2];
  torrent.removePeer(removed);
  drainAll();
  assert.equal(clause(), NONE);
  assert.equal(removed.conn, null);
  assert.equal(torrent._queue.length, 0);
});

test("a peer removed by its id leaves the queue too", { timeout: 10_000, todo: "AC-2" }, () => {
  const { torrent, clause, drainAll } = setup(3);
  const removed = torrent._queue[1];
  torrent.removePeer(removed.id);
  drainAll();
  assert.equal(clause(), NONE);
  assert.equal(removed.conn, null);
});

test("the removed peer is gone from the queue and the others keep their order", { timeout: 10_000, todo: "AC-2" }, () => {
  const { torrent } = setup(4);
  const [a, b, c, d] = torrent._queue;
  torrent.paused = true; // removePeer's drain dials nothing, so the queue is what removal left
  torrent.removePeer(c);
  assert.deepEqual(torrent._queue, [a, b, d]);
});

test("every removed peer leaves the queue, the live ones are dialled", { timeout: 10_000, todo: "AC-2" }, () => {
  const { torrent, clause, drainAll } = setup(6);
  const [p0, p1, p2, p3, p4, p5] = torrent._queue;
  torrent.paused = true; // each removePeer's own drain dials nothing, so all three are removed while queued
  torrent.removePeer(p1);
  torrent.removePeer(p4.id);
  torrent.removePeer(p2);
  torrent.paused = false;
  drainAll();
  for (const gone of [p1, p2, p4]) assert.equal(gone.conn, null);
  for (const live of [p0, p3, p5]) assert.ok(live.conn, `${live.addr} dialled`);
  assert.equal(clause(), NONE);
});

test("installing twice wraps removePeer once and the original runs once per call", { timeout: 10_000, todo: "AC-2" }, () => {
  const { torrent, clause, drainAll, originalRemovePeer } = setup(3, { dropTwice: true });
  assert.notEqual(torrent.removePeer, originalRemovePeer, "removePeer is wrapped");
  const wrapped = torrent.removePeer;
  pool.dropRemovedPeersFromQueue?.(torrent);
  assert.equal(torrent.removePeer, wrapped);
  const removed = torrent._queue[1];
  torrent.removePeer(removed);
  assert.equal(torrent.originalRemoveCalls, 1);
  drainAll();
  assert.equal(clause(), NONE);
});

// Guards that hold with and without the wrapper: it must not change what removePeer did before.
test("removing a peer that is not queued keeps the queue and still removes it from _peers", { timeout: 10_000 }, () => {
  const { torrent } = setup(3);
  const [a, b, c] = torrent._queue;
  const dialled = fakePeer("10.9.9.9:1");
  torrent._peers.set(dialled.id, dialled);
  torrent._peersLength += 1;
  torrent.paused = true;
  torrent.removePeer(dialled);
  assert.deepEqual(torrent._queue, [a, b, c]);
  assert.equal(torrent._peers.has(dialled.id), false);
  assert.equal(dialled.destroyed, true);
});

test("removing an id no peer has changes nothing and does not throw", { timeout: 10_000 }, () => {
  const { torrent } = setup(3);
  const before = [...torrent._queue];
  torrent.paused = true;
  torrent.removePeer("10.8.8.8:1");
  torrent.removePeer(undefined);
  assert.deepEqual(torrent._queue, before);
  assert.equal(torrent._peers.size, 3);
});

test("a live queued peer is still dialled by the drain", { timeout: 10_000 }, () => {
  const { torrent, clause } = setup(2);
  const [first] = torrent._queue;
  torrent._drain();
  assert.ok(first.conn);
  assert.equal(clause(), NONE);
});

// WHY SOURCE-LEVEL: as in dials-against-limit.test.js, TorrentPool cannot be built here without
// `new WebTorrent`, which the refuse-torrent guard makes throw. Every `client.add(` result is bound
// to a name and that name is passed to dropRemovedPeersFromQueue, at the same sites as the dial limit.
test("every client.add in torrent-pool.js passes its torrent to dropRemovedPeersFromQueue", { timeout: 10_000, todo: "AC-2" }, () => {
  const source = readFileSync(new URL("../../services/torrent/torrent-pool.js", import.meta.url), "utf8");
  const adds = [...source.matchAll(/(?:const|let)\s+(\w+)\s*=\s*this\.client\.add\(/g)].map((m) => m[1]);
  assert.equal(adds.length, 2, "the ordinary add and the replacement add");
  for (const name of adds) {
    assert.match(source, new RegExp(`\\bdropRemovedPeersFromQueue\\(${name}\\)`), `${name} does not drop removed peers`);
  }
});
