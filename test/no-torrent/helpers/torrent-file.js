/**
 * @file The bytes of a `.torrent` file, built from the facts a check states, and the infohash of them. Nothing is read
 * from disk and no torrent is made: the bytes are only parsed as data.
 */

import { createHash } from "node:crypto";

/** Bencode (BEP 3): whole numbers, texts, bytes, lists, and dictionaries with their keys in order. */
function bencode(value) {
  if (typeof value === "number") return Buffer.from(`i${BigInt(value)}e`);
  if (typeof value === "string") return bencode(Buffer.from(value));
  if (Buffer.isBuffer(value)) return Buffer.concat([Buffer.from(`${value.length}:`), value]);
  if (Array.isArray(value)) return Buffer.concat([Buffer.from("l"), ...value.map(bencode), Buffer.from("e")]);
  const entries = Object.keys(value).sort().flatMap((key) => [bencode(key), bencode(value[key])]);
  return Buffer.concat([Buffer.from("d"), ...entries, Buffer.from("e")]);
}

/** `count` piece hashes of 20 bytes, each different. */
export function hashes(count) {
  return Buffer.concat(Array.from({ length: count }, (_, index) => createHash("sha1").update(String(index)).digest()));
}

/** The entry of a file in a torrent of several; `padding` marks one of BEP 47. */
export function fileEntry(name, length, { padding = false } = {}) {
  return { length, path: [name], ...(padding ? { attr: "p" } : {}) };
}

/**
 * A `.torrent` file.
 *
 * @param {object} facts
 * @param {number} [facts.length] - The length of the only file; left out when `files` is given.
 * @param {object[]} [facts.files] - Entries of {@link fileEntry}.
 * @param {unknown} facts.pieceLength
 * @param {unknown} [facts.pieces] - The value of `pieces`, usually {@link hashes}; left out for version 2 only.
 * @param {object} [facts.info] - Further fields of `info`.
 * @returns {{ bytes: Buffer, source: string, infoHash: string }} The file, the file as a source states it, its infohash.
 */
export function torrentFile({ length, files, pieceLength, pieces, info = {} }) {
  const encoded = {
    name: "Film",
    "piece length": pieceLength,
    ...(pieces === undefined ? {} : { pieces }),
    ...(files ? { files } : { length }),
    ...info
  };
  const bytes = bencode({ info: encoded });
  return {
    bytes,
    source: bytes.toString("base64"),
    infoHash: createHash("sha1").update(bencode(encoded)).digest("hex")
  };
}
