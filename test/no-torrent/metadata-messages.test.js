/**
 * @file A metadata message of a peer that cannot be processed changes nothing and the connection goes on
 * (torrent-tv/meta#588).
 *
 * The real `ut_metadata` runs over a stand-in for a wire (`helpers/metadata-peer.js`), and an `EventEmitter` stands for
 * the torrent. No torrent client, socket, DHT or tracker is made; a torrent file is only parsed as data.
 */

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Writable } from "node:stream";
import test from "node:test";
import bencode from "bencode";
import parseTorrent from "parse-torrent";

import * as internals from "../../services/torrent/worker/WebTorrentTailRepeatAdapter.js";
import { connectPeer, descriptionOf, PIECE } from "./helpers/metadata-peer.js";
import { hashes, torrentFile } from "./helpers/torrent-file.js";

/** A backstop: every check waits for an event, never for this time. */
const BOUND = { timeout: 10_000 };

/** Piece hashes enough for a description of three pieces. */
const HASHES = 2_000;
const FILM = torrentFile({ length: HASHES * PIECE, pieceLength: PIECE, pieces: hashes(HASHES) });
const RIGHT = descriptionOf(FILM);
const PIECES = Math.ceil(RIGHT.length / PIECE);

/** A torrent that waits for its metadata, what it takes, and what is reported as dropped. */
function waiting(drop) {
  const taken = [];
  const dropped = [];
  const torrent = Object.assign(new EventEmitter(), { wires: [], _onMetadata: (metadata) => { taken.push(metadata); } });
  drop(torrent, (report) => { dropped.push(report); });
  return { torrent, taken, dropped };
}
// Read at call time, so a missing export fails each test, not the whole file.
const guarded = () => waiting((torrent, onDropped) => internals.dropMalformedMetadata(torrent, onDropped));
// Where a message's effect says it: what stays the same passes without the function, and the rest fails by its own result.
const guardedIfThere = () => waiting((torrent, onDropped) => internals.dropMalformedMetadata?.(torrent, onDropped));

const connect = (torrent, facts = {}) => connectPeer(torrent, { infoHash: FILM.infoHash, size: RIGHT.length, ...facts });

const data = (piece, length) =>
  Buffer.concat([bencode.encode({ msg_type: 1, piece, total_size: RIGHT.length }), Buffer.alloc(length)]);

/** `wire.extended` of bittorrent-protocol 4.1.21 while the peer's handshake has not mapped `ut_metadata`. */
const unmapped = () => { throw new Error("Unrecognized extension: ut_metadata"); };

/** A peer whose handshake states the description's size, with the first piece of it received. */
function peerWithAPiece(torrent) {
  const peer = connect(torrent);
  peer.sendPiece(RIGHT, 0);
  return { peer, resume: () => peer.send(RIGHT) };
}

/** A peer that has not yet stated a size; `resume` states it and sends the description. */
function peerWithoutASize(torrent) {
  const peer = connect(torrent, { size: undefined });
  const resume = () => {
    peer.exchange.onExtendedHandshake({ m: { ut_metadata: 1 }, metadata_size: RIGHT.length });
    peer.send(RIGHT);
  };
  return { peer, resume };
}

const KINDS = [
  { kind: "an empty message", message: Buffer.alloc(0), open: peerWithAPiece },
  { kind: "a last piece that is too long", message: data(PIECES - 1, PIECE), open: peerWithAPiece },
  { kind: "a piece number past the end", message: data(PIECES, 1), open: peerWithAPiece },
  { kind: "a negative piece number", message: data(-1, 1), open: peerWithAPiece },
  { kind: "data before a size was stated", message: data(0, 1), open: peerWithoutASize },
  {
    kind: "a request before the peer's handshake maps ut_metadata",
    message: bencode.encode({ msg_type: 0, piece: 0 }),
    open: (torrent) => {
      const { peer, resume } = peerWithoutASize(torrent);
      const { extended } = peer.wire;
      peer.wire.extended = unmapped;
      return { peer, resume: () => { peer.wire.extended = extended; resume(); } };
    }
  }
];

/** What the exchange holds and has asked for. */
const stateOf = ({ exchange, sent }) => ({
  sent: sent.length,
  fetching: exchange._fetching,
  rejects: exchange._remainingRejects,
  received: Array.from({ length: PIECES }, (_, piece) => exchange._bitfield.get(piece)),
  buffer: exchange.metadata && Buffer.from(exchange.metadata)
});

test("the description of these checks has three pieces", BOUND, () => {
  assert.equal(PIECES, 3);
});

