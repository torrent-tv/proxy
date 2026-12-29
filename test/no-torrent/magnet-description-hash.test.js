/**
 * @file A magnet's description is taken from a peer only as it was compared with the link's infohash
 * (torrent-tv/meta#588).
 *
 * The real `ut_metadata` runs over a stand-in for a wire (`helpers/metadata-peer.js`), and an `EventEmitter` stands for
 * the torrent. No torrent client, socket, DHT or tracker is made; a torrent file is only parsed as data.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import test from "node:test";
import bencode from "bencode";
import parseTorrent from "parse-torrent";

import * as internals from "../../services/torrent/worker/WebTorrentTailRepeatAdapter.js";
import { connectPeer, descriptionOf, PIECE } from "./helpers/metadata-peer.js";
import { hashes, torrentFile } from "./helpers/torrent-file.js";

/** A backstop: every check waits for the end of the comparisons, never for this time. */
const BOUND = { timeout: 10_000 };
const AC11 = BOUND;

/** Piece hashes enough for a description of three pieces. */
const HASHES = 2_000;
const film = (info) => torrentFile({ length: HASHES * PIECE, pieceLength: PIECE, pieces: hashes(HASHES), info });
const FILM = film();
const RIGHT = descriptionOf(FILM);
/** As long as the right one, with another name and other hashes: its first and its last piece differ. */
const WRONG = descriptionOf(torrentFile({
  length: HASHES * PIECE, pieceLength: PIECE, pieces: hashes(HASHES + 1).subarray(20), info: { name: "Fake" }
}));
const PIECES = Math.ceil(RIGHT.length / PIECE);

const sha1 = (bytes) => createHash("sha1").update(bytes).digest("hex");
const infoHashesOf = (taken) => Promise.all(taken.map(async (metadata) => (await parseTorrent(metadata)).infoHash));
const requestsIn = (sent) => sent.filter(({ msg_type }) => msg_type === 0).length;

/** The same dictionary with its keys in the reverse order, which is not the canonical encoding. */
function outOfOrder(description) {
  const entries = Object.entries(bencode.decode(description)).reverse();
  return Buffer.concat([Buffer.from("d"), ...entries.flat().map((item) => Buffer.from(bencode.encode(item))), Buffer.from("e")]);
}

/** A torrent that waits for its metadata, what it takes, and what is reported as refused. */
function waiting(refuse) {
  const taken = [];
  const refused = [];
  const torrent = Object.assign(new EventEmitter(), { wires: [], _onMetadata: (metadata) => { taken.push(metadata); } });
  refuse(torrent, (refusal) => { refused.push(refusal); });
  return { torrent, taken, refused };
}
// Read at call time, so a missing export fails each test, not the whole file.
const guarded = () => waiting((torrent, onRefused) => internals.refuseWrongDescriptions(torrent, onRefused));
// Where what is taken says it: what stays the same passes without the check, and the rest fails by its own result.
const guardedIfThere = () => waiting((torrent, onRefused) => internals.refuseWrongDescriptions?.(torrent, onRefused));

const connect = (torrent, facts = {}) => connectPeer(torrent, { infoHash: FILM.infoHash, size: RIGHT.length, ...facts });

test("the descriptions of these checks have three pieces and one length", BOUND, () => {
  assert.equal(PIECES, 3);
  assert.equal(WRONG.length, RIGHT.length);
  assert.equal(sha1(RIGHT), FILM.infoHash);
});

for (const [which, piece] of [["first", 0], ["last", PIECES - 1]]) {
  test(`a description is taken as it was compared when another ${which} piece comes meanwhile`, AC11, async () => {
    const { torrent, taken, refused } = guardedIfThere();
    const peer = connect(torrent);
    peer.send(RIGHT);
    peer.sendPiece(WRONG, piece);
    await peer.settled();
    assert.deepEqual(await infoHashesOf(taken), [FILM.infoHash]);
    assert.equal(sha1(peer.exchange.metadata), FILM.infoHash);
    assert.equal(refused.length, 0);
  });
}

