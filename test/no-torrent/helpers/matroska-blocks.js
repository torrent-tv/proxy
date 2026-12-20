/**
 * @file Matroska picture blocks at chosen times, for the checks of a rate read from block timestamps
 * (torrent-tv/meta#520): a `SimpleBlock` or a `BlockGroup` `Block` of one track at a time relative to its Cluster's
 * `Timestamp`, whole or laced, and the times of a stream in decode order with and without B-pictures.
 *
 * It imports nothing of the proxy.
 */

import { ID, clusterData, element, uintElement } from "./matroska-file.js";

const LACING = { xiph: 0x02, fixed: 0x04, ebml: 0x06 };
const FRAME_BYTES = 6;

/** An EBML variable-size integer (RFC 8794 §4) of `value` in `bytes` bytes. */
function vint(value, bytes) {
  const out = Buffer.alloc(bytes);
  let rest = BigInt(value) | (1n << BigInt(7 * bytes));
  for (let at = bytes - 1; at >= 0; at -= 1, rest >>= 8n) out[at] = Number(rest & 0xffn);
  return out;
}

/**
 * The body of a block (RFC 9559 §10.2): track number, signed relative time, flags, then, for a laced block, its frame
 * count minus one, the lace sizes and `frames` frames of `FRAME_BYTES` bytes each.
 *
 * @param {{ track?: number, trackBytes?: number, relative: number, key?: boolean, flags?: number, lace?: { kind: "xiph" | "fixed" | "ebml", frames: number } | null, payload?: number, fill?: number }} block
 *   `trackBytes`: the width of the track number's variable-size integer; `flags`: further flag bits (0x08 invisible, 0x01 discardable);
 *   `fill`: the byte the frames are filled with, the track number by default.
 * @returns {Buffer}
 */
function blockBody({ track = 1, trackBytes = 1, relative, key = true, flags = 0, lace = null, payload = 8, fill = track }) {
  const header = Buffer.alloc(2 + 1);
  header.writeInt16BE(relative, 0);
  header[2] = (key ? 0x80 : 0) | (lace ? LACING[lace.kind] : 0) | flags;
  const head = Buffer.concat([vint(track, trackBytes), header]);
  if (!lace) return Buffer.concat([head, Buffer.alloc(payload, fill)]);
  const sizes = [];
  if (lace.kind === "xiph") for (let frame = 1; frame < lace.frames; frame += 1) sizes.push(FRAME_BYTES);
  if (lace.kind === "ebml") {
    // The first size as a one-byte vint; each later size but the last as a one-byte signed difference (bias 63).
    sizes.push(0x80 | FRAME_BYTES);
    for (let frame = 2; frame < lace.frames; frame += 1) sizes.push(0x80 | 63);
  }
  return Buffer.concat([head, Buffer.from([lace.frames - 1, ...sizes]), Buffer.alloc(lace.frames * FRAME_BYTES, fill)]);
}

/** A `SimpleBlock`. */
export function simpleBlock(block) {
  return element(ID.SIMPLE_BLOCK, blockBody(block));
}

/** A `BlockGroup` holding a `Block` (and a `BlockDuration`, as a muxer writes it), after the elements `before` it. */
export function groupedBlock(block, { before = [] } = {}) {
  return element(ID.BLOCK_GROUP, Buffer.concat([...before, element(ID.BLOCK, blockBody(block)), uintElement(ID.BLOCK_DURATION, 40)]));
}

/**
 * A Cluster for `buildMatroska`: its `Timestamp` and the blocks, each at a time given in ticks of the Segment.
 *
 * @param {{ ticks: number, blocks: Buffer[], unknownSize?: boolean }} cluster
 * @returns {{ ticks: number, data: Buffer, unknownSize: boolean }}
 */
export function cluster({ ticks, blocks, unknownSize = false }) {
  return { ticks, data: clusterData({ ticks, blocks }), unknownSize };
}

/**
 * The display times, in ticks, of the first `count` blocks in decode order of a stream of `rate` frames a second, and
 * of the next `after` blocks. Each display time is the true time of frame `i` rounded to a tick.
 *
 * With B-pictures the decode order is `I0 P3 B1 B2 P6 B4 B5 P9 B7 B8 ...`, so a window of `count` blocks ends with an
 * anchor whose B-pictures come after it; without them it is display order.
 *
 * @param {{ rate: number, tickSeconds: number, count: number, after?: number, bFrames: boolean }} stream
 * @returns {{ window: number[], rest: number[] }}
 */
export function decodeOrderTimes({ rate, tickSeconds, count, after = 6, bFrames }) {
  const order = [0];
  for (let anchor = 3; order.length < count + after; anchor += 3) {
    order.push(...(bFrames ? [anchor, anchor - 2, anchor - 1] : [anchor - 2, anchor - 1, anchor]));
  }
  const times = order.map((frame) => Math.round(frame / rate / tickSeconds));
  return { window: times.slice(0, count), rest: times.slice(count, count + after) };
}

/**
 * Blocks of one track at these times (ticks of the Segment) as a Cluster whose `Timestamp` is `base`.
 *
 * @param {number[]} times
 * @param {{ base?: number, track?: number, grouped?: boolean, lace?: object | null, scale?: number } & object} [options] - `scale`: the track's
 *   `TrackTimestampScale`; any other option goes to the block (`trackBytes`, `flags`, `payload`, `fill`).
 */
export function blocksAt(times, { base = 0, track = 1, grouped = false, lace = null, scale = 1, ...block } = {}) {
  return times.map((time, at) => (grouped ? groupedBlock : simpleBlock)({ track, relative: (time - base) / scale, key: at === 0, lace, ...block }));
}
