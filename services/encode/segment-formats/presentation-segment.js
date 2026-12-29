import { presentationRangesOf, readTrackEdits, walkBoxes } from "./mp4-boxes.js";

/**
 * A closed piece as it is served.
 *
 * THE PICTURE STAYS CUT WHERE THE MUXER CUT IT: from its keyframe to the next,
 * in decode order. In an open GOP the pictures decoded right after a keyframe
 * can be shown before it — its leading pictures — and they reference the
 * group before; they belong to the piece of their keyframe and are shown a
 * little before its cut. Moving them into the previous piece with a copy of
 * the keyframe (torrent-tv/meta#154) left a hole on every such cut: appending
 * the next piece replaces that copy, and Media Source coded frame processing
 * then removes every frame decoded after it up to the next random access point
 * — the leading pictures. Measured in Chrome Canary 2026-10-11 on the pieces
 * of a 1036p HEVC film: a hole of 0.292 s at 74.283 s; with the muxer's cut the
 * buffer is continuous (torrent-tv/meta#178).
 *
 * A SOUNDTRACK carried in the same piece is cut by presentation time at the
 * published grid, taking from the following piece what belongs before the cut.
 *
 * THE FIRST PIECE OF A RUN that started at its keyframe has leading pictures
 * the run could not make: their references lie before the start, and FFmpeg,
 * having no earlier packets, gives them presentation times at its own decode
 * clock (74.2000 s for pictures shown at 73.991-74.241 s). They are removed,
 * and where `leading` — the same keyframe's leading pictures from the run that
 * made the piece before, which FFmpeg closes past that run's last cut — is
 * given, those are put in their place on that run's decode clock.
 *
 * @param {Buffer} current - The closed piece, with its own init.
 * @param {Buffer | null} following - The piece the muxer closed after it.
 * @param {{ from: number, to: number }} interval - The piece's published stretch.
 * @param {{ firstOfRun?: boolean, leading?: Buffer | null, proofBearing?: boolean, followingProofBearing?: boolean }} [options]
 * @returns {Buffer}
 */
export function presentationSegment(current, following, { from, to }, { firstOfRun = false, leading = null, proofBearing = false, followingProofBearing = proofBearing } = {}) {
  const own = packetsOf(current, { proofBearing });
  const next = following ? packetsOf(following, { proofBearing: followingProofBearing }) : null;
  const before = leading ? packetsOf(leading, { proofBearing }) : null;
  // A piece given the leading pictures of the run before is written on that
  // run's clock, under its init: that run decoded the group before the
  // keyframe, so its decode times lie earlier than this run's, and a decode
  // time cannot lie before the clock's origin. Every track moves by the
  // difference of the two inits' positions.
  const spliced = firstOfRun && before ? splicedPicture(own, before) : null;
  const clock = spliced ? before : own;
  const tracks = [];
  for (const [id, track] of own.tracks) {
    const edit = own.edits.get(id);
    if (!edit) throw new Error("A segment track has no declared clock.");
    const move = spliced ? edit.offset - clock.edits.get(id).offset : 0n;
    if (track.kind === "vide") {
      const samples = spliced?.id === id ? spliced.samples : firstOfRun ? withoutLeading(track.samples, edit) : track.samples;
      tracks.push({ id, samples: spliced?.id === id ? samples : samples.map(sample => ({ ...sample, dts: sample.dts + move })),
        timedByDecode: firstOfRun });
      continue;
    }
    const samples = [...track.samples].map(sample => ({ ...sample, dts: sample.dts + move }));
    if (next?.tracks.has(id)) {
      const nextEdit = next.edits.get(id);
      if (!nextEdit || nextEdit.timescale !== edit.timescale) throw new Error("Adjacent segment clocks differ.");
      for (const sample of next.tracks.get(id).samples) {
        samples.push({ ...sample, dts: sample.dts + nextEdit.offset - edit.offset + move });
      }
    }
    const start = BigInt(Math.round(from * Number(edit.timescale)));
    const end = BigInt(Math.round(to * Number(edit.timescale)));
    const offset = clock.edits.get(id).offset;
    const selected = samples.filter(sample => {
      const pts = sample.dts + sample.composition + offset;
      return pts < end && pts + sample.duration > start;
    });
    if (!selected.length) throw new Error("A presentation segment lacks required media.");
    selected.sort((left, right) => left.dts < right.dts ? -1 : left.dts > right.dts ? 1 : 0);
    tracks.push({ id, samples: selected });
  }
  return writePiece(clock.init, tracks, proofBearing);
}

