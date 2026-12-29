/**
 * @file Stand-ins for `BodyRoom` (torrent-tv/meta#588, OpenSpec change `body-by-free-memory`): what they are asked is
 * recorded, and how many bodies and lists of files they take is stated by the check. No memory is read.
 */

/** `MAX_DC_MESSAGE_BYTES`: a body no longer than one message of a data channel is always taken. */
export const MESSAGE_BYTES = 262_144;
/** The shortest body that is judged. */
export const JUDGED_BYTES = MESSAGE_BYTES + 1;

/**
 * @param {{ bodies?: number, lists?: number, arrivalMs?: number }} [limits] - How many judged bodies, and how many
 *   lists of files, are taken at one time.
 * @returns {{
 *   arrivalMs: number,
 *   take: (bodyBytes: number, what: string) => (() => void) | null,
 *   takeFiles: (files: number, sourceBytes: number) => (() => void) | null,
 *   bodies: { bytes: number, what: string }[], lists: { files: number, sourceBytes: number }[],
 *   held: () => number, givenBack: () => number
 * }} `held`: the promises kept now; `givenBack`: the calls that gave one back, repeated calls included.
 */
export function roomFor({ bodies = Infinity, lists = Infinity, arrivalMs = 60_000 } = {}) {
  const promises = { bodies: new Set(), lists: new Set() };
  const asked = { bodies: [], lists: [] };
  let givenBack = 0;
  const promise = (kind, limit) => {
    if (promises[kind].size >= limit) return null;
    const kept = {};
    promises[kind].add(kept);
    return () => {
      givenBack += 1;
      promises[kind].delete(kept);
    };
  };
  return {
    arrivalMs,
    take(bytes, what) {
      asked.bodies.push({ bytes, what });
      return bytes <= MESSAGE_BYTES ? () => {} : promise("bodies", bodies);
    },
    takeFiles(files, sourceBytes) {
      asked.lists.push({ files, sourceBytes });
      return promise("lists", lists);
    },
    bodies: asked.bodies,
    lists: asked.lists,
    held: () => promises.bodies.size + promises.lists.size,
    givenBack: () => givenBack
  };
}
