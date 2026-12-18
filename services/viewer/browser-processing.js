/**
 * The browser's own work on the media fragments of every output track,
 * measured from the page's samples (torrent-tv/meta#260), and the stream's
 * rate as that work over the fragments' bytes.
 *
 * One fragment's work is the time during which the page was parsing or
 * appending it after its load ended: its parse span and the execute spans of
 * its media appends in either SourceBuffer. Every span is clipped to start no
 * earlier than the end of the load: a parse that hls.js streams while the
 * fragment loads overlaps the transfer, which the schedule already charges on
 * the link. A gap between spans — an append's wait in its buffer's queue, or
 * behind the picture — is not work and is not counted. An append that ended
 * after the fragment was buffered belongs to a later load of the same fragment
 * (hls.js records every append of a load before it marks the load buffered)
 * and is left out. A fragment is used only when every one of these facts is in
 * its samples; a partial value is never made.
 *
 * The stream's work is the length of the union of the spans of every used
 * fragment of every track: a moment when the page worked on two things at once
 * — a parse and an append, two SourceBuffers, the picture and the sound —
 * counts once, and a moment when it worked on one counts once. Whether the
 * page can work on the picture and the sound in parallel depends on the page
 * and on the machine, which is unknown, so it is not assumed either way: both
 * tracks' spans are in one report on one clock, and their joint busy time is
 * what is measured. Every track must have a used fragment; otherwise the
 * stream is unmeasured, because the rate would then stand for a byte mix the
 * page was not seen working on.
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
 * @param {Array<object | null>} trackFragments - `fragmentService[track]` of each output track.
 * @param {object | null} appends - the whole `appendService` (`{ video, audio }`).
 * @returns {{ secondsPerByte: number, fragments: number, bytes: number, seconds: number }
 *   | { reason: "browser-processing-unmeasured" }}
 */
export function browserProcessingOf(trackFragments, appends) {
  if (!Array.isArray(trackFragments) || trackFragments.length === 0 || !appends || typeof appends !== "object") {
    return { reason: BROWSER_PROCESSING_UNMEASURED };
  }
  const appendsOf = appendsByFragment(appends);
  const spans = [];
  let bytes = 0;
  let used = 0;
  for (const fragments of trackFragments) {
    const track = trackWork(fragments?.media?.samples, appendsOf);
    if (track.used === 0) return { reason: BROWSER_PROCESSING_UNMEASURED };
    for (const span of track.spans) spans.push(span);
    bytes += track.bytes;
    used += track.used;
  }
  const seconds = unionLength(spans) / 1000;
  return { secondsPerByte: seconds / bytes, fragments: used, bytes, seconds };
}

/**
 * The spans, bytes and number of the used fragments of one track's samples.
 */
function trackWork(samples, appendsOf) {
  const work = { spans: [], bytes: 0, used: 0 };
  if (!Array.isArray(samples)) return work;
  // A fragment loaded again has two samples under one identity, and its
  // appends join by identity only: which append belongs to which load is not
  // shown, so neither load is measured.
  const loads = new Map();
  for (const sample of samples) {
    if (isIdentity(sample?.fragmentId)) loads.set(sample.fragmentId, (loads.get(sample.fragmentId) ?? 0) + 1);
  }
  for (const sample of samples) {
    if (!Number.isSafeInteger(sample?.bytes) || sample.bytes <= 0 || !isIdentity(sample.fragmentId) ||
      loads.get(sample.fragmentId) !== 1) continue;
    const ages = sample.eventAgesMs;
    // Buffered: every append of the fragment is done.
    if (![ages?.loadEnd, ages?.parseStart, ages?.parseEnd, ages?.bufferingEnd].every(isMilliseconds)) continue;
    const spans = appendSpans(appendsOf.get(sample.fragmentId), ages);
    if (spans === null) continue;
    spans.push([ages.parseEnd, Math.min(ages.parseStart, ages.loadEnd)]);
    for (const span of spans) work.spans.push(span);
    work.bytes += sample.bytes;
    work.used += 1;
  }
  return work;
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
