/**
 * @file What a progress answer says of the start forecast when no forecast is made for it (torrent-tv/meta#539).
 *
 * Two requests get no forecast: one that finds the forecast of its viewer's output already being computed, and one of
 * a viewer who is not waiting (playing, or paused). Each is answered `ready: false` with a reason the page reads as
 * "wait" (`readinessVerdict` releases only on `ready: true`), so neither can authorise playback. The answer carries no
 * snapshot mark and no `inputCaptures`: it is the snapshot of no run, and the page leaves its age unknown.
 *
 * `subtitles` stays, so the page's subtitle gate is current. These answers read no source statistics, so a pending
 * subtitle with packets left to read states `unknown: "subtitle-arrival-not-read"` instead of a finish.
 *
 * A third finding is not an answer about the wait: the start stock the film needs is larger than the room the proxy
 * has for it, so the proxy refuses, with the existing `no-capacity` outcome the route sends (`noCapacityRefusal`). The
 * refusal says only that the film downloads slower than it plays: no figure, and no word, of the proxy's room leaves it.
 */

/**
 * @param {string} reason
 * @param {object | null} subtitles - What `subtitleTerm` states.
 * @returns {object}
 */
function stub(reason, subtitles) {
  return { version: 1, ready: false, delaySeconds: null, bufferedSeconds: null, reserveSeconds: null,
    neededSeconds: null, reason, preparedSegments: null, bufferedAtStartSeconds: null, subtitles };
}

/**
 * The answer while the viewer's forecast is being computed for the same output and action.
 *
 * @param {object | null} subtitles - What `subtitleTerm` states.
 * @returns {object}
 */
export function forecastRunning(subtitles) {
  return stub("forecast-running", subtitles);
}

/**
 * The answer of a viewer outside the waiting phase.
 *
 * @param {object | null} subtitles - What `subtitleTerm` states.
 * @returns {object}
 */
export function viewerNotWaiting(subtitles) {
  return stub("viewer-not-waiting", subtitles);
}

/**
 * What `getSessionProgress` returns when the forecast finds the start stock larger than the room: the route answers it
 * with `replyNoCapacity(reply, { reason, figures: null })`.
 *
 * @returns {{ noCapacity: { reason: string } }}
 */
export function noCapacityRefusal() {
  return { noCapacity: { reason: "the film downloads slower than it plays" } };
}
