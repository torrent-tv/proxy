/**
 * @file Reads of a torrent's connection limit and of the dials it has in
 * progress. A module of its own with no WebTorrent import, so the worker's
 * memory line can count dials without loading the pool before the worker's
 * hook registers (see the dynamic import in `worker/worker.js`).
 */

import { torrentPeers } from "./worker/WebTorrentTailRepeatAdapter.js";

/**
 * WebTorrent's own `maxConns` when the client states none (webtorrent 2.8.5,
 * index.js). More remembered addresses than this could not be dialled at once.
 */
export const WEBTORRENT_DEFAULT_MAX_CONNS = 55;

/**
 * The most connections a torrent may have connected or dialling together: the
 * client's `maxConns` when it states a positive one, else WebTorrent's default.
 *
 * @param {import("webtorrent").Torrent} torrent
 * @returns {number}
 */
export function connectionLimitOf(torrent) {
  const stated = Number(torrent?.client?.maxConns);
  return stated > 0 ? stated : WEBTORRENT_DEFAULT_MAX_CONNS;
}

/**
 * Outgoing connections a torrent has started and that have not connected yet:
 * outgoing peers with a socket (`conn`) and `connected === false`. Reads fields
 * only. 0 for a missing torrent or a torrent without a peer map.
 *
 * WHY THIS IS COUNTED (torrent-tv/meta#477). WebTorrent 2.8.5 dial loop
 * (lib/torrent.js:2091) dials the next queued address while the connected count is
 * below `maxConns`, and the connected count grows only when a peer connects
 * (lib/torrent.js:1204-1210). A dial in progress is therefore invisible to the
 * limit, so a long queue is dialled all at once. Every uTP dial allocates two
 * 128 KiB buffers (utp-native index.js:24, lib/connection.js:31), so the
 * dials alone hold memory far beyond the limit. Field measurement: meta#477
 * comments 7671602133 and 7676649724.
 *
 * @param {import("webtorrent").Torrent | null | undefined} torrent
 * @returns {number}
 */
export function countDialsInProgress(torrent) {
  let dials = 0;
  for (const peer of torrentPeers(torrent)) {
    if ((peer?.type === "tcpOutgoing" || peer?.type === "utpOutgoing") && peer.conn && peer.connected === false) {
      dials += 1;
    }
  }
  return dials;
}
