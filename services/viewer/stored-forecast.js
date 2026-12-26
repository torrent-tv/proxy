/**
 * @file When the start forecast's last result is still true (torrent-tv/meta#539).
 *
 * The forecast states, for a viewer that waits, "not ready until about now plus D". That statement stands until
 * either the wait it names has passed or a fact it took as given has changed. This module says which result is kept
 * (`keepable`), which facts of the forecast's input it took as given (`forecastMarks`) and whether a kept result is
 * still true (`stillTrue`); `ViewerPlaybackState` holds the result and asks.
 *
 * A MARK is a fact the forecast reads and that changes by an event: a position, a buffer, which segments exist, which
 * pieces are available, which runs exist, the page's demand. NOISE is every other leaf, in one of four classes
 * (`NOISE_RULES`, the read rule): not read by the forecast, a clock age, a progress or rate it carries forward in
 * time, or a bound (the proxy's room, which the forecast reads only to compare with the stock of its own result; the
 * kept result stores that stock and compares the room again with it, `stillTrue`). A leaf in no class is a mark, so a
 * field the input gains later ends a kept result until it is read and listed here, and nothing is served untrue.
 *
 * A kept result never says ready: only `ready === false` is kept, and what is served is that result with the wait
 * that remains. The release comes from a forecast that is called again.
 *
 * Pure: values in, values out. Nothing here reads a clock or a viewer.
 */

import { isDeepStrictEqual } from "node:util";

import { stockFitsRoom } from "./playback-readiness.js";

/**
 * Whether a forecast result is kept: not ready, with a stated wait. A ready result is computed anew (the page stops
 * asking once it releases); one with no wait states no horizon of its own.
 *
 * @param {{ ready?: boolean, delaySeconds?: number | null } | null | undefined} predicted
 * @returns {boolean}
 */
export function keepable(predicted) {
  return predicted?.ready === false && Number.isFinite(predicted.delaySeconds) && predicted.delaySeconds > 0;
}

/**
 * THE READ RULE (design, "The forecast's inputs: the read rule"). A leaf of the forecast's input is a mark only if
 * `predictPlaybackReadiness` and the code it calls read it to compute `ready`, `delaySeconds` or `reason`, and its
 * value is a fact of the viewing: it changes by an event, not by the passing of time. Every other leaf is noise, in
 * one of four classes; a leaf that no rule names is a mark, so a field the input gains later ends a kept result until
 * someone reads the code and lists it here.
 *
 * - `not-read`: the code never reads the leaf, so it cannot change the answer. The anchor says "not read by predict"
 *   and where the leaf is validated or the nearest read is.
 * - `age`: the code reads `now - event`, an age that grows by itself. The event is identified by leaves that stay
 *   marks (a request's route and id, a stream's state and `sn`), and a new event is a new identity.
 * - `progress`: a quantity the forecast itself carries forward over its stated wait (a measured rate, the encoder's
 *   progress, the bytes received of a request in flight). The kept result's own horizon covers it.
 * - `bound`: a leaf the code reads once, to compare it with a quantity it computes itself, so it changes the answer only
 *   when the comparison flips. The kept result stores that quantity and `stillTrue` compares the leaf with it again
 *   (`stockFitsRoom`): the leaf ends the result only when it flips the comparison.
 *
 * `leaf` is the leaf's path from the input's root: `[]` for an array index, `*` for any one name; a rule covers its
 * leaf and everything below it, and a rule that names an array covers its entries. The pieces the encoder has made
 * (`tracks[].readySegmentIndices`, `tracks[].segmentSizesBytes`) are `progress` and compared append-only (`madeOf`).
 *
 * The table lists leaves of the input as it is built. The page's own `other` requests (its log posts) and the closed
 * requests that size no open request are not in the input (`forecastReportOf` of request-demand.js): what the forecast
 * does not read is not given to it, so it is no leaf to list.
 */
