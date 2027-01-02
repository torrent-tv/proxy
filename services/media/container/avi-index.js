/**
 * @file What an AVI index states, read without reading the media it indexes.
 *
 * `idx1` and the OpenDML standard indexes (`ix##`, reached through each
 * stream's `indx` super index) give, for every packet, its stream, the file
 * position of its payload, its size and whether it is a keyframe. A packet's
 * time follows from its place in its stream: FFmpeg's AVI demuxer advances a
 * stream's clock by one unit per packet, or by the payload's byte count over
 * the sample size where the stream declares one (`get_duration`, avidec.c).
 * FFmpeg copies and decodes on exactly that clock, so these times are the
 * times a run reading the original file will see.
 *
 * Nothing here reads a packet. The packet reassembly this replaces confirmed
 * every index entry against the chunk header in `movi`, which made the
 * keyframe table wait for nearly the whole film (torrent-tv/meta#151).
 */

import { unionInclusive } from "../../../utils/byte-ranges.js";
import { firstWhere } from "./first-where.js";
import { IndexMemoryUnavailable } from "./memory-unavailable.js";
import { BytesUnavailable, isUnavailable } from "./unavailable.js";
import { Statement } from "../../../utils/own-words.js";

const IDX1_ENTRY_BYTES = 16;
/** Index bytes read per request; one request's worth of the proxy's input route. */
const READ_BYTES = 1024 * 1024;
/**
 * The most reads of an index in parts started together. CHOSEN, not measured: 1 MiB of 32-byte headers alone is 32 768 reads, whose
 * objects are all held at once.
 */
const READS_TOGETHER = 256;
/** CHOSEN: packets whose first and last byte are kept as one, for the span of a stretch that may hold very many of them. */
const PACKETS_A_SPAN = 1024;
/** What a super index says to FFmpeg of parts an input does not hold. */
const NO_ENTRIES = Buffer.alloc(4);
/** Bytes held per packet: position (8), size (4), time (8), keyframe flag (1). */
const ENTRY_BYTES = 21;
const AVIIF_KEYFRAME = 0x10;
/**
 * Packets of a stream FFmpeg can read past the last one a run needs before it
 * stops reading: its demuxer runs in a thread and goes on until a selected
 * stream's queue is full (fftools n8.1). Eight packets queued to the decoder
 * or muxer (`DEFAULT_PACKET_THREAD_QUEUE_SIZE`), two frames queued to the
 * filter (`DEFAULT_FRAME_THREAD_QUEUE_SIZE`), at most sixteen packets held by
 * a frame-threaded decoder (`MAX_AUTO_THREADS`), and at most sixteen pictures
 * held for reordering (H.264's largest picture buffer). Without it a picture
 * whose every frame is a keyframe left FFmpeg one frame of margin, and its
 * read-ahead asked for bytes the run did not hold (torrent-tv/meta#151).
 */
const READ_AHEAD_PACKETS = 8 + 2 + 16 + 16;

/** What a super index names of itself: type, entry size and the number of entries in use, before its entries. */
const SUPER_HEADER_BYTES = 24;
const SUPER_ENTRY_BYTES = 16;
/** The header of a part (`ix##`), its chunk's included; its entries follow. */
const PART_HEADER_BYTES = 32;
/** The smallest entry of a part: how many packets its bytes can state at most. */
const PART_ENTRY_BYTES = 8;

/**
 * One stream's packets in file order, in typed arrays, and the parts of the index they were read from. Only the first parts
 * of a stream are ever held, without a gap: a packet's time counts every packet before it.
 *
 * The arrays grow in place as parts join (`ArrayBuffer.resize`), by doubling: a file whose index has very many parts would
 * otherwise have its packets copied, or its arrays resized, once for each part.
 */
class StreamPackets {
  #buffers;
  /** How many packets the arrays have room for. */
  #room = 0;
  #limit;

  /**
   * @param {object} params
   * @param {object} params.clock - The stream's clock, `clockOf`.
   * @param {number} params.limit - The most packets the stream can state.
   * @param {Array<{ start: number, end: number, entry: number }>} [params.parts] - Every part, in the super index's order, `end`
   *   excluded, with its entry there; an `idx1` is read whole and has none to name.
   * @param {Array<{ countAt: number, count: number, firstPart: number, partCount: number }>} [params.chunks] - The super indexes
   *   that name them: where each states its number of entries, that number, and which of the parts are its own.
   */
  constructor({ clock, limit, parts = [], chunks = [] }) {
    this.clock = clock;
    this.parts = parts;
    this.chunks = chunks;
    this.count = 0;
    /** By whole `PACKETS_A_SPAN` packets: where the first payload of them begins and the last ends, `Infinity` and -1 without one. */
    this.spans = [];
    this.#limit = limit;
    this.#buffers = [8, 4, 8, 1].map(width => ({ width, bytes: new ArrayBuffer(0, { maxByteLength: limit * width }) }));
    const [starts, lengths, times, keyframes] = this.#buffers.map(buffer => buffer.bytes);
    this.starts = new Float64Array(starts);
    this.lengths = new Uint32Array(lengths);
    this.times = new Float64Array(times);
    this.keyframes = new Uint8Array(keyframes);
    /** How many of the parts are held. */
    this.held = 0;
    this.heldBytes = 0;
    /** By part held: how many packets the stream has up to its end. */
    this.partEnds = [];
    /** By part held: the time up to which sound is known with the packet after it (`#needOfSound`). */
    this.soundEnds = [];
    /** Where the stream's clock stands after its last packet: the last packet's end. */
    this.end = clock.seconds();
    this.begin = this.end;
    /** The first packet with a payload, -1 while none is known; the times of the last two. */
    this.firstFull = -1;
    this.lastFull = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
    /** The clock's units at the end of the parts held: where the next part starts from. */
    this.units = clock.units;
    /** The damage of the first part that cannot join; the parts from it on are refused with it. */
    this.refusal = null;
    /** The part that last kept those after it from joining, -1 before there is one, and by part whether its bytes were found behind it. */
    this.gap = -1;
    this.found = null;
    /** Positions of the keyframes among the first `keysRead` packets. */
    this.keys = [];
    this.keysRead = 0;
  }

  get isWhole() { return this.held === this.parts.length; }

  /** The seconds a part has held so far, 0 while none is held. */
  get secondsOfPart() { return this.held ? (this.end - this.begin) / this.held : 0; }

  /** How many parts can be read: those before a damaged one. */
  get readable() { return this.refusal ? this.held : this.parts.length; }

