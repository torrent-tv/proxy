/**
 * @file MP4 files whose sample tables state what a check says, byte by byte (ISO/IEC 14496-12 §8.6 to §8.8): the `moov` of
 * a movie with sample tables or of a fragmented one, its fragments, and a reader over a file larger than the bytes built.
 *
 * Addresses are the file's own, so a table can name any byte, held or not. The memory observer uses the proxy's real owner.
 */

import { IndexMemory } from "../../../services/storage/IndexMemory.js";
import { box, fullBox, u32 } from "./mp4-file.js";

const HANDLERS = { video: "vide", audio: "soun", text: "sbtl" };
const CODECS = { video: "avc1", audio: "sowt", text: "tx3g" };

/** Any number of 32-bit values: a call of `u32` takes no more than its arguments allow. */
function table(values) {
  const bytes = Buffer.alloc(values.length * 4);
  values.forEach((value, at) => bytes.writeUInt32BE(value >>> 0, at * 4));
  return bytes;
}

/** A table box: the number of its entries, or the number it states instead, then the entries. */
function entriesBox(type, rows, { version = 0, stated = rows.length } = {}) {
  return fullBox(type, Buffer.concat([u32(stated), table(rows.flat())]), { version });
}

function sampleEntry(kind, codec, decoder) {
  if (kind === "video") return box(codec, Buffer.alloc(78));
  if (kind === "text") return box(codec, Buffer.alloc(38));
  // Two channels of 16 bits at 48000 Hz.
  return box(codec, Buffer.alloc(16), Buffer.from([0, 2, 0, 16, 0, 0, 0, 0]), u32(48000 * 65536), decoder);
}

/**
 * @typedef {object} SampleTrack
 * @property {number} id - `tkhd` track id.
 * @property {"video" | "audio" | "text"} kind
 * @property {string} [codec] - Sample entry type; `avc1`, `sowt` (16-bit PCM) or `tx3g` by default.
 * @property {Buffer} [decoder] - The box of the decoder's configuration in the sample entry of a soundtrack.
 * @property {number} [timescale] - `mdhd` timescale, 1000 by default.
 * @property {Array<[number, number]>} [times] - `stts`: [sample count, ticks].
 * @property {{ version?: number, runs: Array<[number, number]> }} [offsets] - `ctts`: [sample count, offset].
 * @property {number[]} [sync] - `stss`: sample numbers from 1.
 * @property {number} [size] - The one size of every sample; with `count` samples.
 * @property {number} [count] - The samples `stsz` states; those of `times` by default.
 * @property {number[]} [sizes] - The size of each sample, in place of `size`.
 * @property {Array<[number, number]>} [perChunk] - `stsc`: [first chunk from 1, samples in each chunk].
 * @property {number[]} [chunks] - The address of each chunk.
 * @property {boolean} [wide] - Whether the chunk addresses are 64-bit (`co64`).
 * @property {Array<[number, number]>} [edits] - `elst`: [segment duration in movie ticks, media time].
 * @property {Record<string, number>} [stated] - Per table the number of entries it states when it holds another number.
 */

/** @param {SampleTrack} track */
function trackBox({ id, kind, codec = CODECS[kind], decoder = Buffer.alloc(0), timescale = 1000, times = [], offsets = null, sync = null, size = 0, sizes = [],
  count = sizes.length || times.reduce((sum, [samples]) => sum + samples, 0), perChunk = [], chunks = [], wide = false,
  edits = null, stated = {} }) {
  const tables = [
    fullBox("stsd", Buffer.concat([u32(1), sampleEntry(kind, codec, decoder)])),
    entriesBox("stts", times, { stated: stated.stts }),
    ...(offsets ? [entriesBox("ctts", offsets.runs, { version: offsets.version, stated: stated.ctts })] : []),
    ...(sync ? [entriesBox("stss", sync, { stated: stated.stss })] : []),
    fullBox("stsz", Buffer.concat([u32(size, stated.stsz ?? count), table(size ? [] : sizes)])),
    entriesBox("stsc", perChunk.map(([first, samples]) => [first, samples, 1]), { stated: stated.stsc }),
    wide
      ? entriesBox("co64", chunks.map(address => [Math.floor(address / 2 ** 32), address % 2 ** 32]), { stated: stated.co64 })
      : entriesBox("stco", chunks, { stated: stated.stco })
  ];
  return box("trak",
    box("tkhd", u32(1, 0, 0, id, 0, 0), Buffer.alloc(60)),
    ...(edits ? [box("edts", entriesBox("elst", edits.map(([duration, time]) => [duration, time, 0x10000]), { stated: stated.elst }))] : []),
    box("mdia", fullBox("mdhd", u32(0, 0, timescale, 0, 0)),
      fullBox("hdlr", Buffer.concat([u32(0), Buffer.from(HANDLERS[kind]), Buffer.alloc(12)])),
      box("minf", box("stbl", ...tables))));
}

/**
 * The `ftyp` and the `moov` of a movie; its movie timescale is 1000.
 *
 * @param {SampleTrack[]} tracks
 * @param {Array<{ id: number, duration?: number, size?: number, flags?: number }> | null} [defaults] - The `trex` of each
 *   track of a fragmented movie.
 * @returns {Buffer}
 */
export function movieHead(tracks, defaults = null) {
  const mvex = defaults ? [box("mvex", ...defaults.map(({ id, duration = 0, size = 0, flags = 0 }) =>
    fullBox("trex", u32(id, 1, duration, size, flags))))] : [];
  return Buffer.concat([box("ftyp", "isom", u32(0), "isom"),
    box("moov", fullBox("mvhd", Buffer.concat([u32(0, 0, 1000, 0), Buffer.alloc(80)])), ...tracks.map(trackBox), ...mvex)]);
}