test("a description that comes twice at once is compared and taken once", AC11, async () => {
  const { torrent, taken } = guardedIfThere();
  const peer = connect(torrent);
  peer.send(RIGHT);
  peer.send(RIGHT);
  await peer.settled();
  assert.equal(peer.comparisons.length, 1);
  assert.deepEqual(await infoHashesOf(taken), [FILM.infoHash]);
});

test("a refusal names the wire, both infohashes and whether the peer is asked again", AC11, async () => {
  const { torrent, refused } = guarded();
  const peer = connect(torrent);
  for (let time = 0; time < 2; time += 1) {
    peer.send(WRONG);
    await peer.settled();
  }
  const facts = { stated: FILM.infoHash, real: sha1(WRONG) };
  assert.deepEqual(refused.map(({ wire, ...rest }) => rest), [{ ...facts, asksAgain: true }, { ...facts, asksAgain: false }]);
  assert.ok(refused.every(({ wire }) => wire === peer.wire));
});

test("a refusal names the infohash of the bytes compared, not of what comes meanwhile", AC11, async () => {
  const { torrent, refused } = guarded();
  const peer = connect(torrent);
  peer.send(WRONG);
  peer.sendPiece(RIGHT, 0);
  await peer.settled();
  assert.deepEqual(refused.map(({ real }) => real), [sha1(WRONG)]);
});

// The library tolerates twice as many refusals as there are pieces; a wrong description counts as one for each piece.
for (const [rejects, asksAgain] of [[PIECES - 1, true], [PIECES, false]]) {
  test(`after ${rejects} pieces the peer did not have, a refusal says ${asksAgain ? "" : "not "}asked again, as is done`,
    AC11, async () => {
      const { torrent, refused } = guarded();
      const peer = connect(torrent);
      for (let piece = 0; piece < rejects; piece += 1) peer.reject(piece);
      const asked = requestsIn(peer.sent);
      peer.send(WRONG);
      await peer.settled();
      assert.deepEqual(refused.map((refusal) => refusal.asksAgain), [asksAgain]);
      assert.equal(requestsIn(peer.sent) - asked, asksAgain ? PIECES : 0);
    });
}

test("a peer that sent two wrong descriptions is neither compared nor kept any more", AC11, async () => {
  const { torrent, taken, refused } = guardedIfThere();
  const peer = connect(torrent);
  for (let time = 0; time < 5; time += 1) {
    peer.send(WRONG);
    await peer.settled();
  }
  peer.send(RIGHT);
  await peer.settled();
  assert.equal(peer.comparisons.length, 2);
  assert.equal(refused.length, 2);
  assert.equal(sha1(peer.exchange.metadata), sha1(WRONG));
  assert.deepEqual(taken, []);
});

test("only the wire of the peer that sent a wrong description is reported", AC11, async () => {
  const { torrent, refused } = guarded();
  const right = connect(torrent);
  const wrong = connect(torrent);
  right.send(RIGHT);
  wrong.send(WRONG);
  await Promise.all([wrong.settled(), right.settled()]);
  assert.equal(refused.length, 1);
  assert.ok(refused[0].wire === wrong.wire);
});

// One connection: a wrong description is asked for again once, for as long as the wire lives.

/** The peer sends `times` wrong descriptions, each compared before the next, and shakes hands after each. */
async function sendWrong(peer, times) {
  for (let time = 0; time < times; time += 1) {
    peer.send(WRONG);
    await peer.settled();
    peer.shake();
  }
}

test("a peer that shakes hands after each wrong description is refused twice, and asked again after the first only",
  BOUND, async () => {
    const { torrent, refused } = guarded();
    await sendWrong(connect(torrent), 4);
    assert.deepEqual(refused.map(({ asksAgain }) => asksAgain), [true, false]);
  });

