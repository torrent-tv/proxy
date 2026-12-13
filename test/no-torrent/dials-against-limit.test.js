/**
 * @file A torrent does not start more dials than the client's connection limit
 * leaves room for, counting the dials still in progress.
 *
 * WebTorrent's `_drain` compares `_numConns` with `maxConns`, and `_numConns`
 * grows only when a peer connects, so every dial in progress is invisible to
 * it and a long queue is dialled at once (torrent-tv/meta#477). The fake
 * torrent below drains like WebTorrent does: one queued address per call,
 * only while `_numConns < maxConns`; a started dial is a peer with `conn` set
 * and `connected === false`. Nothing here starts a torrent or a socket.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as pool from "../../services/torrent/torrent-pool.js";
import { describeDials } from "../../services/torrent/worker/held-objects.js";

const DEFAULT_LIMIT = 55;

function peer(addr, type, { connected = false, dialling = false } = {}) {
  return { addr, type, conn: connected || dialling ? {} : null, connected };
}

/**
 * A fake torrent shaped like the parts of WebTorrent's Torrent the proxy reads.
 * `maxConns` undefined leaves the client without a limit; the original `_drain`
 * then dials whatever is queued.
 */
function fakeTorrent(options = {}) {
  const { connected = 0, queued = 0, connectedType = "utpOutgoing" } = options;
  const maxConns = "maxConns" in options ? options.maxConns : DEFAULT_LIMIT;
  const torrent = {
    client: maxConns === undefined ? {} : { maxConns },
    _numConns: connected,
    _peers: new Map(),
    _queue: [],
    originalDrainCalls: 0,
    _drain() {
      this.originalDrainCalls += 1;
      const limit = this.client.maxConns;
      if (limit !== undefined && this._numConns >= limit) return;
      const next = this._queue.shift();
      if (!next) return;
      this._peers.set(next.addr, peer(next.addr, next.type, { dialling: true }));
    }
  };
  for (let i = 0; i < connected; i += 1) {
    torrent._peers.set(`10.0.0.${i}:1`, peer(`10.0.0.${i}:1`, connectedType, { connected: true }));
  }
  for (let i = 0; i < queued; i += 1) torrent._queue.push({ addr: `10.1.${i >> 8}.${i & 255}:2`, type: "utpOutgoing" });
  return torrent;
}

/** Counted here, not through the function under test. */
function dialsOf(torrent) {
  return [...torrent._peers.values()].filter((p) => p.conn && !p.connected).length;
}

function limited(options) {
  const torrent = fakeTorrent(options);
  pool.limitDialsToConnectionLimit(torrent);
  return torrent;
}

test("with 25 connected and 200 queued, 200 drains leave 30 dials in progress", { timeout: 10_000 }, () => {
  const torrent = limited({ connected: 25, queued: 200 });
  for (let i = 0; i < 200; i += 1) torrent._drain();
  assert.equal(dialsOf(torrent), DEFAULT_LIMIT - 25);
  assert.equal(torrent._queue.length, 200 - (DEFAULT_LIMIT - 25));
});

test("a client that states no limit gets the default of 55", { timeout: 10_000 }, () => {
  const torrent = limited({ maxConns: undefined, connected: 5, queued: 200 });
  for (let i = 0; i < 200; i += 1) torrent._drain();
  assert.equal(dialsOf(torrent), DEFAULT_LIMIT - 5);
});

test("the client's own limit is used when it states one", { timeout: 10_000 }, () => {
  const torrent = limited({ maxConns: 10, connected: 4, queued: 50 });
  for (let i = 0; i < 50; i += 1) torrent._drain();
  assert.equal(dialsOf(torrent), 6);
});

test("a dial that ends lets exactly one more start", { timeout: 10_000 }, () => {
  const torrent = limited({ connected: 25, queued: 200 });
  for (let i = 0; i < 200; i += 1) torrent._drain();
  const ended = [...torrent._peers.values()].find((p) => p.conn && !p.connected);
  torrent._peers.delete(ended.addr);
  for (let i = 0; i < 50; i += 1) torrent._drain();
  assert.equal(dialsOf(torrent), DEFAULT_LIMIT - 25);
  assert.equal(torrent._queue.length, 200 - (DEFAULT_LIMIT - 25) - 1);
});

test("connected peers plus dials never exceed the limit while dials connect and end", { timeout: 10_000 }, () => {
  const torrent = limited({ connected: 25, queued: 400 });
  let worst = 0;
  for (let round = 0; round < 100; round += 1) {
    for (let i = 0; i < 10; i += 1) torrent._drain();
    const dialling = [...torrent._peers.values()].filter((p) => p.conn && !p.connected);
    // Every third dial connects, the others end.
    dialling.forEach((p, index) => {
      if (index % 3 === 0) {
        p.connected = true;
        torrent._numConns += 1;
      } else {
        torrent._peers.delete(p.addr);
      }
    });
    // A connected peer leaves again so the torrent keeps churning.
    const gone = [...torrent._peers.values()].find((p) => p.connected);
    if (gone && round % 2 === 0) {
      torrent._peers.delete(gone.addr);
      torrent._numConns -= 1;
    }
    worst = Math.max(worst, torrent._numConns + dialsOf(torrent));
    assert.ok(torrent._numConns + dialsOf(torrent) <= DEFAULT_LIMIT, `round ${round}`);
  }
  assert.ok(worst > 0);
});

