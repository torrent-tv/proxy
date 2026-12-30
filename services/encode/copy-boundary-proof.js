/**
 * A copied piece's exceptional presentation positions belong to its admitted
 * decode slice, not to whichever samples the muxer happened to close.
 */
import { cappedFrame, digest, MICROS, recordChecksum, rescale, SampleExtrema } from "./segment-formats/copy-boundary-record.js";
import { SampleTimes, STEP } from "./segment-formats/SampleTimes.js";

/**
 * Compare with the actual declared clock, including only the edit-position
 * uncertainty read from that track. FFmpeg rescales the microsecond packet
 * timestamp and the separately rounded output offset to the output clock.
 *
 * The samples are walked once and none is kept; where the walk gives `null`, and after each {@link STEP} of the work that
 * follows it, the thread may be handed back (`utils/take-turns.js`).
 *
 * @param {Buffer} bytes - The closed piece.
 * @param {object} expected - `CopiedPictureEvidence`.
 * @param {{ id: number, timescale: bigint, samples: Iterable<object | null> & { length: number }, ranges: object } | null} actual
 */
export function* copyBoundaryProofSteps(bytes, expected, actual) {
  const failure = reason => ({ reason, count: expected.count });
  if (!expected.whole) return failure("copy-boundary-source-identity-unavailable");
  if (!actual || actual.samples.length !== expected.count) {
    return failure(`copy-boundary-sample-count: actual=${actual?.samples.length ?? 0}`);
  }
  const ranges = actual.ranges;
  const track = ranges?.tracks?.find(track => track.kind === "vide" && track.id === actual.id);
  if (!track?.ranges?.length || track.timescale !== actual.timescale || !(actual.timescale > 0n)) return failure("copy-boundary-track-clock");
  const scale = actual.timescale;
  const error = track.positionErrorTicks ?? 0n;
  // The admitted command uses a microsecond movie clock. Its empty edit can
  // have at most that clock's declared position error, in track ticks.
  if (error < 0n || error > (scale + MICROS - 1n) / MICROS) return failure("copy-boundary-edit-clock");
  const origin = rescale(expected.originMicros, scale);
  const from = rescale(expected.fromMicros, scale), to = rescale(expected.toMicros, scale);
  let before = 0n, after = 0n, continuityFrame = 0n;
  const extents = new SampleTimes(expected.count), extrema = new SampleExtrema(), identity = expected.comparison();
  // The bytes answer for every sample, so a sample that differs is named only once the digest is that of the input.
  let differs = null, i = -1;
  for (const sample of actual.samples) {
    if (sample === null) { yield; continue; }
    i += 1;
    identity.add(sample.bytes);
    if (differs) continue;
    const source = expected.at(i);
    if (sample.sync !== source.sync) { differs = "copy-boundary-sample-sync"; continue; }
    const start = origin + rescale(source.stamp, scale);
    if (sample.start < start - error || sample.start > start + error) { differs = "copy-boundary-sample-position"; continue; }
    // movenc states the final sample's duration from the input's rounded
    // BlockDuration. An interior decode-clock step is the difference of two
    // separately rounded timestamps. In the fixture the leading 400/11988s
    // picture has 33366 ticks, not the standalone 33367. For a real duration
    // the difference of two nearest-rounded endpoints can only be its floor
    // or ceiling; apply that law first on the Matroska clock, then on the
    // output clock. This is not a frame or a chosen timestamp tolerance.
    const duration = rescale(source.duration, scale);
    const shortest = BigInt(source.durationFloor) * scale / MICROS;
    const longest = (BigInt(source.durationCeil) * scale + MICROS - 1n) / MICROS;
    if (sample.duration <= 0n || longest <= 0n ||
      (sample.duration !== duration && (i === expected.count - 1 ||
        ((source.before || source.after) && (sample.duration < shortest || sample.duration > longest))))) {
      differs = `copy-boundary-sample-duration: #${i} actual=${sample.duration} expected=${duration}`;
      continue;
    }
    if (longest > continuityFrame) continuityFrame = longest;
    const frame = sample.duration < longest ? sample.duration : longest;
    extents.add(sample.start, Number(sample.duration), Number(frame));
    extrema.add(sample);
    const lead = from - sample.start, tail = sample.start + sample.duration - to;
    if (source.before && lead > before) before = lead;
    if (source.after && tail > after) after = tail;
  }
  if (!identity.same()) return failure("copy-boundary-sample-identity");
  if (differs) return failure(differs);
  const first = track.ranges[0].start, last = track.ranges.at(-1).end;
  if ((before > 0n && first !== from - before) || (after > 0n && last !== to + after) ||
      !extrema.match(actual, track)) return failure("copy-boundary-range-mismatch");

  // A reconstructed interior DTS step may exceed the input BlockDuration,
  // but must not cross a hole in the nominal presentation support or move its
  // extrema. Keep the actual output ranges and frame intact; only the interval
  // judge walks the guarded (not inflated) extents.
  const order = yield* extents.inPresentationOrder();
  const guardedRanges = [];
  let component = null, rawIndex = 0;
  const unsupported = component => failure(`copy-boundary-sample-duration: #${component.index} actual=${extents.durations[component.index]} exceeds guarded component`);
  for (let at = 0; at < order.length; at++) {
    if ((at + 1) % STEP === 0) yield;
    const index = order[at], start = extents.startOf(index);
    const extent = { start, end: start + BigInt(extents.frames[index]), actualEnd: start + BigInt(extents.durations[index]), index };
    if (!component || extent.start > component.end + continuityFrame) {
      if (component && component.actualEnd > component.end) return unsupported(component);
      component = { ...extent };
    } else {
      if (extent.end > component.end) component.end = extent.end;
      if (extent.actualEnd > component.actualEnd) {
        component.actualEnd = extent.actualEnd;
        component.index = extent.index;
      }
    }
    const previous = guardedRanges.at(-1);
    // The raw range containing this extent supplies the existing media-frame
    // policy; cap it independently of the output's reconstructed duration.
    while (track.ranges[rawIndex]?.end < extent.end) rawIndex += 1;
    const raw = track.ranges[rawIndex];
    if (!raw || raw.start > extent.start) return failure("copy-boundary-range-mismatch");
    const frame = cappedFrame(raw.frame, continuityFrame);
    if (previous && extent.start <= previous.end) {
      if (extent.end > previous.end) previous.end = extent.end;
      if (frame > previous.frame) previous.frame = frame;
    } else guardedRanges.push({ start: extent.start, end: extent.end, frame });
  }
  if (component.actualEnd > component.end) return unsupported(component);
  if (guardedRanges[0].start !== first || guardedRanges.at(-1).end !== last) return failure("copy-boundary-range-mismatch");

  // Compact evidence tied to exact closed bytes, piece, and production run.
  // Neither source payloads nor the guarded per-sample extents are persisted.
  const proof = { version: 1, address: expected.address, index: expected.index, run: expected.run,
    fromMicros: expected.fromMicros, toMicros: expected.toMicros, id: track.id,
    timescale: String(scale), first: String(first), last: String(last),
    before: String(before), after: String(after), continuityFrame: String(continuityFrame), digest: digest([bytes]) };
  proof.checksum = recordChecksum(proof);
  return { proof, guardedRanges, count: expected.count };
}