export const NOISE_RULES = [
  { leaf: "now", class: "progress", anchor: "the clock: the horizon of every rate; the stated wait covers it" },
  { leaf: "linkReadings", class: "progress", anchor: "the viewer's link samples: a measured rate, one new sample per request (playback-readiness.js:525)" },
  { leaf: "linkTransfers", class: "progress", anchor: "the viewer's media transfers, the price of the link: one more or a longer one with each report (playback-readiness.js:524)" },
  { leaf: "sourceStorageBytes", class: "bound", anchor: "the proxy's room, read once and compared with the stock of the result (playback-readiness.js:1204-1213, `stockFitsRoom` called at :1211, defined at :3593); the kept result stores the stock and `stillTrue` compares the room with it again" },
  { leaf: "bufferLimitSeconds", class: "not-read", anchor: "not read by predict: named only in the JSDoc (playback-readiness.js:260)" },
  { leaf: "requestDemand.capture.revision", class: "not-read", anchor: "not read by predict: only `capture.epoch` is compared (request-demand.js:434)" },
  { leaf: "requestDemand.capture.startedAt", class: "not-read", anchor: "not read by predict: only `capture.epoch` is compared (request-demand.js:434)" },
  { leaf: "requestDemand.capture.completedAt", class: "not-read", anchor: "not read by predict: only `capture.epoch` is compared (request-demand.js:434)" },
  { leaf: "requestDemand.receivedAtAgeMs", class: "age", anchor: "how long ago the page's report arrived: `releaseAt` adds it to every age (request-demand.js:464)" },
  { leaf: "requestDemand.seekAnsweredAgeMs", class: "age", anchor: "how long ago the proxy answered the `/seek` of the viewer's current generation, the release of a stream stopped for that seek (request-demand.js:542); the seek is identified by the generation and the stream's `stoppedFor`, which stay marks" },
  { leaf: "requestDemand.controlAnswerBytes", class: "progress", anchor: "the size of the proxy's latest progress answer: read only to size an open progress request, which the forecast carries over its stated wait (request-demand.js, `demandJobsOf`, the sizing of an open control request)" },
  { leaf: "requestDemand.report.snapshotAt", class: "not-read", anchor: "not read by predict: validated where the snapshot is made (request-demand.js:119)" },
  { leaf: "requestDemand.report.open[].attempt", class: "not-read", anchor: "not read by predict: validated with the request's id, which names the attempt (request-demand.js:83)" },
  { leaf: "requestDemand.report.open[].releasedAgeMs", class: "age", anchor: "an open request's age since the page released it, of the request its id and path name (request-demand.js:519)" },
  { leaf: "requestDemand.report.open[].receivedBytes", class: "progress", anchor: "the bytes of an open request received so far, which the transfer extrapolates (request-demand.js:518, :643)" },
  { leaf: "requestDemand.report.closed[].attempt", class: "not-read", anchor: "not read by predict: a closed request is read for its outcome, route, bytes and age order only (request-demand.js:225)" },
  { leaf: "requestDemand.report.closed[].link", class: "not-read", anchor: "not read by predict: a closed request is read for its outcome, route, bytes and age order only (request-demand.js:225)" },
  { leaf: "requestDemand.report.closed[].releasedAgeMs", class: "not-read", anchor: "not read by predict: a closed request is read for its outcome, route, bytes and age order only (request-demand.js:225)" },
  { leaf: "requestDemand.report.closed[].closedAgeMs", class: "age", anchor: "only the order of the closed requests by age is read, to pick the newest of a route (request-demand.js:227)" },
  { leaf: "requestDemand.report.cut.closed", class: "not-read", anchor: "not read by predict to compute the kept answer: it words `closedCut` of an unavailable answer, which is never kept (request-demand.js:640), and is echoed in the evidence `demand.report.cut`" },
  { leaf: "requestDemand.report.streams.*.releasedAgeMs", class: "age", anchor: "the age of the loader's fragment, identified by the stream's state and `sn` (request-demand.js:523)" },
  { leaf: "sources[].downloadRateReadings", class: "progress", anchor: "the swarm's measured rate: a new reading on every request (playback-readiness.js:503)" },
  { leaf: "sources[].tailRateReadings", class: "progress", anchor: "the swarm's measured rate of the tail: a new reading on every request (playback-readiness.js:503)" },
  { leaf: "sources[].downloadRateSummaries", class: "not-read", anchor: "not read by predict: the rate is read from the readings (playback-readiness.js:503); the summaries are built beside them (ViewerRequests.js:1405) and only logged (ViewerRequests.js:1742-1751)" },
  { leaf: "sources[].capture", class: "not-read", anchor: "not read by predict: `arrivalOfRanges` reads its validity (playback-readiness.js:3322) for the chosen subtitle's term, which every answer computes anew, a kept one included; predict reads only the page's demand capture (:544, :891); set at ViewerRequests.js:1429" },
  { leaf: "sources[].downloadForecast.measuredAt", class: "progress", anchor: "when the planned bytes were counted: the queue of planned bytes the forecast carries on in time (playback-readiness.js:510)" },
  { leaf: "sources[].downloadForecast.plannedBytes", class: "progress", anchor: "the planned bytes still missing at `measuredAt`: the queue of planned bytes the forecast carries on in time (playback-readiness.js:510)" },
  { leaf: "sources[].downloadForecast.capture", class: "not-read", anchor: "not read by predict: no read of a forecast's `capture` in playback-readiness.js; set at ViewerRequests.js:1380" },
  { leaf: "sources[].downloadForecast.ranges[].availableAt", class: "progress", anchor: "when a piece arrives is the swarm's estimate; whether it has a time is a mark (`ARRIVAL`) (playback-readiness.js:710)" },
  { leaf: "tracks[].appendService.snapshotAt", class: "not-read", anchor: "not read by predict: the page's snapshot time; playback-readiness.js:1028 reads only `service?.[kind]?.samples`; built at ViewerRequests.js:1458" },
  { leaf: "tracks[].appendService.receivedAt", class: "not-read", anchor: "not read by predict: when the report arrived; playback-readiness.js:1028 reads only `service?.[kind]?.samples`; built at ViewerRequests.js:1458" },
  { leaf: "tracks[].appendService.epochStartedAt", class: "not-read", anchor: "not read by predict: when the page's epoch began; playback-readiness.js:1028 reads only `service?.[kind]?.samples`; built at ViewerRequests.js:1458" },
  { leaf: "tracks[].fragmentService.snapshotAt", class: "not-read", anchor: "not read by predict: the page's snapshot time; playback-readiness.js:1028 reads only `service?.[kind]?.samples`; built at ViewerRequests.js:1463" },
  { leaf: "tracks[].fragmentService.receivedAt", class: "not-read", anchor: "not read by predict: when the report arrived; playback-readiness.js:1028 reads only `service?.[kind]?.samples`; built at ViewerRequests.js:1463" },
  { leaf: "tracks[].fragmentService.epochStartedAt", class: "not-read", anchor: "not read by predict: when the page's epoch began; playback-readiness.js:1028 reads only `service?.[kind]?.samples`; built at ViewerRequests.js:1463" },
  { leaf: "tracks[].appendService.*.samples[].ageMs", class: "age", anchor: "an append's age: its order against the fragment's events is read, and it grows with the clock (browser-processing.js:123, :124)" },
  { leaf: "tracks[].fragmentService.*.samples[].ageMs", class: "age", anchor: "how long ago the fragment sample was taken: evidence in the answer (playback-readiness.js:1039); it grows with the clock" },
  { leaf: "tracks[].fragmentService.*.samples[].bufferingAgeMs", class: "age", anchor: "the age of the end of the fragment's buffering: evidence in the answer (playback-readiness.js:1040); it grows with the clock" },
  { leaf: "tracks[].fragmentService.*.samples[].eventAgesMs", class: "age", anchor: "the ages of the fragment's load, parse and buffering events, read as spans against the appends' ages (browser-processing.js:73, :124); they grow with the clock" },
  { leaf: "tracks[].browserAppends.*.*.samples[].ageMs", class: "age", anchor: "an append's age: its order against the fragment's events is read, and it grows with the clock (browser-processing.js:123, :124)" },
  { leaf: "tracks[].processedSeconds", class: "progress", anchor: "the encoder's progress: it grows every second the encoder runs and the forecast extrapolates it" },
  { leaf: "tracks[].processingRanges[].end", class: "progress", anchor: "the end of a range the encoder has processed: the forecast's own trajectory" },
  { leaf: "tracks[].readings", class: "progress", anchor: "the encoder's measured speed readings: a new reading with the run's progress" },
  { leaf: "tracks[].capture", class: "not-read", anchor: "not read by predict: the clock of the encoder's progress, set at ViewerRequests.js:1496; no read of a track's `capture` in playback-readiness.js" },
  { leaf: "tracks[].geometry", class: "progress", anchor: "the forecast's own memo of the track's pieces, written by `predict` while it runs (playback-readiness.js:3092-3135)" },
  { leaf: "tracks[].readySegmentIndices", class: "progress", anchor: "the pieces the encoder has made, in its order; compared append-only (`madeOf`) (playback-readiness.js:426, :434)" },
  { leaf: "tracks[].segmentSizesBytes", class: "progress", anchor: "the sizes of the pieces made; compared append-only (`madeOf`) (playback-readiness.js:602)" }
];

