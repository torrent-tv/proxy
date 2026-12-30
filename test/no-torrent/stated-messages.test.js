/**
 * @file The length a peer states for a message is checked before its bytes are kept, and the bytes held for a message
 * are copied in proportion to its length (torrent-tv/meta#588, OpenSpec change `stated-messages`).
 *
 * The real `bittorrent-protocol` reads bytes written to it, in a child process of its own with a heap of 100 MB
 * (`helpers/stated-messages-child.js`). No torrent client, socket, DHT or tracker is made. The pool is not started: where
 * it covers the class is read from its source.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Wire from "bittorrent-protocol";

import * as internals from "../../services/torrent/worker/WebTorrentTailRepeatAdapter.js";
import { answered } from "./helpers/limited-child.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CHILD = "stated-messages-child.js";
const KIB = 1024;
const MIB = KIB * KIB;
/** design.md of the change, "The longest message". */
const LONGEST = MIB;
/** The kinds of the child: BEP 3, BEP 5, BEP 6, BEP 10 with a handshake and another message, and an unknown one. */
const KINDS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 13, 14, 15, 16, 17, 20, 20, 99];
/** What a wire says when it is closed: its own `end` gives the second and the third. */
const CLOSED = "handshake uninterested choke finish close";

test("a message of every kind as long as the longest is read, and one byte more closes the connection",
  () => {
    const { read, reports } = answered(CHILD, "whole", String(LONGEST));
    assert.deepEqual(read, KINDS.map((kind) => ({ kind, given: true, same: true })));
    assert.equal(reports, 0);
    const longer = answered(CHILD, "stated", String(LONGEST + 1));
    assert.deepEqual(longer.read, KINDS.map((kind) =>
      ({ kind, events: CLOSED, report: [{ type: "tcpIncoming", length: LONGEST + 1, longest: LONGEST }] })));
  });

test("a length of 31 or 32 bits closes the connection", () => {
  const lengths = [2 ** 31 - 1, 2 ** 31, 2 ** 32 - 1];
  const { read } = answered(CHILD, "stated", ...lengths.map(String));
  assert.deepEqual(read, lengths.flatMap((length) => KINDS.map((kind) =>
    ({ kind, events: CLOSED, report: [{ type: "tcpIncoming", length, longest: LONGEST }] }))));
});

test("nothing that comes after a refused message is read or kept", () => {
  const { kept, events } = answered(CHILD, "after");
  assert.equal(events, CLOSED);
  assert.ok(kept < MIB, `${kept} bytes are kept of 16 MiB`);
});

test("the rest of the part that states a refused length is not kept", () => {
  const { kept } = answered(CHILD, "rest");
  assert.ok(kept < MIB, `${kept} bytes are kept of 16 MiB`);
});

test("a message of which one byte has come does not take the memory of its whole length", () => {
  const { kept } = answered(CHILD, "first");
  assert.ok(kept < MIB, `${kept} bytes are kept for 32 bytes that came`);
});

test("a message that came in parts takes no more memory than its length", () => {
  const { taken } = answered(CHILD, "behind", "100000", "30000");
  assert.ok(taken <= 100_000, `${taken} bytes of memory for a message of 100000`);
});

test("a piece of a web seed is read whole, longer than any message of a peer", () => {
  const { replaced, pieces, expected, reports } = answered(CHILD, "webSeed");
  assert.deepEqual({ replaced, pieces, reports }, { replaced: true, pieces: expected, reports: 0 });
});

/** design.md of the change, "The bytes held": the most copies of a byte. */
const COPIES = 5;
/** Chosen: the memory for each byte held. Measured 1.0 to 3.2 with one growing piece of memory (2026-12-30). */
const HELD = 16;
for (const [length, size] of [[64 * KIB, 1], [256 * KIB, 1448], [MIB, 16 * KIB], [MIB, 64 * KIB]]) {
  test(`a message of ${length / KIB} KiB in parts of ${size} bytes is copied and held in proportion to its length`,
    () => {
      const { copied, held, last, expected } = answered(CHILD, "copied", String(length), String(size));
      assert.deepEqual(last, expected);
      assert.ok(copied <= COPIES, `${copied} bytes copied for each byte of the message`);
      assert.ok(held <= HELD, `${held} bytes held for each byte of the message`);
    });
}

test("a talk in parts of any size gives the events and answers the library gives", () => {
  const { replaced, talks, differences, reports } = answered(CHILD, "kept");
  assert.deepEqual({ replaced, differences, reports }, { replaced: true, differences: [], reports: [] });
  assert.ok(talks > 800, `${talks} talks compared`);
});

test("an encrypted talk in parts of any size is read as a plain one", () => {
  assert.deepEqual(answered(CHILD, "encrypted"), { replaced: true, compared: 10, differences: [], reports: [] });
});

