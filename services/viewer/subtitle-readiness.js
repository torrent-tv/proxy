/**
 * @file The subtitle a viewer has chosen, as a term of their playback readiness.
 *
 * A file that says which subtitle to show — `FlagDefault` — is saying the film
 * is to be watched with it, the opening included. Starting the picture before
 * that track's cues have been read where the viewer stands showed the opening
 * without them (torrent-tv/meta#8). So the chosen track is one more input the
 * forecast waits for, beside the picture and the separately published sound.
 *
 * **What bounds the wait.** The read it waits for is two segments of that
 * track from the viewer's position, or up to one segment past the end of the
 * viewer's piece when that is later (`SourcePreparation`, the
 * `subtitle-embedded` work), demanded at the picture's own urgency. It ends with
 * the cues or with the proxy's refusal to read the track, and `subtitleReadyFor`
 * counts both.
 * No time limit is added: there is no measured figure to set one from, and the
 * bytes it needs are the ones beside the picture's own at the same position.
 *
 * **When it ends is stated only when it is known.** The finish is the latest
 * forecast arrival of the bytes of the cue packets not yet decoded, less those a
 * decoded packet shares with them, plus those packets at the rate the last read
 * of the same track was measured at. When one of these facts is missing the term names it in `unknown`, and no figure takes
 * its place (torrent-tv/meta#261).
 *
 * The answer always carries `subtitles`, `null` included, so the page can tell
 * a proxy that weighed the chosen track from one that never heard of it.
 */

import { arrivalOfRanges } from "./playback-readiness.js";
import { scheduleStartupWork } from "./startup-work.js";

/** The steps of the read before its cues: until they end, which packets the cues need is not known. */
const STEPS_BEFORE_CUES = Object.freeze(["tracks", "media-info", "packets"]);

/**
 * When a pending read finishes, or the first fact that is missing to say so.
 *
 * @returns {{ finishSeconds: number } | { unknown: string }}
 */
function finishOf({ read, work, source, now }) {
  if (!read || read.step === "not-started") return { unknown: "subtitle-read-not-started" };
  if (STEPS_BEFORE_CUES.includes(read.step)) return { unknown: `subtitle-${read.step}-pending` };
  if (!work) return { unknown: "subtitle-packets-pending" };
  if (work.record.remainingWork.amount === 0) return { finishSeconds: 0 };
  if (source === null) return { unknown: "subtitle-arrival-not-read" };
  const arrival = arrivalOfRanges(work.ranges, source, now);
  if (arrival.unknown) return { unknown: `subtitle-${arrival.unknown}` };
  const service = scheduleStartupWork([work.record], { expectedAtomIds: [] });
  if (service.finishSeconds === null) return { unknown: "subtitle-cue-service-unmeasured" };
  return { finishSeconds: arrival.seconds + service.finishSeconds };
}

/**
 * The term the answer states for the chosen subtitle.
 *
 * @param {{ fileIndex: number, trackIndex: number | null } | null} selection -
 *   The subtitle this viewer chose, for the file being opened; null for none.
 * @param {object} facts
 * @param {boolean} facts.ready - Whether that subtitle has been read where they stand, or refused.
 * @param {object | null} facts.read - The read it waits for (`SourcePreparation.subtitleReadOf`).
 * @param {{ record: object, ranges: object[] } | null} facts.work - What that read still has to do
 *   (`SubtitleOrchestrator.cueWorkOf`); null while its packets are not known.
 * @param {object | null | undefined} facts.source - The file's statistics; undefined when it has none, null for an
 *   answer that carries no forecast and so read none.
 * @param {number} facts.now - The wall clock, in milliseconds, the finish counts from.
 * @returns {{ fileIndex: number, trackIndex: number | null, ready: true } | { fileIndex: number,
 *   trackIndex: number | null, ready: false, finishSeconds: number | null, unknown: string | null } | null}
 */
export function subtitleTerm(selection, { ready, read, work, source, now }) {
  if (!selection) return null;
  const { fileIndex, trackIndex } = selection;
  if (ready) return { fileIndex, trackIndex, ready: true };
  const { finishSeconds = null, unknown = null } = finishOf({ read, work, source, now });
  return { fileIndex, trackIndex, ready: false, finishSeconds, unknown };
}

/**
 * The start waits for the later of the media and the chosen subtitle.
 *
 * Beside a media delay, a subtitle of unknown finish changes neither the delay nor the reason: the page asks again
 * when the media's delay has passed, and reads from `subtitles.unknown` that the start is not known. The stated start,
 * `predictedStartAt`, is then null.
 *
 * @param {object} forecast - What `predictPlaybackReadiness` answered.
 * @param {object | null} term - What {@link subtitleTerm} states.
 * @param {number} now - The wall clock, in milliseconds, the term's finish counts from.
 * @returns {object} The forecast, holding for the subtitle where it must.
 */
export function withSubtitleReadiness(forecast, term, now) {
  const answer = { ...forecast, subtitles: term };
  if (!term || term.ready) return answer;
  const { finishSeconds } = term;
  const cuesAreLater = finishSeconds !== null && Number.isFinite(forecast?.delaySeconds) && finishSeconds > forecast.delaySeconds;
  if (finishSeconds === null) answer.predictedStartAt = null;
  if (forecast?.ready !== true && !cuesAreLater) return answer;
  return { ...answer, ready: false, delaySeconds: finishSeconds, reason: "subtitles-pending",
    predictedStartAt: finishSeconds === null ? null : now + finishSeconds * 1000 };
}
