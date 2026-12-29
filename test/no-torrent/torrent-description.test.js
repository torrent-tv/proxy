/**
 * Every peer's exchange of metadata keeps a copy of the torrent's description, about the size of the `.torrent` file.
 * A wire that holds the complete description refers to the torrent's own bytes instead, and answers a peer as before.
 *
 * The real `ut_metadata` runs over a stand-in for a wire, and an `EventEmitter` stands for the torrent. No torrent
 * client, socket, DHT or tracker is made; a torrent file is only parsed as data.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter, once } from "node:events";
import bencode from "bencode";
import parseTorrent, { toTorrentFile } from "parse-torrent";
import utMetadata from "ut_metadata";

import * as internals from "../../services/torrent/worker/WebTorrentTailRepeatAdapter.js";
import { sourceOf } from "./helpers/source-text.js";
import { hashes, torrentFile } from "./helpers/torrent-file.js";

const CHECK = { timeout: 10_000 };
const AC9 = CHECK;
const PIECE = 16_384;
/** Piece hashes enough for a description of three metadata pieces. */
const HASHES = 2_000;

// Read at call time, so a missing export fails each test, not the whole file.
const share = (torrent) => internals.shareDescription(torrent);
// For what holds the same with and without the sharing.
const shareIfThere = (torrent) => internals.shareDescription?.(torrent);

/** What WebTorrent holds of a torrent file: the description's bytes, the file made anew, and the infohash. */
async function described(info = {}) {
  const { bytes, infoHash } = torrentFile({ length: HASHES * PIECE, pieceLength: PIECE, pieces: hashes(HASHES), info });
  const parsed = await parseTorrent(bytes);
  return { infoBuffer: parsed.infoBuffer, metadata: toTorrentFile(parsed), infoHash };
}

/** A torrent before its metadata; {@link learn} gives it the description. */
function standInTorrent() {
  return Object.assign(new EventEmitter(), { wires: [] });
}

function learn(torrent, { infoBuffer, metadata }) {
  Object.assign(torrent, { infoBuffer, metadata });
}

function torrentWith(description) {
  const torrent = standInTorrent();
  learn(torrent, description);
  return torrent;
}

/** A wire as `ut_metadata` sees it, with the messages it would send. */
function standInWire() {
  const wire = { extendedHandshake: {}, sent: [] };
  wire.extended = (_name, buffer) => wire.sent.push(Buffer.from(buffer));
  return wire;
}

/** A wire connected to the torrent: the extension is made before `wire` is emitted, as WebTorrent does. */
function connect(torrent) {
  const wire = standInWire();
  const Extension = utMetadata(torrent.metadata);
  wire.ut_metadata = new Extension(wire);
  torrent.wires.push(wire);
  torrent.emit("wire", wire);
  return wire;
}

/** The wire asks its peer for the description, of `size` bytes. */
function startFetch(wire, infoHash, size) {
  wire.ut_metadata.onHandshake(infoHash);
  wire.ut_metadata.fetch();
  wire.ut_metadata.onExtendedHandshake({ m: { ut_metadata: 1 }, metadata_size: size });
}

const dataMessage = (piece, total, trailer) =>
  Buffer.concat([bencode.encode({ msg_type: 1, piece, total_size: total }), trailer]);

/** The peer sends every piece of `bytes`; resolves when the wire holds them. */
async function receive(wire, bytes) {
  const complete = once(wire.ut_metadata, "metadata");
  for (let piece = 0; piece * PIECE < bytes.length; piece += 1) {
    wire.ut_metadata.onMessage(dataMessage(piece, bytes.length, bytes.subarray(piece * PIECE, (piece + 1) * PIECE)));
  }
  await complete;
}

/** What a peer is sent when it asks for each piece and for one past the last. */
function answers(wire, size) {
  wire.sent.length = 0;
  for (let piece = 0; piece <= Math.ceil(size / PIECE); piece += 1) {
    wire.ut_metadata.onMessage(bencode.encode({ msg_type: 0, piece }));
  }
  return [...wire.sent];
}

const trailerOf = (message) => message.subarray(message.indexOf("ee") + 2);
const sha1 = (bytes) => createHash("sha1").update(bytes).digest("hex");

test("two peers that connect after the metadata both refer to the torrent's own bytes", AC9, async () => {
  const torrent = torrentWith(await described());
  share(torrent);
  const first = connect(torrent);
  const second = connect(torrent);
  assert.equal(first.ut_metadata.metadata, torrent.infoBuffer);
  assert.equal(second.ut_metadata.metadata, torrent.infoBuffer);
});

test("a peer that fetched the description before the torrent had it refers to the torrent's bytes", AC9, async () => {
  const description = await described();
  const torrent = standInTorrent();
  share(torrent);
  const wire = connect(torrent);
  startFetch(wire, description.infoHash, description.infoBuffer.length);
  await receive(wire, description.infoBuffer);
  learn(torrent, description);
  torrent.emit("metadata");
  assert.equal(wire.ut_metadata.metadata, torrent.infoBuffer);
});