/** What is kept of a handshake: design.md of the change, "What is kept of an extended handshake". */
const OURS = { ut_metadata: 3, ut_pex: 1, lt_donthave: 7 };

test("a connection keeps of one handshake and of many what is read later, and no more", () => {
  const { kept, given, handshake, mapping } = answered(CHILD, "handshakes", "50");
  assert.deepEqual(kept, Array(50).fill([1, 3]));
  assert.deepEqual([Object.fromEntries(handshake), Object.fromEntries(mapping)], [{ reqq: 250 }, OURS]);
  // The 1000 names, `m`, `reqq` and `v`.
  assert.deepEqual(given, Array(50).fill(1003), "a listener is given each handshake whole");
});

test("a later handshake adds an extension, withdraws one and states another number of requests",
  () => {
    const { kept } = answered(CHILD, "changes", "d1:md6:fourthi8e11:ut_metadatai3e1:xi9ee4:reqqi250ee", "d1:md6:ut_pexi1eee",
      "d1:md11:ut_metadatai0ee4:reqqi5ee", "d4:reqq3:abce", "i5e", "l1:ae", "d1:m3:abc4:reqqi7ee", "x");
    const mapped = { fourth: 8, ut_metadata: 0, ut_pex: 1 };
    assert.deepEqual(kept, [
      { handshake: { reqq: 250 }, mapping: { fourth: 8, ut_metadata: 3 } },
      { handshake: {}, mapping: { fourth: 8, ut_metadata: 3, ut_pex: 1 } },
      { handshake: { reqq: 5 }, mapping: mapped },
      // A number of requests that is no number is not read; a list, a number and a text have no names.
      ...[{}, {}, {}, { reqq: 7 }, { reqq: 7 }].map((handshake) => ({ handshake, mapping: mapped }))
    ]);
  });

test("a handshake that comes before the extensions still tells where to send an answer", () => {
  const { before, now } = answered(CHILD, "early");
  // The head of the message and the piece.
  assert.equal(before.sent.length, 2);
  assert.deepEqual(now, { sent: before.sent, mapping: { ut_metadata: 3 } });
});

test("the pieces of a description are asked for as the library asks", () => {
  const { replaced, same, asked } = answered(CHILD, "asked");
  assert.deepEqual({ replaced, same }, { replaced: true, same: true });
  // Three pieces, three again and two, besides the three other messages of the wire at least.
  assert.ok(asked >= 11, `${asked} messages sent`);
});

test("a handshake is not kept when a listener throws on it", () => {
  const { handshake, mapping } = answered(CHILD, "throwing");
  assert.deepEqual({ handshake, mapping }, { handshake: {}, mapping: { ut_pex: 1 } });
});

test("the class covered is the one WebTorrent makes its connections of", () => {
  assert.ok(internals.wireClass() === Wire);
});

test("a class without a function this needs is refused by name", () => {
  for (const name of ["_write", "_onMessageLength", "_onExtended"]) {
    class Other {}
    for (const other of ["_write", "_onMessageLength", "_onExtended", "_onMessage", "_parse", "destroy"]) Other.prototype[other] = () => {};
    delete Other.prototype[name];
    assert.throws(() => internals.boundMessages(Other, () => {}), new RegExp(`bittorrent-protocol.*${name}`));
  }
});

test("the pool covers the class before it makes the client", () => {
  const source = readFileSync(path.join(ROOT, "services", "torrent", "torrent-pool.js"), "utf8");
  const covers = source.search(/^\s*boundMessages\(wireClass\(\), /m);
  assert.ok(covers !== -1, "the pool covers the class");
  assert.ok(covers < source.indexOf("this.client = "), "and does so first");
});

test("the pool logs a refused message as a warning", () => {
  const source = readFileSync(path.join(ROOT, "services", "torrent", "torrent-pool.js"), "utf8");
  assert.match(source, /boundMessages\(wireClass\(\), \(refused\) => logger\.warn\(describeRefusedMessage\(refused\)\)[,)]/);
});

test("a refused message gives one line with the address, the stated length and the longest",
  async () => {
    const { describeRefusedMessage } = await import("../../services/torrent/torrent-pool.js");
    const line = (wire) => describeRefusedMessage({ wire, length: LONGEST + 1, longest: LONGEST });
    assert.equal(line({ remoteAddress: "192.0.2.1" }), "torrent-pool: closed the connection to peer 192.0.2.1: " +
      "it states a message of 1048577 bytes, the longest read is 1048576");
    // An incoming connection has no address before its torrent is found.
    assert.equal(line({}), "torrent-pool: closed the connection to peer of unknown address: " +
      "it states a message of 1048577 bytes, the longest read is 1048576");
    assert.doesNotMatch(line({ remoteAddress: "a\nb" }), /\n/);
  });