/** The rules as steps, once: a leaf is covered when a rule's steps are its first steps, `*` standing for any one name. */
const RULES = NOISE_RULES.map(rule => ({ ...rule, steps: rule.leaf.split(".") }));

/** The notation of a node: the parent's, then `[]` for an array index or `.name`. */
const nameOf = (notation, key) => notation === "" ? key : `${notation}.${key}`;

/** Whether the rule covers the node (a rule that names an array covers its entries). */
function covers(rule, notation) {
  const got = notation.split(".");
  return rule.steps.length <= got.length && rule.steps.every((step, index) => step === "*" || step === got[index] ||
    (index === rule.steps.length - 1 && got[index] === `${step}[]`));
}

const isNoise = notation => RULES.some(rule => covers(rule, notation));

/** The arrival time of a source piece: that the piece has one is a mark, when it comes is the forecast's own estimate. */
const ARRIVAL = "sources[].downloadForecast.ranges[].availableAt";

/** Plain objects, as opposed to maps, arrays and class instances. */
const isPlain = value => value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;

/**
 * The pieces a track has made, as two ascending lists of `[index, bytes | null]`: the indexes the forecast reads as
 * made, and the sizes the store knows. The sizes are a map or an object of piece index to bytes.
 *
 * @param {{ readySegmentIndices?: number[], segmentSizesBytes?: Map<number, number> | Record<string, number> }} track
 * @returns {{ ready: Array<[number, null]>, sizes: Array<[number, number]> }}
 */