/**
 * The leading pictures of a piece's keyframe, as a piece of their own (the
 * keyframe and the pictures decoded right after it that are shown before it),
 * or null when the keyframe has none. Kept from a run's flushed file past its
 * last cut for the run that starts at that keyframe.
 *
 * @param {Buffer} piece - A closed file, with its own init.
 * @returns {Buffer | null}
 */
export function leadingPictures(piece, { proofBearing = false } = {}) {
  const own = packetsOf(piece, { proofBearing });
  const tracks = [];
  for (const [id, track] of own.tracks) {
    if (track.kind !== "vide") continue;
    const edit = own.edits.get(id);
    const count = leadingCount(track.samples, edit);
    if (count > 0) tracks.push({ id, samples: track.samples.slice(0, count + 1) });
  }
  return tracks.length ? writePiece(own.init, tracks, proofBearing) : null;
}

/** How many pictures decoded right after the first one are shown before it. */
function leadingCount(samples, edit) {
  const first = samples[0];
  if (!first || (first.flags & SAMPLE_IS_NON_SYNC) !== 0) return 0;
  const shown = first.dts + first.composition + edit.offset;
  let count = 0;
  while (count + 1 < samples.length) {
    const sample = samples[count + 1];
    if (sample.dts + sample.composition + edit.offset >= shown) break;
    count += 1;
  }
  return count;
}

/** A run's first picture samples without the leading pictures it could not make. */
function withoutLeading(samples, edit) {
  return [samples[0], ...samples.slice(1 + leadingCount(samples, edit))];
}

/**
 * The picture of a run's first piece with its own leading pictures replaced by
 * the run before's, on the run before's clock: its keyframe and leading
 * pictures as that run decoded them, then this run's pictures from the first
 * one after them. Null — and the leading pictures are only removed — where the
 * two do not begin with the same keyframe, the clocks differ, any track has no
 * position in the other init, or the decode order would not move forward.
 */
function splicedPicture(own, before) {
  for (const [id, track] of own.tracks) {
    if (track.kind !== "vide") continue;
    const edit = own.edits.get(id);
    const theirs = before.tracks.get(id)?.samples;
    const theirEdit = before.edits.get(id);
    if (!edit || !theirs || theirs.length < 2 || !theirEdit || theirEdit.timescale !== edit.timescale) return null;
    if ([...own.tracks.keys()].some(other => !before.edits.has(other))) return null;
    const keyframe = track.samples[0];
    if (keyframe.dts + keyframe.composition + edit.offset !== theirs[0].dts + theirs[0].composition + theirEdit.offset ||
      !keyframe.bytes.equals(theirs[0].bytes)) return null;
    const move = edit.offset - theirEdit.offset;
    const rest = track.samples.slice(1 + leadingCount(track.samples, edit)).map(sample => ({ ...sample, dts: sample.dts + move }));
    if (rest.length && theirs.at(-1).dts >= rest[0].dts) return null;
    return { id, samples: [...theirs, ...rest] };
  }
  return null;
}

/** `sample_is_non_sync_sample` in the sample flags of ISO/IEC 14496-12. */
const SAMPLE_IS_NON_SYNC = 0x10000;

