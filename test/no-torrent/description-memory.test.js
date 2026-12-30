/**
 * @file The memory taken for a description that peers state the size of follows what is received, and a description of an
 * honest peer is still received and verified (torrent-tv/meta#588, OpenSpec change `peer-extension-messages`).
 *
 * The real `ut_metadata` runs over stand-ins for the wires (`helpers/metadata-peer.js`), and an `EventEmitter` stands for
 * the torrent; what takes memory is measured in a child process with a heap of 100 MB
 * (`helpers/description-memory-child.js`). No torrent client, socket, DHT or tracker is made. The pool is not started:
 * its call is read from its source.
 */

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import bencode from "bencode";

import * as internals from "../../services/torrent/worker/WebTorrentTailRepeatAdapter.js";
import { answered } from "./helpers/limited-child.js";
import { connectPeer, descriptionOf, PIECE } from "./helpers/metadata-peer.js";
import { hashes, torrentFile } from "./helpers/torrent-file.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CHILD = "description-memory-child.js";
/** Chosen: the memory of array buffers allowed besides the bytes a check names. */
const BESIDES = 1 << 20;
/** Of the 55 others of the case `honest`, 37 state more than one piece and hold the one they sent. */
const HELD_BY_THE_OTHERS = 37 * PIECE;

test("connections that state the largest size take no memory for it until pieces come, then what comes",
  () => {
    const { asked, received, repeated, piece, peers, requests } = answered(CHILD, "stated");
    assert.ok(asked < BESIDES, `${asked} bytes for connections that sent nothing`);
    assert.ok(received < peers * piece + BESIDES, `${received} bytes for ${peers} pieces`);
    assert.ok(repeated < peers * piece + BESIDES, `${repeated} bytes after one piece came 1000 times`);
    // Every piece is asked for, as before.
    assert.deepEqual(requests, Array(peers).fill(Math.ceil(10_000_000 / piece)));
  });

test("the description of an honest peer is taken among peers that state other sizes, and theirs is let go",
  () => {
    const { read, right } = answered(CHILD, "honest");
    for (const [order, { taken, had, later }] of Object.entries(read)) {
      assert.deepEqual(taken, [right], order);
      assert.ok(had < HELD_BY_THE_OTHERS / 2, `${order}: ${had} bytes held when the torrent has its description`);
      assert.ok(later < HELD_BY_THE_OTHERS / 2, `${order}: ${later} bytes held after pieces that came later`);
    }
  });

test("of a refused description nothing stays, and the right one of another peer is taken", () => {
  const { held, refused, taken, right } = answered(CHILD, "refused");
  assert.equal(refused, 1);
  // The description of 1 000 000 bytes.
  assert.ok(held < 200_000, `${held} bytes held after the refusal`);
  assert.deepEqual(taken, [right]);
});

test("a description asked for anew counts no piece of the time before", () => {
  const { right, ...answer } = answered(CHILD, "anew");
  assert.deepEqual(answer, { again: [[0, 0], [0, 1], [0, 2]], withOne: 0, taken: [right], refused: 0 });
});

test("of a message with a piece only the piece is held", () => {
  const { received, counted } = answered(CHILD, "padded");
  assert.equal(counted, 55);
  assert.ok(received < BESIDES, `${received} bytes held for 55 pieces of one byte`);
});

test("of a connection that is not asked again nothing stays", () => {
  const { held, refused } = answered(CHILD, "refusedTwice");
  assert.equal(refused, 2);
  assert.ok(held < 200_000, `${held} bytes held after the second refusal`);
});

// What the other checks of a connection rest on, with the pieces held one by one.

/** Piece hashes enough for a description of three pieces. */
const HASHES = 2_000;
const FILM = torrentFile({ length: HASHES * PIECE, pieceLength: PIECE, pieces: hashes(HASHES) });
const RIGHT = descriptionOf(FILM);
const PIECES = Math.ceil(RIGHT.length / PIECE);

const data = (piece, length) =>
  Buffer.concat([bencode.encode({ msg_type: 1, piece, total_size: RIGHT.length }), Buffer.alloc(length)]);

