/**
 * @file One case of piece-numbers.test.js, run in a process of its own: `node <this> <case> [arguments]`. The real
 * `bittorrent-protocol` reads bytes written to it and the real rarity map of WebTorrent counts what its wires hold; a
 * stand-in stands for the torrent. No torrent client, socket, DHT or tracker is made, and nothing is connected.
 */

import { EventEmitter } from "node:events";
import { writeSync } from "node:fs";
import { Session } from "node:inspector/promises";
import Wire from "bittorrent-protocol";
import RarityMap from "webtorrent/lib/rarity-map.js";

import * as internals from "../../../services/torrent/worker/WebTorrentTailRepeatAdapter.js";

const INFO_HASH = "11".repeat(20);
const PEER_ID = "22".repeat(20);
/** The pieces of the torrent: a bitfield of 3 bytes, with 4 bits to spare. */
const COUNT = 20;

const say = (answer) => writeSync(1, `${JSON.stringify(answer)}\n`);
const turns = async () => {
  for (let index = 0; index < 5; index += 1) await new Promise((resolve) => { setImmediate(resolve); });
};

const uint32 = (number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(number);
  return bytes;
};
/** A message: its length, its kind and what follows. */
const message = (kind, ...parts) => {
  const body = Buffer.concat([Buffer.from([kind]), ...parts]);
  return Buffer.concat([uint32(body.length), body]);
};
const have = (index) => message(4, uint32(index));
const bitfield = (...bytes) => message(5, Buffer.from(bytes));
const suggest = (index) => message(13, uint32(index));
const allowed = (index) => message(17, uint32(index));
const HAVE_ALL = message(14);
const HAVE_NONE = message(15);
const INTERESTED = message(2);
/** The handshake of a peer with the fast extension (BEP 6) and extended messages (BEP 10). */
const HANDSHAKE = Buffer.concat([
  Buffer.from("\x13BitTorrent protocol"), Buffer.from([0, 0, 0, 0, 0, 0x10, 0, 0x04]),
  Buffer.from(INFO_HASH, "hex"), Buffer.from(PEER_ID, "hex")
]);

/** A torrent of `count` pieces, 0 while its description is not known, and what is reported as skipped. */
function standIn(count = COUNT, bounded = true) {
  const torrent = Object.assign(new EventEmitter(), { infoHash: INFO_HASH, pieces: new Array(count), wires: [] });
  const skipped = [];
  if (bounded) {
    internals.boundPieceNumbers?.(torrent, ({ wire, ...stated }) => { skipped.push({ address: wire.remoteAddress, ...stated }); });
  }
  return { torrent, skipped };
}

/** A connection of `torrent`. What is written `early` is read before the torrent is given the wire. */
async function connect(torrent, address = "192.0.2.1", early = []) {
  const wire = new Wire("tcpIncoming");
  wire.remoteAddress = address;
  const events = [];
  for (const event of ["have", "suggest", "allowed-fast"]) wire.on(event, (index) => { events.push(`${event} ${index}`); });
  for (const event of ["have-all", "have-none", "interested", "finish", "close"]) wire.on(event, () => { events.push(event); });
  wire.on("bitfield", () => { events.push("bitfield"); });
  wire.on("data", () => {});
  wire.on("handshake", () => { wire.handshake(INFO_HASH, "33".repeat(20), { fast: true }); });
  wire.write(HANDSHAKE);
  for (const bytes of early) wire.write(bytes);
  await turns();
  torrent.wires.push(wire);
  torrent.emit("wire", wire);
  const send = async (...messages) => {
    for (const bytes of messages) wire.write(bytes);
    await turns();
  };
  return { wire, events, send };
}

/** What a connection keeps: the allowed numbers, the bytes of its pieces and which of the first 32 it has. */
const keptBy = (wire) => ({
  allowed: [...wire.peerAllowedFastSet],
  bytes: wire.peerPieces.buffer.length,
  has: Array.from({ length: 32 }, (_, index) => index).filter((index) => index < COUNT && wire.peerPieces.get(index))
});

/** What the torrent keeps of its wires: the length of the map and how many have each piece. */
function countedBy(map) {
  map.recalculate();
  return { length: map._pieces.length, pieces: map._pieces.slice(0, COUNT) };
}

