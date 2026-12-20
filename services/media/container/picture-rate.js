/**
 * @file A video track's picture rate: where a reader got it, and the one estimator that measures it from the
 * presentation times of frames (torrent-tv/meta#520, OpenSpec change `picture-rate-from-timing`, design "The estimator").
 *
 * Order of sources, the most exact statement first, then measurements, the cheapest first: `codec header`,
 * `container header`, `frame count` (frames over a duration the file states), `frame timestamps` (the first frames'
 * own times), then `frame count` again from the complete packet index. `ffprobe` is the `ffprobe` reader's, which does
 * not say which of its sources it used.
 */

/** The values of `VideoTrack.fpsSource`. */
export const FPS_SOURCE = Object.freeze({
  CODEC_HEADER: "codec header",
  CONTAINER_HEADER: "container header",
  FRAME_COUNT: "frame count",
  FRAME_TIMESTAMPS: "frame timestamps",
  FFPROBE: "ffprobe"
});

/** Matroska codecs whose blocks are stored in display order (RFC 9559 §10.2: no picture waits for a later one). */
const DISPLAY_ORDER_CODECS = new Set(["V_VP8", "V_VP9", "V_AV1"]);
const REFERENCE_B_CODECS = new Set(["V_MPEG4/ISO/AVC", "V_MPEGH/ISO/HEVC"]);

/**
 * `G`, how many of the steps between the distinct times of a window read in decode order can be gaps where the window
 * lacks pictures: the pictures that follow the window's last anchor in decoding and precede it in display. `G` is 0
 * where blocks are in display order, the configuration's `reorderDepth` for H.264 and HEVC (whose B-pictures can be
 * references), and 1 for every codec whose B-pictures are not references, as they all follow their anchor at once. With
 * `2G + 2` distinct times there are `2G + 1` steps, at most `G` of them gaps, so the lower median is a one-frame step.
 *
 * @param {{ codecId: string, reorderDepth?: number | null }} track
 * @returns {number}
 */
export function gapBoundOf(track) {
  if (DISPLAY_ORDER_CODECS.has(track.codecId)) return 0;
  if (REFERENCE_B_CODECS.has(track.codecId) && Number.isSafeInteger(track.reorderDepth) && track.reorderDepth >= 0) return track.reorderDepth;
  return 1;
}

/** How many distinct times a window needs for its lower median step to be one frame (`2G + 2`). */
export const timesNeededFor = (gapBound) => 2 * gapBound + 2;

/**
 * The picture rate of a window of frames, from their presentation times.
 *
 * Sort the distinct times; `base` is the lower median of the steps between neighbours; a step counts
 * `max(round(step / base), frames of the block at its start)` frame intervals; the rate is those intervals over the
 * stretch from the first time to the last. The lowest step is not `base`: a time is rounded to a tick, and one short
 * step of a variable-rate stretch would set it. A step that holds `k > 1` frame durations is a gap in the window
 * (pictures the window lacks) or a hold; it counts `k`. A variable rate reads as the window's mean; a hold counts as the
 * frames it spans, which prices decoding higher than the frames decoded, never lower.
 *
 * Two blocks at one time count once, with the larger frame count.
 *
 * @param {Array<{ seconds: number, frames: number }>} blocks - In reading order.
 * @returns {number | null} Frames per second; null with fewer than two distinct finite times.
 */
export function rateFromPresentationTimes(blocks) {
  const framesAt = new Map();
  for (const { seconds, frames } of blocks) {
    if (!Number.isFinite(seconds) || !(frames >= 1)) continue;
    framesAt.set(seconds, Math.max(framesAt.get(seconds) ?? 0, frames));
  }
  const times = [...framesAt.keys()].sort((a, b) => a - b);
  if (times.length < 2) return null;
  const steps = times.slice(1).map((time, at) => time - times[at]);
  const base = [...steps].sort((a, b) => a - b)[(steps.length - 1) >> 1];
  let intervals = 0;
  steps.forEach((step, at) => { intervals += Math.max(Math.round(step / base), framesAt.get(times[at])); });
  const rate = intervals / (times.at(-1) - times[0]);
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}
