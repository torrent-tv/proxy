/**
 * A copied piece's exceptional presentation positions belong to its admitted
 * decode slice, not to whichever samples the muxer happened to close.
 */
import { packetDuration, packetPayload, packetStamp } from "./MatroskaInput.js";
import { ffmpegSeconds } from "./run-command.js";

import { actualExtremaMatch, cappedFrame, digest, MICROS, micros, recordChecksum, rescale } from "./segment-formats/copy-boundary-record.js";

/** Take evidence before the input writer releases its source bytes. Ordinary
 * slices need no digest; the exceptional slice's ordered evidence is bounded
 * by that piece's admitted records and is discarded on closure or run exit. */
export function expectedCopyBoundary(admitted, { from, to, origin, index, address, run, hasNextCut }) {
  const video = admitted.tracks?.find(input => input.track.type === "video");
  if (!video?.packets?.length) return null;
  const fromMicros = micros(from), toMicros = micros(to);
  const excursionOf = packet => ({
    before: index > 0 && micros(packet.pts) < fromMicros,
    after: hasNextCut && micros(packet.pts + packet.duration) > toMicros
  });
  let exceptional = false;
  for (const packet of video.packets) {
    const { before, after } = excursionOf(packet);
    exceptional = before || after;
    if (exceptional) break;
  }
  if (!exceptional) return null;
  const expected = { address, index, run, fromMicros, toMicros,
    originMicros: micros(Number(ffmpegSeconds(origin))), count: video.packets.length };
  try {
    expected.samples = Array.from(video.packets, packet => ({
      ...excursionOf(packet),
      stamp: packetStamp(video, packet, origin),
      duration: packetDuration(packet),
      durationFloor: Math.floor(packet.duration * Number(MICROS)),
      durationCeil: Math.ceil(packet.duration * Number(MICROS)),
      sync: packet.keyframe === true,
      hash: digest(packetPayload(video, packet, admitted.readPacketSlices(video, packet)))
    }));
  } catch {
    // A slice known to require the exception does not become an ordinary slice
    // because its framing could not establish identity.
    expected.samples = null;
  }
  return expected;
}

/** Compare with the actual declared clock, including only the edit-position
 * uncertainty read from that track. FFmpeg rescales the microsecond packet
 * timestamp and the separately rounded output offset to the output clock. */
export function proveCopyBoundary(format, bytes, ranges, expected, admittedSamples = null) {
  const failure = reason => ({ reason, count: expected.count });
  if (!expected.samples) return failure("copy-boundary-source-identity-unavailable");
  let actual;
  try {
    actual = admittedSamples ?? format.readCopySamples(bytes, { expectedCount: expected.count });
  } catch (error) {
    return failure(error.sampleCount === undefined ? "copy-boundary-malformed-samples" :
      `copy-boundary-sample-count: actual=${error.sampleCount}`);
  }
  if (!actual || actual.samples.length !== expected.count) {
    return failure(`copy-boundary-sample-count: actual=${actual?.samples.length ?? 0}`);
  }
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
  const extents = [];
  for (const [i, source] of expected.samples.entries()) {
    const sample = actual.samples[i];
    if (digest([sample.bytes]) !== source.hash) return failure("copy-boundary-sample-identity");
    if (sample.sync !== source.sync) return failure("copy-boundary-sample-sync");
    const start = origin + rescale(source.stamp, scale);
    if (sample.start < start - error || sample.start > start + error) return failure("copy-boundary-sample-position");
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
      return failure(`copy-boundary-sample-duration: #${i} actual=${sample.duration} expected=${duration}`);
    }
    if (longest > continuityFrame) continuityFrame = longest;
    const frame = sample.duration < longest ? sample.duration : longest;
    extents.push({ start: sample.start, end: sample.start + frame, actualEnd: sample.start + sample.duration, index: i });
    const lead = from - sample.start, tail = sample.start + sample.duration - to;
    if (source.before && lead > before) before = lead;
    if (source.after && tail > after) after = tail;
  }
  const first = track.ranges[0].start, last = track.ranges.at(-1).end;
  if ((before > 0n && first !== from - before) || (after > 0n && last !== to + after) ||
      !actualExtremaMatch(actual, track)) return failure("copy-boundary-range-mismatch");

  // A reconstructed interior DTS step may exceed the input BlockDuration,
  // but must not cross a hole in the nominal presentation support or move its
  // extrema. Keep the actual output ranges and frame intact; only the interval
  // judge walks the guarded (not inflated) extents.
  extents.sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : 0);
  const guardedRanges = [];
  let component = null, rawIndex = 0;
  const unsupported = component => failure(`copy-boundary-sample-duration: #${component.index} actual=${actual.samples[component.index].duration} exceeds guarded component`);
  for (const extent of extents) {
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
