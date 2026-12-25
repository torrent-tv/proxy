import { setImmediate as nextTurn } from "node:timers/promises";
import { piecesOf } from "../demand/pieces.js";
import { pieceStoreOf } from "../piece-store-of.js";
import { BLOCK_BYTES, hasBlockBuffer, hasReceivedBlock, wireRequests } from "../worker/WebTorrentTailRepeatAdapter.js";

/** When the pieces whose every missing block is asked for arrive, from the
 * queues that hold them. A block is reserved to the wire it was asked of, so a
 * faster peer elsewhere does not bring it sooner (WebTorrent 2.8.5 request placement,
 * torrent.js:1758). Every other missing piece is left unknown: the start
 * forecast brings those at the source's measured service, in its own media
 * order (`viewer/playback-readiness.js`), one model of supply rather than a
 * second one here (torrent-tv/meta#185). No requests are changed.
 * Times are conditional on the measured rate and successful verification.
 * `missingBytes` states the bytes not yet received of each piece with a time
 * ahead: the peers bring them before any piece left unknown.
 */
export async function futureDownload(entries, { now = Date.now(), findStore = pieceStoreOf, isCurrent = () => true } = {}) {
  if (!isCurrent()) return new Map();
  const forecasts = new Map();
  let steps = 0;
  for (const { torrent, register } of entries) {
    if (torrent.destroyed || torrent.ready === false) continue;
    const wanted = new Set();
    for (const window of register.windows()) {
      const file = torrent.files?.[window.fileIndex];
      if (!file) continue;
      const range = piecesOf({ fileOffset: file.offset, byteStart: window.byteStart,
        byteEnd: Math.min(window.byteEnd, file.length - 1), pieceLength: torrent.pieceLength });
      if (!range) continue;
      for (let piece = range.from; piece <= range.to; piece++) {
        wanted.add(piece);
        if (++steps % 256 === 0) {
          await nextTurn();
          if (!isCurrent()) return new Map();
        }
      }
    }
    const queued = new Map();
    for (const wire of torrent.wires ?? []) {
      if (wire.destroyed) continue;
      const speed = Number(wire.downloadSpeed?.());
      if (!Number.isFinite(speed) || speed <= 0) continue;
      let bytes = 0;
      for (const request of wireRequests(wire)) {
        if (!Number.isSafeInteger(request.length) || request.length <= 0) continue;
        bytes += request.length;
        const piece = torrent.pieces?.[request.piece];
        if (!wanted.has(request.piece) || !piece || !Number.isSafeInteger(request.offset) ||
            request.offset < 0 || request.offset % BLOCK_BYTES !== 0 ||
            request.offset + request.length > piece.length ||
            ((request.offset + request.length) % BLOCK_BYTES !== 0 && request.offset + request.length !== piece.length)) continue;
        let blocks = queued.get(request.piece);
        if (!blocks) queued.set(request.piece, blocks = new Map());
        const at = now + bytes / speed * 1000;
        for (let block = request.offset / BLOCK_BYTES; block * BLOCK_BYTES < request.offset + request.length; block++) {
          blocks.set(block, Math.min(blocks.get(block) ?? Infinity, at));
        }
      }
    }
    const store = findStore(torrent);
    const arrivals = new Map();
    const missingBytes = new Map();
    for (const index of wanted) {
      const present = store?.locationOf ? store.locationOf(index) !== "missing" : torrent.bitfield?.get(index);
      if (present) {
        arrivals.set(index, now);
        continue;
      }
      const piece = torrent.pieces?.[index];
      let at = now;
      let bytes = 0;
      if (!piece || !Number.isSafeInteger(piece.length) || piece.length <= 0 ||
          (piece.missing !== piece.length && !hasBlockBuffer(piece))) at = null;
      else for (let block = 0; block * BLOCK_BYTES < piece.length; block++) {
        if (hasReceivedBlock(piece, block)) continue;
        const arrival = queued.get(index)?.get(block);
        if (!Number.isFinite(arrival)) { at = null; break; }
        at = Math.max(at, arrival);
        bytes += Math.min(BLOCK_BYTES, piece.length - block * BLOCK_BYTES);
      }
      arrivals.set(index, at);
      if (at !== null && at > now) missingBytes.set(index, bytes);
      if (++steps % 256 === 0) {
        await nextTurn();
        if (!isCurrent()) return new Map();
      }
    }
    forecasts.set(torrent, { measuredAt: now, arrivals, missingBytes });
  }
  return isCurrent() ? forecasts : new Map();
}
