import { readDeclared } from "./closed-samples.js";

/** `sample_is_non_sync_sample` in the sample flags of ISO/IEC 14496-12. */
const SAMPLE_IS_NON_SYNC = 0x10000;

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
 * @returns {Generator<undefined, Buffer>}
 */
export function* presentationSegmentSteps(current, following, { from, to }, { firstOfRun = false, leading = null, proofBearing = false, followingProofBearing = proofBearing } = {}) {
  const own = yield* readDeclared(current, { proofBearing });
  const next = following ? yield* readDeclared(following, { proofBearing: followingProofBearing }) : null;
  const before = leading ? yield* readDeclared(leading, { proofBearing }) : null;
  // A piece given the leading pictures of the run before is written on that
  // run's clock, under its init: that run decoded the group before the
  // keyframe, so its decode times lie earlier than this run's, and a decode
  // time cannot lie before the clock's origin. Every track moves by the
  // difference of the two inits' positions.
  const spliced = firstOfRun && before ? yield* splicedPicture(own, before) : null;
  const clock = spliced ? before : own;
  const tracks = [];
  for (const [id, { kind }] of own.tracks) {
    const edit = own.edits.get(id);
    if (!edit) throw new Error("A segment track has no declared clock.");
    const move = spliced ? edit.offset - clock.edits.get(id).offset : 0n;
    if (kind === "vide") {
      const lead = firstOfRun && spliced?.id !== id ? yield* leadingCount(own.samplesOf(id), edit) : 0;
      tracks.push({ id, samples: spliced?.id === id ? spliced.samples : () => moved(without(own.samplesOf(id), lead), move), timedByDecode: firstOfRun });
      continue;
    }
    const nextEdit = next?.tracks.has(id) ? next.edits.get(id) : null;
    if (next?.tracks.has(id) && nextEdit?.timescale !== edit.timescale) throw new Error("Adjacent segment clocks differ.");
    const start = BigInt(Math.round(from * Number(edit.timescale)));
    const end = BigInt(Math.round(to * Number(edit.timescale)));
    const offset = clock.edits.get(id).offset;
    tracks.push({ id, samples: () => shownWithin(inDecodeOrder(moved(own.samplesOf(id), move),
      nextEdit ? moved(next.samplesOf(id), nextEdit.offset - edit.offset + move) : [].values()), { start, end, offset }) });
  }
  return yield* writePiece(clock.init, tracks, proofBearing);
}

/**
 * The leading pictures of a piece's keyframe, as a piece of their own (the
 * keyframe and the pictures decoded right after it that are shown before it),
 * or null when the keyframe has none. Kept from a run's flushed file past its
 * last cut for the run that starts at that keyframe.
 *
 * @param {Buffer} piece - A closed file, with its own init.
 * @returns {Generator<undefined, Buffer | null>}
 */
export function* leadingPictureSteps(piece, { proofBearing = false } = {}) {
  const own = yield* readDeclared(piece, { proofBearing });
  const tracks = [];
  for (const [id, { kind }] of own.tracks) {
    if (kind !== "vide") continue;
    const count = yield* leadingCount(own.samplesOf(id), own.edits.get(id));
    if (count > 0) tracks.push({ id, samples: () => first(own.samplesOf(id), count + 1) });
  }
  return tracks.length ? yield* writePiece(own.init, tracks, proofBearing) : null;
}

/** How many pictures decoded right after the first one are shown before it. */
function* leadingCount(samples, edit) {
  let shown = null, count = 0;
  for (const sample of samples) {
    if (sample === null) { yield; continue; }
    const at = sample.dts + sample.composition + edit.offset;
    if (shown === null) {
      if ((sample.flags & SAMPLE_IS_NON_SYNC) !== 0) return 0;
      shown = at;
    } else if (at >= shown) break;
    else count += 1;
  }
  return count;
}

/** Samples on a clock moved by so many ticks. */
function* moved(samples, move) {
  for (const sample of samples) {
    if (sample !== null) sample.dts += move;
    yield sample;
  }
}

/** The first `count` samples. */
function* first(samples, count) {
  for (const sample of samples) {
    yield sample;
    if (sample !== null && --count === 0) return;
  }
}

/** The first sample and those after its `count` leading pictures, which the run could not make. */
function* without(samples, count) {
  let at = 0;
  for (const sample of samples) {
    if (sample === null || at === 0 || at > count) yield sample;
    if (sample !== null) at += 1;
  }
}

/** Two stretches of one track, each in decode order, as one. */
function* inDecodeOrder(left, right) {
  const taken = function* (samples) {
    let step = samples.next();
    while (!step.done && step.value === null) {
      yield null;
      step = samples.next();
    }
    return step.done ? null : step.value;
  };
  let one = yield* taken(left), two = yield* taken(right);
  while (one !== null || two !== null) {
    if (two === null || (one !== null && one.dts <= two.dts)) {
      yield one;
      one = yield* taken(left);
    } else {
      yield two;
      two = yield* taken(right);
    }
  }
}

/** The samples of a soundtrack shown between two times. */
function* shownWithin(samples, { start, end, offset }) {
  for (const sample of samples) {
    if (sample === null) { yield null; continue; }
    const shown = sample.dts + sample.composition + offset;
    if (shown < end && shown + sample.duration > start) yield sample;
  }
}