test("after the second wrong description of a connection nothing is asked for, compared or kept",
  BOUND, async () => {
    const { torrent, taken } = guarded();
    const peer = connect(torrent);
    await sendWrong(peer, 1);
    peer.send(WRONG);
    await peer.settled();
    const asked = requestsIn(peer.sent);
    const held = peer.exchange.metadata;
    peer.shake();
    peer.reject(0);
    peer.send(RIGHT);
    await peer.settled();
    assert.equal(requestsIn(peer.sent), asked);
    assert.equal(peer.comparisons.length, 2);
    assert.ok(peer.exchange.metadata === held, "no new buffer");
    assert.equal(sha1(held), sha1(WRONG));
    assert.deepEqual(taken, []);
  });

for (const [last, rejects, times] of [["second refusal", 0, 2], ["first refusal of a peer that is not asked again", PIECES, 1]]) {
  test(`a fetch after the ${last} asks for nothing and takes nothing`, BOUND, async () => {
    const { torrent, taken, refused } = guarded();
    const peer = connect(torrent);
    for (let piece = 0; piece < rejects; piece += 1) peer.reject(piece);
    for (let time = 0; time < times; time += 1) {
      peer.send(WRONG);
      await peer.settled();
    }
    assert.equal(refused.at(-1).asksAgain, false);
    const asked = requestsIn(peer.sent);
    peer.exchange.fetch();
    peer.shake();
    peer.send(RIGHT);
    await peer.settled();
    assert.equal(requestsIn(peer.sent), asked);
    assert.equal(peer.comparisons.length, times);
    assert.deepEqual(taken, []);
  });
}

test("the right description is taken after one wrong and an extended handshake", BOUND, async () => {
  const { torrent, taken } = guardedIfThere();
  const peer = connect(torrent);
  await sendWrong(peer, 1);
  peer.send(RIGHT);
  await peer.settled();
  assert.deepEqual(await infoHashesOf(taken), [FILM.infoHash]);
});

test("a fetch while the peer is asked again asks for the pieces, and the right description is taken", BOUND, async () => {
  const { torrent, taken } = guardedIfThere();
  const peer = connect(torrent);
  peer.send(WRONG);
  await peer.settled();
  const asked = requestsIn(peer.sent);
  peer.exchange.fetch();
  assert.equal(requestsIn(peer.sent) - asked, PIECES);
  peer.send(RIGHT);
  await peer.settled();
  assert.deepEqual(await infoHashesOf(taken), [FILM.infoHash]);
});

test("a wire that takes nothing more from its peer still holds the torrent's description and answers from it", BOUND,
  async () => {
    const { torrent } = guardedIfThere();
    const peer = connect(torrent);
    await sendWrong(peer, 2);
    assert.equal(await peer.exchange.setMetadata(FILM.bytes), true);
    assert.equal(sha1(peer.exchange.metadata), FILM.infoHash);
    peer.request(0);
    const { msg_type, total_size } = peer.sent.at(-1);
    assert.deepEqual({ msg_type, total_size }, { msg_type: 1, total_size: RIGHT.length });
  });

test("two wrong descriptions on one wire leave another wire its own two", BOUND, async () => {
  const { torrent, taken, refused } = guarded();
  const stopped = connect(torrent);
  const other = connect(torrent);
  await sendWrong(stopped, 2);
  other.send(WRONG);
  await other.settled();
  assert.deepEqual(refused.filter(({ wire }) => wire === other.wire).map(({ asksAgain }) => asksAgain), [true]);
  other.send(RIGHT);
  await other.settled();
  assert.deepEqual(await infoHashesOf(taken), [FILM.infoHash]);
});

// What stays the same.

test("a description with the link's infohash is taken", BOUND, async () => {
  const { torrent, taken, refused } = guardedIfThere();
  const peer = connect(torrent);
  peer.send(RIGHT);
  await peer.settled();
  assert.deepEqual(await Promise.all(peer.comparisons), [true]);
  assert.deepEqual(await infoHashesOf(taken), [FILM.infoHash]);
  assert.equal(refused.length, 0);
});