test("a peer that completes its fetch after the torrent has the metadata refers to the torrent's bytes", AC9, async () => {
  const description = await described();
  const torrent = standInTorrent();
  share(torrent);
  const wire = connect(torrent);
  startFetch(wire, description.infoHash, description.infoBuffer.length);
  learn(torrent, description);
  torrent.emit("metadata");
  await receive(wire, description.infoBuffer);
  assert.equal(wire.ut_metadata.metadata, torrent.infoBuffer);
});

test("a peer given the description when the torrent becomes ready refers to the torrent's bytes", AC9, async () => {
  const description = await described();
  const torrent = standInTorrent();
  share(torrent);
  const wire = connect(torrent);
  wire.ut_metadata.onHandshake(description.infoHash);
  learn(torrent, description);
  torrent.emit("metadata");
  assert.equal(await wire.ut_metadata.setMetadata(torrent.metadata), true);
  assert.equal(wire.ut_metadata.metadata, torrent.infoBuffer);
});

test("a dictionary with a key named info is shared too", AC9, async () => {
  const torrent = torrentWith(await described({ info: { kind: "inner" } }));
  share(torrent);
  const wire = connect(torrent);
  assert.equal(wire.ut_metadata.metadata, torrent.infoBuffer);
});

test("a data message and a fetch at a complete peer leave the shared bytes as they were", AC9, async () => {
  const torrent = torrentWith(await described());
  share(torrent);
  const wire = connect(torrent);
  assert.equal(wire.ut_metadata.metadata, torrent.infoBuffer);
  const before = Buffer.from(torrent.infoBuffer);
  wire.ut_metadata.fetch();
  wire.ut_metadata.onMessage(dataMessage(0, before.length, Buffer.alloc(PIECE, 0x78)));
  assert.equal(wire.ut_metadata.metadata, torrent.infoBuffer);
  assert.deepEqual(Buffer.from(torrent.infoBuffer), before);
});

for (const [name, info] of [["a plain dictionary", {}], ["a dictionary with a key named info", { info: { kind: "inner" } }]]) {
  test(`a peer gets the same messages as from a copy of its own, for ${name}`, CHECK, async () => {
    const description = await described(info);
    const own = connect(torrentWith(description));
    const torrent = torrentWith(description);
    shareIfThere(torrent);
    const wire = connect(torrent);
    const size = description.infoBuffer.length;
    const sent = answers(wire, size);
    assert.deepEqual(sent, answers(own, size));
    const whole = Buffer.concat(sent.slice(0, -1).map(trailerOf));
    assert.equal(whole.length, size);
    assert.equal(sha1(whole), description.infoHash);
  });
}

test("a peer whose bytes are not the torrent's keeps its own", CHECK, async () => {
  const description = await described();
  // The same dictionary with its keys out of order, as a peer of a magnet may send it.
  const decoded = bencode.decode(description.infoBuffer);
  const sent = Buffer.concat([
    Buffer.from("d"),
    ...Object.keys(decoded).reverse().flatMap((key) => [bencode.encode(key), bencode.encode(decoded[key])]),
    Buffer.from("e"),
  ]);
  assert.equal(sent.length, description.infoBuffer.length);
  assert.notDeepEqual(sent, Buffer.from(description.infoBuffer));
  const torrent = standInTorrent();
  shareIfThere(torrent);
  const wire = connect(torrent);
  startFetch(wire, sha1(sent), sent.length);
  await receive(wire, sent);
  learn(torrent, description);
  torrent.emit("metadata");
  assert.deepEqual(Buffer.from(wire.ut_metadata.metadata), sent);
  assert.notEqual(wire.ut_metadata.metadata, torrent.infoBuffer);
});

test("a wire without the extension is left alone", CHECK, async () => {
  const torrent = torrentWith(await described());
  shareIfThere(torrent);
  const wire = standInWire();
  torrent.wires.push(wire);
  torrent.emit("wire", wire);
  torrent.emit("metadata");
  assert.equal(wire.ut_metadata, undefined);
});

test("an extension that does not say it is complete keeps what it holds", CHECK, async () => {
  const torrent = torrentWith(await described());
  shareIfThere(torrent);
  const wire = standInWire();
  const held = Buffer.from(torrent.infoBuffer);
  wire.ut_metadata = Object.assign(new EventEmitter(), { metadata: held });
  torrent.wires.push(wire);
  torrent.emit("wire", wire);
  torrent.emit("metadata");
  assert.equal(wire.ut_metadata.metadata, held);
});

test("torrent-pool.js shares the description at both places a torrent is added", AC9, () => {
  const source = sourceOf("services/torrent/torrent-pool.js");
  assert.match(source, /import \{[^}]*\bshareDescription\b[^}]*\} from "\.\/worker\/WebTorrentTailRepeatAdapter\.js"/);
  for (const added of ["added", "addedReplacement"]) {
    assert.match(source, new RegExp(`\\bshareDescription\\(${added}\\)`), added);
  }
});
