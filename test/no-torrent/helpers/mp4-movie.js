/**
 * @file A whole MP4 built byte by byte from per-track sample tables, for the
 * checks of where each track's first frame is presented.
 *
 * It imports nothing of the proxy: it is the oracle for the container reader
 * and the packet index. Every sample is one byte of `mdat`, so the tables are
 * what the file states and nothing else, save in a text track that is given its
 * samples.
 */

import { box, fullBox, u32 } from "./mp4-file.js";

/**
 * @typedef {object} MovieTrack
 * @property {number} id - `tkhd` track id.
 * @property {"video" | "audio" | "text"} kind - `text` is a subtitle track of `tx3g` samples.
 * @property {number} timescale - `mdhd` timescale.
 * @property {Array<[number, number]>} durations - `stts` runs: [sample count, delta in ticks].
 * @property {{ version: 0 | 1, runs: Array<[number, number]> } | null} [offsets] - `ctts`.
 * @property {number[] | null} [sync] - `stss` sample numbers, 1-based; null for no `stss`.
 * @property {Array<[number, number]> | null} [edits] - `elst` entries: [segment duration in movie ticks, media time].
 * @property {0 | 1} [editsVersion] - `elst` version: 0 states its times in 32 bits, 1 in 64.
 * @property {Buffer[]} [samples] - The bytes of each sample, in place of one byte for each.
 * @property {boolean} [enabled] - `tkhd` enabled flag; true by default.
 * @property {number} [sampleCountDeclared] - What `stsz` and `stsc` declare when it is not the `stts` total.
 * @property {boolean} [truncateTimeTable] - Declare one more `stts` run than the box holds.
 * @property {boolean} [truncateOffsets] - Declare one more `ctts` run than the box holds.
 * @property {string} [codec] - A video track's sample entry type; `avc1` by default.
 * @property {Buffer} [configuration] - The `avcC` bytes written inside a video sample entry.
 * @property {Buffer[]} [sampleEntries] - Complete sample-description boxes instead of the default entry.
 * @property {Buffer[]} [entryBoxes] - Boxes (`av1C`, `esds`) written after the fields of a video or soundtrack sample entry.
 */

/** @param {number} value @returns {Buffer} */
function signed32(value) {
  const out = Buffer.alloc(4);
  out.writeInt32BE(value);
  return out;
}

/** @param {number | bigint} value @returns {Buffer} */
function unsigned64(value) {
  const out = Buffer.alloc(8);
  out.writeBigUInt64BE(BigInt(value));
  return out;
}

/** @param {MovieTrack} track @returns {number} */
function samplesOf(track) {
  return track.sampleCountDeclared ?? track.durations.reduce((sum, [count]) => sum + count, 0);
}

/** The bytes a track's samples take in `mdat`, which has them one after another. @param {MovieTrack} track @returns {Buffer} */
const mediaOf = (track) => (track.samples ? Buffer.concat(track.samples) : Buffer.alloc(samplesOf(track), 1));

/** @param {number | bigint} value @returns {Buffer} */
function signed64(value) {
  const out = Buffer.alloc(8);
  out.writeBigInt64BE(BigInt(value));
  return out;
}

/**
 * The `trak` of one track, its chunk offset pointing at `chunkAt`.
 *
 * @param {MovieTrack} track
 * @param {number} chunkAt
 * @returns {Buffer}
 */
function trackBox(track, chunkAt) {
  const flags = track.enabled === false ? 0 : 3;
  const tkhd = box("tkhd", Buffer.concat([Buffer.from([0, 0, 0, flags]), u32(0, 0, track.id, 0, 0), Buffer.alloc(60)]));
  const mdhd = fullBox("mdhd", Buffer.concat([u32(0, 0, track.timescale, 0), Buffer.alloc(4)]));
  const hdlr = fullBox("hdlr", Buffer.concat([u32(0), Buffer.from({ video: "vide", audio: "soun", text: "text" }[track.kind]), Buffer.alloc(12)]));
  const entry = track.kind === "text" ? box("tx3g", Buffer.alloc(38)) : track.kind === "video"
    ? box(track.codec ?? "avc1", Buffer.alloc(78), ...(track.configuration ? [box("avcC", track.configuration)] : []), ...(track.entryBoxes ?? []))
    : box("mp4a", Buffer.concat([Buffer.alloc(8), Buffer.alloc(8), Buffer.from([0, 2, 0, 16, 0, 0, 0, 0]), u32(48000 * 65536), ...(track.entryBoxes ?? [])]));
  const entries = track.sampleEntries ?? [entry];
  const stsd = fullBox("stsd", Buffer.concat([u32(entries.length), ...entries]));
  const runs = track.durations.map(([count, delta]) => u32(count, delta));
  const sttsBody = Buffer.concat([u32(track.durations.length + (track.truncateTimeTable ? 1 : 0)), ...runs]);
  const stts = fullBox("stts", sttsBody);
  const count = samplesOf(track);
  const tables = [stsd, stts];
  if (track.offsets) {
    const offsets = track.offsets.runs.map(([n, offset]) => Buffer.concat([u32(n), signed32(offset)]));
    tables.push(fullBox("ctts", Buffer.concat([u32(track.offsets.runs.length + (track.truncateOffsets ? 1 : 0)), ...offsets]), { version: track.offsets.version }));
  }
  if (track.sync) tables.push(fullBox("stss", u32(track.sync.length, ...track.sync)));
  tables.push(fullBox("stsz", track.samples ? u32(0, count, ...track.samples.map(({ length }) => length)) : u32(1, count)), ...(count > 0
    ? [fullBox("stsc", u32(1, 1, count, 1)), fullBox("stco", u32(1, chunkAt))] : [fullBox("stsc", u32(0)), fullBox("stco", u32(0))]));
  const mdia = box("mdia", mdhd, hdlr, box("minf", box("stbl", ...tables)));
  const parts = [tkhd];
  if (track.edits) {
    const version = track.editsVersion ?? 0;
    const entries = track.edits.map(([duration, time]) => Buffer.concat([
      ...(version === 1 ? [unsigned64(duration), signed64(time)] : [u32(duration), signed32(time)]), u32(0x00010000)]));
    parts.push(box("edts", fullBox("elst", Buffer.concat([u32(track.edits.length), ...entries]), { version })));
  }
  parts.push(mdia);
  return box("trak", ...parts);
}

