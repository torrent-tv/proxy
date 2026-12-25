/**
 * The browser's own work on media fragments, measured from the page's samples
 * (torrent-tv/meta#260), and the page's rate as that work over the fragments'
 * bytes.
 *
 * The work on a set of fragments is the time during which the page was parsing
 * or appending them after their loads ended: the length of the union of every
 * fragment's parse span and the execute spans of its media appends in either
 * SourceBuffer. A union, not a sum: hls.js can execute an append before the
 * parse ends, separate SourceBuffers append in parallel, and the page serves
 * the picture's and the soundtrack's fragments on one clock, so a moment of
 * more than one counts once, and a moment when they did not overlap counts as
 * it happened. Every span is clipped to start no earlier than the end of the
 * load: a parse that hls.js streams while the fragment loads overlaps the
 * transfer, which the schedule already charges on the link. A gap between
 * spans, an append's wait in its buffer's queue or behind the picture, is not
 * work and is not counted. An append that ended after the fragment was
 * buffered belongs to a later load of the same fragment (hls.js records every
 * append of a load before it marks the load buffered) and is left out. A
 * fragment is used only when every one of these facts is in its samples; a
 * partial value is never made.
 *
 * The page keeps a sample for a window only, so a fragment whose parse began
 * before that window may have lost an append of its own with it, and is not
 * used.
 *
 * The page chooses how many samples it reports, so the append samples are
 * indexed by `fragmentId` once per call and each fragment reads only its own:
 * the cost is linear in the samples plus one sort of the spans, never
 * fragments × appends.
 *
 * Ages are milliseconds before the page's snapshot, so a later event has a
 * smaller age. An append's `ageMs` is the age of the end of its execution, so
 * it executed over the ages `[ageMs, ageMs + executeMs]`.
 */

export const BROWSER_PROCESSING_UNMEASURED = "browser-processing-unmeasured";

const BUFFERS = ["video", "audio"];

/**
 * How long the page keeps a sample: `SAMPLE_WINDOW_MS` of the server's
 * `public/domain/append-service.js` and `fragment-service.js` (30 s).
 */
const PAGE_SAMPLE_WINDOW_MS = 30_000;

/**
 * @param {object | null} fragments - `{ media: { samples } }`: one output track's `fragmentService[track]`, or, for
 *   the page's joint measurement, the media samples of every output track in one list.
 * @param {object | null} appends - the whole `appendService` (`{ video, audio }`).
 * @returns {{ secondsPerByte: number, fragments: number, bytes: number, seconds: number }
 *   | { reason: "browser-processing-unmeasured" }}
 */
export function browserProcessingOf(fragments, appends) {
  const measured = usedFragmentsOf(fragments, appends);
  if (measured.length === 0) return { reason: BROWSER_PROCESSING_UNMEASURED };
  const spans = [];
  let bytes = 0;
  for (const { sample, own } of measured) {
    // Pushed one by one: the page chooses how many appends one identity has.
    for (const span of own) spans.push(span);
    bytes += sample.bytes;
  }
  const seconds = unionLength(spans) / 1000;
  return { secondsPerByte: seconds / bytes, fragments: measured.length, bytes, seconds };
}

/**
 * The fragments the measurement uses, each with the spans of the page's work on it, in the samples' order.
 *
 * @param {object | null} fragments - As in {@link browserProcessingOf}.
 * @param {object | null} appends
 * @returns {Array<{ sample: object, own: Array<[number, number]> }>}
 */
export function usedFragmentsOf(fragments, appends) {
  const samples = fragments?.media?.samples;
  if (!Array.isArray(samples) || !appends || typeof appends !== "object") return [];
  // A fragment loaded again has two samples under one identity, and its
  // appends join by identity only: which append belongs to which load is not
  // shown, so neither load is measured.
  const loads = new Map();
  for (const sample of samples) {
    if (isIdentity(sample?.fragmentId)) loads.set(sample.fragmentId, (loads.get(sample.fragmentId) ?? 0) + 1);
  }
  const appendsOf = appendsByFragment(appends);
  const used = [];
  for (const sample of samples) {
    if (!Number.isSafeInteger(sample?.bytes) || sample.bytes <= 0 || !isIdentity(sample.fragmentId) ||
      loads.get(sample.fragmentId) !== 1) continue;
    const ages = sample.eventAgesMs;
    // Buffered: every append of the fragment is done.
    if (![ages?.loadEnd, ages?.parseStart, ages?.parseEnd, ages?.bufferingEnd].every(isMilliseconds)) continue;
    // An append of this load executes after its parse started, so when the
    // parse began before the page's window an append may have left the report.
    if (ages.parseStart > PAGE_SAMPLE_WINDOW_MS) continue;
    const own = appendSpans(appendsOf.get(sample.fragmentId), ages);
    if (own === null) continue;
    own.push([ages.parseEnd, Math.min(ages.parseStart, ages.loadEnd)]);
    used.push({ sample, own });
  }
  return used;
}

/**
 * The media append samples of both buffers by `fragmentId`, reading each
 * sample's `fragmentId` once.
 */
function appendsByFragment(appends) {
  const index = new Map();
  for (const buffer of BUFFERS) {
    const samples = appends[buffer]?.media?.samples;
    if (!Array.isArray(samples)) continue;
    for (const sample of samples) {
      const fragmentId = sample?.fragmentId;
      if (!isIdentity(fragmentId)) continue;
      const own = index.get(fragmentId);
      if (own === undefined) index.set(fragmentId, [sample]);
      else own.push(sample);
    }
  }
  return index;
}

/**
 * The execute spans `[later, earlier]` (ages) of the appends of this load of a
 * fragment, each clipped to the load end, or null when it has none or one of
 * them has no usable span. `own` is the fragment's append samples in either
 * buffer; one that ended after `ages.bufferingEnd` (a smaller age) is a later
 * load's and is left out, whatever its other fields.
 */
function appendSpans(own, ages) {
  if (own === undefined) return null;
  const spans = [];
  for (const sample of own) {
    if (!isMilliseconds(sample.ageMs)) return null;
    if (sample.ageMs < ages.bufferingEnd) continue;
    if (!isMilliseconds(sample.executeMs)) return null;
    spans.push([sample.ageMs, Math.min(sample.ageMs + sample.executeMs, ages.loadEnd)]);
  }
  return spans.length > 0 ? spans : null;
}

/** The length of the union of age spans `[later, earlier]`; a span with later ≥ earlier is empty. */
function unionLength(spans) {
  const sorted = spans.filter(([later, earlier]) => later < earlier).sort((a, b) => a[0] - b[0]);
  let length = 0;
  let end = -Infinity;
  for (const [later, earlier] of sorted) {
    length += Math.max(0, earlier - Math.max(later, end));
    end = Math.max(end, earlier);
  }
  return length;
}

function isIdentity(value) {
  return typeof value === "string" && value.length > 0;
}

/** A finite, non-negative number of milliseconds. */
function isMilliseconds(value) {
  return Number.isFinite(value) && value >= 0;
}
