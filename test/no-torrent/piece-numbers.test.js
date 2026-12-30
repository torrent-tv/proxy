/**
 * @file A piece number of a peer that names no piece of the torrent changes nothing in what the torrent keeps
 * (torrent-tv/meta#588, OpenSpec change `peer-extension-messages`).
 *
 * The real `bittorrent-protocol` and the real rarity map of WebTorrent run over no socket, with a stand-in for the
 * torrent, in a child process with a heap of 100 MB (`helpers/piece-numbers-child.js`). No torrent client, socket, DHT
 * or tracker is made. The pool is not started: its call is read from its source.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { answered } from "./helpers/limited-child.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CHILD = "piece-numbers-child.js";
/** The pieces of the torrent of the child, and its infohash. */
const COUNT = 20;
const INFO_HASH = "11".repeat(20);
const ALL = Array.from({ length: COUNT }, (_, index) => index);

const PAST = [
  ["the first number past the last piece", COUNT],
  ["the largest number", 2 ** 31 - 1],
  ["the number of all bits set, read as -1", 2 ** 32 - 1]
];
for (const [name, number] of PAST) {
  test(`${name} changes nothing that is kept, and the last piece is read`, () => {
    const { events, kept, counted, skipped } = answered(CHILD, "one", String(number));
    assert.deepEqual(events,
      [`have ${COUNT - 1}`, `suggest ${COUNT - 1}`, `allowed-fast ${COUNT - 1}`, "interested", "finish", "close"]);
    assert.deepEqual([kept.allowed, kept.has], [[COUNT - 1], [COUNT - 1]]);
    assert.ok(kept.bytes <= 3, `${kept.bytes} bytes of pieces are kept`);
    assert.deepEqual(counted, { length: COUNT, pieces: ALL.map((index) => (index === COUNT - 1 ? 1 : 0)) });
    // One for the connection, of the first such number, as it is read.
    assert.deepEqual(skipped,
      [{ address: "192.0.2.1", infoHash: INFO_HASH, message: "have", number: number | 0, pieces: COUNT }]);
  });
}

test("of a bitfield longer than the torrent the bytes of the torrent are taken", () => {
  const { read, counted, skipped } = answered(CHILD, "bitfields");
  for (const [name, said] of Object.entries(read)) {
    assert.deepEqual(said.events, ["bitfield", "interested"], name);
    const [bytes, has] = name === "short" ? [1, [0]] : [3, ALL];
    assert.deepEqual([said.kept.bytes, said.kept.has], [bytes, has], name);
  }
  assert.deepEqual(counted, { length: COUNT, pieces: ALL.map((index) => (index === 0 ? 4 : 3)) });
  assert.deepEqual(skipped, [["long", 1000], ["over", 4]]
    .map(([address, number]) => ({ address, infoHash: INFO_HASH, message: "bitfield", number, pieces: COUNT })));
});

test("while the pieces are not known the numbers are kept within the library's limits, but none below 0",
  () => {
    const { before } = answered(CHILD, "unknown");
    assert.deepEqual(before.events, ["have 3", "have 19", "have 20", "have 300000", `have ${2 ** 31 - 1}`,
      "allowed-fast 3", "allowed-fast 25", `allowed-fast ${2 ** 31 - 1}`, "suggest 7", "interested"]);
    assert.deepEqual(before.second.allowed, [3, 25, 2 ** 31 - 1]);
    // What `have` can grow the pieces of a connection to: 400 000 bits (`bittorrent-protocol` `index.js:14`).
    assert.equal(before.second.bytes, 37_501);
    assert.equal(before.first.bytes, 1000);
    assert.deepEqual(before.skipped, [{ address: "second", infoHash: INFO_HASH, message: "have", number: -1, pieces: 0 }]);
  });

test("when the pieces become known, what names none of them is let go, and later numbers are compared",
  () => {
    const { after, later, counted, skipped } = answered(CHILD, "unknown");
    assert.deepEqual(after.first, { allowed: [], bytes: 3, has: ALL });
    assert.deepEqual(after.second, { allowed: [3], bytes: 3, has: [3, 19] });
    assert.deepEqual(later, { events: ["have 5"], kept: { allowed: [3], bytes: 3, has: [3, 5, 19] } });
    assert.deepEqual(counted, { length: COUNT, pieces: ALL.map((index) => ([3, 5, 19].includes(index) ? 2 : 1)) });
    // One for each connection; the second had its report already. The first sent bytes of pieces past the third,
    // and the number stated for it is the first of them.
    assert.equal(skipped[1].number, 24);
    assert.deepEqual(skipped.map(({ address, message, pieces }) => [address, message, pieces]),
      [["second", "have", 0], ["first", "an earlier message", COUNT]]);
  });

