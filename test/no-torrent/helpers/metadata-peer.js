/**
 * @file A peer that sends a torrent's description: the real `ut_metadata` over a stand-in for a wire. The order is that
 * of WebTorrent 2.8.5 (`lib/torrent.js:1337-1385`): the extension, its listener, the fetch, then the event `wire`. No
 * socket, torrent client or torrent is made.
 */

import { EventEmitter } from "node:events";
import bencode from "bencode";
import utMetadata from "ut_metadata";

/** The size of a piece of a description (BEP 9). */
export const PIECE = 16_384;

/** The description in the bytes `torrentFile` gives: what stands between `d4:info` and the last `e`. */
export const descriptionOf = ({ bytes }) => bytes.subarray("d4:info".length, -1);

/**
 * Connect a peer to a torrent without metadata and ask it for the description.
 *
 * @param {EventEmitter & { wires: object[], _onMetadata: (metadata: Uint8Array) => unknown }} torrent
 * @param {object} facts
 * @param {string} facts.infoHash - The link's.
 * @param {number} facts.size - The size of the description the peer states.
 * @param {string} [facts.address]
 * @param {Promise<void>} [facts.failsAfter] - A comparison that finds another infohash ends only after this.
 * @param {Uint8Array} [facts.has] - The torrent file of a torrent that has its description: nothing is then fetched.
 */
export function connectPeer(torrent, { infoHash, size, address = "192.0.2.1", failsAfter, has }) {
  const sent = [];
  const wire = Object.assign(new EventEmitter(), {
    extendedHandshake: {},
    remoteAddress: address,
    // `bittorrent-protocol` 4.1.21 (`index.js:920-932`): what the peer's extended handshake leaves on the wire.
    peerExtendedMapping: { ut_metadata: 1 },
    peerExtendedHandshake: { m: { ut_metadata: 1 } },
    extended: (_name, message) => { sent.push(bencode.decode(Buffer.from(message), "utf8")); }
  });
  const Extension = utMetadata(has);
  const exchange = new Extension(wire);
  if (failsAfter) {
    const compare = exchange.setMetadata;
    exchange.setMetadata = async function (metadata) {
      const right = await compare.call(this, metadata);
      if (!right) await failsAfter;
      return right;
    };
  }
  wire.ut_metadata = exchange;
  if (!has) {
    exchange.on("metadata", (metadata) => torrent._onMetadata(metadata));
    exchange.fetch();
  }
  torrent.wires.push(wire);
  torrent.emit("wire", wire);

  const comparisons = [];
  const { setMetadata } = exchange;
  exchange.setMetadata = function (metadata) {
    const comparison = setMetadata.call(this, metadata);
    comparisons.push(comparison);
    return comparison;
  };
  const shake = (stated = size) => exchange.onExtendedHandshake({ m: { ut_metadata: 1 }, metadata_size: stated });
  exchange.onHandshake(infoHash);
  shake();

  return {
    wire,
    exchange,
    /** The messages the peer got, oldest first. */
    sent,
    /** Every comparison begun. */
    comparisons,
    /** The peer sends its extended handshake once more, stating the same size or `stated`. */
    shake,
    /** The peer sends a metadata message of these bytes, whatever they are. */
    sendRaw: (bytes) => exchange.onMessage(bytes),
    /** The peer says it does not have a piece. */
    reject: (piece) => exchange.onMessage(bencode.encode({ msg_type: 2, piece })),
    /** The peer asks for a piece. */
    request: (piece) => exchange.onMessage(bencode.encode({ msg_type: 0, piece })),
    /** The peer sends one piece of `bytes`. */
    sendPiece(bytes, piece) {
      const head = bencode.encode({ msg_type: 1, piece, total_size: bytes.length });
      exchange.onMessage(Buffer.concat([head, bytes.subarray(piece * PIECE, (piece + 1) * PIECE)]));
    },
    /** The peer sends every piece of `bytes` at once: a comparison begins with the last and has not ended on return. */
    send(bytes) {
      for (let piece = 0; piece * PIECE < bytes.length; piece += 1) this.sendPiece(bytes, piece);
    },
    /** Every comparison begun has ended, and so has the work that followed it. */
    async settled() {
      let known;
      do {
        known = comparisons.length;
        await Promise.all(comparisons);
        await new Promise((resolve) => { setImmediate(resolve); });
      } while (comparisons.length > known);
    }
  };
}
