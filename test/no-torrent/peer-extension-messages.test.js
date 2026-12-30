/**
 * @file An extended handshake that cannot be processed, and the addresses taken from a `ut_pex` message
 * (torrent-tv/meta#588, OpenSpec change `peer-extension-messages`).
 *
 * The real `bittorrent-protocol` and `ut_pex` run over no socket, with a stand-in for the torrent; what reads bytes of a
 * wire or could take much memory runs in a child process with a heap of 100 MB (`helpers/peer-extension-messages-child.js`).
 * No torrent client, socket, DHT or tracker is made. The pool is not started: its calls are read from its source.
 */

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import bencode from "bencode";
import utPex from "ut_pex";

import * as internals from "../../services/torrent/worker/WebTorrentTailRepeatAdapter.js";
import { answered } from "./helpers/limited-child.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CHILD = "peer-extension-messages-child.js";
const INFO_HASH = "ab".repeat(20);
const poolSource = () => readFileSync(path.join(ROOT, "services", "torrent", "torrent-pool.js"), "utf8");
const poolLine = async (name, report) => (await import("../../services/torrent/torrent-pool.js"))[name](report);

// The extended handshake.

/** What a connection says that read the message after the handshake and was then ended. */
const READ_ON = "handshake unchoke interested finish close";

test("a handshake that cannot be processed: the connection reads on, finishes and closes when ended, and one report is made",
  () => {
    const { read, reasons } = answered(CHILD, "bad");
    assert.deepEqual(Object.keys(read), ["number", "list", "extension", "listener"]);
    for (const [name, said] of Object.entries(read)) {
      assert.deepEqual(said, { thrown: [], events: READ_ON, reports: [{ own: true, reason: reasons[name] }] }, name);
    }
  });

test("many handshakes that cannot be processed give one report for each connection", () => {
  const { thrown, reports, reason } = answered(CHILD, "many");
  assert.deepEqual(thrown, []);
  assert.deepEqual(reports, [{ wire: "first", reason }, { wire: "second", reason }]);
});

test("of a handshake that cannot be processed the numbers read before that place stay, and those of earlier ones",
  () => {
    assert.deepEqual(answered(CHILD, "stays"), {
      thrown: [],
      between: { handshake: { reqq: 250 }, mapping: { ut_metadata: 3 } },
      after: { handshake: {}, mapping: { ut_pex: 1 } }
    });
  });

test("a handshake that can be processed, after one that cannot, is given to the extensions", () => {
  assert.deepEqual(answered(CHILD, "later"), {
    thrown: [],
    asked: ["d8:msg_typei0e5:piecei0e", "d8:msg_typei0e5:piecei1e"],
    mapping: { ut_metadata: 3 }
  });
});

test("a dropped handshake gives one line with the address and the reason", async () => {
  const line = (wire, reason) => poolLine("describeUnreadHandshake", { wire, reason });
  assert.equal(await line({ remoteAddress: "192.0.2.1" }, "a reason"), "torrent-pool: dropped an extended handshake " +
    "from peer 192.0.2.1 that cannot be processed: a reason; more of them on this connection are not logged");
  assert.equal(await line({}, "a reason"), "torrent-pool: dropped an extended handshake from peer of unknown address " +
    "that cannot be processed: a reason; more of them on this connection are not logged");
  assert.doesNotMatch(await line({ remoteAddress: "a\nb" }, "c\nd"), /\n/);
});