/**
 * @typedef {object} SampleRun - One `trun`.
 * @property {number} [address] - Where the first sample lies in the file; without one it follows the run before.
 * @property {number} count - The samples it states.
 * @property {number} [firstFlags] - `first_sample_flags`.
 * @property {number} [version]
 * @property {number[]} [durations]
 * @property {number[]} [sizes]
 * @property {number[]} [flags]
 * @property {number[]} [offsets] - Composition offsets.
 */

/** @param {SampleRun} run @param {number} moofAt */
function runBox({ address, count, firstFlags, version = 0, ...fields }, moofAt) {
  const held = [["durations", 0x100], ["sizes", 0x200], ["flags", 0x400], ["offsets", 0x800]].filter(([name]) => fields[name]);
  const flags = held.reduce((sum, [, flag]) => sum | flag, (address === undefined ? 0 : 1) | (firstFlags === undefined ? 0 : 4));
  const rows = Array.from({ length: held.length ? fields[held[0][0]].length : 0 }, (_, sample) =>
    held.map(([name]) => fields[name][sample]));
  return box("trun", u32(version * 2 ** 24 + flags, count, ...(address === undefined ? [] : [address - moofAt]), ...(firstFlags === undefined ? [] : [firstFlags])),
    table(rows.flat()));
}

/**
 * A `moof` that stands at `at`; the addresses of its runs are the file's own.
 *
 * @param {number} at
 * @param {Array<{ id: number, time?: number, duration?: number, size?: number, flags?: number, runs: SampleRun[] }>} tracks -
 *   Per `traf` its `tfdt` and `tfhd` defaults, none when absent. A time of 2^32 or more is written in 64 bits.
 * @returns {Buffer}
 */
export function fragmentAt(at, tracks) {
  return box("moof", fullBox("mfhd", u32(1)), ...tracks.map(({ id, time, duration, size, flags, runs }) => {
    const defaults = [[duration, 0x08], [size, 0x10], [flags, 0x20]].filter(([value]) => value !== undefined);
    const tfhd = box("tfhd", u32(defaults.reduce((sum, [, flag]) => sum | flag, 0x20000), id, ...defaults.map(([value]) => value)));
    const wide = time >= 2 ** 32;
    const tfdt = time === undefined ? [] : [fullBox("tfdt", wide ? u32(Math.floor(time / 2 ** 32), time % 2 ** 32) : u32(time),
      { version: wide ? 1 : 0 })];
    return box("traf", tfhd, ...tfdt, ...runs.map(run => runBox(run, at)));
  }));
}

/**
 * A fragmented file: its head, then per fragment a `moof` and one `mdat`.
 *
 * @param {Buffer} head
 * @param {Array<{ bytes: number, tracks: (first: number) => object[] }>} fragments - `bytes`: how long the media are;
 *   `tracks`: those of `fragmentAt`, given where the media begin.
 * @returns {{ pieces: Array<[number, Buffer]>, fileSize: number, moofBytes: number }}
 */
export function fragmentedFile(head, fragments) {
  const pieces = [[0, head]];
  let at = head.length, moofBytes = 0;
  for (const { bytes, tracks } of fragments) {
    const { length } = fragmentAt(at, tracks(at));
    const first = at + length + 8;
    pieces.push([at, Buffer.concat([fragmentAt(at, tracks(first)), u32(bytes + 8), Buffer.from("mdat")])]);
    moofBytes += length;
    at = first + bytes;
  }
  return { pieces, fileSize: at, moofBytes };
}

/**
 * A file of `fileSize` bytes in which only `pieces` were written; every other byte is `fill`.
 *
 * @param {Array<[number, Buffer]>} pieces - Each as its address and its bytes.
 * @param {number} fileSize
 * @param {{ fill?: number }} [options]
 * @returns {{ fileSize: number, reads: Array<[number, number]>, readRange: (start: number, end: number) => Promise<Buffer> }}
 */
export function sparseFile(pieces, fileSize, { fill = 0 } = {}) {
  const reads = [];
  return { fileSize, reads, readRange: async (start, end) => {
    reads.push([start, end]);
    const bytes = Buffer.alloc(end - start + 1, fill);
    for (const [address, piece] of pieces) {
      if (address <= end && address + piece.length > start) {
        piece.copy(bytes, Math.max(0, address - start), Math.max(0, start - address), Math.min(piece.length, end + 1 - address));
      }
    }
    return bytes;
  } };
}

/** Observe requests, including refusals, without taking over admission or release. */
export function countedMemory(allowance = Number.POSITIVE_INFINITY) {
  const owner = new IndexMemory({});
  owner.allow(allowance);
  const file = owner.forFile("source", 0), asked = [];
  let peak = 0;
  const port = {
    ...file,
    forRecord(record, kind) {
      const allocation = file.forRecord(record, kind);
      return {
        ...allocation,
        reserve(bytes) {
          asked.push(bytes);
          const admitted = allocation.reserve(bytes);
          peak = Math.max(peak, owner.held());
          return admitted;
        }
      };
    }
  };
  return { owner, port, asked, get held() { return owner.held(); }, get peak() { return peak; } };
}

/** The numbers from 0 up to `count`. */
export const upTo = count => Array.from({ length: count }, (_, number) => number);

/** Whole numbers from `low` to `high`, the same sequence for a seed. */
export function numbersFrom(seed) {
  let state = seed;
  return (low, high) => {
    state = (state * 48271) % 2147483647;
    return low + state % (high - low + 1);
  };
}
