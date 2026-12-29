/** The compact, durable copied-video boundary record on the actual fMP4 clock. */
import { createHash } from "node:crypto";

export const MICROS = 1_000_000n;
export const micros = seconds => Math.round(seconds * Number(MICROS));
export function rescale(value, timescale) {
  const magnitude = BigInt(Math.abs(value));
  const result = (2n * magnitude * timescale + MICROS) / (2n * MICROS);
  return value < 0 ? -result : result;
}
export const digest = slices => {
  const hash = createHash("sha256");
  for (const slice of slices) hash.update(slice);
  return hash.digest("hex");
};

const RECORD_FIELDS = ["version", "address", "index", "run", "fromMicros", "toMicros", "id",
  "timescale", "first", "last", "before", "after", "continuityFrame", "digest"];
export const recordChecksum = proof => digest([JSON.stringify(RECORD_FIELDS.map(field => proof[field]))]);
const unsigned = value => typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value);
const positive = value => unsigned(value) && value !== "0";
const signed = value => unsigned(value) || (typeof value === "string" && /^-[1-9][0-9]*$/.test(value));
const sha256 = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const safeIndex = value => Number.isSafeInteger(value) && value >= 0;

/** Validate the full record, independent of which boundary is being judged.
 * The checksum detects stale or corrupt records; it does not authenticate disk
 * content against a party deliberately recomputing it. */
function validRecord(proof, track) {
  if (!proof || typeof proof !== "object" || Object.keys(proof).length !== RECORD_FIELDS.length + 1 ||
    !RECORD_FIELDS.every(field => Object.hasOwn(proof, field)) || !Object.hasOwn(proof, "checksum") || proof.version !== 1 || typeof proof.address !== "string" || !proof.address ||
    typeof proof.run !== "string" || !/^[0-9a-z]+$/.test(proof.run) ||
    !safeIndex(proof.index) || !safeIndex(proof.fromMicros) || !safeIndex(proof.toMicros) || proof.toMicros <= proof.fromMicros ||
    !Number.isSafeInteger(proof.id) || proof.id <= 0 || !positive(proof.timescale) ||
    !signed(proof.first) || !signed(proof.last) || !unsigned(proof.before) || !unsigned(proof.after) ||
    !positive(proof.continuityFrame) || !sha256(proof.digest) || !sha256(proof.checksum) ||
    proof.checksum !== recordChecksum(proof) ||
    !track?.ranges?.length || track.kind !== "vide" || proof.id !== track.id ||
    proof.timescale !== String(track.timescale) || proof.first !== String(track.ranges[0].start) ||
    proof.last !== String(track.ranges.at(-1).end) || BigInt(proof.last) <= BigInt(proof.first)) return false;
  const before = BigInt(proof.before), after = BigInt(proof.after);
  const from = rescale(proof.fromMicros, track.timescale), to = rescale(proof.toMicros, track.timescale);
  return (before === 0n || before === from - BigInt(proof.first)) &&
    (after === 0n || after === BigInt(proof.last) - to);
}

export function actualExtremaMatch(actual, track) {
  let first = actual.samples[0]?.start, last = first, frame = 0n;
  for (const sample of actual.samples) {
    if (sample.start < first) first = sample.start;
    const end = sample.start + sample.duration;
    if (end > last) last = end;
    if (sample.duration > frame) frame = sample.duration;
  }
  return actual.id === track.id && actual.timescale === track.timescale &&
    first === track.ranges[0].start && last === track.ranges.at(-1).end &&
    (track.firstSampleStart === undefined || actual.samples[0]?.start === track.firstSampleStart) &&
    (track.productionFrame === undefined || track.productionFrame === frame);
}

/** Format port for storage, validating the record against the actual closed
 * bytes and actual track ranges. Publication additionally supplies the run
 * tag obtained from the working name. */
export function validateCopyBoundaryProof(format, proof, bytes, { address, index, run, withRanges = false }) {
  if (!proof || proof.address !== address || proof.index !== index ||
    (run !== undefined && proof.run !== run) || !sha256(proof.digest) ||
    proof.digest !== digest([bytes])) return false;
  try {
    const actual = format.readCopySamples(bytes, { withRanges: true });
    const track = actual?.ranges?.tracks?.find(track => track.kind === "vide");
    if (!actual || !validRecord(proof, track) || !actualExtremaMatch(actual, track)) return false;
    return withRanges ? { ...actual.ranges, copyBoundaryProof: proof } : true;
  } catch {
    return false;
  }
}

export function cappedFrame(frame, trusted) {
  return trusted && trusted < frame ? trusted : frame;
}

/** Validate both grid cuts before trusting either side's excursion or cadence. */
export function boundaryProof(coverage, track, { address, index, from, to } = {}) {
  const proof = coverage?.copyBoundaryProof;
  if (!validRecord(proof, track) || coverage.copyBoundaryProofInvalid ||
    (address !== undefined && proof.address !== address) || (index !== undefined && proof.index !== index) ||
    (from !== undefined && proof.fromMicros !== micros(from)) ||
    (to !== undefined && proof.toMicros !== micros(to))) return null;
  return proof;
}
