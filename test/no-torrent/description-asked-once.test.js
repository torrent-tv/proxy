/**
 * @file A description that is being asked for from a peer is not asked for again when the peer repeats its extended
 * handshake (torrent-tv/meta#588).
 *
 * The real `ut_metadata` runs over a stand-in for a wire (`helpers/metadata-peer.js`), and an `EventEmitter` stands for
 * the torrent. No torrent client, socket, DHT or tracker is made; a torrent file is only parsed as data.
 */

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import parseTorrent from "parse-torrent";

import * as internals from "../../services/torrent/worker/WebTorrentTailRepeatAdapter.js";
import { connectPeer, descriptionOf, PIECE } from "./helpers/metadata-peer.js";
import { hashes, torrentFile } from "./helpers/torrent-file.js";

/** A backstop: every check waits for the end of the comparisons, never for this time. */
const BOUND = { timeout: 10_000 };

/** Piece hashes enough for a description of three pieces. */
const HASHES = 2_000;
const FILM = torrentFile({ length: HASHES * PIECE, pieceLength: PIECE, pieces: hashes(HASHES) });
const RIGHT = descriptionOf(FILM);
/** As long as the right one, with another name and other hashes. */
const WRONG = descriptionOf(torrentFile({
  length: HASHES * PIECE, pieceLength: PIECE, pieces: hashes(HASHES + 1).subarray(20), info: { name: "Fake" }
}));
const PIECES = Math.ceil(RIGHT.length / PIECE);
/** The handshakes of the measurement of the issue. */
const REPEATS = 1_000;

const requestsIn = (sent) => sent.filter(({ msg_type }) => msg_type === 0).length;
const infoHashesOf = (taken) => Promise.all(taken.map(async (metadata) => (await parseTorrent(metadata)).infoHash));

/**
 * A torrent that waits for its metadata, with the comparison of descriptions, what it takes and what is reported.
 * Read at call time, so a missing export fails each test, not the whole file.
 */
function waiting(leaveAsItIs) {
  const taken = [];
  const refused = [];
  const repeated = [];
  const torrent = Object.assign(new EventEmitter(), { wires: [], _onMetadata: (metadata) => { taken.push(metadata); } });
  internals.refuseWrongDescriptions(torrent, (refusal) => { refused.push(refusal); });
  leaveAsItIs(torrent, (report) => { repeated.push(report); });
  // As the pool covers a torrent: this one replaces how the pieces are asked for.
  internals.holdDescriptionPieces(torrent);
  return { torrent, taken, refused, repeated };
}
const guarded = () => waiting((torrent, onRepeated) => internals.askForDescriptionOnce(torrent, onRepeated));
// Where the exchange's work says it: what stays the same passes without the function, and the rest fails by its result.
const guardedIfThere = () => waiting((torrent, onRepeated) => internals.askForDescriptionOnce?.(torrent, onRepeated));

const connect = (torrent, facts = {}) => connectPeer(torrent, { infoHash: FILM.infoHash, size: RIGHT.length, ...facts });

test("the descriptions of these checks have three pieces and one length", BOUND, () => {
  assert.equal(PIECES, 3);
  assert.equal(WRONG.length, RIGHT.length);
});

for (const [sizes, stated] of [["one size", [RIGHT.length]], ["two sizes in turn", [PIECE, RIGHT.length]]]) {
  test(`handshakes that go on with ${sizes} while the pieces are asked for bring no request and no new buffer`,
    { ...BOUND }, () => {
      const { torrent } = guardedIfThere();
      const peer = connect(torrent);
      const { metadata } = peer.exchange;
      for (let time = 0; time < REPEATS; time += 1) peer.shake(stated[time % stated.length]);
      assert.equal(requestsIn(peer.sent), PIECES);
      assert.ok(peer.exchange.metadata === metadata, "the same buffer");
    });
}

test("a handshake repeated between two pieces loses none, and the right description is taken",
  { ...BOUND }, async () => {
    const { torrent, taken, refused } = guardedIfThere();
    const peer = connect(torrent);
    peer.sendPiece(RIGHT, 0);
    peer.shake();
    for (let piece = 1; piece < PIECES; piece += 1) peer.sendPiece(RIGHT, piece);
    await peer.settled();
    assert.equal(refused.length, 0, "the right description is not refused");
    assert.deepEqual(await infoHashesOf(taken), [FILM.infoHash]);
    assert.equal(requestsIn(peer.sent), PIECES);
  });

test("handshakes between rejects start nothing before the count of rejects is used up",
  { ...BOUND }, () => {
    const { torrent } = guardedIfThere();
    const peer = connect(torrent);
    const { metadata } = peer.exchange;
    // The library tolerates two rejects for each piece and asks again after each; the last is left.
    for (let reject = 1; reject < 2 * PIECES; reject += 1) {
      peer.reject(reject % PIECES);
      peer.shake();
      assert.equal(requestsIn(peer.sent), PIECES + reject);
    }
    assert.ok(peer.exchange.metadata === metadata, "the same buffer");
  });

test("a handshake repeated after the first refusal brings no further request", { ...BOUND }, async () => {
  const { torrent, refused } = guardedIfThere();
  const peer = connect(torrent);
  peer.send(WRONG);
  await peer.settled();
  assert.deepEqual(refused.map(({ asksAgain }) => asksAgain), [true]);
  const asked = requestsIn(peer.sent);
  peer.shake();
  peer.shake();
  assert.equal(requestsIn(peer.sent), asked);
});

