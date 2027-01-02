/**
 * @file Where a file is cut, and which keyframe each cut is.
 *
 * Two answers, not one, and that is the whole point of this file existing.
 *
 * A cut has a time on the PLAYER's clock — 0-based, because a playlist is —
 * and it has a time on the FILE's clock, which is the keyframe the muxer will
 * actually seek to. The two differ by the container's own start time, and a
 * copied picture cannot be cut anywhere but at a real keyframe, so both are
 * needed and neither can be derived from the other after the fact.
 *
 * **Deriving one from the other after the fact is what broke a viewing on
 * 2026-09-05.** The 0-based time was stored, rounded to six places, and the
 * seek then added the start time back and looked the result up in the file's
 * keyframe list by value. That round trip is lossy: a keyframe at 26.234 s in a
 * container starting at 0.083 s comes back as 26.233999999999998, the lookup
 * takes "the keyframe at or before" that, and answers the PREVIOUS one — 8.717 s
 * earlier. Two parts in a quadrillion became one keyframe interval, that
 * interval became a trim, the trim moved every cut of the run backwards by
 * another interval, and the run's files were numbered from #36 while carrying
 * film 17.4 s before what the playlist says #36 holds. The player's video buffer
 * covered the playhead, its audio buffer had a 17.4 s hole across it, the
 * intersection was empty, and the viewer waited two minutes and was told the
 * proxy had sent no video.
 *
 * So the keyframe is carried, by index, from the one place that knows it.
 */

/**
 * @typedef {object} CutGrid
 * @property {number[]} boundaries - Cut times on the player's clock, 0-based,
 *   ascending, one more than there are segments.
 * @property {number[]} sourceTimes - The same cuts on the FILE's clock: for a
 *   keyframe grid, the keyframe itself, exactly as the container stated it.
 *   Same length as `boundaries`, so an index names both.
 * @property {number} segmentSeconds - The segment length the cuts were made at:
 *   the one asked for, or a whole number of it.
 */

/**
 * Cut a file into segments.
 *
 * On a keyframe grid the cuts are the container's own keyframes, thinned so
 * that no segment is much shorter than asked for; the first cut is the start of
 * the file and the last is its end, neither of which need be a keyframe.
 *
 * On a uniform grid the cuts are multiples of the segment length, and the two
 * clocks are the same clock: a re-encode places its own keyframes and owes the
 * container's start time nothing. No cut stands nearer to the end than one
 * segment, so the last piece holds the rest: the film's length is that of its
 * longest track, and a shorter one has nothing in a piece that starts at its end.
 *
 * A grid has no more pieces than there are segment names: a film too long for
 * them is cut into longer pieces.
 *
 * @param {object} params
 * @param {boolean} params.useKeyframeGrid
 * @param {number} params.durationSeconds
 * @param {number} params.segDur - The segment length asked for.
 * @param {number[]} [params.keyframeTimes] - On the file's own clock.
 * @param {number} [params.startTime] - The container's start time.
 * @param {number} [params.maxSegments] - How many segments have a name; no limit without it.
 * @returns {CutGrid}
 */
export function computeCutGrid({ useKeyframeGrid, durationSeconds, segDur, keyframeTimes, startTime,
  maxSegments = Number.POSITIVE_INFINITY }) {
  const total = Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 0;
  const asked = Number.isFinite(segDur) && segDur > 0 ? segDur : 4;
  const base = Number.isFinite(startTime) ? startTime : 0;
  const gridOf = (steps) => gridAt({ useKeyframeGrid, total, step: asked * steps, keyframeTimes, base });
  // A whole number of the length asked for, so that an encoder whose group of
  // pictures is that length has a keyframe at every cut.
  const steps = Math.max(1, Math.ceil(total / (asked * maxSegments)));
  const grid = gridOf(steps);
  // A keyframe cut may stand closer than a step, so the cuts can outnumber the
  // names though the length does not; one more step is then always enough.
  return grid.boundaries.length - 1 > maxSegments ? gridOf(steps + 1) : grid;
}

/**
 * The cuts of a film of `total` seconds, a piece `step` seconds long.
 *
 * @param {{ useKeyframeGrid: boolean, total: number, step: number, keyframeTimes?: number[], base: number }} params
 * @returns {CutGrid}
 */