  /** Room for `count` packets in all. */
  reserve(count) {
    if (count > this.#room) this.#resize(Math.min(this.#limit, Math.max(count, 2 * this.#room)));
  }

  #resize(room) {
    this.#room = room;
    for (const { width, bytes } of this.#buffers) bytes.resize(room * width);
  }

  /** The bytes of a part were found, though a part before it is missing: it need not be looked for again while that one is. */
  find(at) {
    this.found ??= new Uint8Array(this.parts.length);
    this.found[at] = 1;
  }

  /** Whether a part was found behind one that is still not held. */
  isFoundBehindGap(at) { return this.held <= this.gap && at > this.gap && this.found?.[at] === 1; }

  /** Write a packet at a place and advance the clock; it is the stream's once `join` counts it. */
  write(at, start, length, keyframe) {
    this.starts[at] = start;
    this.lengths[at] = length;
    this.times[at] = this.clock.seconds();
    this.keyframes[at] = keyframe ? 1 : 0;
    this.clock.advance(length);
  }

  /** The packets written up to `count` are the stream's: a part, or an `idx1`, joined whole. */
  join(count, part = null) {
    for (let at = this.count; at < count; at++) {
      if (!this.lengths[at]) continue;
      if (this.firstFull < 0) this.firstFull = at;
      this.lastFull = [this.lastFull[1], this.times[at]];
    }
    this.count = count;
    for (let from = this.spans.length * PACKETS_A_SPAN; from + PACKETS_A_SPAN <= count; from += PACKETS_A_SPAN) {
      this.spans.push(this.#spanOfEach(from, from + PACKETS_A_SPAN));
    }
    this.units = this.clock.units;
    this.end = this.clock.seconds();
    this.partEnds.push(count);
    this.soundEnds.push(this.lastFull[0]);
    if (!part) return;
    this.held += 1;
    this.heldBytes += part.end - part.start;
  }

  #spanOfEach(from, to) {
    let low = Number.POSITIVE_INFINITY, high = -1;
    for (let at = from; at < to; at++) {
      if (!this.lengths[at]) continue;
      low = Math.min(low, this.starts[at]);
      high = Math.max(high, this.starts[at] + this.lengths[at] - 1);
    }
    return { low, high };
  }

  /**
   * Where the first payload of the packets `from` to `to` (excluded) begins and the last ends. Every interval of a film asks, and
   * one of a picture with few keyframes reaches over all its packets, so whole spans are not gone over again.
   */
  spanOf(from, to) {
    const first = Math.ceil(from / PACKETS_A_SPAN), last = Math.floor(to / PACKETS_A_SPAN);
    if (first >= last) return this.#spanOfEach(from, to);
    let { low, high } = this.#spanOfEach(from, first * PACKETS_A_SPAN);
    const add = span => { low = Math.min(low, span.low); high = Math.max(high, span.high); };
    for (let span = first; span < last; span++) add(this.spans[span]);
    add(this.#spanOfEach(last * PACKETS_A_SPAN, to));
    return { low, high };
  }

  /** Forget the packets written of a part that does not join. */
  abandon() {
    this.clock.units = this.units;
    this.#resize(this.count);
  }

  /** The last packet whose time is at or before `seconds`, or 0. */
  atOrBefore(seconds) {
    return Math.max(0, firstWhere(0, this.count, at => this.times[at] > seconds) - 1);
  }

  /** How many of the first parts hold the packet at a place; null when those held are too few. */
  partsThrough(at) {
    if (at < this.count) return firstWhere(0, this.partEnds.length, part => this.partEnds[part] > at) + 1;
    return this.isWhole ? this.partEnds.length : null;
  }

  /** How many of the first parts a run that reads on to `seconds` needs, what FFmpeg reads ahead included. */
  partsToRead(seconds) {
    if (seconds === Number.POSITIVE_INFINITY) return this.isWhole ? this.partEnds.length : null;
    return this.partsThrough(this.atOrBefore(seconds) + READ_AHEAD_PACKETS);
  }

  /** How many packets the first `parts` parts hold. */
  countIn(parts) { return parts > 0 ? this.partEnds[parts - 1] : 0; }

  /**
   * How many parts to ask for, for a reading that reaches `seconds`: up to the part that holds the packets from there on, by the
   * seconds a part has held so far, and at least `further` more.
   * Parts that held no time say nothing of the next: as many again are asked for.
   */
  partsToAskFor(seconds, further) {
    const each = this.secondsOfPart;
    const reaching = each > 0 ? Math.floor((seconds - this.begin) / each) + 1 : 2 * this.held;
    return Math.min(this.readable, Math.max(this.held + further, reaching));
  }
}

/**
 * Read the index of one AVI.
 *
 * An OpenDML index is opened from its super indexes, which are checked whole, and its parts are read as intervals need them
 * (`AviIndex.cover`); `isWhole` reads every part of the pictures and sounds at once. An `idx1` is always read whole.
 *
 * @param {object} params
 * @param {(start: number, end: number) => Promise<Buffer>} params.read - Strict byte read.
 * @param {number} params.fileSize
 * @param {{ start: number, end: number }} params.movi - The first `movi` list (`start` at its type).
 * @param {{ start: number, end: number } | null} params.idx1 - The `idx1` chunk's payload, if any.
 * @param {Array<{ type: string, codecId: string, timeBase: number | null, sampleSize: number, blockAlign: number,
 *   startUnits: number, indexChunks: Array<{ start: number, end: number }> }>} params.streams - In stream-number order,
 *   as the stream headers declare them (`strh` sample size and start, `WAVEFORMATEX` block alignment).
 * @param {{ reserve?: (bytes: number) => boolean, release?: (bytes: number) => void }} params.allocation
 * @param {number} [params.portionBytes] - The torrent's piece: missing ranges with less than one between them are named as one.
 * @param {boolean} [params.isWhole]
 * @returns {Promise<AviIndex | null>} Null when the file states no index.
 */
export async function readAviIndex({ read, fileSize, movi, idx1, streams, allocation, portionBytes, isWhole = true }) {
  const useOpenDml = streams.some(stream => stream.indexChunks.length);
  if (!useOpenDml && !idx1) return null;
  if (streams.some(stream => isMedia(stream) && !(stream.timeBase > 0))) {
    throw new Statement("AVI stream time base is invalid.");
  }
  if (!useOpenDml) return readIdx1({ read, fileSize, movi, idx1, streams, allocation });
  const index = await openOpenDml({ read, fileSize, streams, allocation, portionBytes });
  if (isWhole) await index.cover({ sounds: index.media });
  return index;
}

/** FFmpeg reads the index of these streams only as far as an input states it; of the others none. */
const isMedia = stream => ["video", "audio"].includes(stream.type);

/** Whole entries of `unit` bytes, about one request at a time. */
async function* blocks(read, start, end, unit) {
  const step = Math.max(unit, Math.floor(READ_BYTES / unit) * unit);
  for (let at = start; at < end; at += step) {
    yield { at, bytes: await read(at, Math.min(end, at + step) - 1) };
  }
}

function reserve(allocation, count) {
  const bytes = count * ENTRY_BYTES;
  if (allocation?.reserve?.(bytes) === false) throw new IndexMemoryUnavailable(bytes);
  return bytes;
}

/**
 * A stream's clock as FFmpeg's AVI demuxer keeps it (avidec.c n8.1). The clock
 * counts units: bytes where the stream has a sample size, otherwise blocks of
 * the audio's `nBlockAlign` rounded up per packet (`get_duration`), otherwise
 * one per packet, an empty one included. A packet's time is its units, divided
 * by the sample size where there is one, times the time base. FFmpeg's header
 * rules decide the sample size and the block alignment it uses; they are taken
 * over exactly, since a time that disagrees with FFmpeg's moves the bytes a
 * seek asks for out of the ranges named (field 2026-10-08: a two-hour MP3 AVI
 * failed to seek at 384 s).
 */
function clockOf(stream) {
  // The header's sample size is a signed 32-bit field to FFmpeg; the start is
  // multiplied by it as read, before any correction, and a start beyond an hour
  // is discarded.
  const declared = (stream.sampleSize ?? 0) | 0;
  const startUnits = (stream.startUnits ?? 0) * stream.timeBase > 3600 ? 0 : stream.startUnits ?? 0;
  let sampleSize = stream.type === "video" || declared < 0 ? 0 : declared;
  let blockAlign = 0;
  if (stream.type === "audio") {
    blockAlign = stream.blockAlign > 0 ? stream.blockAlign : 0;
    if (sampleSize && blockAlign && sampleSize !== blockAlign) sampleSize = blockAlign;
    if (["aac", "flac", "mp2"].includes(stream.codecId) && blockAlign <= 4) blockAlign = 0;
    if ((stream.codecId === "aac" && (blockAlign === 1024 || blockAlign === 4096) && sampleSize === blockAlign) ||
      (stream.codecId === "mp3" && blockAlign === 1152 && sampleSize === 1152)) sampleSize = 0;
  }
  return {
    sampleSize,
    units: startUnits * Math.max(1, declared),
    advance(length) { this.units += sampleSize ? length : blockAlign ? Math.ceil(length / blockAlign) : 1; },
    seconds() { return stream.timeBase * (sampleSize ? Math.floor(this.units / sampleSize) : this.units); }
  };
}

/**
 * Where a stream's first frame is, in seconds: the time its clock gives its
 * first packet, before any packet is counted. The media info and the packet
 * index both read it from the clock, so the timeline start, the stream's entry
 * and the first packet's time are one number, whatever the sample size does to
 * the clock (torrent-tv/meta#502).
 *
 * @param {{ type: string, codecId?: string, timeBase: number | null, sampleSize?: number, blockAlign?: number, startUnits?: number }} stream
 * @returns {number | null} Null when the header states no time base.
 */
export function streamStartSeconds(stream) {
  return stream.timeBase > 0 ? clockOf(stream).seconds() : null;
}

async function readIdx1({ read, fileSize, movi, idx1, streams, allocation }) {
  if ((idx1.end - idx1.start) % IDX1_ENTRY_BYTES !== 0) throw new Statement("AVI packet index entry is truncated.");
  const counts = new Array(streams.length).fill(0);
  let first = null;
  // Entries are 16 bytes and blocks are a multiple of 16, so none straddles.
  let anyKeyframe = false;
  for await (const { at, bytes } of blocks(read, idx1.start, idx1.end, IDX1_ENTRY_BYTES)) {
    for (let offset = 0; offset < bytes.length; offset += IDX1_ENTRY_BYTES) {
      const id = streamOf(bytes.toString("ascii", offset, offset + 4), streams.length);
      if (id === null) continue;
      counts[id]++;
      if (bytes.readUInt32LE(offset + 4) & AVIIF_KEYFRAME) anyKeyframe = true;
      if (first === null && bytes.readUInt32LE(offset + 12) > 0) {
        first = { chunkId: bytes.toString("ascii", offset, offset + 4), offset: bytes.readUInt32LE(offset + 8), length: bytes.readUInt32LE(offset + 12), at: at + offset };
      }
    }
  }
  if (first === null) return null;
  // Offsets count from the `movi` type or from the start of the file; the one
  // that lands on the first entry's own chunk header is the file's convention.
  let base = null;
  for (const candidate of [movi.start, 0, movi.start + 4]) {
    const address = candidate + first.offset;
    if (address < movi.start + 4 || address + 8 + first.length > movi.end) continue;
    const head = await read(address, address + 7);
    if (head.toString("ascii", 0, 4) === first.chunkId && head.readUInt32LE(4) === first.length) { base = candidate; break; }
  }
  if (base === null) throw new Statement("AVI packet index has no valid offset base.");
  const held = reserve(allocation, counts.reduce((sum, count) => sum + count, 0));
  try {
    const packets = streams.map((stream, id) => new StreamPackets({ clock: clockOf(stream), limit: counts[id] }));
    packets.forEach((stream, id) => { stream.reserve(counts[id]); });
    const written = new Array(streams.length).fill(0);
    for await (const { bytes } of blocks(read, idx1.start, idx1.end, IDX1_ENTRY_BYTES)) {
      for (let offset = 0; offset < bytes.length; offset += IDX1_ENTRY_BYTES) {
        const chunkId = bytes.toString("ascii", offset, offset + 4);
        const id = streamOf(chunkId, streams.length);
        if (id === null) continue;
        const length = bytes.readUInt32LE(offset + 12);
        const start = base + bytes.readUInt32LE(offset + 8) + 8;
        if (length && (start < movi.start + 12 || start + length > movi.end)) throw new Statement("AVI indexed packet exceeds its media list.");
        // FFmpeg takes the index flag alone, and every entry as a keyframe
        // when no entry carries it (avi_read_idx1).
        const keyframe = !anyKeyframe || !!(bytes.readUInt32LE(offset + 4) & AVIIF_KEYFRAME);
        packets[id].write(written[id]++, start, length, keyframe);
      }
    }
    packets.forEach((stream, id) => { stream.join(written[id]); });
    return new AviIndex({ packets, media: mediaOf(streams), idx1Range: [idx1.start - 8, fileSize - 1], held, allocation });
  } catch (error) {
    allocation?.release?.(held);
    throw error;
  }
}

/** The numbers of the picture and sound streams. */
const mediaOf = streams => streams.flatMap((stream, id) => isMedia(stream) ? [id] : []);

/** The super indexes and all that is checked on them, before a part of any stream is read. */
async function openOpenDml({ read, fileSize, streams, allocation, portionBytes }) {
  const children = [], packets = [];
  for (const stream of streams) {
    const parts = [], chunks = [];
    for (const chunk of stream.indexChunks) {
      const header = await read(chunk.start, chunk.start + SUPER_HEADER_BYTES - 1);
      if (header[3] !== 0 || header.readUInt16LE(0) !== 4) {
        throw new Statement("AVI OpenDML super index structure is invalid.");
      }
      const count = header.readUInt32LE(4);
      if (count > Math.floor((chunk.end - chunk.start - SUPER_HEADER_BYTES) / SUPER_ENTRY_BYTES)) throw new Statement("AVI OpenDML index entry count exceeds its chunk.");
      const entries = chunk.start + SUPER_HEADER_BYTES;
      const table = count ? await read(entries, entries + count * SUPER_ENTRY_BYTES - 1) : Buffer.alloc(0);
      const firstPart = parts.length;
      for (let entry = 0; entry < count; entry++) {
        const offset = Number(table.readBigUInt64LE(entry * SUPER_ENTRY_BYTES)), size = table.readUInt32LE(entry * SUPER_ENTRY_BYTES + 8);
        if (!offset && !size) continue;
        if (!Number.isSafeInteger(offset) || size < PART_HEADER_BYTES || offset + size > fileSize) throw new Statement("AVI OpenDML child index exceeds the file.");
        parts.push({ start: offset, end: offset + size, entry });
      }
      chunks.push({ countAt: chunk.start + 4, count, firstPart, partCount: parts.length - firstPart });
    }
    for (const part of parts) children.push(part);
    const limit = parts.reduce((sum, part) => sum + Math.floor((part.end - part.start - PART_HEADER_BYTES) / PART_ENTRY_BYTES), 0);
    packets.push(new StreamPackets({ clock: clockOf(stream), limit: isMedia(stream) ? limit : 0, parts, chunks }));
  }
  requireSeparateChildren(children);
  return new AviIndex({ packets, media: mediaOf(streams), allocation, read, fileSize, portionBytes });
}

/** What a part's header states of its table, checked against the part's own bytes. */
function partHeaderOf(header, { start, end }, id, streamCount) {
  if (!/^ix[0-9]{2}$/.test(header.toString("ascii", 0, 4)) || header.readUInt32LE(4) + 8 !== end - start) {
    throw new Statement("AVI OpenDML child index size disagrees with its header.");
  }
  const words = header.readUInt16LE(8), subtype = header[10], type = header[11];
  const count = header.readUInt32LE(12), chunkId = header.toString("ascii", 16, 20);
  if (type !== 1 || !((subtype === 0 && words === 2) || (subtype === 1 && words === 3))) throw new Statement("AVI OpenDML standard index structure is invalid.");
  if (streamOf(chunkId, streamCount) !== id) throw new Statement("AVI OpenDML index refers to another stream.");
  if (count > Math.floor((end - start - PART_HEADER_BYTES) / (words * 4))) throw new Statement("AVI OpenDML index entry count exceeds its chunk.");
  const base = Number(header.readBigUInt64LE(20));
  if (!Number.isSafeInteger(base)) throw new Statement("AVI OpenDML address exceeds exact integer precision.");
  return { count, base, entryBytes: words * 4 };
}

/** Lets other work of the process run between two groups of reads, before a full one, and once small ones add up to one. */
class Turns {
  #started = 0;

  async before(count, isNextGroup) {
    this.#started += count;
    if (!isNextGroup && count < READS_TOGETHER && this.#started <= READS_TOGETHER) return;
    await new Promise(resolve => setImmediate(resolve));
    this.#started = count;
  }
}

/**
 * Reads in groups of at most `READ_BYTES` and `READS_TOGETHER` reads: every read of a group is started before one is awaited, all
 * of them have settled before the next group starts, and the event loop is left between two. The pieces are taken as they are
 * read, so very many are never held at once.
 *
 * @template {{ start: number, end: number }} Piece
 * @param {(start: number, end: number) => Promise<Buffer>} read
 * @param {Iterable<Piece>} pieces - Inclusive, each at most `READ_BYTES`.
 * @param {Turns} turns
 * @returns {AsyncGenerator<Array<{ piece: Piece, bytes?: Buffer, error?: unknown }>>} Each group's answers.
 */
async function* readTogether(read, pieces, turns) {
  const rest = pieces[Symbol.iterator]();
  let isNextGroup = false;
  for (let next = rest.next(); !next.done; isNextGroup = true) {
    const group = [];
    for (let bytes = 0; !next.done && group.length < READS_TOGETHER; next = rest.next()) {
      bytes += next.value.end - next.value.start + 1;
      if (group.length && bytes > READ_BYTES) break;
      group.push(next.value);
    }
    await turns.before(group.length, isNextGroup);
    const answers = await Promise.allSettled(group.map(({ start, end }) => read(start, end)));
    yield answers.map(({ status, value, reason }, position) => status === "fulfilled" ? { piece: group[position], bytes: value }
      : { piece: group[position], error: reason });
  }
}

/**
 * A part's table in whole entries, `READ_BYTES` at most at a time. The first block ends inside the part's own first
 * `READ_BYTES`, which is what is named of a part that is missing.
 */
function* tableBlocks(reading) {
  const { part, count, entryBytes } = reading;
  let room = READ_BYTES - PART_HEADER_BYTES;
  for (let entry = 0; entry < count; room = READ_BYTES) {
    const taken = Math.min(count - entry, Math.floor(room / entryBytes));
    const start = part.start + PART_HEADER_BYTES + entry * entryBytes;
    yield { reading, entry, taken, start, end: start + taken * entryBytes - 1 };
    entry += taken;
  }
}

/** The tables of parts whose headers were read. */
function* tablesOf(readings) {
  for (const reading of readings) yield* tableBlocks(reading);
}

/** What an ask is known by while the parts held do not answer it. The packets of one stream asked for within an interval are one ask. */
const nameOf = ({ keyframeOf, sounds, picture, from, to, packet }) => JSON.stringify([keyframeOf, sounds, picture, from, to, packet?.stream]);

/**
 * A child index is a chunk of the file, and two chunks share no byte. Refused
 * otherwise, so the packets listed are at most what the children's bytes carry,
 * however many entries the super indexes state.
 *
 * @param {{ start: number, end: number }[]} children - Of all streams, `end` excluded.
 */
function requireSeparateChildren(children) {
  const ordered = children.toSorted((left, right) => left.start - right.start);
  let reached = 0, shared = null;
  for (const child of ordered) {
    if (child.start < reached) shared ??= child.start;
    reached = Math.max(reached, child.end);
  }
  if (shared === null) return;
  const named = ordered.reduce((sum, child) => sum + child.end - child.start, 0);
  throw new Statement(`AVI OpenDML super index states ${ordered.length} child indexes of ${named} bytes in ${reached - ordered[0].start} bytes of the file: two share byte ${shared}.`);
}

/** The stream an entry belongs to; entries of no declared stream are skipped, as FFmpeg does. */
function streamOf(chunkId, streamCount) {
  if (!/^[0-9]{2}(db|dc|wb)$/.test(chunkId)) return null;
  const id = Number(chunkId.slice(0, 2));
  return id < streamCount ? id : null;
}

/**
 * The packets an AVI index states, and the index bytes FFmpeg reads to learn them.
 *
 * Of an OpenDML index each picture and sound stream holds its first parts, and `cover` reads the parts that an interval
 * needs (torrent-tv/meta#503). What is answered for an interval is taken from the fewest first parts that cover it, whatever
 * more is held, so the same interval always has the same answer. Streams of another kind are not read.
 */
class AviIndex {
  #idx1Range;
  #held;
  #allocation;
  #read;
  #fileSize;
  #reach;
  /** The last answer of `joinedPartRanges`. @type {{ parts: number[], reach: number, ranges: Array<[number, number]> } | null} */
  #joined = null;
  /** The last answer of `editsOf`, and by stream the one for its own parts and what it is made from. */
  #edits = null;
  #streamEdits = [];
  /**
   * By ask that the parts held do not answer: by stream, up to which part was asked for and how many more at least. Each time
   * those were read and are still too few, at least twice as many more are asked for, so that parts that always end just short
   * of an interval take a logarithmic number of rounds and not one each.
   *
   * @type {Map<string, Map<number, { upTo: number, further: number }>>}
   */
  #asked = new Map();
  #turns = new Turns();
  /** The one reading of parts in progress; it never rejects. */
  #reading = null;
  #isDisposed = false;

  constructor({ packets, media, idx1Range = null, held = 0, allocation, read, fileSize, portionBytes }) {
    this.packets = packets;
    /** The numbers of the picture and sound streams. */
    this.media = media;
    this.#idx1Range = idx1Range;
    this.#held = held;
    this.#allocation = allocation;
    this.#read = read;
    this.#fileSize = fileSize;
    this.#reach = portionBytes >= 1 && Number.isFinite(portionBytes) ? portionBytes : 1;
  }

  /** Whether the index is one of parts; an `idx1` is not. */
  get hasParts() { return this.#idx1Range === null; }

  get isWhole() { return this.media.every(id => this.packets[id].isWhole); }

  /** How many parts the pictures and sounds have. */
  get partCount() { return this.media.reduce((sum, id) => sum + this.packets[id].parts.length, 0); }

  /** What is held of the parts, and up to what time: the least clock of the streams not held whole, null when all are. */
  holdings() {
    const streams = this.media.map(id => this.packets[id]);
    const partial = streams.filter(stream => !stream.isWhole);
    return { parts: streams.reduce((sum, stream) => sum + stream.held, 0), bytes: streams.reduce((sum, stream) => sum + stream.heldBytes, 0),
      seconds: partial.length ? partial.reduce((least, stream) => Math.min(least, stream.end), Number.POSITIVE_INFINITY) : null };
  }

  /**
   * The fewest first parts of each stream that answer an ask, read when they are not held. It asks for one of:
   *
   * - `{ from, to, picture, streams, searchTo }`: the bytes of a run (`mediaRanges`), and those of a stream search to `searchTo`;
   * - `{ keyframeOf }`: the first keyframe of a picture. While none of its parts is held, the first part of every other stream is
   *   read and named with its first, though not waited for: a run needs them all, and asked for later they cost a round trip;
   * - `{ sounds, to }`: the packets of sounds up to a time and the one after it, or all of them without `to`;
   * - `{ packet: { stream, at }, to }`: the packet at a place.
   *
   * With `readAhead`, when parts are missing for it, all parts still missing are read and named, not only those it needs.
   * The error then has `readAhead`: `needed`, the ranges the same ask without it names, and `partSeconds`.
   *
   * @returns {Promise<number[]>} By stream number, how many parts; 0 for a stream not asked for.
   * @throws {BytesUnavailable} With `isIndex`: the missing ranges, together.
   */
  async cover(ask) {
    for (;;) {
      const plan = this.#planOf(ask);
      if (plan.parts) {
        // The packets of AC-3 are asked for one after another: those of an interval go on from one another.
        if (this.#asked.size && !ask.packet) this.#asked.delete(nameOf(ask));
        return plan.parts;
      }
      if (this.#reading) {
        // Another ask's reading: what it brought may be enough for this one.
        await this.#reading;
        continue;
      }
      const needed = this.#wantedOf(ask, plan.short);
      this.#reading = ask.readAhead
        ? this.#readParts(this.media.map(id => ({ id, upTo: this.packets[id].readable })), new Map(needed.map(({ id, upTo }) => [id, upTo])))
        : this.#readParts(needed);
      let outcome;
      try { outcome = await this.#reading; }
      finally { this.#reading = null; }
      const error = outcome.failure ?? outcome.refusal ?? this.#unavailable(outcome);
      if (!error) continue;
      // More parts are asked for than an interval may turn out to need, so one that could not be read may not matter; a damaged
      // part that does is refused by the plan.
      const { parts } = this.#planOf(ask);
      if (parts) return parts;
      // What was taken to be enough has joined and is not: more is needed of what is missing.
      if (error.readAhead?.needed.length === 0) continue;
      throw error;
    }
  }

  /** As `cover`, from the parts held alone: null when they are too few or the ask is refused. */
  partsHeldFor(ask) {
    try { return this.#planOf(ask).parts; }
    catch { return null; }
  }

  /** The parts that answer an ask, or what of it those held fall short of. Throws the refusal of a damaged part that it needs. */
  #planOf(ask) {
    const needs = this.#needsOf(ask);
    const short = needs.filter(need => need.parts === null);
    if (!short.length) {
      const parts = new Array(this.packets.length).fill(0);
      for (const need of needs) parts[need.stream] = need.parts;
      return { parts };
    }
    for (const { stream } of short) {
      const { refusal, held, readable } = this.packets[stream];
      if (refusal && held === readable) throw refusal;
    }
    return { parts: null, short };
  }

  /** Up to which part each stream is to be read for an ask that falls short. */
  #wantedOf(ask, short) {
    const name = nameOf(ask);
    let asked = this.#asked.get(name);
    if (!asked) this.#asked.set(name, asked = new Map());
    const wanted = short.map(({ stream: id, to }) => {
      const stream = this.packets[id];
      if (!stream.held) return { id, upTo: Math.min(1, stream.readable) };
      let last = asked.get(id);
      if (!last || stream.held >= last.upTo) {
        const further = last ? 2 * last.further : 1;
        asked.set(id, last = { further, upTo: stream.partsToAskFor(to, further) });
      }
      return { id, upTo: Math.min(last.upTo, stream.readable) };
    });
    if (ask.keyframeOf !== undefined && !this.packets[ask.keyframeOf].held) {
      for (const id of this.media) if (id !== ask.keyframeOf && !this.packets[id].held) wanted.push({ id, upTo: Math.min(1, this.packets[id].readable) });
    }
    return wanted;
  }

  /** What an ask needs of each stream: `parts` is null where those held are too few, and `to` how far it reaches. */
  #needsOf(ask) {
    const { to = Number.POSITIVE_INFINITY } = ask;
    if (ask.keyframeOf !== undefined) {
      const stream = this.packets[ask.keyframeOf];
      const keys = this.#keyframesOf(ask.keyframeOf);
      // Each time twice as far as the parts held reach.
      return [{ stream: ask.keyframeOf, to: 2 * stream.end - stream.begin, parts: stream.partsThrough(keys.length ? keys[0] : stream.count) }];
    }
    if (ask.packet) return [{ stream: ask.packet.stream, to, parts: this.packets[ask.packet.stream].partsThrough(ask.packet.at) }];
    if (ask.sounds) return ask.sounds.map(id => ({ stream: id, to, parts: this.#needOfSound(this.packets[id], to) }));
    const { last } = this.#spanOf(ask);
    return ask.streams.map(id => {
      const stream = this.packets[id];
      const own = id === ask.picture && last === null ? null : stream.partsToRead(last ?? to);
      const search = stream.partsToRead(ask.searchTo);
      return { stream: id, to: Math.max(last ?? to, ask.searchTo), parts: own === null || search === null ? null : Math.max(own, search) };
    });
  }

  /**
   * A sound packet lasts until the next one with a payload, and a decoder is given the first packet at or after the end of
   * its interval: that packet and the one after it are needed too, or the whole stream.
   */
  #needOfSound(stream, to) {
    const parts = firstWhere(0, stream.soundEnds.length, part => stream.soundEnds[part] >= to) + 1;
    if (parts <= stream.soundEnds.length) return parts;
    return stream.isWhole ? stream.partEnds.length : null;
  }

  /**
   * Read parts of some streams: their headers together, then the tables of those that follow the parts held without a gap. Each
   * joins whole once its table is read, also when a later one could not be, so it is not read again. The tables of parts
   * behind a gap are read only to learn which of their bytes are missing, so that one answer names all; those found are not
   * looked for again while the gap is there.
   *
   * @param {Array<{ id: number, upTo: number }>} wanted
   * @param {Map<number, number> | null} [neededUpTo] - By stream, up to which part the ask needs it, when more than that is read.
   * @returns {Promise<{ missing: Array<[number, number]>, needed: Array<[number, number]> | null, failure: unknown,
   *   refusal: IndexMemoryUnavailable | null, miss: (id: number, at: number, range: [number, number]) => void }>} `needed`: those
   *   missing of the parts the ask needs. It never rejects.
   */
  async #readParts(wanted, neededUpTo = null) {
    const outcome = { missing: [], needed: neededUpTo && [], failure: null, refusal: null,
      miss: (id, at, range) => {
        outcome.missing.push(range);
        if (at < neededUpTo?.get(id)) outcome.needed.push(range);
      } };
    const fail = (error, id, at, range) => {
      if (isUnavailable(error)) outcome.miss(id, at, range);
      else outcome.failure ??= error;
    };
    /**
     * By stream: the parts that may join, in order, the place of the next to, the number of the first part that may not, and the
     * damage met there.
     */
    const joining = new Map(wanted.map(({ id }) => [id, { queue: [], next: 0, gapAt: Number.POSITIVE_INFINITY, missingAt: null, damage: null }]));
    const readings = [];
    const takeHeader = (id, at, bytes, error) => {
      const line = joining.get(id), part = this.packets[id].parts[at];
      if (error) fail(error, id, at, [part.start, Math.min(part.end, part.start + READ_BYTES) - 1]);
      if (error && isUnavailable(error)) line.missingAt = part.start;
      const reading = error ? null : this.#partReading(id, at, bytes, line, outcome);
      if (!reading) {
        if (at < line.gapAt) this.packets[id].gap = line.gapAt = at;
        return;
      }
      if (at < line.gapAt) line.queue.push(reading);
      if (reading.count) readings.push(reading);
      else if (at > line.gapAt) this.packets[id].find(at);
    };
    try {
      for await (const answers of readTogether(this.#read, this.#headersOf(wanted, joining, outcome), this.#turns)) {
        for (const { piece: { id, from, count, start }, bytes, error } of answers) {
          if (error && count > 1) {
            // Which of them is missing is told by reading each.
            for await (const each of readTogether(this.#read, this.#headersIn(id, from, count, joining.get(id), outcome), this.#turns)) {
              for (const one of each) takeHeader(id, one.piece.from, one.bytes, one.error);
            }
            continue;
          }
          for (let at = from; at < from + count; at++) {
            const offset = this.packets[id].parts[at].start - start;
            takeHeader(id, at, bytes?.subarray(offset, offset + PART_HEADER_BYTES), error);
          }
        }
      }
      for (const id of joining.keys()) this.#joinRead(id, joining.get(id));
      for await (const answers of readTogether(this.#read, tablesOf(readings), this.#turns)) {
        for (const answer of answers) this.#takeTable(answer, joining, fail, outcome);
      }
      for (const [id, { queue, next, damage }] of joining) {
        // Damage met in a header counts once every part before it has joined.
        const stream = this.packets[id];
        if (damage && next === queue.length && stream.held === damage.at) stream.refusal ??= damage.error;
      }
    } catch (error) {
      outcome.failure ??= error;
    } finally {
      for (const line of joining.values()) this.#letGo(line);
    }
    return outcome;
  }

  /** The headers to read of the parts wanted; parts that touch, as one read of at most `READ_BYTES`. */
  *#headersOf(wanted, joining, outcome) {
    for (const { id, upTo } of wanted) {
      const stream = this.packets[id], line = joining.get(id);
      let run = null;
      for (let at = stream.held; at < upTo; at++) {
        if (stream.isFoundBehindGap(at)) {
          line.gapAt = Math.min(line.gapAt, at);
          continue;
        }
        if (this.#isMissingToo(id, at, line, outcome)) continue;
        const { start } = stream.parts[at], end = start + PART_HEADER_BYTES - 1;
        if (run && run.from + run.count === at && stream.parts[at - 1].end === start && end - run.start < READ_BYTES) {
          run.count += 1;
          run.end = end;
          continue;
        }
        if (run) yield run;
        run = { id, from: at, count: 1, start, end };
      }
      if (run) yield run;
    }
  }

  /** The headers of `count` parts from one on, each a read of its own. */
  *#headersIn(id, from, count, line, outcome) {
    for (let at = from; at < from + count; at++) {
      if (this.#isMissingToo(id, at, line, outcome)) continue;
      const { start } = this.packets[id].parts[at];
      yield { from: at, start, end: start + PART_HEADER_BYTES - 1 };
    }
  }

  /**
   * Whether a part is named as missing without being looked for: one less than half a torrent piece after a part found missing
   * in an earlier group. Bytes come in pieces, so very many small parts in few pieces do not cost a refused read each, each time.
   */
  #isMissingToo(id, at, { missingAt }, outcome) {
    const { start, end } = this.packets[id].parts[at];
    if (missingAt === null || start < missingAt || start - missingAt >= this.#reach / 2) return false;
    outcome.miss(id, at, [start, Math.min(end, start + READ_BYTES) - 1]);
    return true;
  }

  /** What a header read states, its memory reserved when the part may join; null, with the reason noted, when it is not to be read. */
  #partReading(id, at, header, line, outcome) {
    const part = this.packets[id].parts[at], mayJoin = at < line.gapAt;
    let stated;
    try { stated = partHeaderOf(header, part, id, this.packets.length); }
    catch (error) {
      if (mayJoin) line.damage = { at, error };
      else this.packets[id].find(at);
      return null;
    }
    const reading = { id, at, part, ...stated, written: 0, found: 0, reserved: 0 };
    if (!mayJoin) return reading;
    try { reading.reserved = reserve(this.#allocation, stated.count); }
    catch (refusal) {
      outcome.refusal ??= refusal;
      return null;
    }
    return reading;
  }

  /** One block of a part's table: written when the part is the next to join, else only known to be there or missing. */
  #takeTable({ piece: { reading, entry, taken, start, end }, bytes, error }, joining, fail, outcome) {
    const line = joining.get(reading.id), stream = this.packets[reading.id];
    if (error) fail(error, reading.id, reading.at, [start, end]);
    else reading.found += taken;
    // Behind a gap, or behind a part that did not join.
    if (line.queue[line.next] !== reading) {
      if (reading.found === reading.count) stream.find(reading.at);
      return;
    }
    try {
      if (this.#isDisposed) throw new Error("Packet records were released.");
      if (!error) this.#writeEntries(reading, entry, bytes);
    } catch (damage) {
      if (damage instanceof Statement) stream.refusal = damage;
      else outcome.failure ??= damage;
      this.#letGo(line);
      return;
    }
    if (!error) {
      this.#joinRead(reading.id, line);
      return;
    }
    stream.gap = reading.at;
    // Parts without entries after it have no table to be found by.
    for (let place = line.next + 1; place < line.queue.length; place++) if (!line.queue[place].count) stream.find(line.queue[place].at);
    this.#letGo(line);
  }

  /** Write entries of the part that is next to join. */
  #writeEntries(reading, entry, bytes) {
    const { count, base, entryBytes } = reading;
    const stream = this.packets[reading.id];
    if (entry === 0) stream.reserve(stream.count + count);
    for (let offset = 0; offset < bytes.length; offset += entryBytes) {
      const start = base + bytes.readUInt32LE(offset);
      const encoded = bytes.readUInt32LE(offset + 4), length = encoded & 0x7fffffff;
      if (length && (start < 8 || start + length > this.#fileSize)) throw new Statement("AVI OpenDML packet exceeds the file.");
      stream.write(stream.count + reading.written++, start, length, !(encoded & 0x80000000));
    }
  }

  /**
   * The next parts of a queue whose tables are read whole join their stream. The queue keeps its parts and a place in it: taken
   * off its head, each of very many parts would move all those after it.
   */
  #joinRead(id, line) {
    const stream = this.packets[id], { queue } = line;
    for (; line.next < queue.length && queue[line.next].written === queue[line.next].count; line.next++) {
      const { part, count, reserved } = queue[line.next];
      stream.join(stream.count + count, part);
      this.#held += reserved;
    }
  }

  /** The parts left in a queue do not join: what was written and reserved of them is given back. */
  #letGo(line) {
    const { queue } = line;
    if (line.next === queue.length) return;
    this.packets[queue[line.next].id].abandon();
    for (; line.next < queue.length; line.next++) this.#allocation?.release?.(queue[line.next].reserved);
  }

  /** The missing ranges of the index as one error, or null where there are none. */
  #unavailable({ missing, needed }) {
    if (!missing.length) return null;
    const ranges = unionInclusive(missing, this.#reach);
    return Object.assign(new BytesUnavailable(ranges[0][0], ranges[0][1], 0, ranges), { isIndex: true },
      needed && { readAhead: { needed: unionInclusive(needed, this.#reach), partSeconds: this.#partSeconds() } });
  }

  /** How much film one part has covered so far, in the stream whose parts are longest; 0 when none is held or they hold no time. */
  #partSeconds() {
    return this.media.reduce((longest, id) => Math.max(longest, this.packets[id].secondsOfPart), 0);
  }

  /**
   * Positions of a stream's keyframes, ascending; each packet is looked at once, because every interval of the film asks for
   * them (each segment of each output).
   */
  #keyframesOf(stream) {
    const packets = this.packets[stream];
    for (; packets.keysRead < packets.count; packets.keysRead++) {
      if (packets.keyframes[packets.keysRead] && packets.lengths[packets.keysRead]) packets.keys.push(packets.keysRead);
    }
    return packets.keys;
  }

  /**
   * Whether the parts held state any keyframe of a stream. Asked for every segment while a map
   * is turned into bytes; answered from the times it built a list of every
   * keyframe of the film each time, 6.1 s at once on Home Assistant
   * (torrent-tv/meta#178).
   */
  hasKeyframes(stream) {
    return this.#keyframesOf(stream).length > 0;
  }

  /** Keyframe times of a stream, ascending, as far as it is held. */
  keyframeTimes(stream) {
    const packets = this.packets[stream];
    return Array.from(this.#keyframesOf(stream), at => packets.times[at]);
  }

  /**
   * The span of time a reader of `[from, to)` needs of every stream. The picture is taken from the keyframe two keyframes before
   * `from`, the same margin the Matroska reading keeps in Cue points, to the keyframe that follows the one after `to`; where the
   * whole stream has none there, to the end of the film (`Infinity`), and null while the parts held do not tell.
   */
  #spanOf({ from, to, picture }) {
    if (picture === null) return { first: from, last: to };
    const video = this.packets[picture];
    const keys = this.#keyframesOf(picture);
    if (!keys.length) {
      if (video.isWhole) throw new Statement("AVI picture index states no keyframe.");
      return { first: null, last: null };
    }
    // The first keyframe at or after a time, by halving: keyframe times ascend.
    const firstAtOrAfter = seconds => firstWhere(0, keys.length, at => video.times[keys[at]] >= seconds);
    const atOrAfterFrom = firstAtOrAfter(from);
    const before = atOrAfterFrom < keys.length && video.times[keys[atOrAfterFrom]] === from ? atOrAfterFrom : atOrAfterFrom - 1;
    const next = firstAtOrAfter(to) + 1;
    return { first: video.times[keys[Math.max(0, before - 2)]],
      last: next < keys.length ? video.times[keys[next]] : video.isWhole ? Number.POSITIVE_INFINITY : null };
  }

  /**
   * The payload bytes a reader of `[from, to)` needs from each stream, of an interval that the parts held cover (`cover`).
   *
   * Every selected stream is taken over the same span of time (`#spanOf`), so an interleave that places sound ahead of or behind
   * its picture is covered in either direction. Each stream then runs on for
   * the packets FFmpeg reads ahead (`READ_AHEAD_PACKETS`).
   *
   * @param {{ from: number, to: number, picture: number | null, streams: number[] }} params
   * @returns {Array<[number, number]>}
   */
  mediaRanges({ from, to, picture, streams }) {
    const { first, last } = this.#spanOf({ from, to, picture });
    const ranges = [];
    for (const stream of streams) {
      const packets = this.packets[stream];
      if (!packets?.count) continue;
      const start = packets.atOrBefore(first);
      let end = packets.count - 1;
      if (Number.isFinite(last)) end = Math.min(end, packets.atOrBefore(last) + READ_AHEAD_PACKETS);
      const { low, high } = packets.spanOf(start, end + 1);
      if (high >= 0) ranges.push([low - 8, high]);
    }
    return ranges;
  }

  /** Where the first packet of each stream begins in its first `parts` parts, header included. */
  firstPackets(parts) {
    return this.packets.flatMap((packets, id) => {
      const at = packets.firstFull;
      return at >= 0 && (!this.hasParts || at < packets.countIn(parts[id])) ? [[packets.starts[at] - 8, packets.starts[at] + 7]] : [];
    });
  }

  /**
   * The index bytes of the first `parts` parts of each stream, parts with no more than `reach` bytes between them as one range.
   * Every interval of the film asks, and mostly further on than the one before: only the parts past the last answer's are added
   * to it, so that very many parts are not gone over again for each.
   */
  joinedPartRanges(parts, reach) {
    const last = this.#joined;
    const goesOn = last?.reach === reach && parts.every((count, id) => count >= last.parts[id]);
    const added = this.packets.flatMap((stream, id) => stream.parts.slice(goesOn ? last.parts[id] : 0, parts[id])
      .map(({ start, end }) => [start, end - 1]));
    if (!goesOn || added.length) this.#joined = { parts, reach, ranges: unionInclusive([...(goesOn ? last.ranges : []), ...added], reach) };
    return this.#joined.ranges;
  }

  /** The index bytes of everything held. */
  get indexRanges() { return this.partRanges(this.packets.map(stream => stream.held)); }

  /** The index bytes FFmpeg loads at open: the `idx1` to the end of the file, or the first `parts` parts of each stream. */
  partRanges(parts) {
    if (!this.hasParts) return [this.#idx1Range];
    return this.packets.flatMap((stream, id) => stream.parts.slice(0, parts[id]).map(({ start, end }) => [start, end - 1]));
  }

  /**
   * What FFmpeg is to read in the super indexes in place of the file's own bytes, so that it loads the first `parts` parts of
   * each stream and asks for no other: the number of entries in use, 0 for a stream that is neither picture nor sound.
   * A number that stays as it is has no edit. Worked out once for each number of parts; the edits of very many super indexes
   * that are told no entry are made once for all.
   *
   * @returns {ReadonlyArray<{ start: number, bytes: Buffer }>} By position, and apart.
   */
  editsOf(parts) {
    if (!this.#edits || parts.some((count, id) => count !== this.#edits.parts[id])) {
      this.#edits = { parts, edits: [].concat(...this.packets.map((_, id) => this.#editsOfStream(id, parts[id]))) };
    }
    return this.#edits.edits;
  }

  #editsOfStream(id, count) {
    const stream = this.packets[id];
    const isRead = this.media.includes(id);
    this.#streamEdits[id] ??= (() => {
      // A super index of a stream that is read but that names no part is left as it is.
      const chunks = stream.chunks.filter(chunk => isRead ? chunk.partCount : chunk.count);
      return { count: null, edits: null, chunks, none: chunks.map(({ countAt }) => ({ start: countAt, bytes: NO_ENTRIES })) };
    })();
    const made = this.#streamEdits[id];
    if (made.count === count) return made.edits;
    const { chunks, none } = made;
    // The first super index that is not told whole.
    const at = isRead ? firstWhere(0, chunks.length, place => chunks[place].firstPart + chunks[place].partCount > count) : 0;
    const taken = at < chunks.length && isRead ? count - chunks[at].firstPart : 0;
    made.count = count;
    made.edits = none.slice(at);
    if (taken > 0) {
      const bytes = Buffer.alloc(4);
      // An entry that names no part is passed over, so the number reaches to the last part's own entry.
      bytes.writeUInt32LE(stream.parts[count - 1].entry + 1);
      made.edits[0] = { start: chunks[at].countAt, bytes };
    }
    return made.edits;
  }

  dispose() {
    this.#isDisposed = true;
    if (!this.#held) return;
    this.#allocation?.release?.(this.#held);
    this.#held = 0;
  }
}
