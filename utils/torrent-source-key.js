/**
 * @file Canonical identity for a torrent source: its own infohash.
 *
 * A magnet URI and a `.torrent` file for the same content are different
 * bytes, so naming a source by a hash of those bytes gave the same film two
 * unrelated keys — one from a magnet, another from a `.torrent` — sharing
 * neither the swarm, nor a cache, nor any work already done. Measured
 * 2026-08-19: `a518ff46…` and `7ab2fb5d…` for one infohash `11f09299…`.
 *
 * The infohash is the one thing both forms carry for the same content, and
 * both carry it synchronously — a magnet's `btih` needs no network, and a
 * `.torrent` file's SHA-1 of its own `info` dictionary needs no metadata
 * exchange either. `parse-torrent` reads either form without touching the
 * network.
 */

import parseTorrent from "parse-torrent";

import "./bencoded-strings.js";
import { readStated } from "./bencoded-values.js";
import { statedMagnet } from "./stated-magnet.js";
import { statedPiecesDisagreement } from "./stated-pieces.js";
import { Statement } from "./own-words.js";

/**
 * @param {"magnet" | "torrent"} sourceType
 * @param {string} source - Magnet URI, or base64-encoded `.torrent` bytes.
 * @param {object} [options]
 * @param {(stated: ReturnType<typeof readStated>) => void} [options.admitValues] - Told what a `.torrent` states
 *   before it is parsed; what it throws is thrown as it is.
 * @returns {Promise<string>} `torrent:<infohash>` — identical for a magnet
 *   and a `.torrent` file describing the same content.
 * @throws {Error} When the source cannot be read, or is a `.torrent` file with a `..` component in a path or name or a
 *   name too long (`bencoded-values.js`), or whose
 *   lengths and piece hashes disagree (`stated-pieces.js`). A magnet or a bare
 *   infohash states neither; its metadata is asked when it arrives. Only the
 *   used parameters of a magnet are parsed (`stated-magnet.js`).
 */
export async function deriveSourceKey(sourceType, source, { admitValues } = {}) {
  const torrentId = sourceType === "torrent" ? Buffer.from(source, "base64") : statedMagnet(source).link;
  const unreadable = (error) =>
    new Error(`Could not read an infohash from this ${sourceType}: ${error instanceof Error ? error.message : String(error)}`);
  // The parser takes 20 bytes for an infohash, which states no path.
  if (sourceType === "torrent" && (admitValues || torrentId.length !== 20)) {
    let stated;
    try {
      stated = readStated(torrentId);
    } catch (error) {
      throw unreadable(error);
    }
    admitValues?.(stated);
  }
  let parsed;
  try {
    // WebTorrent encodes the parsed link anew, and half of a surrogate pair makes
    // that throw inside a microtask, where nobody waiting for the torrent is told.
    if (typeof torrentId === "string" && !torrentId.isWellFormed()) throw new URIError("URI malformed");
    parsed = await parseTorrent(torrentId);
  } catch (error) {
    throw unreadable(error);
  }
  if (!parsed?.infoHash) {
    throw new Error(`Could not read an infohash from this ${sourceType}.`);
  }
  const disagreement = parsed.info ? statedPiecesDisagreement(parsed) : null;
  if (disagreement) {
    throw new Statement(`The torrent ${disagreement}.`);
  }
  return `torrent:${parsed.infoHash}`;
}
