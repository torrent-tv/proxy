/**
 * @file The samples of a closed fMP4 piece, read from its bytes each time they are walked and kept nowhere. How many
 * there are, and how many fragments state them, is what the source file states (torrent-tv/meta#588).
 *
 * Every walk is a generator. Where it gives `null` instead of a run or a sample nothing was read: the thread may be handed back
 * there (`utils/take-turns.js`).
 */
import { boxesOf, rangesOfTracks, trackEditSteps } from "./mp4-boxes.js";
import { orderOf, SampleTimes, STEP } from "./SampleTimes.js";

/** `sample_is_non_sync_sample` in the sample flags of ISO/IEC 14496-12. */
const SAMPLE_IS_NON_SYNC = 0x10000;
const none = () => false;

/**
 * A closed piece whose declarations were all checked, as `readDeclared` answers it.
 *
 * @typedef {object} DeclaredPiece
 * @property {Buffer} raw
 * @property {Buffer} init - Everything before the first fragment.
 * @property {Map<number, { timescale: bigint, offset: bigint, positionErrorTicks?: bigint }>} edits
 * @property {Map<number, { kind: string, count: number }>} tracks
 * @property {(id: number) => Generator<object | null>} samplesOf - The samples of one track in decode order.
 * @property {() => Generator<object | null>} runs
 */

/**
 * Check every declaration of a piece and count its samples, without making any.
 *
 * @param {Buffer} raw
 * @param {{ proofBearing?: boolean, expectedCount?: number }} [options]
 * @returns {Generator<undefined, DeclaredPiece>}
 */
export function* readDeclared(raw, { proofBearing = false, expectedCount } = {}) {
  let read = 0;
  const edits = yield* trackEditSteps(raw, true, proofBearing);
  const tracks = new Map(), defaults = new Map(), descriptions = new Map();
  let payloadCount = 0;
  for (const [type] of boxesOf(raw, 0, raw.length, none, true)) {
    if (++read % STEP === 0) yield;
    if (type === "mdat") payloadCount += 1;
  }
  read = 0;
  const payloads = { from: new Float64Array(payloadCount), to: new Float64Array(payloadCount), bytes: 0 };
  let payload = 0;
  for (const [type, start, end] of boxesOf(raw, 0, raw.length, none, true)) {
    if (++read % STEP === 0) yield;
    if (type !== "mdat") continue;
    payloads.from[payload] = start;
    payloads.to[payload] = end;
    payloads.bytes += end - start;
    payload += 1;
  }
  read = 0;
  let id = null, firstMoof = null;
  for (const [type, start, end, header, parents] of boxesOf(raw, 0, raw.length, undefined, true)) {
    if (++read % STEP === 0) yield;
    if (type === "moof") firstMoof ??= header;
    if (((type === "tfhd" || type === "tfdt" || type === "trun") && parents.join("/") !== "moof/traf") ||
      ((type === "traf" || type === "mfhd") && parents.join("/") !== "moof") ||
      (type === "moof" && parents.length)) throw new Error("Invalid fragment declaration context.");
    if (type === "trak") id = null;
    if (type === "tkhd") id = raw.readUInt32BE(start + (raw[start] === 1 ? 20 : 12));
    if (type === "hdlr" && parents.at(-1) === "mdia") {
      if (parents.join("/") !== "moov/trak/mdia" || id === null || tracks.has(id) || end - start < 24 || raw.readUInt32BE(start) !== 0)
        throw new Error("Invalid track handler declaration.");
      tracks.set(id, { kind: raw.toString("latin1", start + 8, start + 12), count: 0 });
    }
    if (proofBearing && type === "stsd") {
      if (parents.join("/") !== "moov/trak/mdia/minf/stbl" || !edits.has(id) || descriptions.has(id) ||
        end - start < 8 || raw.readUInt32BE(start) !== 0) throw new Error("Invalid sample description declaration.");
      const count = raw.readUInt32BE(start + 4);
      let entries = 0;
      for (const [, body, entryEnd] of boxesOf(raw, start + 8, end, none, true, ["stsd"])) {
        if (++read % STEP === 0) yield;
        if (entryEnd - body < 8) throw new Error("Invalid sample entry.");
        entries++;
      }
      if (!count || count !== entries) throw new Error("Invalid sample description count.");
      descriptions.set(id, count);
    }
    if (type === "trex") {
      if (parents.join("/") !== "moov/mvex" || end - start !== 24 || raw.readUInt32BE(start) !== 0)
        throw new Error("Invalid fragment sample defaults.");
      const trackId = raw.readUInt32BE(start + 4);
      if (!edits.has(trackId) || defaults.has(trackId) || !raw.readUInt32BE(start + 8))
        throw new Error("Invalid default track declaration.");
      defaults.set(trackId, { description: raw.readUInt32BE(start + 8), duration: raw.readUInt32BE(start + 12), size: raw.readUInt32BE(start + 16), flags: raw.readUInt32BE(start + 20) });
    }
  }
  if (tracks.size !== edits.size) throw new Error("Missing track handler.");
  if (proofBearing && [...tracks.keys()].some(id => !descriptions.has(id) || !defaults.has(id) ||
    defaults.get(id).description > descriptions.get(id))) throw new Error("Fragment sample bytes are incomplete: invalid default sample description.");
  const declared = { raw, proofBearing, tracks, defaults, descriptions, payloads };
  let runCount = 0;
  for (const run of runsOf(declared)) {
    if (run === null) { yield; continue; }
    runCount += 1;
    tracks.get(run.trackId).count += run.count;
  }
  if (firstMoof === null) throw new Error("A closed segment has no fragments.");
  if (proofBearing) {
    yield* refuseOverlaps(declared, runCount);
    const videos = [...tracks.values()].filter(track => track.kind === "vide");
    if (expectedCount !== undefined && (videos.length !== 1 || videos[0].count !== expectedCount))
      throw Object.assign(new Error("Unexpected picture sample count."), { sampleCount: videos[0]?.count ?? 0 });
  }
  if (tracks.size === 0 || [...tracks.values()].some(track => track.count === 0)) throw new Error("A closed segment lacks declared track samples.");
  return { raw, init: raw.subarray(0, firstMoof), edits, tracks, runs: () => runsOf(declared), samplesOf: id => samplesOf(declared, id) };
}