for (const [kind, message] of [
  ["a last piece that is too long", data(PIECES - 1, PIECE)],
  ["a piece number past the end", data(PIECES, 1)],
  ["a negative piece number", data(-1, 1)],
  // Without the check of the number it would be taken for piece 0.
  ["a piece number that is an empty text", data("", 1)],
  ["an empty message", Buffer.alloc(0)]
]) {
  test(`${kind} is dropped with a report, counts no piece, and the right description is taken`, async () => {
    const taken = [];
    const dropped = [];
    const torrent = Object.assign(new EventEmitter(), { wires: [], _onMetadata: (metadata) => { taken.push(metadata); } });
    internals.dropMalformedMetadata(torrent, (report) => { dropped.push(report); });
    internals.holdDescriptionPieces?.(torrent);
    const peer = connectPeer(torrent, { infoHash: FILM.infoHash, size: RIGHT.length });
    const counted = () => Array.from({ length: PIECES + 1 }, (_, piece) => peer.exchange._bitfield.get(piece));
    peer.sendPiece(RIGHT, 0);
    const before = counted();
    peer.sendRaw(message);
    assert.deepEqual(counted(), before);
    assert.equal(dropped.length, 1);
    peer.send(RIGHT);
    await peer.settled();
    assert.equal(taken.length, 1);
  });
}

/** A torrent stand-in with the pieces held one by one, and a connection that states a description of `size` bytes. */
function held(size) {
  const taken = [];
  const dropped = [];
  const torrent = Object.assign(new EventEmitter(), { wires: [], _onMetadata: (metadata) => { taken.push(metadata); } });
  internals.askForDescriptionOnce(torrent, () => {});
  internals.dropMalformedMetadata(torrent, (report) => { dropped.push(report); });
  internals.holdDescriptionPieces(torrent);
  return { taken, dropped, peer: connectPeer(torrent, { infoHash: FILM.infoHash, size }) };
}

test("a piece number past the end with no bytes is dropped with a report", () => {
  const { dropped, peer } = held(2 * PIECE);
  peer.sendRaw(bencode.encode({ msg_type: 1, piece: 2, total_size: 2 * PIECE }));
  assert.equal(dropped.length, 1);
});

// A piece is held only with the length it has in a description of the stated size (BEP 9): 16 KiB, and the rest in the
// last one.

/** A description of two pieces, the second of 100 bytes. */
const TWO = PIECE + 100;
/** What a piece number `piece` of `length` bytes leaves: whether it counts as received, and the reports. */
function given(piece, length) {
  const { dropped, peer } = held(TWO);
  peer.sendRaw(Buffer.concat([bencode.encode({ msg_type: 1, piece, total_size: TWO }), Buffer.alloc(length, 1)]));
  return [peer.exchange._bitfield.get(piece), dropped.length];
}

for (const [kind, piece, length] of [
  ["a piece with no data", 0, 0],
  ["a piece one byte short", 0, PIECE - 1],
  ["a piece one byte long", 0, PIECE + 1],
  ["a last piece with no data", 1, 0],
  ["a last piece one byte short", 1, 99]
]) {
  test(`${kind} is dropped with a report and counts no piece`, () => {
    assert.deepEqual(given(piece, length), [false, 1]);
  });
}

test("a last piece one byte long is dropped with a report and counts no piece", () => {
  assert.deepEqual(given(1, 101), [false, 1]);
});

test("a first piece of 16 KiB and a shorter last piece with what is left are taken", () => {
  assert.deepEqual([given(0, PIECE), given(1, 100)], [[true, 0], [true, 0]]);
});

test("connections that send every piece with no data take no memory for the stated size",
  () => {
    const { sent, taken } = answered(CHILD, "empty");
    assert.ok(taken < BESIDES, `${taken} bytes taken for ${sent} bytes of messages`);
  });

// A description refused after the torrent has its own.

test("once the torrent has its description, a connection whose own is then refused is not asked again and holds nothing",
  () => {
    const { pieces, after, shaken, held: bytes, taken, askedAgain } = answered(CHILD, "late", "meanwhile");
    assert.deepEqual({ after, shaken, taken }, { after: pieces, shaken: pieces, taken: 0 });
    // What the line of the refusal is made of: it says that the peer is not asked again.
    assert.deepEqual(askedAgain, [false]);
    assert.ok(bytes < BESIDES, `${bytes} bytes held`);
  });