function madeOf(track) {
  const byIndex = (left, right) => left[0] - right[0];
  const sizes = track.segmentSizesBytes instanceof Map ? [...track.segmentSizesBytes]
    : isPlain(track.segmentSizesBytes) ? Object.entries(track.segmentSizesBytes).map(([index, bytes]) => [Number(index), bytes]) : [];
  const ready = Array.isArray(track.readySegmentIndices) ? track.readySegmentIndices.map(index => [index, null]) : [];
  return { ready: ready.sort(byIndex), sizes: sizes.sort(byIndex) };
}

/**
 * The marks of one value: a copy with the noise left out, comparable by value and not tied to the live objects the
 * input was built from (a map of segment sizes is the store's own, and changes later). A function is not a fact and
 * is left out; a map is its entries.
 *
 * @param {unknown} value
 * @param {string} notation - Where the value is, as `NOISE_RULES` write it.
 * @param {Map<string, boolean>} noise - Whether each notation seen in this call is noise: the notation of an array
 *   entry is the same for every entry, so each is tested once per call. It lives only for the call (object keys vary).
 * @returns {unknown} Undefined for what is left out.
 */
function marksOf(value, notation, noise) {
  if (typeof value === "function" || value === undefined) return undefined;
  if (notation === ARRIVAL) return Number.isFinite(value);
  let known = noise.get(notation);
  if (known === undefined) {
    known = isNoise(notation);
    noise.set(notation, known);
  }
  if (known) return undefined;
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Map) {
    return [...value].map(([key, inner]) => [key, marksOf(inner, `${notation}[]`, noise)]);
  }
  if (Array.isArray(value)) {
    return value.map(inner => marksOf(inner, `${notation}[]`, noise) ?? null);
  }
  const marks = {};
  for (const [key, inner] of Object.entries(value)) {
    const mark = marksOf(inner, nameOf(notation, key), noise);
    if (mark !== undefined) marks[key] = mark;
  }
  // The made pieces are noise to the plain comparison (their rules) and a mark of their own: append-only.
  if (notation === "tracks[]") marks.made = madeOf(value);
  return marks;
}

/**
 * The facts of a forecast's input that its result is true of, by the input's own names.
 *
 * @param {object} input - What `predictPlaybackReadiness` is called with.
 * @returns {Record<string, unknown>}
 */
export function forecastMarks(input) {
  return marksOf(input, "", new Map()) ?? {};
}

/**
 * Whether the pieces made since are the kept ones and more: every kept piece is there with its size, and a piece
 * that was not there is above the highest kept one (the encoder makes them in its order). A piece lost, resized or
 * added below the highest is a change.
 *
 * @param {Array<[number, number | null]>} kept
 * @param {Array<[number, number | null]>} now
 * @returns {boolean}
 */
function onlyGrown(kept, now) {
  const later = new Map(now);
  if (!kept.every(([index, bytes]) => later.has(index) && later.get(index) === bytes)) return false;
  const highest = kept.reduce((top, [index]) => Math.max(top, index), -Infinity);
  const had = new Set(kept.map(([index]) => index));
  return now.every(([index]) => had.has(index) || index > highest);
}

/**
 * The path of the first leaf of `now` that differs from the kept one, written as the noise table writes a leaf (`[]`
 * for an array entry). A list that gained or lost an entry is named by the list.
 *
 * @param {unknown} kept
 * @param {unknown} now
 * @param {string} notation - Where the values are.
 * @returns {string | null} Null when they are equal.
 */
