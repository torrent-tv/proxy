/**
 * @file The marks of a forecast input as the proxy 2.108.58 computed them (`services/viewer/stored-forecast.js`,
 * torrent-tv/meta#539, released 2026-12-20), frozen for torrent-tv/meta#247: `marksOf`, `isNoise` and the leaves of
 * `NOISE_RULES` are copied from that release and never change with the module. A check compares the module's
 * `forecastMarks` with `oracleMarks` leaf by leaf and times both on one input. The rules' classes and anchors are the
 * module's prose and are not copied: the copy needs only the leaves it tests.
 */

/** The leaves of `NOISE_RULES` of 2.108.58, in its order. */
const NOISE_LEAVES = [
  "now",
  "linkReadings",
  "sourceStorageBytes",
  "bufferLimitSeconds",
  "requestDemand.capture.revision",
  "requestDemand.capture.startedAt",
  "requestDemand.capture.completedAt",
  "requestDemand.receivedAtAgeMs",
  "requestDemand.seekAnsweredAgeMs",
  "requestDemand.controlAnswerBytes",
  "requestDemand.report.snapshotAt",
  "requestDemand.report.open[].attempt",
  "requestDemand.report.open[].releasedAgeMs",
  "requestDemand.report.open[].receivedBytes",
  "requestDemand.report.closed[].attempt",
  "requestDemand.report.closed[].link",
  "requestDemand.report.closed[].releasedAgeMs",
  "requestDemand.report.closed[].closedAgeMs",
  "requestDemand.report.cut.closed",
  "requestDemand.report.streams.*.releasedAgeMs",
  "sources[].downloadRateReadings",
  "sources[].tailRateReadings",
  "sources[].downloadRateSummaries",
  "sources[].capture",
  "sources[].downloadForecast.measuredAt",
  "sources[].downloadForecast.capture",
  "sources[].downloadForecast.ranges[].availableAt",
  "tracks[].appendService.snapshotAt",
  "tracks[].appendService.receivedAt",
  "tracks[].appendService.epochStartedAt",
  "tracks[].fragmentService.snapshotAt",
  "tracks[].fragmentService.receivedAt",
  "tracks[].fragmentService.epochStartedAt",
  "tracks[].appendService.*.samples[].ageMs",
  "tracks[].fragmentService.*.samples[].ageMs",
  "tracks[].fragmentService.*.samples[].bufferingAgeMs",
  "tracks[].fragmentService.*.samples[].eventAgesMs",
  "tracks[].browserAppends.*.*.samples[].ageMs",
  "tracks[].processedSeconds",
  "tracks[].processingRanges[].end",
  "tracks[].readings",
  "tracks[].capture",
  "tracks[].geometry",
  "tracks[].readySegmentIndices",
  "tracks[].segmentSizesBytes"
];

/** The rules as steps, once: a leaf is covered when a rule's steps are its first steps, `*` standing for any one name. */
const RULES = NOISE_LEAVES.map(leaf => ({ leaf, steps: leaf.split(".") }));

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

/** The pieces a track has made, as two ascending lists of `[index, bytes | null]`. */
function madeOf(track) {
  const byIndex = (left, right) => left[0] - right[0];
  const sizes = track.segmentSizesBytes instanceof Map ? [...track.segmentSizesBytes]
    : isPlain(track.segmentSizesBytes) ? Object.entries(track.segmentSizesBytes).map(([index, bytes]) => [Number(index), bytes]) : [];
  const ready = Array.isArray(track.readySegmentIndices) ? track.readySegmentIndices.map(index => [index, null]) : [];
  return { ready: ready.sort(byIndex), sizes: sizes.sort(byIndex) };
}

/** The marks of one value: a copy with the noise left out. */
function marksOf(value, notation) {
  if (typeof value === "function" || value === undefined) return undefined;
  if (notation === ARRIVAL) return Number.isFinite(value);
  if (isNoise(notation)) return undefined;
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Map) {
    return [...value].map(([key, inner]) => [key, marksOf(inner, `${notation}[]`)]);
  }
  if (Array.isArray(value)) {
    return value.map(inner => marksOf(inner, `${notation}[]`) ?? null);
  }
  const marks = {};
  for (const [key, inner] of Object.entries(value)) {
    const mark = marksOf(inner, nameOf(notation, key));
    if (mark !== undefined) marks[key] = mark;
  }
  if (notation === "tracks[]") marks.made = madeOf(value);
  return marks;
}

/** The marks of a forecast's input, as 2.108.58 computed them. */
export function oracleMarks(input) {
  return marksOf(input, "") ?? {};
}
