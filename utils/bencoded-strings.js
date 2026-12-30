/**
 * @file A bencoded string with a negative stated length is refused by every copy of `bencode` that a torrent library
 * reads outside bytes with. Importing this module replaces `decode.buffer` in those copies (OpenSpec change
 * `stated-strings`), and has `decode.dictionary` of each replaced by `bencoded-number-keys.js`. It is done at run time
 * because `overrides` of `package.json` do not apply where the proxy is a dependency.
 */

import { realpathSync } from "node:fs";
import { findPackageJSON, createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { holdNumberKeys } from "./bencoded-number-keys.js";

/** The packages that read with `bencode`, each as the chain of packages that leads to it. */
const CHAINS = [
  ["parse-torrent"],
  ["webtorrent", "parse-torrent"],
  ["webtorrent", "bittorrent-protocol"],
  ["webtorrent", "ut_metadata"],
  ["webtorrent", "ut_pex"],
  ["webtorrent", "torrent-discovery", "bittorrent-tracker"],
  ["webtorrent", "bittorrent-dht", "k-rpc", "k-rpc-socket"],
  ["webtorrent", "torrent-discovery", "bittorrent-dht", "k-rpc", "k-rpc-socket"]
];

const require = createRequire(import.meta.url);
const replaced = new WeakSet();

/** Whether the length at the decoder's position is below zero as the library reads it: `-0` and `-0.5` are not. */
function statesNegative({ data, position }) {
  if (data[position] !== 0x2d) return false;
  for (let i = position + 1; data[i] >= 0x30 && data[i] <= 0x39; i += 1) {
    if (data[i] !== 0x30) return true;
  }
  return false;
}

function replaceIn(folder) {
  const loaded = require(path.join(folder, "lib", "decode.js"));
  const decode = loaded.default ?? loaded;
  if (replaced.has(decode)) return;
  const read = decode.buffer;
  if (typeof read !== "function") throw new Error(`No function decode.buffer in the copy of bencode at ${folder}`);
  decode.buffer = () => {
    if (statesNegative(decode)) throw new Error("Invalid data: a string with a negative length");
    return read();
  };
  holdNumberKeys(decode, folder);
  replaced.add(decode);
}

/**
 * @param {string} [from] - URL of the file the chains are resolved from.
 * @returns {string[]} The folders of the copies covered.
 * @throws {Error} When a package of a chain is not found, or a copy cannot be covered.
 */
export function refuseNegativeStrings(from = import.meta.url) {
  const folders = new Set();
  for (const chain of CHAINS) {
    let base = from;
    let manifest;
    for (const name of [...chain, "bencode"]) {
      // `require.resolve` cannot follow a package that exports an ES module only.
      // The libraries resolve from their real folder, not from a link to it.
      manifest = realpathSync(findPackageJSON(name, base));
      base = pathToFileURL(manifest).href;
    }
    folders.add(path.dirname(manifest));
  }
  folders.forEach(replaceIn);
  return [...folders];
}

refuseNegativeStrings();
