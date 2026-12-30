/**
 * @file A viewer's statement about itself, taken in.
 *
 * The VIEWER layer's own entry point, and the whole of what happens when a page
 * says where it is: the output the reporter has on screen is resolved, and the
 * statement reaches the person it is about. Nothing expires here — a link
 * reading is the last thing known about that link, and whether it is still
 * somebody's is presence's answer (`Viewer.linkReading`).
 *
 * It lived in the session manager, which is a description of an OUTPUT, and the
 * two questions were tangled there: whether this is a measurement of a LINK,
 * and whether this is a statement by a VIEWER. Required to be both, a page that
 * had measured nothing could say nothing — see `Viewer.report`.
 *
 * Given the outputs and the viewer registry as plain values, so nothing here
 * knows how an output is found, what a variant is, or that there is an encoder.
 */

import { activeOutputFor } from "./active-output.js";

/**
 * Take one report from one viewer.
 *
 * @param {object} params
 * @param {{ get: (id: string) => object | undefined }} params.outputs - Every live output, by id.
 * @param {{ join: (session: object, consumerId: string) => import("./Viewer.js").Viewer | null,
 *   addresses: (output: object, consumerId: string, isAnswered: boolean) => void }} params.viewers
 * @param {string} params.sessionId - The session the page addresses, which is
 *   always the picture's: the browser is not told which rung it is on.
 * @param {string} params.consumerId - Whose report it is.
 * @param {object} params.report - What they said about themselves.
 * @param {number} [params.now]
 * @param {number | null} [params.receivedAt] - When it arrived; null when that says nothing of its age.
 * @param {Function} [params.observe] - Observe the actual current report and demand result.
 * @returns {boolean} False when the session or its viewer has gone.
 */
export function recordViewerReport({ outputs, viewers, sessionId, consumerId, report, now = Date.now(), receivedAt = now, observe }) {
  const named = outputs.get(sessionId);
  if (!named) {
    return false;
  }
  // The stream on screen is the reporter's own: with two viewers on two rungs,
  // one report says nothing about the other's encoder.
  const session = activeOutputFor({ base: named, consumerId, outputs, viewers });
  const viewer = viewers.join(session, consumerId);
  if (!viewer) return false;
  // A viewer who was let go of and returns has their session again by this.
  viewers.addresses(named, consumerId, true);
  const matchesSource = output => Boolean(viewer.source && output.file?.sourceKey === viewer.source.sourceKey);
  const matchesFile = output => output.file?.fileIndex === viewer.source.selectedFileIndex;
  const reason = !observe ? undefined : ![named, session].every(matchesSource) ? "wrong-source" :
    ![named, session].every(matchesFile) ? "wrong-file" : undefined;
  viewer.report(report, now, receivedAt, ...(observe && !reason ? [observe] : []));
  if (reason) observe({ reason });
  return true;
}
