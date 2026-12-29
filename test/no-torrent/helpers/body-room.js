/**
 * @file Stand-ins for `BodyRoom` (torrent-tv/meta#588, OpenSpec changes `body-by-free-memory` and
 * `body-promised-when-whole`): what they are asked is recorded, and how many bodies and torrents' values they take
 * is stated by the check. No memory is read.
 */

/** `MAX_DC_MESSAGE_BYTES`: a body no longer than one message of a data channel is always taken. */
export const MESSAGE_BYTES = 262_144;
/** The shortest body that is judged. */
export const JUDGED_BYTES = MESSAGE_BYTES + 1;

/**
 * @param {{ bodies?: number, values?: number, arrivalMs?: number, arrives?: (bytes: number) => boolean }} [limits] -
 *   How many judged bodies, and how many torrents' values, are taken at one time; `arrives` is told of the bytes of a
 *   body that is on its way and says whether there is still room.
 * @returns {{
 *   arrivalMs: number,
 *   take: (bodyBytes: number, what: string) => (() => void) | null,
 *   expect: (bodyBytes: number, what: string) =>
 *     { add: (bytes: number) => boolean, whole: () => (() => void) | null } | null,
 *   takeValues: (stated: object, sourceBytes: number) => (() => void) | null,
 *   stated: { bytes: number, what: string }[], bodies: { bytes: number, what: string }[],
 *   values: { stated: object, sourceBytes: number }[],
 *   held: () => number, givenBack: () => number
 * }} `stated`: the bodies asked about before they are here; `bodies`: those a promise was asked for; `held`: the
 *   promises kept now; `givenBack`: the calls that gave one back, repeated calls included.
 */
export function roomFor({ bodies = Infinity, values = Infinity, arrivalMs = 60_000, arrives = () => true } = {}) {
  const promises = { bodies: new Set(), values: new Set() };
  const asked = { stated: [], bodies: [], values: [] };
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
  const take = (bytes, what) => {
    asked.bodies.push({ bytes, what });
    return bytes <= MESSAGE_BYTES ? () => {} : promise("bodies", bodies);
  };
  return {
    arrivalMs,
    take,
    expect(bytes, what) {
      asked.stated.push({ bytes, what });
      if (bytes > MESSAGE_BYTES && promises.bodies.size >= bodies) return null;
      return { add: arrives, whole: () => take(bytes, what) };
    },
    takeValues(stated, sourceBytes) {
      asked.values.push({ stated, sourceBytes });
      return promise("values", values);
    },
    stated: asked.stated,
    bodies: asked.bodies,
    values: asked.values,
    held: () => promises.bodies.size + promises.values.size,
    givenBack: () => givenBack
  };
}