test("a peer whose first description is wrong is asked again, and its second is taken", BOUND, async () => {
  const { torrent, taken } = guardedIfThere();
  const peer = connect(torrent);
  peer.send(WRONG);
  await peer.settled();
  assert.deepEqual(taken, []);
  assert.equal(requestsIn(peer.sent), 2 * PIECES);
  peer.send(RIGHT);
  await peer.settled();
  assert.equal(peer.comparisons.length, 2);
  assert.deepEqual(await infoHashesOf(taken), [FILM.infoHash]);
});

test("a wrong description of one peer does not keep the right one of another from being taken", BOUND, async () => {
  const { torrent, taken } = guardedIfThere();
  const wrong = connect(torrent);
  const right = connect(torrent);
  for (let piece = 0; piece < PIECES; piece += 1) {
    wrong.sendPiece(WRONG, piece);
    right.sendPiece(RIGHT, piece);
  }
  await Promise.all([wrong.settled(), right.settled()]);
  assert.deepEqual(await infoHashesOf(taken), [FILM.infoHash]);
});

test("a wire given the torrent's description while its peer's is compared keeps it, and nothing is refused", BOUND,
  async () => {
    const { torrent, refused } = guardedIfThere();
    const { promise: failsAfter, resolve: fail } = Promise.withResolvers();
    const peer = connect(torrent, { failsAfter });
    peer.send(WRONG);
    await peer.exchange.setMetadata(FILM.bytes);
    fail();
    assert.deepEqual(await Promise.all(peer.comparisons), [true, true], "the wire has the description");
    await peer.settled();
    assert.equal(sha1(peer.exchange.metadata), FILM.infoHash);
    assert.equal(refused.length, 0);
  });

test("a description that is not encoded canonically is taken by the infohash of the bytes received", BOUND, async () => {
  const received = outOfOrder(RIGHT);
  assert.notEqual(sha1(received), FILM.infoHash);
  const { torrent, taken, refused } = guardedIfThere();
  const peer = connect(torrent, { infoHash: sha1(received) });
  peer.send(received);
  await peer.settled();
  assert.equal(taken.length, 1);
  assert.equal(sha1(peer.exchange.metadata), sha1(received));
  assert.equal(refused.length, 0);
});

test("the torrent's own description, encoded anew, is not refused as a peer's, and the wire waits on", BOUND, async () => {
  const received = outOfOrder(RIGHT);
  const { torrent, taken, refused } = guardedIfThere();
  const peer = connect(torrent, { infoHash: sha1(received) });
  assert.equal(await peer.exchange.setMetadata(FILM.bytes), false);
  assert.equal(refused.length, 0);
  peer.send(received);
  await peer.settled();
  assert.equal(taken.length, 1);
});

test("a description with the fields of both versions is taken by its SHA-1", BOUND, async () => {
  const root = createHash("sha256").update("film").digest();
  const hybrid = film({ "meta version": 2, "file tree": { Film: { "": { length: HASHES * PIECE, "pieces root": root } } } });
  const { torrent, taken, refused } = guardedIfThere();
  const peer = connect(torrent, { infoHash: hybrid.infoHash, size: descriptionOf(hybrid).length });
  peer.send(descriptionOf(hybrid));
  await peer.settled();
  assert.deepEqual(await infoHashesOf(taken), [hybrid.infoHash]);
  assert.equal(refused.length, 0);
});

test("an extended handshake that comes while a description is compared does not keep it from being taken", BOUND,
  async () => {
    const { torrent, taken } = guardedIfThere();
    const peer = connect(torrent);
    peer.send(RIGHT);
    peer.shake();
    await peer.settled();
    assert.deepEqual(await infoHashesOf(taken), [FILM.infoHash]);
  });

for (const [name, facts] of [["no exchange of metadata", {}], ["an exchange that cannot compare", { ut_metadata: {} }]]) {
  test(`a wire with ${name} is left as it is`, BOUND, () => {
    const { torrent } = guardedIfThere();
    const wire = Object.assign(new EventEmitter(), facts);
    const before = structuredClone(facts.ut_metadata);
    torrent.emit("wire", wire);
    assert.deepEqual(wire.ut_metadata, before);
  });
}