test("numbers read before the torrent is given the connection are let go then", () => {
  const { kept, counted, skipped } = answered(CHILD, "early");
  assert.deepEqual(kept, { allowed: [19], bytes: 3, has: ALL });
  assert.deepEqual(counted, { length: COUNT, pieces: ALL.map(() => 1) });
  assert.deepEqual(skipped.map(({ message, pieces }) => [message, pieces]), [["an earlier message", COUNT]]);
});

test("numbers read before the torrent has the connection stay while the pieces are not known", () => {
  const { before, skipped } = answered(CHILD, "waiting");
  assert.deepEqual(before, { allowed: [3, 25], bytes: 4, has: [0, 3] });
  assert.deepEqual(skipped, []);
});

test("an allowed number read before the torrent has the connection, that names no piece, is let go with a report", () => {
  const { kept, skipped } = answered(CHILD, "allowedEarlier");
  assert.deepEqual(kept.allowed, [19]);
  assert.deepEqual(skipped,
    [{ address: "192.0.2.1", infoHash: INFO_HASH, message: "an earlier message", number: 20, pieces: COUNT }]);
});

test("a longer bitfield with no piece past the bytes of the torrent is cut without a report", () => {
  const { kept, skipped } = answered(CHILD, "silent");
  assert.deepEqual([kept.bytes, kept.has, skipped], [3, [0], []]);
});

/** A message of 500 000 bytes is its own memory; less than this is behind the pieces only if they were copied out. */
const COPIED = 100_000;

test("of a long bitfield the message is not held, where the pieces are known", () => {
  const { bytes, behind } = answered(CHILD, "memory", "after");
  assert.ok(bytes === 3 && behind < COPIED, `${bytes} bytes of pieces, ${behind} behind them`);
});

test("of a long bitfield the message is not held, once the pieces become known", () => {
  const { bytes, behind } = answered(CHILD, "memory", "before");
  assert.ok(bytes === 3 && behind < COPIED, `${bytes} bytes of pieces, ${behind} behind them`);
});

test("ordinary messages give the same events, the same pieces kept and the same rarest piece", () => {
  const { bounded, library } = answered(CHILD, "ordinary");
  assert.equal(library.rarest, 6);
  assert.deepEqual(bounded, library);
});

test("of long bitfields the pieces past the torrent are looked through by bytes, and the first one set is stated",
  () => {
    const bytes = 100_000;
    const { most, skipped } = answered(CHILD, "scan", String(bytes), "90000");
    // Each of the two may run a part of the code once for a byte, and once for each bit of one byte.
    assert.ok(most > 0 && most <= 2 * (bytes + 8), `a part ran ${most} times for two times ${bytes} bytes`);
    assert.deepEqual(skipped.map(({ message, number }) => [message, number]), [["an earlier message", 8 * 90_000 + 5]]);
  });

test("a skipped number gives one line with the torrent, the address, the message and the number",
  async () => {
    const { describeSkippedPiece } = await import("../../services/torrent/torrent-pool.js");
    const line = (wire) =>
      describeSkippedPiece({ wire, infoHash: "ab".repeat(20), message: "allowed fast", number: -1, pieces: COUNT });
    assert.equal(line({ remoteAddress: "192.0.2.1" }), "torrent-pool: [abababab] peer 192.0.2.1 states in allowed fast " +
      "what names no piece of the torrent (pieces known: 20): -1; skipped, more of them on this connection are not logged");
    assert.match(line({}), /\] peer of unknown address states in /);
    assert.doesNotMatch(line({ remoteAddress: "a\nb" }), /\n/);
  });

test("the pool compares the numbers before any peer is added", () => {
  const source = readFileSync(path.join(ROOT, "services", "torrent", "torrent-pool.js"), "utf8");
  assert.match(source, /boundPieceNumbers\(added, \(skipped\) => logger\.warn\(describeSkippedPiece\(skipped\)\)\);/);
});
