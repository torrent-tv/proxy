/**
 * @file Closed fMP4 pieces made in memory, for the checks of their reading in turns (torrent-tv/meta#588), and the evidence
 * the writer of an encoder's input takes of one.
 */
import { copiedPictureEvidence } from "../../../services/encode/copied-picture-evidence.js";
import { box, u32 } from "./mp4-file.js";
import { movieFile } from "./mp4-movie.js";

/** Chosen: the bytes of one picture, enough to hold its number. */
export const SIZE = 8;

/**
 * A closed fMP4 piece of `count` copied pictures of one millisecond each, the first shown at 1 s: I P B P B ... in one
 * fragment, or with `between` B pictures after each P, or each picture a fragment of its own; `sound` samples of a second
 * track covering the same stretch.
 */
export function closedPiece(count, { each = false, sound = 0, first = 1000, between = 1 } = {}) {
  const tracks = [{ id: 1, kind: "video", timescale: 1000, durations: [], edits: [[0, 0]] }];
  if (sound) tracks.push({ id: 2, kind: "audio", timescale: 1000, durations: [], edits: [[0, 0]] });
  const out = [movieFile({ movieDuration: 3000, tracks, trackDefaults: tracks.map(track => [track.id, 40]) })];
  const payload = Buffer.alloc(count * SIZE);
  for (let i = 0; i < count; i++) payload.writeUInt32LE(i, i * SIZE);
  // The place in the order of showing of the picture decoded as number `i`.
  const slot = i => {
    if (each || i === 0) return i;
    const place = (i - 1) % (between + 1);
    return place ? i - 1 : Math.min(i + between, count - 1);
  };
  const size = each ? 1 : count;
  for (let at = 0; at < count; at += size) {
    const entries = Buffer.alloc(size * 16);
    for (let i = 0; i < size; i++) {
      entries.writeUInt32BE(1, i * 16);
      entries.writeUInt32BE(SIZE, i * 16 + 4);
      entries.writeUInt32BE(each || at + i === 0 ? 0 : 0x10000, i * 16 + 8);
      entries.writeInt32BE(slot(at + i) - (at + i), i * 16 + 12);
    }
    const waves = at === 0 ? sound : 0;
    const length = waves ? Math.floor(count / waves) : 0;
    const wave = Buffer.concat(Array.from({ length: waves },
      (_, i) => u32(i + 1 < waves ? length : count - length * (waves - 1), 4)));
    const moof = offset => box("moof", box("mfhd", u32(0, 1)),
      box("traf", box("tfhd", Buffer.from([0, 2, 0, 0]), u32(1)), box("tfdt", u32(0, first + at)),
        box("trun", Buffer.from([1, 0, 0xf, 1]), u32(size, offset), entries)),
      ...(waves ? [box("traf", box("tfhd", Buffer.from([0, 2, 0, 0]), u32(2)), box("tfdt", u32(0, first)),
        box("trun", Buffer.from([0, 0, 3, 1]), u32(waves, offset + size * SIZE), wave))] : []));
    const header = moof(0).length;
    out.push(moof(header + 8), box("mdat", payload.subarray(at * SIZE, (at + size) * SIZE), Buffer.alloc(waves * 4, 7)));
  }
  return { count, payload, bytes: Buffer.concat(out), end: first + count, to: (first + count) / 1000,
    shown: i => (first + slot(i)) / 1000, keyframe: i => each || i === 0 };
}

/**
 * The evidence of a {@link closedPiece} as the writer of the encoder's input takes it, for a cut one millisecond after its
 * first picture: that picture lies before the cut, so the piece needs a proof.
 */
export function evidenceOf(piece, run, address) {
  const packets = Array.from({ length: piece.count }, (_, i) => ({ pts: piece.shown(i), duration: 0.001, keyframe: piece.keyframe(i) }));
  const evidence = copiedPictureEvidence({ tracks: [{ track: { type: "video" }, packets, shown: { from: 1, to: piece.to } }],
    attachEvidence() {} }, { from: 1.001, to: piece.to, origin: 1, index: 1, address, run, hasNextCut: true });
  packets.forEach((packet, i) => {
    for (const _part of evidence.parts(packet, [piece.payload.subarray(i * SIZE, (i + 1) * SIZE)], 1));
  });
  return evidence;
}

export const VIDEO = { id: 1, kind: "video" };
export const SOUND = { id: 2, kind: "audio" };

/**
 * A closed piece of the fragments given, all on a clock of 1000 ticks to the second. A fragment is `{ runs, reversed }`; a
 * run `{ track, at, samples, description }`; a sample `{ bytes, duration, composition, sync }`. The payload of a fragment
 * holds its runs in the order they are listed, or in the opposite one where it is `reversed`. `others` boxes that no reader
 * needs are put after the first fragment at the top level, and in the first movie fragment and its first track fragment.
 */