test("when the connected peers already fill the limit, no dial starts", { timeout: 10_000 }, () => {
  const torrent = limited({ connected: DEFAULT_LIMIT, queued: 20 });
  for (let i = 0; i < 20; i += 1) torrent._drain();
  assert.equal(dialsOf(torrent), 0);
  assert.equal(torrent._queue.length, 20);
});

test("an empty queue starts nothing", { timeout: 10_000 }, () => {
  const torrent = limited({ connected: 25, queued: 0 });
  torrent._drain();
  assert.equal(dialsOf(torrent), 0);
});

test("incoming peers are not counted as dials", { timeout: 10_000 }, () => {
  const torrent = limited({ connected: 10, queued: 100 });
  // Incoming connections that have a socket and are not yet connected.
  for (let i = 0; i < 20; i += 1) {
    torrent._peers.set(`in-${i}`, { addr: `in-${i}`, type: i % 2 ? "tcpIncoming" : "utpIncoming", conn: {}, connected: false });
  }
  for (let i = 0; i < 100; i += 1) torrent._drain();
  const outgoingDials = [...torrent._peers.values()].filter((p) => p.type === "utpOutgoing" && p.conn && !p.connected).length;
  assert.equal(outgoingDials, DEFAULT_LIMIT - 10);
});

test("countDialsInProgress counts outgoing peers with a socket that are not connected", { timeout: 10_000 }, () => {
  const torrent = fakeTorrent();
  torrent._peers.set("a", peer("a", "utpOutgoing", { dialling: true }));
  torrent._peers.set("b", peer("b", "tcpOutgoing", { dialling: true }));
  torrent._peers.set("c", peer("c", "utpOutgoing", { connected: true }));
  torrent._peers.set("d", peer("d", "tcpOutgoing", { connected: true }));
  torrent._peers.set("e", peer("e", "utpOutgoing"));
  torrent._peers.set("f", peer("f", "tcpIncoming", { dialling: true }));
  torrent._peers.set("g", peer("g", "utpIncoming", { dialling: true }));
  assert.equal(pool.countDialsInProgress(torrent), 2);
});

test("countDialsInProgress is 0 for a torrent with no peers, no peer map or no torrent", { timeout: 10_000 }, () => {
  assert.equal(pool.countDialsInProgress(fakeTorrent()), 0);
  assert.equal(pool.countDialsInProgress({}), 0);
  assert.equal(pool.countDialsInProgress(null), 0);
  assert.equal(pool.countDialsInProgress(undefined), 0);
});

test("countDialsInProgress follows the dials the wrapped drain starts", { timeout: 10_000 }, () => {
  const torrent = limited({ connected: 25, queued: 200 });
  for (let i = 0; i < 7; i += 1) torrent._drain();
  assert.equal(pool.countDialsInProgress(torrent), 7);
  for (let i = 0; i < 200; i += 1) torrent._drain();
  assert.equal(pool.countDialsInProgress(torrent), DEFAULT_LIMIT - 25);
});

test("connectionLimitOf is the client's positive maxConns, else WebTorrent's default of 55", { timeout: 10_000 }, () => {
  assert.equal(pool.connectionLimitOf({ client: { maxConns: 10 } }), 10);
  assert.equal(pool.connectionLimitOf({ client: { maxConns: 200 } }), 200);
  assert.equal(pool.connectionLimitOf({ client: {} }), DEFAULT_LIMIT);
  assert.equal(pool.connectionLimitOf({ client: { maxConns: 0 } }), DEFAULT_LIMIT);
  assert.equal(pool.connectionLimitOf({ client: { maxConns: -5 } }), DEFAULT_LIMIT);
  assert.equal(pool.connectionLimitOf({}), DEFAULT_LIMIT);
  assert.equal(pool.connectionLimitOf(null), DEFAULT_LIMIT);
});

test("limiting a torrent twice wraps its _drain once", { timeout: 10_000 }, () => {
  const torrent = fakeTorrent({ connected: 25, queued: 200 });
  pool.limitDialsToConnectionLimit(torrent);
  const wrapped = torrent._drain;
  pool.limitDialsToConnectionLimit(torrent);
  assert.equal(torrent._drain, wrapped, "the second call must not wrap again");
  for (let i = 0; i < 200; i += 1) torrent._drain();
  assert.equal(dialsOf(torrent), DEFAULT_LIMIT - 25);
  assert.equal(torrent.originalDrainCalls, DEFAULT_LIMIT - 25, "the original _drain runs once per call that is let through");
});

/** A torrent with `connected` connected peers (by `_numConns`) and `dialling` dials in progress. */
function torrentWith(connected, dialling) {
  const torrent = fakeTorrent({ connected });
  for (let i = 0; i < dialling; i += 1) torrent._peers.set(`d${i}`, peer(`d${i}`, "utpOutgoing", { dialling: true }));
  return torrent;
}