/** No byte of the payload belongs to two runs. */
function* refuseOverlaps(declared, count) {
  const from = new Float64Array(count), to = new Float64Array(count);
  let at = 0;
  for (const run of runsOf(declared)) {
    if (run === null) { yield; continue; }
    from[at] = run.data;
    to[at] = run.end;
    at += 1;
  }
  const order = yield* orderOf(from, count);
  let end = -1;
  for (at = 0; at < count; at++) {
    if ((at + 1) % STEP === 0) yield;
    if (from[order[at]] < end) throw new Error("Overlapping fragment payload ranges.");
    end = to[order[at]];
  }
}

/**
 * The runs of samples in the order of the file, each checked before it is given: where its fields and its payload lie, and
 * its first decode time.
 */
function* runsOf({ raw, proofBearing, tracks, defaults, descriptions, payloads }) {
  const decodeEnds = new Map();
  let read = 0, fragment = 0, aggregateBytes = 0, aggregateCount = 0;
  const summed = { duration: 0, size: 0 };
  for (const [topType, topStart, topEnd, moof] of boxesOf(raw, 0, raw.length, none, true)) {
    if (++read % STEP === 0) yield null;
    if (topType !== "moof") continue;
    let hasHeader = false;
    const fragmentTracks = new Set();
    let previousDataEnd = moof;
    for (const [partType, trafStart, trafEnd] of boxesOf(raw, topStart, topEnd, none, true)) {
      if (++read % STEP === 0) yield null;
      if (partType === "mfhd") {
        if (hasHeader || trafEnd - trafStart !== 8 || raw.readUInt32BE(trafStart) !== 0) throw new Error("Invalid fragment header.");
        hasHeader = true;
      }
      if (partType !== "traf") continue;
      const fragmentNumber = ++fragment;
      let trackId, clock = null, base = previousDataEnd, data = null, values, runs = 0;
      for (const [type, at, boxEnd] of boxesOf(raw, trafStart, trafEnd, none, true)) {
        if (++read % STEP === 0) yield null;
        if (type === "tfhd") {
          if (trackId !== undefined || at + 8 > boxEnd || raw[at] !== 0) throw new Error("Invalid fragment track declaration.");
          const flags = raw.readUIntBE(at + 1, 3);
          if ((flags & ~0x03003b) !== 0 || (flags & 0x10000) || ((flags & 1) && (flags & 0x20000)))
            throw new Error("Invalid fragment track flags.");
          trackId = raw.readUInt32BE(at + 4);
          if (!tracks.has(trackId) || fragmentTracks.has(trackId)) throw new Error("Invalid fragment track identity.");
          fragmentTracks.add(trackId);
          if (flags & 0x20000) base = moof;
          values = { ...defaults.get(trackId) };
          let cursor = at + 8;
          if (flags & 1) {
            if (cursor + 8 > boxEnd) throw new Error("Fragment data base is truncated.");
            base = Number(raw.readBigUInt64BE(cursor)); cursor += 8;
            if (!Number.isSafeInteger(base)) throw new Error("Invalid fragment data base.");
          }
          if (flags & 2) {
            if (cursor + 4 > boxEnd || !raw.readUInt32BE(cursor)) throw new Error("Invalid sample description index.");
            values.description = raw.readUInt32BE(cursor); cursor += 4;
          }
          if (proofBearing && !(values.description > 0 && values.description <= descriptions.get(trackId)))
            throw new Error("Invalid selected sample description.");
          for (const [flag, field] of [[8, "duration"], [16, "size"], [32, "flags"]]) {
            if (flags & flag) {
              if (cursor + 4 > boxEnd) throw new Error("Fragment default is truncated.");
              values[field] = raw.readUInt32BE(cursor); cursor += 4;
            }
          }
          if (cursor !== boxEnd) throw new Error("Fragment sample bytes are incomplete: invalid fragment track size.");
        } else if (type === "tfdt") {
          if (clock !== null || !values || at + 4 > boxEnd || ![0, 1].includes(raw[at]) ||
            raw.readUIntBE(at + 1, 3) !== 0 || at + (raw[at] === 1 ? 12 : 8) !== boxEnd)
            throw new Error("Invalid fragment clock declaration.");
          clock = raw[at] === 1 ? raw.readBigUInt64BE(at + 4) : BigInt(raw.readUInt32BE(at + 4));
          if (proofBearing && clock < (decodeEnds.get(trackId) ?? 0n)) throw new Error("Overlapping fragment decode clock.");
        } else if (type === "trun") {
          if (clock === null || !tracks.has(trackId) || !values) throw new Error("Fragment refers to an undeclared track or decode clock.");
          if (at + 8 > boxEnd || ![0, 1].includes(raw[at])) throw new Error("Invalid fragment sample declaration.");
          const flags = raw.readUIntBE(at + 1, 3), count = raw.readUInt32BE(at + 4);
          if ((flags & ~0xf05) !== 0 || ((flags & 4) && (flags & 0x400)) || !count || count > raw.length)
            throw new Error("Invalid fragment sample flags or count.");
          runs += 1;
          let cursor = at + 8, firstFlags = null;
          if (flags & 1) {
            if (cursor + 4 > boxEnd) throw new Error("Fragment data offset is truncated.");
            data = base + raw.readInt32BE(cursor); cursor += 4;
          }
          if (flags & 4) {
            if (cursor + 4 > boxEnd) throw new Error("Fragment flags are truncated.");
            firstFlags = raw.readUInt32BE(cursor); cursor += 4;
          }
          data ??= base;
          const fields = {};
          let width = 0;
          for (const [flag, field] of [[0x100, "duration"], [0x200, "size"], [0x400, "flags"], [0x800, "composition"]]) {
            if (flags & flag) { fields[field] = width; width += 4; }
          }
          if (cursor + count * width !== boxEnd) throw new Error("Invalid fragment sample count.");
          const run = { cursor, count, width, fields, firstFlags, version: raw[at], values, trackId, fragment: fragmentNumber, data, clock };
          if (!Number.isSafeInteger(data) || (proofBearing && count > payloads.bytes - aggregateCount))
            throw new Error("Fragment sample bytes are incomplete.");
          const duration = yield* totalOf(raw, run, "duration", summed);
          const bytes = yield* totalOf(raw, run, "size", summed);
          if ((proofBearing && bytes > payloads.bytes - aggregateBytes) || !insidePayload(payloads, data, data + bytes))
            throw new Error("Fragment sample bytes are incomplete.");
          if (fields.flags === undefined && !Number.isInteger(values.flags) && (firstFlags === null || count > 1))
            throw new Error("Invalid fragment sample flags.");
          run.end = data + bytes;
          aggregateBytes += bytes;
          aggregateCount += count;
          clock += BigInt(duration);
          data += bytes;
          yield run;
        }
      }
      if (!values || clock === null || !runs) throw new Error("Missing fragment track declaration.");
      if (proofBearing) decodeEnds.set(trackId, clock);
      previousDataEnd = data;
    }
    if (!hasHeader || fragmentTracks.size === 0) throw new Error("Missing fragment declaration.");
  }
}

