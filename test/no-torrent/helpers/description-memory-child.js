/**
 * @file One case of description-memory.test.js, run in a process of its own: `node <this> <case>`. The real
 * `ut_metadata` runs over stand-ins for the wires (`metadata-peer.js`), and an `EventEmitter` stands for the torrent. No
 * torrent client, socket, DHT or tracker is made; a torrent file is only parsed as data.
 */

import { EventEmitter } from "node:events";
import { writeSync } from "node:fs";
import bencode from "bencode";
import parseTorrent from "parse-torrent";

import * as internals from "../../../services/torrent/worker/WebTorrentTailRepeatAdapter.js";
import { connectPeer, descriptionOf, PIECE } from "./metadata-peer.js";
import { hashes, torrentFile } from "./torrent-file.js";

/** Piece hashes enough for a description of three pieces. */
const HASHES = 2_000;
const FILM = torrentFile({ length: HASHES * PIECE, pieceLength: PIECE, pieces: hashes(HASHES) });
const RIGHT = descriptionOf(FILM);
/** `MAX_METADATA_SIZE` of `ut_metadata` 4.0.3, the largest size a peer can state. */
const LARGEST = 10_000_000;
const PEERS = 55;

const say = (answer) => writeSync(1, `${JSON.stringify(answer)}\n`);
const turns = async () => {
  for (let index = 0; index < 5; index += 1) await new Promise((resolve) => { setImmediate(resolve); });
};
/** The memory of the array buffers: they are outside the heap. */
const memory = async () => {
  globalThis.gc();
  await turns();
  globalThis.gc();
  await turns();
  return process.memoryUsage().arrayBuffers;
};

/** A torrent that waits for its description, covered as the pool covers it, and what it takes. */
function waiting() {
  const taken = [];
  const refused = [];
  const torrent = Object.assign(new EventEmitter(), { wires: [], _onMetadata: (metadata) => { taken.push(metadata); } });
  internals.refuseWrongDescriptions(torrent, ({ asksAgain }) => { refused.push(asksAgain); });
  internals.askForDescriptionOnce(torrent, () => {});
  internals.dropMalformedMetadata(torrent, () => {});
  internals.holdDescriptionPieces?.(torrent);
  internals.shareDescription(torrent);
  return { torrent, taken, refused };
}

const connect = (torrent, size = LARGEST, address = "192.0.2.1") =>
  connectPeer(torrent, { infoHash: FILM.infoHash, size, address });

/** A piece of a description of `size` bytes that is not this one. */
const piece = (size, index) => Buffer.concat([
  bencode.encode({ msg_type: 1, piece: index, total_size: size }),
  Buffer.alloc(Math.min(PIECE, size - index * PIECE), 1)
]);

const infoHashOf = async (metadata) => (await parseTorrent(metadata)).infoHash;

