/**
 * @file AVI container — RIFF.
 *
 * Stream declarations, and from the index alone (`idx1` or OpenDML) the
 * keyframes and the original bytes a run needs: FFmpeg reads an indexed AVI
 * from the file itself (`avi-index.js`, torrent-tv/meta#151). Packets are
 * reassembled only for an AVI that states no index.
 */

import { stripTrailingNuls } from "./container-text.js";
import { unionInclusive } from "../../../utils/byte-ranges.js";
import { FFMPEG_STREAM_SEARCH_SECONDS } from "./ffmpeg-stream-search.js";
import { Container } from "./Container.js";
import { MPEG4_FOURCCS } from "../tracks/codec-names.js";
import { VideoTrack } from "../tracks/VideoTrack.js";
import { AudioTrack } from "../tracks/AudioTrack.js";
import { ContainerTrack } from "../tracks/ContainerTrack.js";
import { PacketIndex } from "./PacketIndex.js";
import { IndexMemoryUnavailable } from "./memory-unavailable.js";
import { readAviIndex, streamStartSeconds } from "./avi-index.js";
import { isUnavailable } from "./unavailable.js";
import { Mpeg4PictureTiming } from "./mpeg4-picture-timing.js";
import { FPS_SOURCE } from "./picture-rate.js";
import { MpegElementaryIndex } from "./mpeg-elementary-index.js";
import { ac3Frame } from "./ac3-frame.js";
import { RetainedReads } from "./RetainedReads.js";
import { OutsideReadableEdges, edgeReader, emptyWorkTags, text, textList, yearOf } from "./work-tags.js";
import { Statement } from "../../../utils/own-words.js";

/** FFmpeg's input buffer, filled ahead of what its demuxer parses (`IO_BUFFER_SIZE`, libavformat/aviobuf.c n8.1). */
const FFMPEG_INPUT_BUFFER_BYTES = 32768;
/** Of a file with a super index: the number of a stream in the name of its chunks has two digits. */
const MAX_STREAMS = 100;
/** Picture codecs whose every picture stands alone, so decoding order is showing order. */
const INTRA_PICTURE_CODECS = new Set(["MJPG", "JPEG", "DIB ", "\0\0\0\0", "I420", "YV12", "YUY2", "UYVY"]);
const MPEG_AUDIO_CODECS = new Set(["mp1", "mp2", "mp3"]);
const NAL_CODECS = new Map([["H264", "h264"], ["X264", "h264"], ["AVC1", "h264"], ["HEVC", "hevc"], ["H265", "hevc"]]);

export class AviContainer extends Container {
  #headers = null;
  #tracks = null;
  #packets = null;
  /**
   * The sound packets an index states: their table and, by track, how far it has been written. It grows with the parts of the
   * index that intervals need; `#packets` is the same table once it is complete.
   *
   * @type {{ packets: PacketIndex, tracks: Map<number, { parts: number, at: number, last: number, counted: number }> } | null}
   */
  #sound = null;
  /** The growing of that table in progress, so two asks write a packet once. */
  #soundGrowing = null;
  /** The bytes that table was refused, for which track and up to which part, while memory still could not hold them. */
  #soundRefused = null;
  #scan = null;
  #declarations = null;
  #workTags = null;
  /** The index alone: undefined until read, null when the file states none. */
  #index = undefined;
  /** The index while it is being read, so two asks read it once. */
  #indexReading = null;
  /** When the index was first asked for, and what has been said of how much of it is held (`takeIndexNotes`). */
  #indexAskedAt = null;
  #hasSaidCovered = false;
  #hasSaidWhole = false;
  #indexNotes = [];
  /** The packets FFmpeg's stream search reads, once the index covers them. */
  #searchRanges = null;
  #layout = null;
  /** The first RIFF's `idx1`: undefined until looked for, null when there is none. */
  #idx1Chunk = undefined;