test("while the torrent has no description, a connection whose own is refused is asked again", () => {
  const { pieces, after, shaken, taken, askedAgain } = answered(CHILD, "late", "never");
  assert.deepEqual({ after, shaken, taken }, { after: 2 * pieces, shaken: 2 * pieces, taken: 0 });
  assert.deepEqual(askedAgain, [true]);
});

test("a refusal of a peer that no longer takes the messages says that it is not asked again", async () => {
  const refused = [];
  const torrent = Object.assign(new EventEmitter(), { wires: [], _onMetadata: () => {} });
  internals.refuseWrongDescriptions(torrent, (refusal) => { refused.push(refusal); });
  internals.askForDescriptionOnce(torrent, () => {});
  internals.holdDescriptionPieces(torrent);
  const peer = connectPeer(torrent, { infoHash: FILM.infoHash, size: RIGHT.length });
  // `wire.extended` of bittorrent-protocol 4.1.21 once the peer's handshake has withdrawn `ut_metadata`.
  peer.wire.extended = () => { throw new Error("Unrecognized extension: ut_metadata"); };
  peer.send(descriptionOf(torrentFile({
    length: HASHES * PIECE, pieceLength: PIECE, pieces: hashes(HASHES + 1).subarray(20), info: { name: "Fake" }
  })));
  await peer.settled();
  assert.deepEqual(refused.map(({ asksAgain }) => asksAgain), [false]);
});

for (const [name, has] of [["a connection made before", undefined], ["a connection made after", FILM.bytes]]) {
  test(`${name} the torrent has its description is not asked at a later handshake, and holds nothing`, () => {
    const torrent = Object.assign(new EventEmitter(), { wires: [], _onMetadata: () => {} });
    internals.refuseWrongDescriptions(torrent, () => {});
    internals.askForDescriptionOnce(torrent, () => {});
    internals.holdDescriptionPieces(torrent);
    const own = () => Object.assign(torrent, { metadata: FILM.bytes, infoBuffer: RIGHT }).emit("metadata");
    if (has) own();
    // It states no size before the torrent has the description.
    const peer = connectPeer(torrent, { infoHash: FILM.infoHash, size: undefined, has });
    if (!has) own();
    peer.shake(RIGHT.length);
    peer.sendPiece(RIGHT, 0);
    assert.equal(peer.sent.filter((sent) => sent.msg_type === 0).length, 0);
    assert.equal(peer.exchange._bitfield.get(0), false);
  });
}

test("a connection that is not asked for the description gets no request at a handshake", () => {
  const { peer } = held(RIGHT.length);
  peer.exchange.cancel();
  const asked = peer.sent.length;
  peer.shake(2 * RIGHT.length);
  assert.equal(peer.sent.length, asked);
});

test("asked anew for a shorter description, a connection counts no piece of the longer one", async () => {
  const { taken, peer } = held(5 * PIECE);
  peer.sendRaw(Buffer.concat([bencode.encode({ msg_type: 1, piece: 4, total_size: 5 * PIECE }), Buffer.alloc(PIECE, 1)]));
  // Two rejects for a piece are answered with a request (`ut_metadata` 4.0.3, `index.js:56`), no more.
  for (let index = 0; index < 11; index += 1) peer.reject(0);
  peer.shake(RIGHT.length);
  peer.send(RIGHT);
  await peer.settled();
  assert.equal(taken.length, 1);
});

test("the pool holds the pieces one by one before any peer is added", () => {
  const source = readFileSync(path.join(ROOT, "services", "torrent", "torrent-pool.js"), "utf8");
  const holds = source.indexOf("holdDescriptionPieces(added);");
  assert.ok(holds !== -1, "the pool holds the pieces");
  // After the wrappers whose functions it replaces or stands on.
  assert.ok(source.indexOf("askForDescriptionOnce(added, ") < holds && source.indexOf("dropMalformedMetadata(added, ") < holds);
});