const CASES = {
  /** Many connections that state the largest size, before and after each sends one piece; one sends one piece often. */
  async stated() {
    const { torrent } = waiting();
    const start = await memory();
    const peers = Array.from({ length: PEERS }, () => connect(torrent));
    const asked = await memory() - start;
    peers.forEach((peer, index) => { peer.sendRaw(piece(LARGEST, index)); });
    const received = await memory() - start;
    for (let round = 0; round < 1000; round += 1) peers[0].sendRaw(piece(LARGEST, 0));
    const repeated = await memory() - start;
    say({
      asked, received, repeated, piece: PIECE, peers: PEERS,
      requests: peers.map((peer) => peer.sent.filter((sent) => sent.msg_type === 0).length)
    });
  },

  /**
   * Connections that state other sizes and send pieces, and one that has the description, which connects `first` or last.
   * Then the torrent has it.
   */
  async honest() {
    const read = {};
    for (const order of ["first", "last"]) {
      const { torrent, taken } = waiting();
      const start = await memory();
      let honest = order === "first" ? connect(torrent, RIGHT.length, "honest") : null;
      const others = Array.from({ length: PEERS }, (_, index) => {
        // The largest size, a smaller one than the right one, and the right one with other bytes.
        const size = [LARGEST, PIECE, RIGHT.length][index % 3];
        const peer = connect(torrent, size);
        peer.sendRaw(piece(size, 0));
        return { peer, size };
      });
      honest ??= connect(torrent, RIGHT.length, "honest");
      honest.send(RIGHT);
      await honest.settled();
      const hashesTaken = await Promise.all(taken.map(infoHashOf));
      // WebTorrent 2.8.5 then holds the description, and says so (`lib/torrent.js:576-651`).
      torrent.infoBuffer = RIGHT;
      torrent.emit("metadata");
      const had = await memory() - start;
      for (const { peer, size } of others) peer.sendRaw(piece(size, 0));
      const later = await memory() - start;
      read[order] = { taken: hashesTaken, had, later };
    }
    say({ read, right: FILM.infoHash });
  },

  /** Many connections that state the largest size and send every piece with no data. */
  async empty() {
    const { torrent } = waiting();
    const start = await memory();
    let sent = 0;
    for (let index = 0; index < PEERS; index += 1) {
      const peer = connect(torrent);
      // A comparison that never ends: whatever would be compared stays and is measured.
      peer.exchange.setMetadata = () => new Promise(() => {});
      for (let number = 0; number * PIECE < LARGEST; number += 1) {
        const message = bencode.encode({ msg_type: 1, piece: number, total_size: LARGEST });
        sent += message.length;
        peer.sendRaw(message);
      }
    }
    say({ sent, taken: process.memoryUsage().arrayBuffers - start });
  },

  /**
   * A connection sends a whole description that is not the link's, and the torrent gets the right one while it is
   * compared, or not at all. Then the peer shakes hands again and sends all pieces but the last.
   */
  async late(when) {
    const { torrent, taken, refused } = waiting();
    const peer = connect(torrent);
    const asked = () => peer.sent.filter((sent) => sent.msg_type === 0).length;
    const pieces = Math.ceil(LARGEST / PIECE);
    const start = await memory();
    for (let number = 0; number < pieces; number += 1) peer.sendRaw(piece(LARGEST, number));
    if (when === "meanwhile") {
      // WebTorrent 2.8.5 holds the torrent file and then says `metadata` (`lib/torrent.js:575-651`).
      Object.assign(torrent, { metadata: FILM.bytes, infoBuffer: RIGHT });
      torrent.emit("metadata");
    }
    await peer.settled();
    const after = asked();
    peer.shake();
    peer.shake(LARGEST - PIECE);
    peer.shake(LARGEST);
    const shaken = asked();
    for (let number = 0; number < pieces - 1; number += 1) peer.sendRaw(piece(LARGEST, number));
    // `bencode` keeps a copy of what it decoded last: one message more, so that it is not a description.
    peer.reject(0);
    say({ pieces, after, shaken, held: await memory() - start, taken: taken.length, askedAgain: refused });
  },

  /** Many connections that send a piece of one byte in a message of 500 000. */
  async padded() {
    const { torrent } = waiting();
    const start = await memory();
    const peers = Array.from({ length: PEERS }, () => connect(torrent, PIECE + 1));
    for (const peer of peers) {
      // The extra name sorts before the others: `ut_metadata` reads the dictionary to the first `ee`.
      // The last piece of a description of one piece and one byte.
      peer.sendRaw(Buffer.concat([
        bencode.encode({ a: Buffer.alloc(500_000), msg_type: 1, piece: 1, total_size: PIECE + 1 }), Buffer.alloc(1, 1)
      ]));
    }
    // `bencode` keeps a copy of what it decoded last: one message more, so that it is not one of these.
    peers[0].reject(0);
    say({ received: await memory() - start, counted: peers.filter((peer) => peer.exchange._bitfield.get(1)).length });
  },

  /** A connection whose description is refused the second time, after which it is not asked again. */
  async refusedTwice() {
    const { torrent, refused } = waiting();
    const size = 1_000_000;
    const start = await memory();
    const peer = connect(torrent, size);
    for (let round = 0; round < 2; round += 1) {
      for (let index = 0; index * PIECE < size; index += 1) peer.sendRaw(piece(size, index));
      await peer.settled();
    }
    // `bencode` keeps a copy of what it decoded last: one message more, so that it is not the description.
    peer.reject(0);
    say({ held: await memory() - start, refused: refused.length });
  },

  /** A connection sends every piece of a description that is not the link's, then the right one on another size. */
  async refused() {
    const { torrent, taken, refused } = waiting();
    const size = 1_000_000;
    const start = await memory();
    const peer = connect(torrent, size);
    for (let index = 0; index * PIECE < size; index += 1) peer.sendRaw(piece(size, index));
    await peer.settled();
    const held = await memory() - start;
    const second = connect(torrent, RIGHT.length);
    second.send(RIGHT);
    await second.settled();
    say({ held, refused: refused.length, taken: await Promise.all(taken.map(infoHashOf)), right: FILM.infoHash });
  },

  /** A connection that answered with rejects until it is not asked again, then shakes hands and is asked anew. */
  async anew() {
    const { torrent, taken, refused } = waiting();
    const peer = connect(torrent, RIGHT.length);
    peer.sendPiece(RIGHT, 0);
    peer.sendPiece(RIGHT, 1);
    // Two rejects for a piece are answered with a request (`ut_metadata` 4.0.3, `index.js:56`), no more.
    for (let index = 0; index < 7; index += 1) peer.reject(2);
    const asked = peer.sent.length;
    peer.shake();
    const again = peer.sent.slice(asked).map((sent) => [sent.msg_type, sent.piece]);
    peer.sendPiece(RIGHT, 2);
    await peer.settled();
    const withOne = taken.length;
    peer.send(RIGHT);
    await peer.settled();
    say({ again, withOne, taken: await Promise.all(taken.map(infoHashOf)), refused: refused.length, right: FILM.infoHash });
  }
};

const [name, ...args] = process.argv.slice(2);
await CASES[name](...args);
process.exit(0);