  async #readHeaders() {
    if (this.#headers) return this.#headers;
    this.#declarations ??= new RetainedReads(this.packetMemory);
    const head = await this.readRange(0, Math.min(11, this.fileSize - 1));
    if (!isAvi(head)) throw new Statement("AVI RIFF header is absent.");
    const end = 8 + head.readUInt32LE(4);
    if (end > this.fileSize || end < 12) throw new Statement("AVI RIFF size is invalid.");
    const lists = await riffChunks(this.readRange, 12, end, "hdrl");
    const hdrl = lists.find(chunk => chunk.id === "LIST" && chunk.type === "hdrl");
    if (!hdrl) throw new Statement("AVI stream header list is absent.");
    const chunks = await riffChunks(this.readRange, hdrl.start + 4, hdrl.end);
    const main = chunks.find(chunk => chunk.id === "avih");
    const avih = main ? await this.#declarations.read(main.start, main.end - 1, this.readRange) : null;
    if (avih && avih.length < 20) throw new Statement("AVI main header is truncated.");
    const streams = [];
    const declarations = chunks.filter(chunk => chunk.id === "LIST" && chunk.type === "strl");
    for (const list of declarations) {
      const children = await riffChunks(this.readRange, list.start + 4, list.end);
      const fields = {};
      fields.codecRanges = [];
      fields.indexChunks = children.filter(chunk => chunk.id === "indx");
      if (fields.indexChunks.length && declarations.length > MAX_STREAMS) {
        throw new Statement(`AVI states ${declarations.length} streams; the numbers of its chunks name ${MAX_STREAMS} at most.`);
      }
      for (const chunk of children) {
        if (!["strh", "strf", "strn", "strd"].includes(chunk.id)) continue;
        fields[chunk.id] = chunk.end > chunk.start
          ? await this.#declarations.read(chunk.start, chunk.end - 1, this.readRange) : Buffer.alloc(0);
        if (["strh", "strf", "strd"].includes(chunk.id) && chunk.end > chunk.start) fields.codecRanges.push([chunk.start, chunk.end - 1]);
      }
      if (!fields.strh || fields.strh.length < 48 || !fields.strf) throw new Statement("AVI stream declaration is incomplete.");
      streams.push(fields);
    }
    this.#headers = { avih, streams };
    return this.#headers;
  }
  get formatName() {
    return "avi";
  }
  /** The parts of an index whose tables could not all be read are let go (`AviIndex`). */
  get givesBackRefused() { return true; }
  /**
   * What the file states about the work, from the `LIST INFO` chunk of the
   * RIFF (Microsoft, "Multimedia Programming Interface and Data
   * Specifications 1.0", INFO list): `INAM` the title, `IGNR` the genre,
   * `ICRD` the creation date, `ISBJ` the subject, `ICMT` comments.
   *
   * Looked for among the top-level chunks before `movi`, where writers put it;
   * walking past `movi` would read the header of what follows it, which lies
   * wherever the film ends. The specification states no character set, so a
   * value that is not valid UTF-8 is left out rather than shown garbled.
   *
   * @param {(start: number, end: number) => boolean} mayFetch
   * @returns {Promise<import("./work-tags.js").WorkTags>}
   */
  async readWorkTags(mayFetch) {
    if (this.#workTags) return this.#workTags;
    const tags = emptyWorkTags();
    const head = await this.readRange(0, Math.min(11, this.fileSize - 1));
    if (!isAvi(head)) throw new Statement("AVI RIFF header is absent.");
    const end = Math.min(this.fileSize, 8 + head.readUInt32LE(4));
    const read = edgeReader(this.readRange, mayFetch, isUnavailable);
    try {
      const top = await riffChunks(read, 12, end, "movi");
      const info = top.find((chunk) => chunk.id === "LIST" && chunk.type === "INFO");
      const fields = new Map();
      for (const field of info ? await riffChunks(read, info.start + 4, info.end) : []) {
        if (field.end <= field.start || fields.has(field.id)) continue;
        const value = (await read(field.start, field.end - 1)).toString("utf8");
        // U+FFFD is what the decoder puts where the bytes were not UTF-8.
        if (!value.includes(String.fromCodePoint(0xfffd))) fields.set(field.id, text(value));
      }
      tags.title = fields.get("INAM") ?? null;
      tags.genres = textList([fields.get("IGNR")]);
      tags.year = yearOf(fields.get("ICRD"));
      tags.description = fields.get("ISBJ") ?? fields.get("ICMT") ?? null;
    } catch (error) {
      if (!(error instanceof OutsideReadableEdges)) throw error;
      tags.outsideEdges = true;
    }
    tags.trackTitles = await this.trackTitlesForWork();
    if (!tags.outsideEdges) this.#workTags = tags;
    return tags;
  }


  /**
   * The first RIFF's `movi` list, found without reading past it: the chunk
   * after `movi` lies where the first RIFF ends, which on a cold start is a
   * piece of its own off the swarm.
   */
  async #topLevel() {
    if (this.#layout) return this.#layout;
    const header = await this.readRange(0, 11);
    const end = 8 + header.readUInt32LE(4);
    const before = await riffChunks(this.readRange, 12, end, "movi");
    const movi = before.find(chunk => chunk.id === "LIST" && chunk.type === "movi");
    if (!movi) throw new Statement("AVI media list is absent.");
    this.#layout = { movi, end, before };
    return this.#layout;
  }

  /**
   * The first RIFF's `idx1` chunk, which follows `movi`. Read only for a file
   * with no OpenDML index, as FFmpeg reads it: a loaded OpenDML index marks
   * the index loaded and `avi_load_index` is not called (avidec.c n6.1 and
   * n8.1, `read_odml_index`). Looked for on every file, it cost a cold
   * two-hour OpenDML AVI a round trip to the swarm: its index's own piece was
   * asked for 4.4 s later than it could have been (Home Assistant 2026-10-12,
   * torrent-tv/meta#178).
   */
  async #idx1() {
    if (this.#idx1Chunk !== undefined) return this.#idx1Chunk;
    const { movi, end, before } = await this.#topLevel();
    const after = movi.end + ((movi.end - movi.start) & 1);
    const chunks = [...before, ...(after < end ? await riffChunks(this.readRange, after, end) : [])];
    this.#idx1Chunk = chunks.find(chunk => chunk.id === "idx1") ?? null;
    return this.#idx1Chunk;
  }

  /**
   * What the index states, read once; null when the file states no index.
   * A shortage of bytes or memory is thrown and nothing is kept, so the next
   * read starts again from the index (the index is small and read in requests).
   * Of an OpenDML index only the super indexes are read here: its parts are
   * read by `#cover` as intervals need them (torrent-tv/meta#503).
   */
  async #readIndex() {
    this.#indexAskedAt ??= performance.now();
    if (this.#index !== undefined) return this.#index;
    // One reading for every asker: a read of the picture's ranges may now be
    // answered beside the sound's table (`answersWithoutReading`), and two
    // asks at once would each read the index and each hold its memory.
    this.#indexReading ??= this.#readIndexOnce().finally(() => { this.#indexReading = null; });
    return this.#indexReading;
  }

  /**
   * Whether `statement` is answered from what this container has already
   * read, without reading or parsing anything more — so it may be answered
   * beside a read of the same file still in progress
   * (`ContainerOrchestrator.inspect`). Field r38 (Home Assistant, 2026-10-14):
   * the picture's first input waited about 4 s behind the sound's packet table
   * of the whole film, which it does not use — its ranges are named from the
   * index alone (`readSourceRanges`), while the table is the sound's
   * (`readPacketIndex`), built in portions that give the thread back
   * (torrent-tv/meta#178).
   *
   * Once the index has been read, so have the tracks and the place of `movi`
   * it was read with, and the picture's statements read nothing else. Of an
   * OpenDML index the parts that the interval needs must have been read too.
   *
   * @param {string} statement
   * @param {{ from?: number, to?: number, trackIds?: number[] } | null} [interval]
   * @returns {boolean}
   */
  answersWithoutReading(statement, interval = null) {
    if (statement === "media-info") return Boolean(this.mediaInfo);
    if (statement !== "source-navigation" && statement !== "source-ranges") return false;
    if (this.#isSoundOfParts(interval) && statement === "source-navigation") return true;
    if (this.#index === undefined) return false;
    if (!this.#index?.hasParts) return true;
    if (statement === "source-ranges") return isInterval(interval) && this.#index.partsHeldFor(this.#rangesAskOf(interval)) !== null;
    const picture = ContainerTrack.firstUsable(this.#tracks, "video");
    return !picture || this.#index.partsHeldFor({ keyframeOf: picture.trackNumber }) !== null;
  }

  /** Whether an interval is one of sound alone in a file whose index is in parts, by what has been read of it. */
  #isSoundOfParts(interval) {
    if (!this.#tracks || !this.#headers?.streams.some(stream => stream.indexChunks.length)) return false;
    const picture = ContainerTrack.firstUsable(this.#tracks, "video");
    return Boolean(picture && interval?.trackIds?.length && !interval.trackIds.includes(picture.trackNumber));
  }

  /** What `readSourceRanges` asks of the index: every picture and sound stream, whichever the run outputs. */
  #rangesAskOf({ from, to, readAhead }) {
    return { from, to, readAhead, picture: ContainerTrack.firstUsable(this.#tracks, "video")?.trackNumber ?? null,
      streams: this.#index.media, searchTo: FFMPEG_STREAM_SEARCH_SECONDS };
  }

  /** The tracks an interval asks for, when it is one AC-3 sound: its frames are assembled for each interval. */
  #ac3Of(interval) {
    if (!interval?.trackIds?.length) return null;
    const selected = (this.#tracks ?? []).filter(track => interval.trackIds.includes(track.trackNumber));
    return selected.length === 1 && selected[0].type === "audio" && selected[0].codecId === "ac3" ? selected[0] : null;
  }

  /** What an interval's sounds ask of the index; of every sound, and to its end, where the interval does not say. */
  #soundsAskOf(interval) {
    const sounds = (this.#tracks ?? []).filter(track => track.type === "audio" && (!interval?.trackIds?.length || interval.trackIds.includes(track.trackNumber)));
    return { sounds: sounds.map(track => track.trackNumber), to: isInterval(interval) ? interval.to : undefined, readAhead: interval?.readAhead };
  }

  /**
   * Of how many parts of the index the sounds of an interval were stated, and how many the pictures and sounds have; null for a
   * file whose index is not in parts.
   *
   * @returns {{ stated: number, total: number } | null}
   */
  soundIndexPartsOf(interval) {
    const parts = this.#index?.hasParts ? this.#index.partsHeldFor(this.#soundsAskOf(interval)) : null;
    return parts && { stated: sumOf(parts), total: this.#index.partCount };
  }

  /** The parts of the index that answer an ask, read when they are not held; what the log is to say of them is kept. */
  async #cover(index, ask) {
    try {
      const parts = await index.cover(ask);
      if (ask.keyframeOf === undefined) await this.#noteIndex(index, true);
      return parts;
    } finally {
      await this.#noteIndex(index, false);
    }
  }

  /** Note how much of the index is held: when it first covers an interval and when it is whole, each once. */
  async #noteIndex(index, coversInterval) {
    if (!index.hasParts || this.#hasSaidWhole) return;
    const { isWhole } = index;
    if (!isWhole && (!coversInterval || this.#hasSaidCovered)) return;
    this.#hasSaidCovered = true;
    this.#hasSaidWhole = isWhole;
    const note = { ...index.holdings(), total: index.partCount, askedMs: performance.now() - this.#indexAskedAt };
    const { durationSeconds } = await this.readMediaInfo();
    this.#indexNotes.push({ ...note, seconds: note.seconds ?? durationSeconds, durationSeconds });
  }

  /**
   * What the log has not said yet of how much of the index is held, and up to which second of the film.
   *
   * @returns {Array<{ parts: number, total: number, bytes: number, seconds: number | null, durationSeconds: number | null, askedMs: number }>}
   */
  takeIndexNotes() { return this.#indexNotes.splice(0); }

  /**
   * Whether reading the sound's packet table now would wait for it to be
   * built: the index is read, the table is not, and no refusal of memory for
   * it stands. A reader with other work may go on with it instead. Field r42
   * (Home Assistant, 2026-10-14): the download map waited 3.2 s for the
   * table, between the soundtrack's first segment and the picture's next
   * ones, and the swarm was asked for the picture's next piece only after it
   * (torrent-tv/meta#178). The table grows with the index (torrent-tv/meta#503),
   * so this is said of the interval asked for: where parts of the index are
   * missing for it, reading names them and builds nothing.
   */
  packetTableWouldWait(interval = null) {
    if (!this.#index || this.#packets || this.#scan || this.#ac3Of(interval)) return false;
    const ask = this.#soundsAskOf(interval), parts = this.#index.partsHeldFor(ask);
    if (!parts || ask.sounds.every(id => this.#soundPartsOf(id) >= parts[id])) return false;
    return !this.#refusedSound(parts);
  }

  /** How many parts of the index the sound table holds of a track; -1 before it is begun. */
  #soundPartsOf(id) { return this.#sound?.tracks.get(id).parts ?? -1; }

  /** The refusal of memory that stands for a table of these parts, if any. */
  #refusedSound(parts) {
    const refused = this.#soundRefused;
    return refused && parts[refused.id] >= refused.parts && this.packetMemory?.fits?.(refused.bytes) === false ? refused : null;
  }

  /** The index, read from the file; see `#readIndex`. */
  async #readIndexOnce() {
    const tracks = await this.readTracks();
    const { streams } = await this.#readHeaders();
    const { movi } = await this.#topLevel();
    const idx1 = streams.some(stream => stream.indexChunks.length) ? null : await this.#idx1();
    const record = { dispose: () => this.#index?.dispose?.() };
    const allocation = this.packetMemory?.forRecord?.(record, "index") ?? this.packetMemory;
    const index = await readAviIndex({ read: this.readRange, fileSize: this.fileSize, movi, idx1, allocation,
      portionBytes: this.portionBytes, isWhole: false,
      streams: tracks.map(track => ({ type: track.type, codecId: track.codecId, timeBase: track.timeBase,
        sampleSize: track.sampleSize, blockAlign: track.blockAlign ?? 0, startUnits: track.startUnits ?? 0,
        indexChunks: streams[track.trackNumber].indexChunks })) });
    this.#index = index;
    return index;
  }

  /**
   * Whether `interval` is read from the original file. Only a picture needs
   * it: an AVI states no presentation time, so FFmpeg's own reading is what
   * keeps its frames in order. Sound alone is read from its own packets, whose
   * time the index states (torrent-tv/meta#166); asked of the file as a whole,
   * the answer is the picture's. An index in parts is read for it up to the
   * picture's first keyframe, and not at all for sound alone.
   */
  async supportsOriginalSourceRanges(interval = null) {
    const picture = ContainerTrack.firstUsable(await this.readTracks(), "video");
    if (this.#isSoundOfParts(interval)) return false;
    const index = await this.#readIndex();
    if (!index) return false;
    if (picture && interval?.trackIds?.length && !interval.trackIds.includes(picture.trackNumber)) return false;
    if (!picture) return true;
    await this.#cover(index, { keyframeOf: picture.trackNumber });
    return index.hasKeyframes(picture.trackNumber);
  }

  async readMappedSourceRanges(interval) { return this.readSourceRanges(interval); }

  /**
   * The bytes FFmpeg reads to produce `[from, to)` from the original file:
   * the declarations and the start of `movi` it probes, the index it loads at
   * open (`idx1` to the end of the file, or the parts of an OpenDML index that
   * this interval needs: `edits` states their number in place of the file's own,
   * so that FFmpeg loads no other), the
   * first packet of each stream it inspects, the stretch its stream search
   * reads from the start of `movi`, and the selected streams' packets
   * around the interval. Each range is held one input buffer of FFmpeg past its
   * last named byte, because that buffer is filled ahead of the packet parsed.
   *
   * @param {{ from: number, to: number, readAhead?: boolean }} interval - `readAhead`: when parts of the index are missing for it,
   *   every part still missing is named.
   */
  async readSourceRanges(interval) {
    if (!isInterval(interval)) {
      throw new TypeError("Source ranges require a finite increasing interval.");
    }
    const index = await this.#readIndex();
    if (!index) return { kind: "needs-index", reason: "source-has-no-avi-index" };
    await this.readTracks();
    const { movi } = await this.#topLevel();
    // Every audio and video stream, whichever the run outputs: FFmpeg's AVI
    // demuxer seeks to the earliest position any stream's index gives for the
    // keyframe time (`pos_min`, avi_read_seek) and reads every stream's packets
    // in file order. Naming only the run's own tracks left a picture-only run
    // asking for sound it was not given, and its seek failed (torrent-tv/meta#151).
    const ask = this.#rangesAskOf(interval);
    const parts = await this.#cover(index, ask);
    const { picture, streams } = ask;
    const padded = ([start, end]) => [Math.max(0, start), Math.min(this.fileSize - 1, end + FFMPEG_INPUT_BUFFER_BYTES)];
    // FFmpeg's stream search reads `movi` on from its start for its stated
    // media time: every stream's packets in file order, from the first.
    // The same for every interval, which the parts of the index cover that far.
    this.#searchRanges ??= index.mediaRanges({ from: 0, to: FFMPEG_STREAM_SEARCH_SECONDS, picture: null, streams });
    // Parts whose ranges meet once padded are named as one.
    const indexRanges = index.hasParts ? index.joinedPartRanges(parts, FFMPEG_INPUT_BUFFER_BYTES + 1) : index.partRanges(parts);
    const commonRanges = [[0, movi.start + 3], ...indexRanges, ...index.firstPackets(parts), ...this.#searchRanges].map(padded);
    const intervalRanges = index.mediaRanges({ from: interval.from, to: interval.to, picture, streams }).map(padded);
    const ranges = [...commonRanges, ...intervalRanges];
    return { kind: "result", from: interval.from, to: interval.to, ranges: unionInclusive(ranges), commonRanges, intervalRanges, fileLength: this.fileSize,
      streamSearchSeconds: FFMPEG_STREAM_SEARCH_SECONDS, demuxer: "avi",
      ...(index.hasParts ? { edits: index.editsOf(parts), indexParts: { stated: sumOf(parts), total: index.partCount } } : {}) };
  }

  packetIndexBytes() { return (this.#packets ?? this.#sound?.packets ?? this.#scan?.index)?.allocatedBytes() ?? 0; }

  static detect(head) {
    return isAvi(head);
  }

  async readTracks() {
    if (this.#tracks) return this.#tracks;
    const { streams } = await this.#readHeaders();
    const counts = { video: 0, audio: 0, other: 0 };
    const tracks = streams.map(({ strh, strf, strn, strd }, trackNumber) => {
      const kind = strh.toString("ascii", 0, 4);
      const type = kind === "vids" ? "video" : kind === "auds" ? "audio" : "other";
      const scale = strh.readUInt32LE(20);
      const rate = strh.readUInt32LE(24);
      const params = { trackNumber, declaredIndex: counts[type]++, type,
        isEnabled: !(strh.readUInt32LE(8) & 1), isDefault: false, declaresDefault: false,
        language: "", name: strn ? stripTrailingNuls(strn.toString("utf8")) : "",
        codecPrivateB64: (strd ?? Buffer.alloc(0)).toString("base64") };
      let track;
      if (type === "video") {
        if (strf.length < 40 || strf.readUInt32LE(0) < 40) throw new Statement("AVI bitmap format is truncated.");
        track = new VideoTrack({ ...params, codecId: strf.toString("ascii", 16, 20),
          width: Math.abs(strf.readInt32LE(4)), height: Math.abs(strf.readInt32LE(8)),
          bitDepth: null, fps: scale > 0 && rate > 0 ? rate / scale : null,
          fpsSource: FPS_SOURCE.CONTAINER_HEADER });
        // Preserve the complete decoder declaration, including palette and private bytes.
        track.matroskaCodecId = "V_MS/VFW/FOURCC";
        track.matroskaCodecPrivateB64 = strf.toString("base64");
        const nalCodec = NAL_CODECS.get(track.codecId.toUpperCase());
        if (nalCodec) {
          track.codecId = nalCodec;
          delete track.matroskaCodecId;
          delete track.matroskaCodecPrivateB64;
        }
      } else if (type === "audio") {
        if (strf.length < 16) throw new Statement("AVI wave format is truncated.");
        const tag = strf.readUInt16LE(0);
        // WAVEFORMATEX states the average bytes per second the stream carries
        // (`nAvgBytesPerSec`); zero states nothing. Without it a soundtrack the
        // browser plays is re-encoded only because its copy has no figure to
        // ask the link about (torrent-tv/meta#159).
        track = new AudioTrack({ ...params, codecId: waveCodec(tag),
          channels: strf.readUInt16LE(2), samplingFrequency: strf.readUInt32LE(4),
          bitrateKbps: strf.readUInt32LE(8) * 8 / 1000,
          codecPrivateB64: strf.subarray(18).toString("base64") });
        track.blockAlign = strf.readUInt16LE(12);
        track.matroskaCodecId = "A_MS/ACM";
        track.matroskaCodecPrivateB64 = (strf.length === 16
          ? Buffer.concat([strf, Buffer.alloc(2)]) : strf).toString("base64");
      } else track = new ContainerTrack({ ...params, codecId: strh.toString("ascii", 4, 8) });
      track.timeBase = scale > 0 && rate > 0 ? scale / rate : null;
      track.durationSeconds = track.timeBase === null ? null : strh.readUInt32LE(32) * track.timeBase;
      track.sampleSize = strh.readUInt32LE(44);
      track.startUnits = strh.readUInt32LE(28);
      track.startTimeSeconds = streamStartSeconds(track);
      if (["h264", "hevc"].includes(track.codecId)) track.presentationCadenceSeconds = track.timeBase;
      return track;
    });
    this.#tracks = tracks;
    return tracks;
  }

  /**
   * The length of the film, by the rule FFmpeg's AVI demuxer reads it with
   * (libavformat/avidec.c n8.1, the `strh` case): a stream whose samples vary
   * in size — every picture, and sound such as MP3 declared with
   * `dwSampleSize` 0 — lasts `dwLength` units of its own `dwScale/dwRate`, and
   * a stream of fixed-size samples is given no length by its header. The film
   * lasts as long as the longest stream that has one.
   *
   * The main header's frame count is not that length. OpenDML has
   * `avih.dwTotalFrames` count the first RIFF only, so a film with a second
   * RIFF read as 8136.0 s of its 8998.1 and its last fourteen minutes were
   * neither listed nor reachable (Home Assistant 2026-10-13,
   * torrent-tv/meta#178). FFmpeg skips `dmlh` as well. The main header is
   * read only when no stream states a length.
   *
   * An AVI has no edit list and no file-wide timeline offset, but each stream's
   * header states `dwStart`, which the packet index's clock turns into the time
   * of the stream's first frame. The timeline starts where the picture does, 0
   * when the file has no picture or states none (torrent-tv/meta#502).
   *
   * @returns {Promise<import("./Container.js").ContainerMediaInfo>}
   */
  async readMediaInfo() {
    if (this.mediaInfo) {
      return this.mediaInfo;
    }
    /** @type {import("./Container.js").ContainerMediaInfo} */
    const info = { format: this.formatName, durationSeconds: null, startTimeSeconds: 0 };
    const declared = await this.readTracks();
    info.trackStarts = declared
      .filter(track => ["video", "audio"].includes(track.type) && Number.isFinite(track.startTimeSeconds))
      .map(track => ({ trackNumber: track.trackNumber, type: track.type, startSeconds: track.startTimeSeconds, source: "stream-header" }));
    const picture = ContainerTrack.firstUsable(declared, "video");
    const pictureStart = info.trackStarts.find(entry => entry.trackNumber === picture?.trackNumber);
    if (pictureStart) {
      info.startTimeSeconds = pictureStart.startSeconds;
      info.startTimeSource = pictureStart.source;
    }
    const stated = declared
      .filter(track => ["video", "audio"].includes(track.type) && (track.type === "video" || track.sampleSize === 0))
      .map(track => track.durationSeconds)
      .filter(seconds => seconds > 0);
    if (stated.length > 0) {
      info.durationSeconds = stated.reduce((longest, seconds) => Math.max(longest, seconds));
    } else {
      const { avih } = await this.#readHeaders();
      const microsecondsPerFrame = avih?.readUInt32LE(0) ?? 0;
      const totalFrames = avih?.readUInt32LE(16) ?? 0;
      if (microsecondsPerFrame > 0 && totalFrames > 0) info.durationSeconds = (microsecondsPerFrame * totalFrames) / 1e6;
    }
    this.mediaInfo = info;
    return info;
  }

  async parseKeyframeIndex() {
    const picture = ContainerTrack.firstUsable(await this.readTracks(), "video");
    if (!picture) return null;
    // The index states every keyframe on the clock FFmpeg reads the file by,
    // so no packet is read to learn them (torrent-tv/meta#151). A file with no
    // index has its packets scanned instead.
    // AVI states no presentation time, only each packet's place in decoding
    // order. A picture whose codec may show its pictures in another order
    // (B-pictures) is therefore not copied: FFmpeg stamps a copy with the
    // decoding times and the pictures lose their order — measured on an H.264
    // AVI with B-pictures, where a whole-file copy to MP4 decodes to other
    // pictures than the source. Reading the order from the bitstream is the
    // parsing the original-file path exists to avoid (torrent-tv/meta#151).
    //
    // The index of an OpenDML file is read in parts, as far as the film is
    // prepared (torrent-tv/meta#503), so it gives no table: nothing waits for
    // its last part. Such a picture is not copied, and a run without the table
    // seeks by the exact time.
    const { streams } = await this.#readHeaders();
    if (streams.some(stream => stream.indexChunks.length)) return { times: null, tolerance: 0, copyable: false };
    const copyable = INTRA_PICTURE_CODECS.has(picture.codecId.toUpperCase());
    const index = await this.#readIndex();
    if (index) return { times: index.keyframeTimes(picture.trackNumber), tolerance: 0, copyable };
    return { times: (await this.readPacketIndex()).keyframesOf(picture.trackNumber), tolerance: 0, copyable };
  }

  async readPacketIndex(interval) {
    if (this.#packets) {
      const ac3 = this.#index ? this.#ac3Of(interval) : null;
      return ac3 ? this.#indexedAc3PacketsOf(this.#index, ac3, interval) : this.#packets;
    }
    if (this.#scan) return this.#readUnindexed(interval);
    // A picture of a file with an index is read by FFmpeg from the original
    // bytes (torrent-tv/meta#151). Its SOUND is not: the index states every
    // sound packet's place and FFmpeg's time for it, and a soundtrack read from
    // the original file has to carry the picture's bytes too, because sound and
    // picture are interleaved — field 2026-10-10, a two-hour film's soundtrack
    // copied 2.3 GB for 0.19 GB of its own (torrent-tv/meta#166).
    const indexed = await this.#readIndex();
    if (indexed) {
      const ac3 = this.#ac3Of(interval);
      return ac3 ? this.#indexedAc3PacketsOf(indexed, ac3, interval) : this.#soundPacketsFor(indexed, interval);
    }
    const tracks = await this.readTracks();
    const { streams } = await this.#readHeaders();
    const index = new PacketIndex({ packetMemory: this.packetMemory, deferMemory: true });
    const clocks = new Map();
    for (const track of tracks.filter(track => ["video", "audio"].includes(track.type))) {
      if (!(track.timeBase > 0)) throw new Statement("AVI stream time base is invalid.");
      if (track.type === "video" && !["h264", "hevc"].includes(track.codecId) && !MPEG4_FOURCCS.has(track.codecId.toUpperCase()) && !INTRA_PICTURE_CODECS.has(track.codecId.toUpperCase())) {
        throw new Statement("AVI video without an index requires elementary picture timing.");
      }
      if (track.type === "audio" && !(track.sampleSize > 0) && !MPEG_AUDIO_CODECS.has(track.codecId)) throw new Statement("AVI variable-size audio requires elementary frame timing.");
      index.declareTrack(track.trackNumber, { type: track.type, codecId: track.codecId, codecRanges: streams[track.trackNumber].codecRanges });
      clocks.set(track.trackNumber, track.startTimeSeconds);
    }
    this.#scan = { index, tracks, clocks, timings: new Map(), at: 0,
      stack: [{ end: this.fileSize, next: this.fileSize }] };
    return this.#readUnindexed(interval);
  }

  /** Parse only the indexed AC-3 blocks needed for one audio interval. */
  async #indexedAc3PacketsOf(index, track, interval) {
    const stream = index.packets[track.trackNumber];
    await this.#cover(index, this.#soundsAskOf(interval));
    // The end of the parts held is not the end of the film: a block after it is asked of the index.
    const has = async at => {
      if (at >= stream.count) await this.#cover(index, { packet: { stream: track.trackNumber, at }, to: interval.to });
      return at < stream.count;
    };
    if (!stream?.count) throw new Statement("Indexed AVI AC-3 track has no packets.");
    const read = new Map();
    const bytesAt = async at => {
      if (read.has(at)) return read.get(at);
      const length = stream.lengths[at];
      const bytes = length ? await this.readRange(stream.starts[at], stream.starts[at] + length - 1) : Buffer.alloc(0);
      read.set(at, bytes);
      return bytes;
    };
    const chainAt = async (start, firstOffset) => {
      let bytes = Buffer.alloc(0), cursor = 0, at = start, frames = 0;
      while (frames < 3 && bytes.length < 32 * 1024 && await has(at)) {
        bytes = Buffer.concat([bytes, await bytesAt(at++)]);
        if (at === start + 1) cursor = firstOffset;
        while (bytes.length - cursor >= 7 && frames < 3) {
          if (bytes[cursor] !== 0x0b || bytes[cursor + 1] !== 0x77) return false;
          let frame;
          try { frame = ac3Frame(bytes.subarray(cursor)); }
          catch { return false; }
          if (bytes.length - cursor < frame.size) break;
          cursor += frame.size;
          frames++;
        }
      }
      return frames === 3;
    };

    const anchor = stream.atOrBefore(interval.from);
    let first = -1, firstOffset = -1, scannedBytes = 0;
    for (let at = anchor; at >= 0 && scannedBytes < 128 * 1024; at--) {
      const bytes = await bytesAt(at);
      scannedBytes += bytes.length;
      for (let offset = 0; offset < bytes.length; offset++) {
        if (bytes[offset] !== 0x0b) continue;
        if (offset + 1 < bytes.length) {
          if (bytes[offset + 1] !== 0x77) continue;
        } else if (!await has(at + 1) || (await bytesAt(at + 1))[0] !== 0x77) continue;
        if (await chainAt(at, offset)) {
          first = at;
          firstOffset = offset;
          break;
        }
      }
      if (first >= 0) break;
    }
    if (first < 0) throw new Statement("Indexed AVI AC-3 has no complete frame chain near the requested interval.");

    const elementary = new MpegElementaryIndex([track], { packetMemory: this.packetMemory });
    try {
      for (let at = first; await has(at); at++) {
        const bytes = await bytesAt(at);
        const offset = at === first ? firstOffset : 0;
        if (bytes.length > offset) elementary.push(track.trackNumber, bytes.subarray(offset), stream.starts[at] + offset,
          at === first ? { pts: stream.times[first] } : {});
        const kind = elementary.index.kindFor({ trackId: track.trackNumber, from: interval.from, to: interval.to,
          mode: interval.modes?.[track.trackNumber] ?? "transcode" });
        if (kind === "result") {
          elementary.index.disposeAfterUse = true;
          return elementary.index;
        }
      }
      elementary.complete();
      elementary.index.disposeAfterUse = true;
      return elementary.index;
    } catch (error) {
      elementary.index.dispose();
      throw error;
    }
  }

  /**
   * The sound packets an AVI index states, on FFmpeg's clock: the time the
   * index gives each packet is the one FFmpeg's demuxer gives it, and a packet
   * lasts until the next one of its stream, the last until the stream's clock
   * after it. Only sound is declared; a picture of an indexed AVI states no
   * presentation time and is read from the original file.
   *
   * One table for the file, written as far as intervals ask (torrent-tv/meta#503): packets before an interval stay in it,
   * which the MP3 bit reservoir needs.
   *
   * @returns {Promise<PacketIndex>} It answers the interval's sounds.
   */
  async #soundPacketsFor(index, interval) {
    const ask = this.#soundsAskOf(interval);
    const parts = await this.#cover(index, ask);
    while (!this.#sound || ask.sounds.some(id => this.#soundPartsOf(id) < parts[id])) {
      if (this.#soundGrowing) {
        // What it was refused or failed of is the other ask's; this one looks again at what it needs itself.
        await this.#soundGrowing.catch(() => {});
        continue;
      }
      // A refusal of memory for the table is kept for as long as the memory's
      // owner says the same reservation still would not fit. Not kept, the
      // next reader walked the index, counted the packets and was refused
      // again — once per soundtrack segment, 1943 times in 8.3 s for one
      // two-hour film (torrent-tv/meta#178). Asked at each use, the refusal
      // cannot outlive the state of memory it was given in.
      const refused = this.#refusedSound(parts);
      if (refused) throw new IndexMemoryUnavailable(refused.bytes);
      this.#soundGrowing = this.#growSound(index, ask.sounds, parts);
      try { await this.#soundGrowing; }
      finally { this.#soundGrowing = null; }
    }
    return this.#sound.packets;
  }

  /** Write the packets of the first `parts` parts of some sounds that the table does not hold yet. */
  async #growSound(index, sounds, parts) {
    if (!this.#sound) {
      const { streams } = await this.#readHeaders();
      const packets = new PacketIndex({ packetMemory: this.packetMemory });
      const tracks = new Map();
      for (const track of this.#tracks.filter(one => one.type === "audio")) {
        packets.declareTrack(track.trackNumber, { type: "audio", codecId: track.codecId, codecRanges: streams[track.trackNumber].codecRanges });
        // `at`: the next packet of the stream to look at; `last`: the one seen last, written once the next gives its duration.
        tracks.set(track.trackNumber, { parts: -1, at: 0, last: -1, counted: 0 });
      }
      this.#sound = { packets, tracks };
    }
    for (const id of sounds) if (this.#soundPartsOf(id) < parts[id]) await this.#growSoundOf(id, index, parts[id]);
    if (this.#sound.packets.isComplete()) this.#packets = this.#sound.packets;
  }

  async #growSoundOf(id, index, parts) {
    const { packets, tracks } = this.#sound;
    const stream = index.packets[id], written = tracks.get(id), end = stream.countIn(parts);
    // The index says how many packets there are, so the memory they take is
    // asked for at once. Asked for block by block, a refusal named one
    // block, the table was discarded and built again for the next one:
    // field 2026-10-10, 3485 refusals of 64 KB for a two-hour film's
    // soundtrack, and no soundtrack encoder in three minutes.
    let count = written.counted;
    for (let at = written.at; at < end; at++) if (stream.lengths[at]) count++;
    try { packets.reservePackets(id, count); }
    catch (error) {
      if (error instanceof IndexMemoryUnavailable) this.#soundRefused = { id, parts, bytes: error.bytes };
      throw error;
    }
    if (this.#soundRefused?.id === id) this.#soundRefused = null;
    let covered = null;
    const append = until => {
      const pts = stream.times[written.last], start = stream.starts[written.last];
      packets.append(id, { pts, duration: Math.max(0, until - pts), keyframe: true, ranges: [[start, start + stream.lengths[written.last] - 1]] });
      covered = pts;
    };
    // THE THREAD IS GIVEN BACK at each portion of the file the table
    // reaches: a two-hour soundtrack is some 300 000 packets, and built in
    // one stretch it held the main thread with the map's first pass for
    // 5-7 s while FFmpeg's first open waited for its answers
    // (torrent-tv/meta#178).
    let portion = -1;
    for (; written.at < end; written.at++) {
      const { at } = written;
      if (!stream.lengths[at]) continue;
      const reached = Math.floor(stream.starts[at] / this.portionBytes);
      if (Number.isFinite(reached) && reached !== portion) {
        if (portion >= 0) await new Promise(resolve => setImmediate(resolve));
        portion = reached;
      }
      if (written.last >= 0) append(stream.times[at]);
      written.last = at;
      written.counted++;
    }
    if (stream.isWhole && parts === stream.partEnds.length) {
      if (written.last >= 0) append(stream.end);
      packets.complete(id);
    } else if (covered !== null) {
      // Up to the last packet written: the one after it has no duration yet, and a decoder is given the packet that follows an
      // interval too.
      packets.coverThrough(id, Math.max(0, covered));
    }
    written.parts = parts;
  }

  async #readUnindexed(interval) {
    const state = this.#scan;
    state.index.flushPending();
    const asked = interval && state.tracks.filter(track => state.clocks.has(track.trackNumber) &&
      (!interval.trackIds || interval.trackIds.includes(track.trackNumber)));
    const ready = () => asked?.every(track =>
      state.index.kindFor({ trackId: track.trackNumber, from: interval.from, to: interval.to }) === "result");
    try {
      while (state.stack.length) {
        if (ready()) return state.index;
        const parent = state.stack.at(-1);
        if (state.at === parent.end) { state.at = parent.next; state.stack.pop(); continue; }
        if (state.at + 8 > parent.end) throw new Statement("AVI media chunk header is truncated.");
        const head = await this.readRange(state.at, state.at + 7);
        const id = head.toString("ascii", 0, 4), length = head.readUInt32LE(4);
        const start = state.at + 8, end = start + length, next = end + (length & 1);
        if (end > parent.end || next > parent.end) throw new Statement("AVI media chunk exceeds its containing list.");
        if (id === "LIST" || id === "RIFF") {
          if (length < 4) throw new Statement("AVI media list has no type.");
          const type = (await this.readRange(start, start + 3)).toString("ascii");
          if (id === "RIFF" && type !== "AVI " && type !== "AVIX") throw new Statement("AVI continuation form type is invalid.");
          if (id === "LIST" && type !== "rec " && type !== "movi") { state.at = next; continue; }
          state.stack.push({ end, next });
          state.at = start + 4;
          continue;
        }
        if (/^[0-9]{2}(db|dc|wb)$/.test(id)) {
          const trackId = Number(id.slice(0, 2));
          const track = state.tracks.find(track => track.trackNumber === trackId);
          if (!track || !state.clocks.has(trackId)) throw new Statement("AVI packet refers to an undeclared stream.");
          if (track.sampleSize > 0 && length % track.sampleSize) throw new Statement("AVI packet contains an incomplete fixed-size sample.");
          const duration = track.timeBase * (track.sampleSize > 0 ? length / track.sampleSize : 1);
          const pts = state.clocks.get(trackId);
          if (length) await this.#appendPacket(state.index, state.timings, track, { pts, duration, keyframe: true, ranges: [[start, end - 1]] });
          else if (track.type === "video") state.index.extendLastPresentation(trackId, track.timeBase);
          state.clocks.set(trackId, pts + duration);
          if (!MPEG4_FOURCCS.has(track.codecId.toUpperCase()) && !["h264", "hevc"].includes(track.codecId) && !MPEG_AUDIO_CODECS.has(track.codecId) && (track.type === "audio" || length)) state.index.coverThrough(trackId, Math.max(0, pts + duration));
        }
        state.at = next;
        state.index.flushPending();
      }
    } catch (error) {
      if (isUnavailable(error) && ready()) return state.index;
      throw error;
    }
    for (const timing of state.timings.values()) timing.elementary?.complete();
    state.index.flushPending();
    for (const trackId of state.clocks.keys()) state.index.complete(trackId);
    this.#packets = state.index;
    return this.#packets;
  }

  async #appendPacket(index, timings, track, packet) {
    if ((track.type === "audio" && MPEG_AUDIO_CODECS.has(track.codecId)) ||
        (track.type === "video" && ["h264", "hevc"].includes(track.codecId))) {
      let timing = timings.get(track.trackNumber);
      if (!timing) timings.set(track.trackNumber, timing = {
        elementary: new MpegElementaryIndex([track], { index }), stamped: false, current: null
      });
      const [start, end] = packet.ranges[0];
      if (timing.current?.start !== start) timing.current = { start, at: start };
      index.flushPending();
      while (timing.current.at <= end) {
        const at = timing.current.at, last = Math.min(end, at + this.portionBytes - 1);
        const bytes = await this.readRange(at, last);
        timing.elementary.push(track.trackNumber, bytes, at, timing.stamped ? {} : { pts: track.startTimeSeconds, dts: track.startTimeSeconds });
        timing.stamped = true;
        timing.current.at = last + 1;
        index.flushPending();
      }
      return;
    }
    if (track.type !== "video" || !MPEG4_FOURCCS.has(track.codecId.toUpperCase())) {
      index.append(track.trackNumber, packet);
      return;
    }
    let timing = timings.get(track.trackNumber);
    if (!timing) timings.set(track.trackNumber, timing = new Mpeg4PictureTiming(this.packetMemory));
    const [start, end] = packet.ranges[0];
    const picture = await timing.read(this.readRange, start, end, track.startTimeSeconds);
    for (const one of picture.pictures) {
      if (one.coded) index.append(track.trackNumber, { ...packet, pts: one.pts, keyframe: one.keyframe, ranges: [[one.start, one.end]] });
      else if (!picture.packed) index.extendLastPresentation(track.trackNumber, packet.duration);
      if (one.coveredThrough !== null) index.coverThrough(track.trackNumber, Math.max(0, one.coveredThrough));
    }
    picture.commit();
  }
}

/** Walk declared chunks without reading media or alignment padding. */
async function riffChunks(read, start, end, stopAfterListType = null) {
  const chunks = [];
  for (let at = start; at < end;) {
    if (at + 8 > end) throw new Statement("AVI chunk header is truncated.");
    const head = await read(at, at + 7);
    const id = head.toString("ascii", 0, 4);
    const size = head.readUInt32LE(4);
    const dataStart = at + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > end) throw new Statement("AVI chunk exceeds its containing list.");
    let type = null;
    if (id === "LIST") {
      if (size < 4) throw new Statement("AVI list type is absent.");
      type = (await read(dataStart, dataStart + 3)).toString("ascii");
    }
    chunks.push({ id, type, start: dataStart, end: dataEnd });
    if (type !== null && type === stopAfterListType) break;
    at = dataEnd + (size & 1);
  }
  return chunks;
}

const isInterval = interval => Number.isFinite(interval?.from) && Number.isFinite(interval?.to) && interval.to > interval.from;

const sumOf = numbers => numbers.reduce((sum, number) => sum + number, 0);

function waveCodec(tag) {
  return new Map([[1, "pcm"], [3, "pcm_float"], [0x50, "mp2"], [0x55, "mp3"],
    [0xff, "aac"], [0x160, "wmav1"], [0x161, "wmav2"], [0x2000, "ac3"], [0x2001, "dts"]]).get(tag) ?? `wave:${tag}`;
}


/**
 * Whether this looks like AVI: a RIFF container whose form type is `AVI `.
 *
 * @param {Buffer} head
 * @returns {boolean}
 */
function isAvi(head) {
  return (
    head.length >= 12 &&
    head.toString("latin1", 0, 4) === "RIFF" &&
    head.toString("latin1", 8, 12) === "AVI "
  );
}