/** One sample of a track, by its number, or the last one where no number is given; undefined where there is none. */
function* sampleAt(samples, index = Number.POSITIVE_INFINITY) {
  let at = 0, last;
  for (const sample of samples) {
    if (sample === null) { yield; continue; }
    last = sample;
    if (at++ === index) return sample;
  }
  return index === Number.POSITIVE_INFINITY ? last : undefined;
}

/**
 * The picture of a run's first piece with its own leading pictures replaced by
 * the run before's, on the run before's clock: its keyframe and leading
 * pictures as that run decoded them, then this run's pictures from the first
 * one after them. Null — and the leading pictures are only removed — where the
 * two do not begin with the same keyframe, the clocks differ, any track has no
 * position in the other init, or the decode order would not move forward.
 */
function* splicedPicture(own, before) {
  for (const [id, { kind }] of own.tracks) {
    if (kind !== "vide") continue;
    const edit = own.edits.get(id);
    const theirs = before.tracks.get(id);
    const theirEdit = before.edits.get(id);
    if (!edit || !theirs || theirs.count < 2 || !theirEdit || theirEdit.timescale !== edit.timescale) return null;
    if ([...own.tracks.keys()].some(other => !before.edits.has(other))) return null;
    const keyframe = yield* sampleAt(own.samplesOf(id), 0), theirKeyframe = yield* sampleAt(before.samplesOf(id), 0);
    if (keyframe.dts + keyframe.composition + edit.offset !== theirKeyframe.dts + theirKeyframe.composition + theirEdit.offset ||
      !keyframe.bytes.equals(theirKeyframe.bytes)) return null;
    const move = edit.offset - theirEdit.offset;
    const lead = yield* leadingCount(own.samplesOf(id), edit);
    const rest = yield* sampleAt(own.samplesOf(id), 1 + lead);
    if (rest && (yield* sampleAt(before.samplesOf(id))).dts >= rest.dts + move) return null;
    return { id, samples: function* () {
      yield* before.samplesOf(id);
      let at = 0;
      for (const sample of moved(own.samplesOf(id), move)) if (sample === null || at++ > lead) yield sample;
    } };
  }
  return null;
}

/** The length of the header of a box. */
const BOX = 8;
/** The version and the flags of a full box. */
const FULL = 4;

/**
 * One fragment with a run for each track, after its init. The samples are walked twice: once for how many there are and
 * how long, and once to write each into its place.
 *
 * @param {Buffer} init
 * @param {Array<{ id: number, samples: () => Iterable<object | null>, timedByDecode?: boolean }>} tracks
 */
function* writePiece(init, tracks, proofBearing = false) {
  const written = [];
  for (const track of tracks) {
    const held = { ...track, count: 0, bytes: 0, dts: 0n, description: null };
    for (const sample of track.samples()) {
      if (sample === null) { yield; continue; }
      if (held.count === 0) {
        held.dts = sample.dts;
        held.description = proofBearing ? sample.description : null;
      } else if (held.description && sample.description !== held.description)
        throw new Error("Cannot rewrite different sample descriptions into one fragment track.");
      held.count += 1;
      held.bytes += sample.size;
    }
    if (held.count === 0) throw new Error("A presentation segment lacks required media.");
    held.tfhd = BOX + FULL + (held.description ? 8 : 4);
    held.trun = BOX + FULL + 8 + held.count * 16;
    held.traf = BOX + held.tfhd + BOX + FULL + 8 + held.trun;
    written.push(held);
  }
  const payload = written.reduce((sum, track) => sum + track.bytes, 0);
  const moof = BOX + BOX + FULL + 4 + written.reduce((sum, track) => sum + track.traf, 0);
  const out = Buffer.allocUnsafe(init.length + moof + BOX + payload);
  let at = init.copy(out);
  const u32 = value => { at = out.writeUInt32BE(value, at); };
  const box = (size, type) => { u32(size); at += out.write(type, at, "latin1"); };
  const full = (size, type, version, flags) => { box(size, type); u32(version * 0x1000000 + flags); };
  box(moof, "moof");
  full(BOX + FULL + 4, "mfhd", 0, 0);
  u32(1);
  let data = init.length + moof + BOX;
  for (const track of written) {
    box(track.traf, "traf");
    full(track.tfhd, "tfhd", 0, track.description ? 0x20002 : 0x20000);
    u32(track.id);
    if (track.description) u32(track.description);
    full(BOX + FULL + 8, "tfdt", 1, 0);
    at = out.writeBigUInt64BE(track.dts, at);
    full(track.trun, "trun", 1, 0xf01);
    u32(track.count);
    at = out.writeInt32BE(data - init.length, at);
    let decodeTime = track.dts, last = null;
    const write = (sample, following) => {
      // A picture taken from another run's decode clock keeps that clock, so
      // its duration in decode order is the step to the next decode time. Any
      // other sample keeps its own duration, and its presentation time is kept
      // relative to the decode clock actually written here.
      const duration = track.timedByDecode && following ? following.dts - sample.dts : sample.duration;
      const composition = sample.dts + sample.composition - decodeTime;
      decodeTime += duration;
      u32(Number(duration));
      u32(sample.size);
      u32(sample.flags);
      at = out.writeInt32BE(Number(composition), at);
      data += sample.bytes.copy(out, data);
    };
    for (const sample of track.samples()) {
      if (sample === null) { yield; continue; }
      if (last) write(last, sample);
      last = sample;
    }
    write(last, null);
  }
  box(BOX + payload, "mdat");
  return out;
}