/**
 * A whole file: `ftyp`, `moov`, `mdat`.
 *
 * @param {object} params
 * @param {number} [params.movieTimescale]
 * @param {number | bigint} params.movieDuration - `mvhd` duration in movie ticks.
 * @param {0 | 1} [params.movieVersion] - `mvhd` version: 0 states the duration in 32 bits, 1 in 64.
 * @param {Array<[number, number]> | null} [params.trackDefaults] - `mvex`, which makes the movie a fragmented one: a `trex` of [track id, default sample duration] for each entry.
 * @param {Buffer[]} [params.fragments] - What follows the `mdat`.
 * @param {MovieTrack[]} params.tracks
 * @returns {Buffer}
 */
export function movieFile({ movieTimescale = 1000, movieDuration, movieVersion = 0, tracks, trackDefaults = null, fragments = [] }) {
  const mvhd = movieVersion === 1
    ? fullBox("mvhd", Buffer.concat([Buffer.alloc(16), u32(movieTimescale), unsigned64(movieDuration), Buffer.alloc(80)]), { version: 1 })
    : fullBox("mvhd", Buffer.concat([u32(0, 0, movieTimescale, movieDuration), Buffer.alloc(80)]));
  const mvex = trackDefaults ? [box("mvex", ...trackDefaults.map(([id, duration]) => fullBox("trex", u32(id, 1, duration, 0, 0))))] : [];
  const moovAt = (first) => {
    let at = first;
    return box("moov", mvhd, ...tracks.map((track) => {
      const trak = trackBox(track, at);
      at += mediaOf(track).length;
      return trak;
    }), ...mvex);
  };
  const ftyp = box("ftyp", Buffer.from("isom"), u32(0), Buffer.from("isom"));
  const first = ftyp.length + moovAt(0).length + 8;
  return Buffer.concat([ftyp, moovAt(first), box("mdat", ...tracks.map(mediaOf)), ...fragments]);
}

/** A strict reader over a buffer, in the shape the container layer takes. */
export function readerOf(bytes) {
  return async (start, end) => bytes.subarray(start, end + 1);
}

/**
 * The Wild party shape (torrent-tv/meta#502, measured 2026-12-16): no edit list;
 * video of timescale 60 whose first sample is a sync sample with a composition
 * offset of 4 ticks; AAC audio of 1024-sample frames at 48000.
 *
 * Video: 900 samples, `stts` `[[1,5],[899,1]]`, `ctts` version 1 `[[1,4],[899,0]]`.
 * The last frame ends at 904 / 60 s, which `mvhd` (timescale 600) states as 9040.
 */
export function wildParty({ edits = { video: null, audio: null }, videoSync = [1, 297, 597], movieDuration = 9040 } = {}) {
  return movieFile({ movieTimescale: 600, movieDuration, tracks: [
    { id: 1, kind: "video", timescale: 60, durations: [[1, 5], [899, 1]],
      offsets: { version: 1, runs: [[1, 4], [899, 0]] }, sync: videoSync, edits: edits.video },
    { id: 2, kind: "audio", timescale: 48000, durations: [[707, 1024]], edits: edits.audio }
  ] });
}

/**
 * The Firefly S01E03 shape (measured 2026-08-19): no edit list; video of
 * timescale 24000, delta 1001, `ctts` version 0 beginning `[[1,2002],[1,4004],[1,2002]]`;
 * audio whose first sample has a composition offset of 1024 ticks at 48000.
 *
 * Video: 600 samples, so the last frame ends at 600 x 1001 / 24000 = 25.025 s.
 */
export function firefly() {
  return movieFile({ movieTimescale: 1000, movieDuration: 25025, tracks: [
    { id: 1, kind: "video", timescale: 24000, durations: [[600, 1001]],
      offsets: { version: 0, runs: [[1, 2002], [1, 4004], [1, 2002], [597, 0]] }, sync: [1, 121, 241] },
    { id: 2, kind: "audio", timescale: 48000, durations: [[1175, 1024]],
      offsets: { version: 0, runs: [[1, 1024], [1174, 0]] } }
  ] });
}