test("several repeats on one wire give one report with the infohash and the number of pieces",
  { ...BOUND }, () => {
    const { torrent, repeated } = guarded();
    const peer = connect(torrent);
    assert.deepEqual(repeated, [], "the first handshake is not a repeat");
    peer.shake();
    peer.shake();
    peer.shake(PIECE);
    assert.equal(repeated.length, 1);
    const [{ wire, ...report }] = repeated;
    assert.ok(wire === peer.wire);
    assert.deepEqual(report, { stated: FILM.infoHash, pieces: PIECES });
  });

test("a second wire gives a report of its own", { ...BOUND }, () => {
  const { torrent, repeated } = guarded();
  const first = connect(torrent);
  const second = connect(torrent);
  first.shake();
  second.shake();
  second.shake();
  assert.deepEqual(repeated.map(({ wire }) => wire === first.wire ? "first" : "second"), ["first", "second"]);
});

// Rejects used up while a piece is already received.

test("a handshake after the last reject, with a piece received, asks for every piece and takes no partial description",
  { ...BOUND }, async () => {
    const { torrent, taken, refused } = guardedIfThere();
    const peer = connect(torrent);
    peer.sendPiece(RIGHT, 0);
    for (let reject = 0; reject < 2 * PIECES; reject += 1) peer.reject(reject % PIECES);
    peer.shake();
    for (let piece = 1; piece < PIECES; piece += 1) peer.sendPiece(RIGHT, piece);
    await peer.settled();
    peer.send(RIGHT);
    await peer.settled();
    assert.equal(refused.length, 0, "the right description is not refused");
    assert.equal(requestsIn(peer.sent), PIECES + 2 * PIECES + PIECES);
    assert.deepEqual(await infoHashesOf(taken), [FILM.infoHash]);
  });

test("after one refusal, a handshake after the last reject still lets the right description be taken",
  { ...BOUND }, async () => {
    const { torrent, taken, refused } = guardedIfThere();
    const peer = connect(torrent);
    peer.send(WRONG);
    await peer.settled();
    peer.sendPiece(RIGHT, 0);
    // The refusal used up half of the tolerated rejects.
    for (let reject = 0; reject < PIECES; reject += 1) peer.reject(reject);
    peer.shake();
    for (let piece = 1; piece < PIECES; piece += 1) peer.sendPiece(RIGHT, piece);
    await peer.settled();
    peer.send(RIGHT);
    await peer.settled();
    assert.equal(refused.length, 1, "only the wrong description is refused");
    assert.deepEqual(await infoHashesOf(taken), [FILM.infoHash]);
  });

// What stays the same.

test("a size stated only by a later handshake makes the pieces asked for, and the description is taken", BOUND,
  async () => {
    const { torrent, taken, repeated } = guardedIfThere();
    const peer = connect(torrent, { size: undefined });
    assert.equal(requestsIn(peer.sent), 0);
    peer.shake(RIGHT.length);
    assert.equal(requestsIn(peer.sent), PIECES);
    peer.send(RIGHT);
    await peer.settled();
    assert.deepEqual(await infoHashesOf(taken), [FILM.infoHash]);
    assert.deepEqual(repeated, []);
  });

test("a peer that rejected until the count was used up and shakes hands again is asked again, and taken", BOUND,
  async () => {
    const { torrent, taken, repeated } = guardedIfThere();
    const peer = connect(torrent);
    for (let reject = 0; reject < 2 * PIECES; reject += 1) peer.reject(reject % PIECES);
    const asked = requestsIn(peer.sent);
    peer.shake();
    assert.equal(requestsIn(peer.sent) - asked, PIECES);
    peer.send(RIGHT);
    await peer.settled();
    assert.deepEqual(await infoHashesOf(taken), [FILM.infoHash]);
    assert.deepEqual(repeated, []);
  });

test("a handshake while the description is compared brings no request and no new buffer", BOUND, async () => {
  const { torrent, taken, repeated } = guardedIfThere();
  const peer = connect(torrent);
  peer.send(RIGHT);
  const { metadata } = peer.exchange;
  peer.shake();
  assert.equal(requestsIn(peer.sent), PIECES);
  assert.ok(peer.exchange.metadata === metadata, "the same buffer");
  await peer.settled();
  assert.deepEqual(await infoHashesOf(taken), [FILM.infoHash]);
  assert.deepEqual(repeated, []);
});

test("a handshake after the last refusal brings no request", BOUND, async () => {
  const { torrent, repeated } = guardedIfThere();
  const peer = connect(torrent);
  for (let time = 0; time < 2; time += 1) {
    peer.send(WRONG);
    await peer.settled();
  }
  const asked = requestsIn(peer.sent);
  peer.shake();
  assert.equal(requestsIn(peer.sent), asked);
  assert.deepEqual(repeated, []);
});

test("a handshake on a wire that holds the complete description brings no request", BOUND, async () => {
  const { torrent, repeated } = guardedIfThere();
  const peer = connect(torrent);
  peer.send(RIGHT);
  await peer.settled();
  const asked = requestsIn(peer.sent);
  peer.shake();
  assert.equal(requestsIn(peer.sent), asked);
  assert.deepEqual(repeated, []);
});

for (const [name, facts] of [["no exchange of metadata", {}], ["an exchange that reads no handshake", { ut_metadata: {} }]]) {
  test(`a wire with ${name} is left as it is`, BOUND, () => {
    const { torrent } = guardedIfThere();
    const wire = Object.assign(new EventEmitter(), facts);
    const before = structuredClone(facts.ut_metadata);
    torrent.emit("wire", wire);
    assert.deepEqual(wire.ut_metadata, before);
  });
}
