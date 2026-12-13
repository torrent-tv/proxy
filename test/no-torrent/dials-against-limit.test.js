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
import * as pool from "../../services/torrent/torrent-pool.js";

const AC = "AC-2";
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

test("with 25 connected and 200 queued, 200 drains leave 30 dials in progress", { todo: AC, timeout: 10_000 }, () => {
  const torrent = limited({ connected: 25, queued: 200 });
  for (let i = 0; i < 200; i += 1) torrent._drain();
  assert.equal(dialsOf(torrent), DEFAULT_LIMIT - 25);
  assert.equal(torrent._queue.length, 200 - (DEFAULT_LIMIT - 25));
});

test("a client that states no limit gets the default of 55", { todo: AC, timeout: 10_000 }, () => {
  const torrent = limited({ maxConns: undefined, connected: 5, queued: 200 });
  for (let i = 0; i < 200; i += 1) torrent._drain();
  assert.equal(dialsOf(torrent), DEFAULT_LIMIT - 5);
});

test("the client's own limit is used when it states one", { todo: AC, timeout: 10_000 }, () => {
  const torrent = limited({ maxConns: 10, connected: 4, queued: 50 });
  for (let i = 0; i < 50; i += 1) torrent._drain();
  assert.equal(dialsOf(torrent), 6);
});

test("a dial that ends lets exactly one more start", { todo: AC, timeout: 10_000 }, () => {
  const torrent = limited({ connected: 25, queued: 200 });
  for (let i = 0; i < 200; i += 1) torrent._drain();
  const ended = [...torrent._peers.values()].find((p) => p.conn && !p.connected);
  torrent._peers.delete(ended.addr);
  for (let i = 0; i < 50; i += 1) torrent._drain();
  assert.equal(dialsOf(torrent), DEFAULT_LIMIT - 25);
  assert.equal(torrent._queue.length, 200 - (DEFAULT_LIMIT - 25) - 1);
});

test("connected peers plus dials never exceed the limit while dials connect and end", { todo: AC, timeout: 10_000 }, () => {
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

test("when the connected peers already fill the limit, no dial starts", { todo: AC, timeout: 10_000 }, () => {
  const torrent = limited({ connected: DEFAULT_LIMIT, queued: 20 });
  for (let i = 0; i < 20; i += 1) torrent._drain();
  assert.equal(dialsOf(torrent), 0);
  assert.equal(torrent._queue.length, 20);
});

test("an empty queue starts nothing", { todo: AC, timeout: 10_000 }, () => {
  const torrent = limited({ connected: 25, queued: 0 });
  torrent._drain();
  assert.equal(dialsOf(torrent), 0);
});

test("incoming peers are not counted as dials", { todo: AC, timeout: 10_000 }, () => {
  const torrent = limited({ connected: 10, queued: 100 });
  // Incoming connections that have a socket and are not yet connected.
  for (let i = 0; i < 20; i += 1) {
    torrent._peers.set(`in-${i}`, { addr: `in-${i}`, type: i % 2 ? "tcpIncoming" : "utpIncoming", conn: {}, connected: false });
  }
  for (let i = 0; i < 100; i += 1) torrent._drain();
  const outgoingDials = [...torrent._peers.values()].filter((p) => p.type === "utpOutgoing" && p.conn && !p.connected).length;
  assert.equal(outgoingDials, DEFAULT_LIMIT - 10);
});

test("countDialsInProgress counts outgoing peers with a socket that are not connected", { todo: AC, timeout: 10_000 }, () => {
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

test("countDialsInProgress is 0 for a torrent with no peers, no peer map or no torrent", { todo: AC, timeout: 10_000 }, () => {
  assert.equal(pool.countDialsInProgress(fakeTorrent()), 0);
  assert.equal(pool.countDialsInProgress({}), 0);
  assert.equal(pool.countDialsInProgress(null), 0);
  assert.equal(pool.countDialsInProgress(undefined), 0);
});

test("countDialsInProgress follows the dials the wrapped drain starts", { todo: AC, timeout: 10_000 }, () => {
  const torrent = limited({ connected: 25, queued: 200 });
  for (let i = 0; i < 7; i += 1) torrent._drain();
  assert.equal(pool.countDialsInProgress(torrent), 7);
  for (let i = 0; i < 200; i += 1) torrent._drain();
  assert.equal(pool.countDialsInProgress(torrent), DEFAULT_LIMIT - 25);
});