const CASES = {
  /** The last piece and `number`, in each of the three messages that name one. */
  async one(number) {
    const past = Number(number);
    const { torrent, skipped } = standIn();
    const map = new RarityMap(torrent);
    const peer = await connect(torrent);
    await peer.send(have(COUNT - 1), have(past), suggest(COUNT - 1), suggest(past), allowed(COUNT - 1), allowed(past), INTERESTED);
    const counted = countedBy(map);
    peer.wire.end();
    await turns();
    say({ events: peer.events, kept: keptBy(peer.wire), counted, skipped });
  },

  /** Bitfields longer than the torrent, as long, and shorter. */
  async bitfields() {
    const { torrent, skipped } = standIn();
    const map = new RarityMap(torrent);
    const sent = { long: Array(1000).fill(0xff), over: Array(4).fill(0xff), exact: [0xff, 0xff, 0xf0], short: [0x80] };
    const read = {};
    for (const [name, bytes] of Object.entries(sent)) {
      const peer = await connect(torrent, name);
      await peer.send(bitfield(...bytes), INTERESTED);
      read[name] = { events: peer.events, kept: keptBy(peer.wire) };
    }
    say({ read, counted: countedBy(map), skipped });
  },

  /** Numbers that come while the description is not known, then the torrent learns how many pieces it has. */
  async unknown() {
    const { torrent, skipped } = standIn(0);
    const first = await connect(torrent, "first");
    await first.send(bitfield(...Array(1000).fill(0xff)), INTERESTED);
    const second = await connect(torrent, "second");
    await second.send(have(3), have(19), have(20), have(300_000), have(2 ** 31 - 1), have(2 ** 32 - 1),
      allowed(3), allowed(25), allowed(2 ** 31 - 1), allowed(2 ** 32 - 1), suggest(7), INTERESTED);
    const before = { events: second.events.slice(), first: keptBy(first.wire), second: keptBy(second.wire), skipped: skipped.slice() };
    // WebTorrent 2.8.5 sets the pieces, makes the map and then says `metadata` (`lib/torrent.js:576-651`).
    torrent.pieces = new Array(COUNT);
    const map = new RarityMap(torrent);
    torrent.emit("metadata");
    const after = { first: keptBy(first.wire), second: keptBy(second.wire) };
    await second.send(have(20), allowed(20), suggest(20), have(5));
    say({ before, after, later: { events: second.events.slice(before.events.length), kept: keptBy(second.wire) }, counted: countedBy(map), skipped });
  },

  /** Numbers that are read before the torrent is given the connection, on a torrent whose pieces are known. */
  async early() {
    const { torrent, skipped } = standIn();
    const map = new RarityMap(torrent);
    const peer = await connect(torrent, "192.0.2.1", [
      bitfield(...Array(1000).fill(0xff)), have(30), have(2 ** 31 - 1), allowed(19), allowed(25), allowed(2 ** 31 - 1)
    ]);
    await peer.send(INTERESTED);
    say({ kept: keptBy(peer.wire), counted: countedBy(map), skipped });
  },

  /** Numbers read before the torrent has the connection, while the number of pieces is not known. */
  async waiting() {
    const { torrent, skipped } = standIn(0);
    const peer = await connect(torrent, "192.0.2.1", [bitfield(0x80, 0, 0, 0x80), have(3), allowed(3), allowed(25)]);
    await peer.send(INTERESTED);
    const before = keptBy(peer.wire);
    say({ before, skipped });
  },

  /** Allowed numbers read before the torrent has the connection, on a torrent whose pieces are known. */
  async allowedEarlier() {
    const { torrent, skipped } = standIn();
    const peer = await connect(torrent, "192.0.2.1", [allowed(19), allowed(20), allowed(2 ** 32 - 1), allowed(25)]);
    await peer.send(INTERESTED);
    say({ kept: keptBy(peer.wire), skipped });
  },

  /** A longer bitfield with no piece past the bytes of the torrent, then the number of pieces becomes known. */
  async silent() {
    const { torrent, skipped } = standIn(0);
    const peer = await connect(torrent);
    // The four bits to spare in the third byte are set, and nothing after it.
    await peer.send(bitfield(0x80, 0, 0x0f, 0, 0), INTERESTED);
    torrent.pieces = new Array(COUNT);
    torrent.emit("metadata");
    say({ kept: keptBy(peer.wire), skipped });
  },

  /** The memory behind the pieces of a connection that sent a long bitfield, before or after the pieces are known. */
  async memory(when) {
    const { torrent } = standIn(when === "after" ? COUNT : 0);
    const peer = await connect(torrent);
    await peer.send(message(5, Buffer.alloc(500_000, 0xff)), INTERESTED);
    torrent.pieces = new Array(COUNT);
    torrent.emit("metadata");
    say({ bytes: peer.wire.peerPieces.buffer.length, behind: peer.wire.peerPieces.buffer.buffer.byteLength });
  },

  /**
   * Two long bitfields, one with nothing set and one with a piece set far past the torrent, and then the number of
   * pieces becomes known: how often the most run part of the adapter and of `bitfield` ran for it.
   */
  async scan(bytes, at) {
    const { torrent, skipped } = standIn(0);
    const far = Buffer.alloc(Number(bytes));
    // The sixth and the eighth bit of the byte.
    far[Number(at)] = 0x05;
    for (const long of [Buffer.alloc(Number(bytes)), far]) {
      const peer = await connect(torrent);
      await peer.send(message(5, long), INTERESTED);
    }
    torrent.pieces = new Array(COUNT);
    const session = new Session();
    session.connect();
    await session.post("Profiler.enable");
    await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
    torrent.emit("metadata");
    const { result } = await session.post("Profiler.takePreciseCoverage");
    const runs = result.filter(({ url }) => /WebTorrentTailRepeatAdapter\.js$|\/bitfield\//.test(url))
      .flatMap(({ functions }) => functions.flatMap(({ ranges }) => ranges.map(({ count }) => count)));
    say({ most: Math.max(0, ...runs), skipped });
  },

  /** Ordinary messages, on a torrent bounded as the proxy does it and on one that is not. */
  async ordinary() {
    const of = async (bounded) => {
      const { torrent, skipped } = standIn(COUNT, bounded);
      const map = new RarityMap(torrent);
      // Every piece but the seventh is at two connections or more.
      const talks = [
        [bitfield(0xfd, 0xff, 0xf0), have(3), suggest(2), allowed(4), INTERESTED],
        [HAVE_ALL, suggest(19), allowed(0), allowed(19), INTERESTED],
        [HAVE_NONE, have(0), have(1), have(19), INTERESTED]
      ];
      const read = [];
      for (const talk of talks) {
        const peer = await connect(torrent);
        await peer.send(...talk);
        read.push({ events: peer.events, kept: keptBy(peer.wire) });
      }
      return { read, counted: countedBy(map), rarest: map.getRarestPiece(), skipped };
    };
    say({ bounded: await of(true), library: await of(false) });
  }
};

const [name, ...args] = process.argv.slice(2);
await CASES[name](...args);
process.exit(0);
