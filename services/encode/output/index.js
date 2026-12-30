export { OutputRetention, leastNeededSegments } from "./OutputRetention.js";
export { OutputSpec, VideoOutput, AudioOutput, CutGrid, isOutputName, pictureKeyOf } from "./OutputSpec.js";
export { PLAYLIST_FILE_NAME } from "./playlists.js";
export { cutsAtGivenTimes } from "./cut-grid.js";

// FFmpeg may close a segment this far before its requested cut. Both the
// command and coverage validation use this existing muxer configuration.
export const SEGMENT_CUT_TIME_DELTA_SECONDS = 0.05;

/**
 * The code an error carries when no output suits the viewer: nothing this proxy
 * could produce or already holds is admitted by their link. Its `details` say
 * why and with which figures. A definition shared by both sides of the
 * interface — the encoding that decides it and the routes that answer it.
 */
export const OUTPUT_UNAVAILABLE = "OUTPUT_UNAVAILABLE";

/**
 * The code an error carries when THIS MACHINE cannot take the output: no mode
 * of its encoder was shown at startup to hold the picture at any size this
 * viewer could be given, or the machine has no place for one more encoder
 * beside what already runs (roadmap item 97, step 14). Not the viewer's link —
 * another proxy may well serve it, and the page asks the pool before anything
 * plays. Its `details` say why, with the figures.
 */
export const OUTPUT_NO_CAPACITY = "OUTPUT_NO_CAPACITY";

/** The codes of the failures the proxy states itself: their messages are written for whoever asked. */
const OWN_REFUSAL_CODES = new Set([OUTPUT_UNAVAILABLE, OUTPUT_NO_CAPACITY, "TRANSCODE_DISABLED", "MEDIA_BYTES_UNAVAILABLE"]);

/**
 * What an answer says of something that could not be made (OpenSpec `http-errors`). The error's message follows the
 * sentence only when the error is the proxy's own refusal: one of the codes above, or a result that is not to be
 * repeated. The message of any other error is for the log alone.
 *
 * @param {string} sentence - What could not be made, without the full stop.
 * @param {unknown} error
 * @returns {string}
 */
export function failureDetail(sentence, error) {
  return error?.canRetry === false || OWN_REFUSAL_CODES.has(error?.code) ? `${sentence}: ${error.message}` : `${sentence}.`;
}