// The worker line says the total and, separately, the one torrent closest to the limit
// (torrent-tv/meta#477 review round 2). Fails on the code before it: that prints
// `dialling N of limit L per torrent` from an object, not from the torrents.
test("the dials clause of one torrent names it as the busiest", { timeout: 10_000 }, () => {
  assert.equal(describeDials([torrentWith(12, 7)]), "dialling 7 in all; busiest torrent connected 12 + dialling 7 of limit 55");
});

test("the dials clause of three torrents sums the dials and names the torrent with most connected + dialling", { timeout: 10_000 }, () => {
  const torrents = [torrentWith(10, 8), torrentWith(40, 2), torrentWith(0, 5)];
  assert.equal(describeDials(torrents), "dialling 15 in all; busiest torrent connected 40 + dialling 2 of limit 55");
});

test("the dials clause of no torrent is dialling 0", { timeout: 10_000 }, () => {
  assert.equal(describeDials([]), "dialling 0");
});

// WHY SOURCE-LEVEL: TorrentPool's private fields and its constructor (`new WebTorrent`, which the
// refuse-torrent guard makes throw) leave no way to run `getTorrent` here without a production
// change, so the two `client.add` sites are checked in the source: every `client.add(` result is
// bound to a name and that name is passed to limitDialsToConnectionLimit.
test("every client.add in torrent-pool.js passes its torrent to limitDialsToConnectionLimit", { timeout: 10_000 }, () => {
  const source = readFileSync(new URL("../../services/torrent/torrent-pool.js", import.meta.url), "utf8");
  const adds = [...source.matchAll(/(?:const|let)\s+(\w+)\s*=\s*this\.client\.add\(/g)].map((m) => m[1]);
  const calls = (source.match(/\bthis\.client\.add\(/g) ?? []).length;
  assert.equal(adds.length, 2, "the ordinary add and the replacement add");
  assert.equal(calls, adds.length, "a client.add whose result is not bound cannot be limited");
  for (const name of adds) {
    assert.match(source, new RegExp(`\\blimitDialsToConnectionLimit\\(${name}\\)`), `${name} is not limited`);
  }
});

// torrent-tv/meta#488: WebTorrent's `_drain` shifts the queue and dials without checking
// `destroyed`, so a connection can be made for a peer that was removed while queued and
// nobody owns it. The wrapper notes which connections were dialled for such a peer.
function drainTorrent({ peerDestroyed, dials = true, limitFull = false }) {
  const queued = { addr: "10.9.9.9:1", type: "utpOutgoing", destroyed: peerDestroyed, conn: null };
  const torrent = fakeTorrent({ connected: limitFull ? DEFAULT_LIMIT : 0 });
  torrent._queue.push(queued);
  torrent._drain = function originalDrain() {
    const next = this._queue.shift();
    if (next && dials) next.conn = { dialled: true };
  };
  pool.limitDialsToConnectionLimit(torrent);
  return { torrent, queued };
}

// Read at call time, so a missing export fails each test, not the whole file.
const dialledForDestroyed = () => pool.connectionsDialledForDestroyedPeer;

test("a connection dialled for a destroyed queued peer is noted", { todo: "AC-1", timeout: 10_000 }, () => {
  const { torrent, queued } = drainTorrent({ peerDestroyed: true });
  torrent._drain();
  assert.ok(queued.conn, "the fake dialled");
  assert.equal(dialledForDestroyed().has(queued.conn), true);
});

test("a connection dialled for a live queued peer is not noted", { todo: "AC-1", timeout: 10_000 }, () => {
  const { torrent, queued } = drainTorrent({ peerDestroyed: false });
  torrent._drain();
  assert.ok(queued.conn, "the fake dialled");
  assert.equal(dialledForDestroyed().has(queued.conn), false);
});

test("a destroyed queued peer that gets no connection notes nothing and the drain does not throw", { todo: "AC-1", timeout: 10_000 }, () => {
  const { torrent, queued } = drainTorrent({ peerDestroyed: true, dials: false });
  torrent._drain();
  assert.equal(queued.conn, null);
  assert.equal(dialledForDestroyed() instanceof WeakSet, true);
});

test("a drain held back at the limit notes nothing", { todo: "AC-1", timeout: 10_000 }, () => {
  const { torrent, queued } = drainTorrent({ peerDestroyed: true, limitFull: true });
  torrent._drain();
  assert.equal(torrent._queue.length, 1);
  assert.equal(queued.conn, null);
  assert.equal(dialledForDestroyed() instanceof WeakSet, true);
});

test("a drain with an empty queue does not throw", { todo: "AC-1", timeout: 10_000 }, () => {
  const torrent = fakeTorrent({ connected: 0, queued: 0 });
  pool.limitDialsToConnectionLimit(torrent);
  torrent._drain();
  assert.equal(dialledForDestroyed() instanceof WeakSet, true);
});