function gridAt({ useKeyframeGrid, total, step, keyframeTimes, base }) {
  const uniform = () => {
    const boundaries = [];
    for (let cutAt = 0; cutAt === 0 || cutAt <= total - step + 0.001; cutAt += step) {
      boundaries.push(Number(cutAt.toFixed(6)));
    }
    boundaries.push(total);
    // One clock: nothing here is a keyframe of the source, so nothing is owed
    // the container's start time either.
    return { boundaries, sourceTimes: [...boundaries], segmentSeconds: step };
  };
  if (!useKeyframeGrid || !Array.isArray(keyframeTimes) || keyframeTimes.length === 0 || total <= 0) {
    return uniform();
  }
  const kept = keyframeTimes
    .filter((time) => Number.isFinite(time))
    .map((time) => ({ source: time, published: time - base }))
    // THE END IS MEASURED THE SAME WAY AS EVERY OTHER CUT. A keyframe nearer to
    // the end than one segment leaves a tail too short to be a segment, and the
    // rule below — no cut closer than a step to the one before it — never looks
    // at the end at all. It used to be guarded by fifty milliseconds, a number
    // from nowhere: field 2026-09-11, a keyframe 160 ms before the end of a
    // 54-minute film passed it and left segment #541 lasting 0.16 s. The sound
    // has no data in such a tail, so its run made 541 segments where the picture
    // made 542, was marked short, and the repair that followed was handed a
    // start later than its own end — 190 bytes that are not a fragment, and a
    // viewer held 23 s at the last minute of the film for a 404.
    .filter((cut) => cut.published >= -0.001 && cut.published < total - step)
    .sort((left, right) => left.published - right.published);
  // The first cut is the start of the file, whatever the container's own clock
  // says that is; the last is its end. Neither is a keyframe, and a run never
  // seeks to either — index 0 is served without a seek at all.
  const boundaries = [0];
  const sourceTimes = [base];
  for (const cut of kept) {
    if (cut.published >= boundaries[boundaries.length - 1] + step - 0.05) {
      boundaries.push(Number(cut.published.toFixed(6)));
      // NOT the rounded value with the base added back. This is the number the
      // container stated, and it is what the seek must ask for.
      sourceTimes.push(cut.source);
    }
  }
  boundaries.push(total);
  sourceTimes.push(total + base);
  // A degenerate index — one keyframe, or none inside the film — is no grid at
  // all, and an even one serves better than a table with a single entry.
  return boundaries.length >= 2 ? { boundaries, sourceTimes, segmentSeconds: step } : uniform();
}

/**
 * Whether an output is cut at times we hand the muxer, rather than at a
 * duration the muxer chooses for itself.
 *
 * One answer for the command a run is given and for the serving of what it
 * made, because both follow from it: given times mean the `segment` muxer,
 * which writes each piece self-contained under a working name and says when it
 * has closed it; without them the `hls` muxer names its pieces itself and
 * writes one init file beside them.
 *
 * Every grid is handed over, the even one included. The `hls` muxer finishes
 * the piece it has open whenever it ends — on our SIGTERM, and when its input
 * stops — and gives that piece its served name, so a piece shorter than its
 * span became servable with nothing to say so. Field 2026-09-27, on the
 * `segment` muxer before its own guard existed: a run stopped while it wrote
 * #111 left 0.37 s of a 4.2 s piece, the browser appended it, counted the
 * fragment as loaded and went on to the next one, and the picture stood at
 * 463.3 s while the player fetched 515.7 s and beyond.
 *
 * What is left without times is an output with no grid at all, which has no
 * duration to cut.
 *
 * @param {{ segmentFormat?: { explicitTimesMuxerArgs?: () => string[] | null } | null,
 *   timeline?: { published?: number[], boundaries?: number[] } | null }} output
 * @returns {boolean}
 */
export function cutsAtGivenTimes(output) {
  if (!output?.segmentFormat?.explicitTimesMuxerArgs?.()) {
    return false;
  }
  const published = output.timeline?.published;
  const grid = Array.isArray(published) && published.length > 0 ? published : output.timeline?.boundaries;
  return Array.isArray(grid) && grid.length >= 2;
}