test("the pool logs a dropped handshake as a warning", () => {
  assert.match(poolSource(), /boundMessages\(wireClass\(\), [\s\S]{0,200}?logger\.warn\(describeUnreadHandshake\(/);
});

test("an error at a message of an extension is not taken for a handshake", () => {
  assert.deepEqual(answered(CHILD, "other"), { thrown: ["of a listener"], reports: 0 });
});

test("a handshake that cannot be processed is dropped also where no report is asked for", () => {
  const { thrown, log } = answered(CHILD, "unreported");
  assert.deepEqual([thrown, log.includes("interested")], [[], true]);
});

// The wrappers of the adapter.

test("the wrappers act on a connection in the order they were added, through one listener, and go with their torrent",
  () => {
    const { all, listeners, first, second, left } = answered(CHILD, "wrappers");
    assert.deepEqual(all, ["refuse", "once", "drop", "hold", "share", "numbers", "addresses"]);
    assert.equal(listeners, 1);
    assert.deepEqual([first, second, left], [["refuse"], ["refuse", "drop"], false]);
  });

// The addresses of a `ut_pex` message.

/** design.md of the change, "The number of addresses". */
const MOST = 100;

/** `count` IPv4 addresses, others for each `from`. */
function v4(count, from = 0) {
  const bytes = Buffer.alloc(6 * count);
  for (let index = 0; index < count; index += 1) {
    bytes.writeUInt32BE(0x0a000000 + from + index, 6 * index);
    bytes.writeUInt16BE(6881, 6 * index + 4);
  }
  return bytes;
}
function v6(count, from = 0) {
  const bytes = Buffer.alloc(18 * count);
  for (let index = 0; index < count; index += 1) {
    bytes.writeUInt16BE(0x2001, 18 * index);
    bytes.writeUInt32BE(from + index, 18 * index + 12);
    bytes.writeUInt16BE(6881, 18 * index + 16);
  }
  return bytes;
}
/** A flag of BEP 11 for each address, in turn, so that a flag given to another address is seen. */
const flags = (count) => Buffer.from(Array.from({ length: count }, (_, index) => 1 << (index % 5)));
const added = (four, six = 0, from = 0) =>
  ({ added: v4(four, from), "added.f": flags(four), added6: v6(six, from), "added6.f": flags(six) });
const dropped = (four, six = 0, from = 0) => ({ dropped: v4(four, from), dropped6: v6(six, from) });

/** The real `ut_pex` of a connection, bounded as the proxy does it or as the library made it. */
function exchange(bounded = true) {
  const torrent = Object.assign(new EventEmitter(), { infoHash: INFO_HASH });
  const reports = [];
  if (bounded) internals.boundPexAddresses?.(torrent, (report) => { reports.push(report); });
  const Extension = utPex();
  let destroyed = false;
  const wire = Object.assign(new EventEmitter(), { destroy: () => { destroyed = true; }, extended() {} });
  wire.ut_pex = new Extension(wire);
  const events = [];
  wire.ut_pex.on("peer", (peer, given) => { events.push(["peer", peer, given]); });
  wire.ut_pex.on("dropped", (peer) => { events.push(["dropped", peer]); });
  torrent.emit("wire", wire);
  return {
    wire, events, reports,
    destroyed: () => destroyed,
    /** A message that comes `after` the library's shortest time between two. */
    send(fields, after = true) {
      if (after) wire.ut_pex._lastMessageTimestamp = 0;
      wire.ut_pex.onMessage(Buffer.isBuffer(fields) ? fields : bencode.encode(fields));
    }
  };
}

/** The events of these messages, from the proxy and from the library alone. */
function both(...messages) {
  return [exchange(), exchange(false)].map((peer) => {
    for (const fields of messages) peer.send(fields);
    return peer.events;
  });
}

test("a message of as many addresses as are taken gives the events of the library", () => {
  for (const fields of [added(MOST), added(0, MOST), added(MOST / 2, MOST / 2)]) {
    const [given, library] = both(fields);
    assert.equal(library.length, MOST);
    assert.deepEqual(given, library);
  }
  const [given, library] = both({ ...added(MOST / 2, MOST / 2), ...dropped(MOST / 2, MOST / 2, 1_000) });
  assert.equal(library.length, 2 * MOST);
  assert.deepEqual(given, library);
});

test("messages that add addresses and drop them, one after another, give the events of the library", () => {
  const [given, library] = both(
    added(MOST), dropped(MOST), added(MOST, 0, 1_000), added(MOST), dropped(MOST, 0, 1_000), added(MOST, 0, 1_000),
    added(30, 20, 2_000), dropped(30, 20, 2_000), added(30, 20, 2_000));
  assert.equal(library.length, 6 * MOST + 150);
  assert.deepEqual(given, library);
});

test("of one address more than are taken the first are taken, each with its flags", () => {
  for (const [fields, first] of [[added(MOST + 1), added(MOST)], [added(0, MOST + 1), added(0, MOST)]]) {
    const [given] = both(fields);
    const [, library] = both(first);
    assert.deepEqual(given, library);
  }
});

test("IPv4 and IPv6 addresses are counted together, the added ones apart from the dropped", () => {
  const [given] = both({ ...added(70, 70), ...dropped(70, 70, 1_000) });
  const [, library] = both({ ...added(70, 30), ...dropped(70, 30, 1_000) });
  assert.equal(library.length, 2 * MOST);
  assert.deepEqual(given, library);
  const [six] = both({ ...added(MOST, 5), ...dropped(MOST, 5, 1_000) });
  assert.deepEqual([...new Set(six.map(([, peer]) => peer.startsWith("[")))], [false]);
});

test("a message of 1 MiB gives as many addresses as are taken", () => {
  const { thrown, length, taken, kept } = answered(CHILD, "pex", "many");
  assert.ok(length > 1_000_000 && length <= 1_048_576, `${length} bytes`);
  assert.deepEqual({ thrown, taken, kept }, { thrown: [], taken: { peer: MOST, dropped: 0 }, kept: [MOST, 0] });
});

for (const name of ["added", "dropped"]) {
  test(`${name} that is no byte string and states a length gives no address`, () => {
    const { thrown, taken, kept } = answered(CHILD, "pex", name);
    assert.deepEqual({ thrown, taken, kept }, { thrown: [], taken: { peer: 0, dropped: 0 }, kept: [0, 0] });
  });
}

test("an address list that is no byte string is not taken, and the others of the message are", () => {
  const others = { added: added(2), added6: added(0, 2), dropped: dropped(2), dropped6: dropped(0, 2) };
  for (const name of Object.keys(others)) {
    for (const value of [{ length: 36 }, Array(36).fill(1)]) {
      const rest = Object.fromEntries(Object.keys(others).filter((other) => other !== name)
        .map((other) => [other, others[other][other]]));
      const message = { ...rest, "added.f": flags(2), "added6.f": flags(2) };
      const [given] = both({ ...message, [name]: value });
      const [, library] = both(message);
      assert.equal(library.length, 6, name);
      assert.deepEqual(given, library, name);
    }
  }
});

test("a connection keeps of many messages no more addresses than one gives, the last ones", () => {
  for (const [map, make] of [["_remoteAddedPeers", added], ["_remoteDroppedPeers", dropped]]) {
    const peer = exchange();
    for (let round = 0; round < 5; round += 1) peer.send(make(60, 0, 100 * round));
    // Each address was given, and stays given.
    assert.equal(peer.events.length, 300);
    const last = peer.events.slice(-MOST).map(([, address]) => address);
    assert.deepEqual(Object.keys(peer.wire.ut_pex[map]), last);
  }
});

test("addresses cut off a message give one report for the connection, with the numbers it states",
  () => {
    const peer = exchange();
    peer.send({ ...added(MOST, 1), ...dropped(2, 3, 1_000) });
    peer.send(added(MOST + 7, 0, 2_000));
    assert.deepEqual(peer.reports.map(({ wire, ...stated }) => ({ own: wire === peer.wire, ...stated })),
      [{ own: true, infoHash: INFO_HASH, added: MOST + 1, dropped: 5, limit: MOST }]);
    const other = exchange();
    other.send(dropped(0, MOST + 1));
    assert.deepEqual(other.reports.map(({ added, dropped }) => [added, dropped]), [[0, MOST + 1]]);
  });

test("a message of as many addresses as are taken gives no report", () => {
  const peer = exchange();
  peer.send({ ...added(MOST / 2, MOST / 2), ...dropped(MOST / 2, MOST / 2, 1_000) });
  assert.deepEqual(peer.reports, []);
});

test("a message that cannot be read gives nothing, and a second within a minute still closes the connection", () => {
  const peer = exchange();
  peer.send(Buffer.from("x"));
  peer.send(Buffer.from("i5e"));
  peer.send(Buffer.alloc(0));
  assert.deepEqual([peer.events, peer.destroyed()], [[], false]);
  peer.send(added(2));
  peer.send(added(2, 0, 100), false);
  assert.deepEqual([peer.events.length, peer.destroyed()], [2, true]);
});

test("a wire without ut_pex is left as it is", () => {
  const torrent = new EventEmitter();
  internals.boundPexAddresses?.(torrent, () => {});
  const wire = new EventEmitter();
  torrent.emit("wire", wire);
  assert.equal("ut_pex" in wire, false);
});

test("cut addresses give one line with the torrent, the address, the numbers and how many are taken",
  async () => {
    const line = (wire, limit = 100) =>
      poolLine("describeCutPeerList", { wire, infoHash: INFO_HASH, added: 149_000, dropped: 0, limit });
    assert.equal(await line({ remoteAddress: "192.0.2.1" }), "torrent-pool: [abababab] took at most 100 added and 100 " +
      "dropped addresses of a ut_pex message of peer 192.0.2.1, which states 149000 and 0; " +
      "more of them on this connection are not logged");
    assert.match(await line({}, 7), /took at most 7 added and 7 dropped /);
    assert.doesNotMatch(await line({ remoteAddress: "a\nb" }), /\n/);
  });

test("the pool bounds the addresses before any peer is added", () => {
  assert.match(poolSource(), /boundPexAddresses\(added, \(cut\) => logger\.warn\(describeCutPeerList\(cut\)\)\);/);
});

// What is left of a message besides the number of its addresses.

test("after as many IPv4 addresses as are taken, or more, no IPv6 address is taken", () => {
  for (const four of [MOST, MOST + 50]) {
    const [given] = both({ ...added(four, 70), ...dropped(four, 70, 1_000) });
    const [, library] = both({ ...added(MOST), ...dropped(MOST, 0, 1_000) });
    assert.deepEqual(given, library, String(four));
  }
});

test("a list that is no whole number of addresses is read as the library reads it", () => {
  for (const bytes of [5, 6 * MOST + 3]) {
    const [given, library] = both({ added: Buffer.alloc(bytes, 1), "added.f": flags(MOST) });
    assert.deepEqual([given, library], [[], []], `${bytes} bytes`);
  }
});

test("added addresses without their flags give nothing, as with the library", () => {
  const [given, library] = both({ added: v4(2) });
  assert.deepEqual([given, library], [[], []]);
});

test("flags that are no byte string give no flag, and the addresses are taken", () => {
  const [given] = both({ added: v4(2), "added.f": [16, 16], added6: v6(1), "added6.f": [16] });
  const [, library] = both({ added: v4(2), "added.f": Buffer.alloc(2), added6: v6(1), "added6.f": Buffer.alloc(1) });
  assert.equal(library.length, 3);
  assert.deepEqual(given, library);
});

test("after a message that cannot be read, one within a minute closes the connection, as with the library", () => {
  for (const unreadable of ["x", "i5e"]) {
    const closed = [exchange(), exchange(false)].map((peer) => {
      peer.send(Buffer.from(unreadable));
      peer.send(added(2), false);
      return [peer.events.length, peer.destroyed()];
    });
    assert.deepEqual(closed, [[0, true], [0, true]], unreadable);
  }
});
