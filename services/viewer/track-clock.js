/**
 * Where the proxy and where the page place the end of the same piece of one
 * track, for the `playback readiness` line: the read piece and the reported
 * range whose ends lie nearest to each other. Ends that stay apart by the same
 * amount mean that the two place the track on different clocks.
 */

const toMicroseconds = seconds => Number(seconds.toFixed(6));

/**
 * @param {object} track
 * @param {Array<{ index: number, mediaRanges?: { timescale: bigint | null, ranges: Array<{ end: bigint }> } }>}
 *   track.segments
 * @param {Array<{ start: number, end: number }> | null | undefined} track.clientRanges
 * @param {number | null} track.playerOffsetSeconds - The page's `timestampOffset`, null while it states none.
 * @returns {{ playerOffsetSeconds: number | null, segment: number | null, placedEndSeconds: number | null,
 *   pageEndSeconds: number | null }} The ends on the page's clock, null without a read piece or a range.
 */
export function trackClockOf({ segments, clientRanges, playerOffsetSeconds }) {
  let ends = { segment: null, placedEndSeconds: null, pageEndSeconds: null };
  let apart = Number.POSITIVE_INFINITY;
  for (const { index, mediaRanges } of segments) {
    const last = mediaRanges?.ranges.at(-1);
    if (!last) continue;
    const placedEnd = Number(last.end) / Number(mediaRanges.timescale) + (playerOffsetSeconds ?? 0);
    for (const { end } of clientRanges ?? []) {
      if (Math.abs(end - placedEnd) < apart) {
        apart = Math.abs(end - placedEnd);
        ends = { segment: index, placedEndSeconds: toMicroseconds(placedEnd), pageEndSeconds: toMicroseconds(end) };
      }
    }
  }
  return { playerOffsetSeconds, ...ends };
}