function writePiece(init, tracks, proofBearing = false) {
  const makeMoof = offset => box("moof", full("mfhd", 0, 0, u32(1)), ...tracks.map(track => {
    let decodeTime = track.samples[0].dts;
    const entries = track.samples.map((sample, index) => {
      // A picture taken from another run's decode clock keeps that clock, so
      // its duration in decode order is the step to the next decode time. Any
      // other sample keeps its own duration, and its presentation time is kept
      // relative to the decode clock actually written here.
      const following = track.samples[index + 1];
      const duration = track.timedByDecode && following ? following.dts - sample.dts : sample.duration;
      const composition = sample.dts + sample.composition - decodeTime;
      decodeTime += duration;
      return Buffer.concat([
        u32(Number(duration)), u32(sample.bytes.length), u32(sample.flags), i32(Number(composition))
      ]);
    });
    const payload = Buffer.concat([u32(track.samples.length), i32(offset), ...entries]);
    offset += track.samples.reduce((bytes, sample) => bytes + sample.bytes.length, 0);
    const clock = Buffer.alloc(8);
    clock.writeBigUInt64BE(track.samples[0].dts);
    const description = proofBearing ? track.samples[0].description : null;
    if (description && track.samples.some(sample => sample.description !== description))
      throw new Error("Cannot rewrite different sample descriptions into one fragment track.");
    const tfhd = description ? full("tfhd", 0, 0x20002, Buffer.concat([u32(track.id), u32(description)])) :
      full("tfhd", 0, 0x20000, u32(track.id));
    return box("traf", tfhd, full("tfdt", 1, 0, clock), full("trun", 1, 0xf01, payload));
  }));
  const size = makeMoof(0).length;
  return Buffer.concat([init, makeMoof(size + 8), box("mdat", ...tracks.flatMap(track => track.samples.map(sample => sample.bytes)))]);
}

/** Ordered video samples, with their actual payload and edited clock. */
export function readPictureSamples(raw, { expectedCount, withRanges = false } = {}) {
  const { tracks, edits } = packetsOf(raw, { proofBearing: true, expectedCount });
  const video = [...tracks].filter(([, track]) => track.kind === "vide");
  if (video.length !== 1) return null;
  const [id, track] = video[0], edit = edits.get(id);
  if (!edit) return null;
  const picture = { id, timescale: edit.timescale, samples: track.samples.map(sample => ({
    start: sample.dts + sample.composition + edit.offset, duration: sample.duration,
    sync: (sample.flags & SAMPLE_IS_NON_SYNC) === 0, bytes: sample.bytes
  })) };
  if (withRanges) picture.ranges = presentationRangesOf(
    new Map([...tracks].map(([id, track]) => [id, track.samples.map(sample => ({
      start: sample.dts + sample.composition + edits.get(id).offset, duration: sample.duration,
      keyframe: (sample.flags & SAMPLE_IS_NON_SYNC) === 0, fragment: sample.fragment
    }))])), edits, new Map([...tracks].map(([id, track]) => [id, track.kind])));
  return picture;
}