function firstDifference(kept, now, notation) {
  if (isDeepStrictEqual(kept, now)) return null;
  if (Array.isArray(kept) && Array.isArray(now)) {
    if (kept.length !== now.length) return `${notation}[]`;
    for (let index = 0; index < now.length; index += 1) {
      const found = firstDifference(kept[index], now[index], `${notation}[]`);
      if (found !== null) return found;
    }
  } else if (isPlain(kept) && isPlain(now)) {
    for (const key of new Set([...Object.keys(now), ...Object.keys(kept)])) {
      const named = nameOf(notation, key);
      if (!Object.hasOwn(kept, key) || !Object.hasOwn(now, key)) return named;
      const found = firstDifference(kept[key], now[key], named);
      if (found !== null) return found;
    }
  }
  return notation;
}

/** The first differing leaf of the tracks' marks, the made pieces compared by `onlyGrown`; null when they are equal. */
function firstTrackDifference(kept, now) {
  if (!Array.isArray(kept) || !Array.isArray(now)) return "tracks";
  if (kept.length !== now.length) return "tracks[]";
  for (let index = 0; index < now.length; index += 1) {
    const { made: keptMade, ...keptRest } = kept[index] ?? {};
    const { made: nowMade, ...nowRest } = now[index] ?? {};
    const found = firstDifference(keptRest, nowRest, "tracks[]");
    if (found !== null) return found;
    if (Boolean(keptMade) !== Boolean(nowMade)) return "tracks[].made";
    if (keptMade && !onlyGrown(keptMade.ready, nowMade.ready)) return "tracks[].made.ready";
    if (keptMade && !onlyGrown(keptMade.sizes, nowMade.sizes)) return "tracks[].made.sizes";
  }
  return null;
}

/**
 * The first mark of `now` that differs from the kept one, in the order the input names them.
 *
 * @param {Record<string, unknown>} kept
 * @param {Record<string, unknown>} now
 * @returns {string | null} The path of the first differing leaf; null when every mark is equal.
 */
function changedMark(kept, now) {
  for (const name of new Set([...Object.keys(now), ...Object.keys(kept)])) {
    if (!Object.hasOwn(kept, name) || !Object.hasOwn(now, name)) return name;
    const found = name === "tracks" ? firstTrackDifference(kept[name], now[name]) : firstDifference(kept[name], now[name], name);
    if (found !== null) return found;
  }
  return null;
}

/**
 * Whether a kept result is still true: its marks are the request's, the room still holds the stock it stored, and the
 * wait it stated has not passed, measured from the time the run that made it began (the forecast measures its delay
 * from its own `now`). The marks come first, then the room, then the wait. A room that no longer holds the stock is
 * named `sourceStorageBytes`, the room's own name and no figure; a mark that differs with it is named by the mark.
 *
 * @param {{ beganAt: number, marks: Record<string, unknown>, predicted: { delaySeconds: number }, stockBytes?: number | null }} kept
 * @param {Record<string, unknown>} marks - The marks of the request's own input.
 * @param {number} nowMs - `performance.now()`, the clock `beganAt` was read from.
 * @param {unknown} [room] - The request's `input.sourceStorageBytes`; a result with no stock has no room condition.
 * @returns {{ ok: true, remainingSeconds: number, ageMs: number } | { ok: false, cause: "marks" | "wait", mark?: string }}
 */
export function stillTrue(kept, marks, nowMs, room) {
  const mark = changedMark(kept.marks, marks);
  if (mark !== null) return { ok: false, cause: "marks", mark };
  if (!stockFitsRoom(kept.stockBytes ?? null, room)) return { ok: false, cause: "marks", mark: "sourceStorageBytes" };
  const ageMs = nowMs - kept.beganAt;
  if (!(nowMs < kept.beganAt + kept.predicted.delaySeconds * 1000)) return { ok: false, cause: "wait" };
  return { ok: true, remainingSeconds: kept.predicted.delaySeconds - ageMs / 1000, ageMs };
}

/**
 * The answer a kept result gives: the result with the wait that remains, and the age of the run that made it. The
 * snapshot marks and the input captures of that run are not here: they are the run's, not this request's.
 *
 * @param {{ predicted: object }} kept
 * @param {number} remainingSeconds
 * @param {number} ageMs
 * @returns {object}
 */
export function servedFrom(kept, remainingSeconds, ageMs) {
  return { ...kept.predicted, delaySeconds: remainingSeconds, stored: { ageMs } };
}
