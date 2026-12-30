/**
 * @file A description that comes in parts, in a process of its own: `node <this> <hashes> <part>` hands the proxy's
 * request a torrent file with `hashes` piece hashes, `part` bytes at a time, and says how much memory was taken while it
 * came (`taken`) and how many bytes of buffers were made for it, those already given back included (`made`). The answer and the torrent are stand-ins: no client, socket or server is made.
 */

import { writeSync } from "node:fs";

import { DescriptionRoom } from "../../../services/torrent/worker/description-room.js";
import { boundWebAddresses } from "../../../services/torrent/worker/WebTorrentTailRepeatAdapter.js";
import { hashes, torrentFile } from "./torrent-file.js";

const [count, part] = process.argv.slice(2).map(Number);
const PIECE = 16_384;
const { bytes, infoHash } = torrentFile({ length: count * PIECE, pieceLength: PIECE, pieces: hashes(count) });

/** Chosen: how often the memory is read while the description comes. */
const READINGS = 8;
const held = () => {
  globalThis.gc();
  const { heapUsed, arrayBuffers } = process.memoryUsage();
  return heapUsed + arrayBuffers;
};
let taken = 0;
let made = 0;
async function* parts() {
  const before = held();
  const every = Math.ceil(bytes.length / part / READINGS) * part;
  for (let at = 0; at < bytes.length; at += part) {
    if (at % every === 0) taken = Math.max(taken, held() - before);
    const piece = new Uint8Array(bytes.subarray(at, at + part));
    const { arrayBuffers } = process.memoryUsage();
    yield piece;
    // What the reader made of this part, before it asked for the next.
    made += Math.max(0, process.memoryUsage().arrayBuffers - arrayBuffers);
  }
  taken = Math.max(taken, held() - before);
}

const done = Promise.withResolvers();
const torrent = {
  xs: "http://seed.test/film.torrent",
  infoHash,
  _getMetadataFromServer() {},
  _onMetadata: (metadata) => done.resolve(metadata.infoHash === infoHash ? "taken" : "another torrent")
};
boundWebAddresses(torrent, {
  fetch: async () => ({ status: 200, body: parts() }),
  room: new DescriptionRoom({ freeBytes: () => 2 ** 36, heapBytes: () => 2 ** 32 }),
  onLeft: ({ reason }) => done.resolve(reason)
});
torrent._getMetadataFromServer();
writeSync(1, `${JSON.stringify({ came: await done.promise, taken, made, length: bytes.length })}\n`);