/** Payload intervals are in the order of the file. Find the one that holds a run without looking at every one. */
function insidePayload({ from, to }, start, end) {
  let lo = 0, hi = from.length;
  while (lo < hi) {
    const middle = Math.floor((lo + hi) / 2);
    if (from[middle] <= start) lo = middle + 1;
    else hi = middle;
  }
  return lo > 0 && end <= to[lo - 1];
}

/** One field of one sample of a run: its own, or what the run states for all. */
function fieldOf(raw, { cursor, width, fields, values, version, firstFlags }, index, field) {
  const offset = fields[field];
  if (offset === undefined) {
    if (field === "composition") return 0;
    if (field === "flags" && index === 0 && firstFlags !== null) return firstFlags;
    return values[field];
  }
  const at = cursor + index * width + offset;
  return field === "composition" && version === 1 ? raw.readInt32BE(at) : raw.readUInt32BE(at);
}

/** The sum of a field over a run. One stated for the whole run costs one multiplication, however many samples it claims. */
function* totalOf(raw, run, field, summed) {
  if (run.fields[field] === undefined) {
    const value = run.values[field];
    if (!(value > 0)) throw new Error("Fragment sample bytes are incomplete.");
    // Two 32-bit numbers: a decode clock keeps their product exactly, and a size past the payload is refused either way.
    return field === "duration" ? BigInt(value) * BigInt(run.count) : value * run.count;
  }
  let total = 0;
  for (let index = 0; index < run.count; index++) {
    if (++summed[field] % STEP === 0) yield null;
    const value = fieldOf(raw, run, index, field);
    if (!value) throw new Error("Fragment sample bytes are incomplete.");
    total += value;
  }
  return total;
}