for (const { kind, message, open } of KINDS) {
  test(`${kind} throws nothing and changes neither pieces, requests nor rejects`, { ...BOUND }, () => {
    const { torrent } = guardedIfThere();
    const { peer } = open(torrent);
    const before = stateOf(peer);
    const { metadata } = peer.exchange;
    peer.sendRaw(message);
    assert.deepEqual(stateOf(peer), before);
    assert.ok(peer.exchange.metadata === metadata, "the same buffer");
  });

  test(`after ${kind} the right description of the peer is taken`, { ...BOUND }, async () => {
    const { torrent, taken } = guardedIfThere();
    const { peer, resume } = open(torrent);
    peer.sendRaw(message);
    resume();
    await peer.settled();
    assert.equal(taken.length, 1);
    assert.equal((await parseTorrent(taken[0])).infoHash, FILM.infoHash);
  });
}

test("a connection reads the next message after one that cannot be processed, and finishes and closes when ended",
  { ...BOUND }, async () => {
    const { torrent } = guardedIfThere();
    const peer = connect(torrent);
    // `bittorrent-protocol` 4.1.21 (`index.js:963-1001`): the message is handled inside the write, then it is done.
    const connection = new Writable({ write(chunk, _encoding, done) { peer.sendRaw(chunk); done(); } });
    const ended = [];
    for (const event of ["finish", "close"]) connection.on(event, () => { ended.push(event); });
    for (const message of [data(PIECES, 1), bencode.encode({ msg_type: 0, piece: 0 })]) {
      try {
        connection.write(message);
      } catch {
        // What did not happen afterwards is what is checked.
      }
    }
    connection.end();
    await new Promise((resolve) => { setImmediate(resolve); });
    assert.deepEqual(peer.sent.at(-1), { msg_type: 2, piece: 0 }, "the next message was read");
    assert.deepEqual(ended, ["finish", "close"]);
  });

/** The reason `ut_metadata` itself gives for `message`. */
function reasonOf(message) {
  const peer = connect(waiting(() => {}).torrent);
  try {
    peer.sendRaw(message);
  } catch (error) {
    return error.message;
  }
  return assert.fail("the message can be processed");
}

test("many messages that cannot be processed on one wire give one report, of the first", { ...BOUND },
  () => {
    const { torrent, dropped } = guarded();
    const peer = connect(torrent);
    for (const message of [data(PIECES, 1), Buffer.alloc(0), data(-1, 1), data(PIECES, 1)]) peer.sendRaw(message);
    assert.equal(dropped.length, 1);
    const [{ wire, ...report }] = dropped;
    assert.ok(wire === peer.wire);
    assert.deepEqual(report, { stated: FILM.infoHash, reason: reasonOf(data(PIECES, 1)) });
  });

test("a second wire gives a report of its own", { ...BOUND }, () => {
  const { torrent, dropped } = guarded();
  const first = connect(torrent);
  const second = connect(torrent);
  first.sendRaw(Buffer.alloc(0));
  second.sendRaw(Buffer.alloc(0));
  second.sendRaw(Buffer.alloc(0));
  assert.deepEqual(dropped.map(({ wire }) => wire === first.wire ? "first" : "second"), ["first", "second"]);
});

test("a wire with a complete description drops a message that cannot be processed and still answers a request",
  { ...BOUND }, async () => {
    const { torrent } = guardedIfThere();
    const peer = connect(torrent);
    peer.send(RIGHT);
    await peer.settled();
    const asked = peer.sent.length;
    peer.sendRaw(Buffer.alloc(0));
    assert.equal(peer.sent.length, asked);
    peer.request(0);
    const { msg_type, total_size } = peer.sent.at(-1);
    assert.deepEqual({ msg_type, total_size }, { msg_type: 1, total_size: RIGHT.length });
  });

// What stays the same.

test("valid data is taken", BOUND, async () => {
  const { torrent, taken, dropped } = guardedIfThere();
  const peer = connect(torrent);
  peer.send(RIGHT);
  await peer.settled();
  assert.equal(taken.length, 1);
  assert.deepEqual(dropped, []);
});

test("a valid request for a piece not held yet is answered with a reject", BOUND, () => {
  const { torrent, dropped } = guardedIfThere();
  const peer = connect(torrent);
  peer.request(0);
  assert.deepEqual(peer.sent.at(-1), { msg_type: 2, piece: 0 });
  assert.deepEqual(dropped, []);
});

test("a valid reject makes the piece asked for again", BOUND, () => {
  const { torrent, dropped } = guardedIfThere();
  const peer = connect(torrent);
  const asked = peer.sent.length;
  peer.reject(1);
  assert.deepEqual(peer.sent.slice(asked), [{ msg_type: 0, piece: 1 }]);
  assert.deepEqual(dropped, []);
});

for (const [name, facts] of [["no exchange of metadata", {}], ["an exchange that reads no message", { ut_metadata: {} }]]) {
  test(`a wire with ${name} is left as it is`, BOUND, () => {
    const { torrent } = guardedIfThere();
    const wire = Object.assign(new EventEmitter(), facts);
    const before = structuredClone(facts.ut_metadata);
    torrent.emit("wire", wire);
    assert.deepEqual(wire.ut_metadata, before);
  });
}
