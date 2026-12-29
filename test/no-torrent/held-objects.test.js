/**
 * The worker's memory line says how many torrents and uTP connections it still
 * holds. On 2026-10-04 a heap snapshot found 957 uTP sockets whose close never
 * came back and 595 destroyed torrents they kept alive; none of it was in any
 * figure printed. No torrent and no socket are made here.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { sourceOf } from "./helpers/source-text.js";
import * as heldObjects from "../../services/torrent/worker/held-objects.js";

const { describeHeldObjects } = heldObjects;
// Read at call time, so a missing export fails each census test, not the whole file.
const describePeerCensus = (...args) => heldObjects.describePeerCensus(...args);
const describeDescriptions = (...args) => heldObjects.describeDescriptions(...args);
import { destroyedTorrents, noteTorrentDestroyed } from "../../services/torrent/destroyed-torrents.js";

test("the clause names live torrents, destroyed ones not yet collected, and uTP", () => {
  assert.equal(
    describeHeldObjects({
      liveTorrents: 1,
      destroyed: { total: 671, notCollected: 595 },
      utp: { sockets: 958, connections: 964, closing: 580 }
    }),
    "torrents 1 live, 595 destroyed and not collected (671 destroyed in all); " +
      "uTP 958 socket(s), 964 connection(s), 580 destroyed and still closing"
  );
});

test("without a uTP module that counts, the clause says only what it knows", () => {
  assert.equal(
    describeHeldObjects({ liveTorrents: 0, destroyed: { total: 0, notCollected: 0 }, utp: null }),
    "torrents 0 live, 0 destroyed and not collected (0 destroyed in all)"
  );
});

test("a destroyed torrent is counted once however often it is said", () => {
  const before = destroyedTorrents();
  const torrent = {};
  noteTorrentDestroyed(torrent);
  noteTorrentDestroyed(torrent);
  noteTorrentDestroyed(null);
  const after = destroyedTorrents();
  assert.equal(after.total - before.total, 1);
  assert.equal(after.notCollected - before.notCollected, 1);
});

// The peer census: plain fake objects shaped like WebTorrent 2.8.5's Torrent and Peer
// (`_peers` a Map, `wires` and `_queue` arrays, `_numConns`, `peer.type`, `.conn`, `.wire`,
// `.destroyed`). No torrent client, socket, DHT or tracker is made here.
const HANDSHAKE_TIMEOUT_MS = 25_000;
const peer = (type, { conn = null, wire = null, destroyed = false } = {}) => ({ type, conn, wire, destroyed });
const fakeTorrent = (peers, { wires = [], queue = [], numConns = 0 } = {}) => ({
  _peers: new Map(peers.map((p, i) => [`p${i}-${Math.random()}`, p])),
  wires,
  _queue: queue,
  _numConns: numConns
});
const clause = (n, [uo, ui, to, ti, ot], [w, inW, c, old, none, dead], numConns, [q, qd]) =>
  `peers ${n} (utp-out ${uo}, utp-in ${ui}, tcp-out ${to}, tcp-in ${ti}, other ${ot}): ` +
  `with wire ${w} (${inW} in wires), connection without wire ${c} (${old} older than 25s), ` +
  `no connection ${none}, destroyed still listed ${dead}; numConns ${numConns}; queue ${q} (${qd} destroyed)`;

test("the census counts peers by transport and by state", () => {
  const t0 = 1_000_000;
  const firstSeen = new WeakMap();
  const wireInWires = {};
  const orphanWire = {};
  const old = peer("tcpOutgoing", { conn: {} });
  const young = peer("tcpIncoming", { conn: {} });
  const torrent = fakeTorrent([peer("utpOutgoing", { conn: {}, wire: wireInWires })], {
    wires: [wireInWires],
    queue: [peer("tcpOutgoing"), peer("tcpOutgoing", { destroyed: true })],
    numConns: 7
  });
  torrent._peers.set("old", old);
  describePeerCensus([torrent], t0, firstSeen);
  torrent._peers.set("young", young);
  describePeerCensus([torrent], t0 + 20_000, firstSeen);
  torrent._peers.set("orphan", peer("utpIncoming", { conn: {}, wire: orphanWire }));
  torrent._peers.set("none", peer("webrtc"));
  torrent._peers.set("dead", peer("tcpOutgoing", { destroyed: true }));
  assert.equal(
    describePeerCensus([torrent], t0 + 30_000, firstSeen),
    clause(6, [1, 1, 2, 1, 1], [2, 1, 2, 1, 1, 1], 7, [2, 1])
  );
});

test("the census sums over every live torrent", () => {
  const a = fakeTorrent([peer("tcpOutgoing")], { numConns: 1, queue: [peer("tcpOutgoing")] });
  const b = fakeTorrent([peer("tcpOutgoing"), peer("utpIncoming")], {
    numConns: 2,
    queue: [peer("tcpOutgoing", { destroyed: true })]
  });
  assert.equal(
    describePeerCensus([a, b], 0, new WeakMap()),
    clause(3, [0, 1, 2, 0, 0], [0, 0, 0, 0, 3, 0], 3, [2, 1])
  );
});

test("a peer is older than the handshake timeout only past 25 s without a wire", () => {
  const t0 = 5_000;
  const firstSeen = new WeakMap();
  const torrent = fakeTorrent([peer("tcpOutgoing", { conn: {} })]);
  describePeerCensus([torrent], t0, firstSeen);
  assert.match(describePeerCensus([torrent], t0 + HANDSHAKE_TIMEOUT_MS, firstSeen), /connection without wire 1 \(0 older than 25s\)/);
  assert.match(describePeerCensus([torrent], t0 + HANDSHAKE_TIMEOUT_MS + 1, firstSeen), /connection without wire 1 \(1 older than 25s\)/);
});

test("with no live torrent every count is zero", () => {
  assert.equal(describePeerCensus([], 0, new WeakMap()), clause(0, [0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], 0, [0, 0]));
});

test("the memory line carries the census after the uTP clause and is unchanged without it", () => {
  const held = { liveTorrents: 0, destroyed: { total: 0, notCollected: 0 }, utp: { sockets: 1, connections: 2, closing: 0 } };
  const base = describeHeldObjects(held);
  const census = describePeerCensus([], 0, new WeakMap());
  assert.equal(describeHeldObjects({ ...held, peers: census }), `${base}; ${census}`);
  assert.equal(describeHeldObjects({ ...held, utp: null, peers: census }), `${describeHeldObjects({ ...held, utp: null })}; ${census}`);
});

test("the census holds no peer alive once the torrent lets it go", async (t) => {
  if (typeof globalThis.gc !== "function") {
    t.skip("needs node --expose-gc");
    return;
  }
  const firstSeen = new WeakMap();
  const torrent = fakeTorrent([]);
  let ref;
  (() => {
    const p = peer("tcpOutgoing", { conn: {} });
    ref = new WeakRef(p);
    torrent._peers.set("x", p);
    describePeerCensus([torrent], 0, firstSeen);
    torrent._peers.delete("x");
  })();
  for (let i = 0; i < 10 && ref.deref() !== undefined; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    globalThis.gc();
  }
  assert.equal(ref.deref(), undefined);
});

// The descriptions clause: a torrent holds `infoBuffer`, and each wire's metadata exchange holds bytes of its own
// or the torrent's. Plain fake objects.
const infoBuffer = new Uint8Array([100, 101]);
const holding = (metadata) => ({ ut_metadata: { _metadataComplete: true, metadata } });
const fetching = () => ({ ut_metadata: { _metadataComplete: false, metadata: new Uint8Array(2) } });
const descriptions = (held, copies) => `descriptions: held by ${held} wire(s), ${copies} with a copy of their own`;

test("the clause counts the wires that hold the torrent's description, not one still fetching it", () => {
  const torrent = { infoBuffer, wires: [holding(infoBuffer), holding(infoBuffer), holding(infoBuffer), fetching()] };
  assert.equal(describeDescriptions([torrent]), descriptions(3, 0));
});

test("equal bytes that are not the torrent's own are counted as a copy, over every torrent", () => {
  const first = { infoBuffer, wires: [holding(infoBuffer), holding(infoBuffer.slice())] };
  const second = { infoBuffer: infoBuffer.slice(), wires: [holding(infoBuffer)] };
  assert.equal(describeDescriptions([first]), descriptions(2, 1));
  assert.equal(describeDescriptions([first, second]), descriptions(3, 2));
});

test("with no torrent, one without wires, or a wire without the extension, the clause counts none", () => {
  assert.equal(describeDescriptions([{ infoBuffer }]), descriptions(0, 0));
  assert.equal(describeDescriptions([]), descriptions(0, 0));
  assert.equal(describeDescriptions([{ infoBuffer, wires: [{}] }]), descriptions(0, 0));
});

test("the worker's memory line carries the descriptions clause of every torrent", () => {
  const source = sourceOf(["services/torrent/worker", ["worker", "js"].join(".")].join("/"));
  assert.match(source, /import \{[^}]*\bdescribeDescriptions\b[^}]*\} from "\.\/held-objects\.js"/);
  const start = source.indexOf("readExtra:");
  assert.notEqual(start, -1);
  const body = source.slice(start, source.indexOf("scope:", start));
  assert.match(body, /describeDescriptions\(pool\.client\?\.torrents \?\? \[\]\)/);
});