export function fragmentedPiece(fragments, { tracks = [VIDEO], entries = 1, others = { top: 0, movie: 0, track: 0 } } = {}) {
  const movie = movieFile({ movieDuration: 6000, trackDefaults: tracks.map(({ id }) => [id, 40]),
    tracks: tracks.map(({ id, kind }) => ({ id, kind, timescale: 1000, durations: [], edits: [[0, 0]],
      ...(entries > 1 ? { sampleEntries: Array.from({ length: entries }, () => box("avc1", Buffer.alloc(78))) } : {}) })) });
  const skipped = count => Array.from({ length: count }, () => box("free", Buffer.alloc(0)));
  const out = [movie];
  fragments.forEach(({ runs, reversed = false }, at) => {
    const data = runs.map(run => Buffer.concat(run.samples.map(sample => sample.bytes)));
    const placed = reversed ? [...runs.keys()].reverse() : [...runs.keys()];
    const moof = offset => {
      let from = offset;
      const offsets = [];
      for (const run of placed) {
        offsets[run] = from;
        from += data[run].length;
      }
      return box("moof", box("mfhd", u32(0, 1)), ...(at === 0 ? skipped(others.movie) : []),
        ...runs.map((run, i) => {
          const table = Buffer.alloc(run.samples.length * 16);
          run.samples.forEach(({ bytes, duration, composition = 0, sync = true }, k) => {
            table.writeUInt32BE(duration, k * 16);
            table.writeUInt32BE(bytes.length, k * 16 + 4);
            table.writeUInt32BE(sync ? 0 : 0x10000, k * 16 + 8);
            table.writeInt32BE(composition, k * 16 + 12);
          });
          return box("traf",
            box("tfhd", Buffer.from([0, 2, 0, run.description ? 2 : 0]), run.description ? u32(run.track, run.description) : u32(run.track)),
            box("tfdt", u32(0, run.at)), box("trun", Buffer.from([1, 0, 0xf, 1]), u32(run.samples.length, offsets[i]), table),
            ...(at === 0 && i === 0 ? skipped(others.track) : []));
        }));
    };
    out.push(moof(moof(0).length + 8), box("mdat", ...placed.map(run => data[run])), ...(at === 0 ? skipped(others.top) : []));
  });
  return Buffer.concat(out);
}

/**
 * A closed piece of one picture track: `fragments` fragments of `count` pictures of one millisecond each, the first shown
 * at 1 s. Each fragment header states duration, size and flags for all its pictures: its run lists no field, or each
 * picture's `listed` one, "duration" or "size".
 */
export function statedOnce(fragments, count, listed = null) {
  const out = [movieFile({ movieDuration: 6000, trackDefaults: [[1, 40]],
    tracks: [{ id: 1, kind: "video", timescale: 1000, durations: [], edits: [[0, 0]] }] })];
  const each = listed ? u32(...Array(count).fill(listed === "size" ? SIZE : 1)) : Buffer.alloc(0);
  const flags = listed === "duration" ? 1 : listed === "size" ? 2 : 0;
  for (let at = 0; at < fragments; at++) {
    const moof = offset => box("moof", box("mfhd", u32(0, 1)), box("traf",
      box("tfhd", Buffer.from([0, 2, 0, 0x38]), u32(1, 1, SIZE, 0x10000)), box("tfdt", u32(0, 1000 + at * count)),
      box("trun", Buffer.from([0, 0, flags, 5]), u32(count, offset, 0), each)));
    out.push(moof(moof(0).length + 8), box("mdat", Buffer.alloc(count * SIZE)));
  }
  return Buffer.concat(out);
}

/** The bytes of the picture or sound that carries `mark`. */
export function marked(mark) {
  const bytes = Buffer.alloc(SIZE);
  bytes.writeUInt32LE(mark);
  return bytes;
}

/**
 * A piece of copied pictures of `frame` milliseconds each, in one fragment, listed in the order they are decoded: `shown`
 * in milliseconds and `mark`, the number a picture carries as its bytes. The first one is its keyframe unless it says
 * `sync: false`. Decoding begins at `at`, or as late as no picture is shown before it is decoded.
 */
export function decodedPiece(pictures, { frame = 40, at } = {}) {
  const start = at ?? pictures.reduce((least, { shown }, i) => Math.min(least, shown - frame * i), Infinity);
  return fragmentedPiece([{ runs: [{ track: 1, at: start, samples: pictures.map(({ shown, mark, sync }, i) =>
    ({ bytes: marked(mark), duration: frame, composition: shown - start - frame * i, sync: sync ?? i === 0 })) }] }]);
}

/** `count` pictures shown one after another from `from`, numbered from `mark`. */
export const shownFrom = (from, count, mark, frame = 40) =>
  Array.from({ length: count }, (_, i) => ({ shown: from + frame * i, mark: mark + i }));