function packetsOf(raw, { proofBearing = false, expectedCount } = {}) {
  const edits = readTrackEdits(raw, true, proofBearing);
  const tracks = new Map();
  const defaults = new Map();
  const descriptions = new Map();
  const descriptors = [];
  const decodeEnds = new Map();
  const sampleCounts = new Map();
  let aggregateBytes = 0, aggregateCount = 0, fragment = 0;
  const payloads = [];
  walkBoxes(raw, (type, start, end) => { if (type === "mdat") payloads.push([start, end]); }, 0, raw.length, () => false, true);
  const availableBytes = payloads.reduce((sum, [start, end]) => sum + end - start, 0);
  let id = null, firstMoof = null;
  walkBoxes(raw, (type, start, end, _header, parents) => {
    if (((type === "tfhd" || type === "tfdt" || type === "trun") && parents.join("/") !== "moof/traf") ||
      ((type === "traf" || type === "mfhd") && parents.join("/") !== "moof") ||
      (type === "moof" && parents.length)) throw new Error("Invalid fragment declaration context.");
    if (type === "trak") id = null;
    if (type === "tkhd") id = raw.readUInt32BE(start + (raw[start] === 1 ? 20 : 12));
    if (type === "hdlr" && parents.at(-1) === "mdia") {
      if (parents.join("/") !== "moov/trak/mdia" || id === null || tracks.has(id) || end - start < 24 || raw.readUInt32BE(start) !== 0)
        throw new Error("Invalid track handler declaration.");
      tracks.set(id, { kind: raw.toString("latin1", start + 8, start + 12), samples: [] });
    }
    if (proofBearing && type === "stsd") {
      if (parents.join("/") !== "moov/trak/mdia/minf/stbl" || !edits.has(id) || descriptions.has(id) ||
        end - start < 8 || raw.readUInt32BE(start) !== 0) throw new Error("Invalid sample description declaration.");
      const count = raw.readUInt32BE(start + 4);
      let entries = 0;
      walkBoxes(raw, (_type, body, entryEnd) => {
        if (entryEnd - body < 8) throw new Error("Invalid sample entry.");
        entries++;
      }, start + 8, end, () => false, true, ["stsd"]);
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
  }, 0, raw.length, undefined, true);
  if (tracks.size !== edits.size) throw new Error("Missing track handler.");
  if (proofBearing && [...tracks.keys()].some(id => !descriptions.has(id) || !defaults.has(id) ||
    defaults.get(id).description > descriptions.get(id))) throw new Error("Fragment sample bytes are incomplete: invalid default sample description.");
  walkBoxes(raw, (type, start, end, moof) => {
    if (type !== "moof") return;
    firstMoof ??= moof;
    let hasHeader = false;
    const fragmentTracks = new Set();
    let previousDataEnd = moof;
    walkBoxes(raw, (type, trafStart, trafEnd) => {
      if (type === "mfhd") {
        if (hasHeader || trafEnd - trafStart !== 8 || raw.readUInt32BE(trafStart) !== 0) throw new Error("Invalid fragment header.");
        hasHeader = true;
      }
      if (type !== "traf") return;
      const fragmentNumber = ++fragment;
      let trackId, clock = null, base = previousDataEnd, data = null, values, runs = 0;
      walkBoxes(raw, (type, at, boxEnd) => {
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
          const descriptor = { cursor, count, width, fields, firstFlags, version: raw[at], values, trackId,
            fragment: fragmentNumber, data, clock };
          if (proofBearing) {
            // Sum default-width runs without iterating potentially fictitious
            // samples. Variable duration/size fields are bounded by box width.
            if (count > availableBytes - aggregateCount || !Number.isSafeInteger(data))
              throw new Error("Fragment sample bytes are incomplete.");
            const duration = runTotal(raw, descriptor, "duration");
            const bytes = runTotal(raw, descriptor, "size");
            if (!(bytes <= availableBytes - aggregateBytes) ||
              !insidePayload(payloads, data, data + bytes))
              throw new Error("Fragment sample bytes are incomplete.");
            if (fields.flags === undefined && !Number.isInteger(values.flags) && (firstFlags === null || count > 1))
              throw new Error("Invalid fragment sample flags.");
            descriptors.push({ ...descriptor, end: data + bytes });
            aggregateBytes += bytes;
            aggregateCount += count;
            sampleCounts.set(trackId, (sampleCounts.get(trackId) ?? 0) + count);
            clock += duration;
            data += bytes;
          } else {
            const end = materialize(raw, descriptor, tracks.get(trackId).samples, payloads);
            data = end.data;
            clock = end.clock;
          }
        }
      }, trafStart, trafEnd, () => false, true);
      if (!values || clock === null || !runs) throw new Error("Missing fragment track declaration.");
      if (proofBearing) decodeEnds.set(trackId, clock);
      previousDataEnd = data;
    }, start, end, () => false, true);
    if (!hasHeader || fragmentTracks.size === 0) throw new Error("Missing fragment declaration.");
  }, 0, raw.length, () => false, true);
  if (firstMoof === null) throw new Error("A closed segment has no fragments.");
  if (proofBearing) {
    let end = -1;
    for (const run of [...descriptors].sort((a, b) => a.data - b.data)) {
      if (run.data < end) throw new Error("Overlapping fragment payload ranges.");
      end = run.end;
    }
    const videos = [...tracks].filter(([, track]) => track.kind === "vide");
    if (expectedCount !== undefined && (videos.length !== 1 || sampleCounts.get(videos[0][0]) !== expectedCount))
      throw Object.assign(new Error("Unexpected picture sample count."), { sampleCount: sampleCounts.get(videos[0]?.[0]) ?? 0 });
    if ([...tracks.keys()].some(id => !sampleCounts.get(id))) throw new Error("A closed segment lacks declared track samples.");
    for (const run of descriptors) materialize(raw, run, tracks.get(run.trackId).samples);
  }
  if (tracks.size === 0 || [...tracks.values()].some(track => track.samples.length === 0)) throw new Error("A closed segment lacks declared track samples.");
  return { init: raw.subarray(0, firstMoof), edits, tracks };
}

