/**
 * @file The one union of inclusive byte ranges.
 *
 * `[0, 9]` and `[10, 19]` touch and are one run of twenty bytes; `[0, 9]` and
 * `[11, 19]` leave byte 10 out and stay two. Pure, with no imports, so the
 * layers that may import no other `utils/` file (`torrent/demand/`,
 * `media/container/`) can take this one (`biome.json`).
 */

/**
 * @param {Array<[number, number]>} ranges - Inclusive, in any order. Left unchanged.
 * @returns {Array<[number, number]>} New tuples, ascending, touching and overlapping ones merged.
 */
export function unionInclusive(ranges) {
  const sorted = [...ranges].sort((left, right) => left[0] - right[0]);
  const merged = [];
  for (const [start, end] of sorted) {
    const previous = merged.at(-1);
    if (previous && start <= previous[1] + 1) previous[1] = Math.max(previous[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/**
 * The same union for objects whose start and end sit under named keys.
 *
 * @template {string} S
 * @template {string} E
 * @param {Array<Record<S | E, number>>} items - Inclusive, in any order. Left unchanged.
 * @param {S} startKey
 * @param {E} endKey
 * @returns {Array<Record<S | E, number>>} New objects holding those two keys only.
 */
export function unionInclusiveBy(items, startKey, endKey) {
  const sorted = [...items].sort((left, right) => left[startKey] - right[startKey]);
  const merged = [];
  for (const item of sorted) {
    const previous = merged.at(-1);
    if (previous && item[startKey] <= previous[endKey] + 1) previous[endKey] = Math.max(previous[endKey], item[endKey]);
    else merged.push({ [startKey]: item[startKey], [endKey]: item[endKey] });
  }
  return merged;
}