/** The samples of a run, one after another; `null` after each {@link STEP} of the walk, counted in `walked`. */
function* samplesIn(raw, run, walked) {
  let { data, clock } = run;
  for (let index = 0; index < run.count; index++) {
    if (++walked.samples % STEP === 0) yield null;
    const duration = fieldOf(raw, run, index, "duration"), size = fieldOf(raw, run, index, "size");
    yield { description: run.values.description, dts: clock, fragment: run.fragment, composition: BigInt(fieldOf(raw, run, index, "composition")),
      duration: BigInt(duration), flags: fieldOf(raw, run, index, "flags"), size, bytes: raw.subarray(data, data + size) };
    data += size;
    clock += BigInt(duration);
  }
}

function* samplesOf(declared, id) {
  const walked = { samples: 0 };
  for (const run of runsOf(declared)) {
    if (run === null) yield null;
    else if (run.trackId === id) yield* samplesIn(declared.raw, run, walked);
  }
}

/** The pictures of a closed piece in decode order, on the clock its header declares. */
class PictureSamples {
  #declared;
  #id;
  #offset;

  constructor(declared, id) {
    this.#declared = declared;
    this.#id = id;
    this.#offset = declared.edits.get(id).offset;
    this.length = declared.tracks.get(id).count;
  }

  /** Each picture as `{ start, duration, sync, bytes }`, and `null` where nothing was read. */
  *[Symbol.iterator]() {
    for (const sample of this.#declared.samplesOf(this.#id)) {
      yield sample && { start: sample.dts + sample.composition + this.#offset, duration: sample.duration,
        sync: (sample.flags & SAMPLE_IS_NON_SYNC) === 0, bytes: sample.bytes };
    }
  }
}

/**
 * The pictures of a closed piece, with their payload and their time, and what every track of it holds; null where it has
 * not one picture track.
 *
 * @param {Buffer} raw
 * @param {{ expectedCount?: number, withRanges?: boolean }} [options]
 * @returns {Generator<undefined, { id: number, timescale: bigint, samples: PictureSamples, ranges?: object } | null>}
 */
export function* pictureSampleSteps(raw, { expectedCount, withRanges = false } = {}) {
  const declared = yield* readDeclared(raw, { proofBearing: true, expectedCount });
  const video = [...declared.tracks].filter(([, track]) => track.kind === "vide");
  if (video.length !== 1) return null;
  const [id] = video[0], edit = declared.edits.get(id);
  if (!edit) return null;
  const picture = { id, timescale: edit.timescale, samples: new PictureSamples(declared, id) };
  if (withRanges) picture.ranges = yield* declaredRanges(declared);
  return picture;
}

function* declaredRanges({ raw, tracks, edits, runs }) {
  const times = new Map([...tracks].map(([id, track]) => [id, new SampleTimes(track.count)]));
  const walked = { samples: 0 };
  for (const run of runs()) {
    if (run === null) { yield; continue; }
    const { offset } = edits.get(run.trackId), held = times.get(run.trackId);
    for (const sample of samplesIn(raw, run, walked)) {
      if (sample === null) { yield; continue; }
      held.addPicture(sample.dts + sample.composition + offset, Number(sample.duration), (sample.flags & SAMPLE_IS_NON_SYNC) === 0, run.fragment);
    }
  }
  return yield* rangesOfTracks(times, edits, new Map([...tracks].map(([id, track]) => [id, track.kind])));
}