/** mdat payload intervals are in file order. Locate the containing interval
 * without rescanning every mdat for every run. */
function insidePayload(payloads, start, end) {
  let lo = 0, hi = payloads.length;
  while (lo < hi) {
    const middle = Math.floor((lo + hi) / 2);
    if (payloads[middle][0] <= start) lo = middle + 1;
    else hi = middle;
  }
  return lo > 0 && end <= payloads[lo - 1][1];
}

/** The same run descriptor drives preflight and sample materialization. A
 * constant field costs one multiplication, not one operation per sample. */
function runField(raw, { cursor, width, fields, values, version, firstFlags }, index, field) {
  const offset = fields[field];
  if (offset === undefined) {
    if (field === "composition") return 0n;
    if (field === "flags" && index === 0 && firstFlags !== null) return firstFlags;
    return values[field];
  }
  const at = cursor + index * width + offset;
  return field === "composition" ? BigInt(version === 1 ? raw.readInt32BE(at) : raw.readUInt32BE(at)) : raw.readUInt32BE(at);
}

function runTotal(raw, descriptor, field) {
  const { count, fields } = descriptor;
  let total = 0n;
  if (fields[field] === undefined) {
    const value = runField(raw, descriptor, 0, field);
    if (!(value > 0)) throw new Error("Fragment sample bytes are incomplete.");
    total = BigInt(value) * BigInt(count);
  } else {
    for (let index = 0; index < count; index++) {
      const value = runField(raw, descriptor, index, field);
      if (!value) throw new Error("Fragment sample bytes are incomplete.");
      total += BigInt(value);
    }
  }
  return field === "duration" ? total : Number(total);
}

function materialize(raw, descriptor, samples, payloads = null) {
  let { data, clock } = descriptor;
  for (let index = 0; index < descriptor.count; index++) {
    const sample = { description: descriptor.values.description, dts: clock, fragment: descriptor.fragment,
      composition: runField(raw, descriptor, index, "composition"),
      duration: runField(raw, descriptor, index, "duration"), size: runField(raw, descriptor, index, "size"),
      flags: runField(raw, descriptor, index, "flags") };
    if (payloads && (!(sample.duration > 0) || !(sample.size > 0) || !Number.isSafeInteger(data) || !Number.isInteger(sample.flags) ||
      !payloads.some(([start, end]) => data >= start && data + sample.size <= end))) throw new Error("Fragment sample bytes are incomplete.");
    sample.duration = BigInt(sample.duration);
    sample.bytes = raw.subarray(data, data + sample.size);
    samples.push(sample);
    data += sample.size;
    clock += sample.duration;
  }
  return { data, clock };
}

function box(type, ...parts) { const payload = Buffer.concat(parts); return Buffer.concat([u32(payload.length + 8), Buffer.from(type), payload]); }
function full(type, version, flags, payload) { const header = Buffer.alloc(4); header[0] = version; header.writeUIntBE(flags, 1, 3); return box(type, header, payload); }
function u32(value) { const bytes = Buffer.alloc(4); bytes.writeUInt32BE(value); return bytes; }
function i32(value) { const bytes = Buffer.alloc(4); bytes.writeInt32BE(value); return bytes; }
