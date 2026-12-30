/**
 * @file Matroska/WebM container — RFC 9559.
 *
 * Reads Tracks in one pass for all media types (video, audio, subtitle).
 * Implements spec-accurate flag handling:
 *  - FlagEnabled 0xB9 default 1, zero-length element = default (not disabled)
 *  - FlagDefault 0x88 default 1, declaresDefault tracks whether element was written
 *  - FlagForced 0x55AA only for subtitles, FlagHearingImpaired 0x55AB, FlagVisualImpaired 0x55AC,
 *    FlagTextDescriptions 0x55AD, FlagOriginal 0x55AE, FlagCommentary 0x55AF
 *  - Language 0x22B59C default "eng" (RFC 8794 §11.1.19: an element equal to its
 *    default need not be written, and the reader MUST read the default),
 *    LanguageBCP47 0x22B59D MUST — when present, Language ignored
 *  - CodecID 0x86, CodecPrivate 0x63A2, Name 0x536E, TrackType 0x83 (1 video, 2 audio, 17 subtitle)
 *
 * **One reading of each thing the file states, kept on the container.** The
 * layout of the Segment, the Tracks element and the Cues table are each read
 * once and kept — and only once they have been read whole: a read whose bytes
 * have not arrived throws `BytesUnavailable` and leaves nothing behind
 * (`unavailable.js`). The keyframe times and the subtitle plan are both taken
 * from the one Cues reading. Until 2026-10-01 the Cues table was read three
 * times by three functions, the subtitle one kept a read that had not arrived
 * as "no clusters", and an embedded track showed nothing for a whole session.
 *
 * **Read where it lies.** Elements are found by walking the Segment's top-level
 * headers, not by hoping they fit a head window, and read a portion at a time
 * through `ebml-stream.js` — so a large Tracks element or Cues table is read by
 * its own size and never cut short by a bound of ours.
 *
 * Byte-level EBML grammar is `ebml-reader.js` and `ebml-stream.js`; the clusters
 * found from downloaded bytes are `matroska-clusters.js`. Everything Matroska
 * states about itself is read in this module or that one, and the class is the
 * only way in.
 */

import { stripTrailingNuls } from "./container-text.js";
import { unionInclusive } from "../../../utils/byte-ranges.js";
import { FFMPEG_STREAM_SEARCH_SECONDS } from "./ffmpeg-stream-search.js";
import { Container } from "./Container.js";
import { readMatroskaChapters } from "./matroska-chapters.js";
import { VideoTrack } from "../tracks/VideoTrack.js";
import { h264Configuration } from "./h264-configuration.js";
import { hevcConfiguration } from "./hevc-configuration.js";
import { mpegVideoConfiguration } from "./mpeg-video-configuration.js";
import { av1SequenceRate } from "./av1-configuration.js";
import { vc1SequenceRate } from "./vc1-configuration.js";
import { mpeg4VolRate } from "./mpeg4-picture-timing.js";
import { FPS_SOURCE, gapBoundOf, rateFromPresentationTimes, timesNeededFor } from "./picture-rate.js";
import { AudioTrack } from "../tracks/AudioTrack.js";
import { TextSubtitleTrack, TEXT_CODECS_MATROSKA } from "../tracks/TextSubtitleTrack.js";
import { ImageSubtitleTrack } from "../tracks/ImageSubtitleTrack.js";
import { ContainerTrack } from "../tracks/ContainerTrack.js";
import { iterateElements, readFloat, readUint } from "./ebml-reader.js";
import { ElementReader } from "./ebml-stream.js";
import { firstFrameOffset, readBlockHeader, blockSeconds, walkHeldClusters } from "./matroska-clusters.js";
import { buildMatroskaIndex, matroskaClosingSyncAt, matroskaTrackCovered, walkMatroskaPackets } from "./matroska-packets.js";
import { PacketRecords } from "./PacketRecords.js";
import { PacketRecordsChain } from "./PacketRecordsChain.js";
import { RetainedReads } from "./RetainedReads.js";
import { isUnavailable, strictReader } from "./unavailable.js";
import { IndexMemoryUnavailable } from "./memory-unavailable.js";
import {
  ID_ATTACHED_FILE, ID_ATTACHMENTS, ID_CHAPTERS, ID_FILE_DATA, ID_FILE_MEDIA_TYPE, ID_FILE_NAME, ID_INFO_TITLE, ID_TAGS,
  chapterTitlesOf, coverIndexOf, trackFrameRatesFromTags, trackRatesFromTags, uidKeyOf, workFromTags
} from "./matroska-work-tags.js";
import {
  COVER_TYPES, MAX_COVER_BYTES, OutsideReadableEdges, edgeReader, emptyWorkTags, imageTypeOf, isNumberingOnly, text, textList
} from "./work-tags.js";
import { Statement } from "../../../utils/own-words.js";

/** MPEG-4 Part 2 (ISO/IEC 14496-2), not `V_MPEG4/ISO/AVC`. */
const MPEG4_PART2_CODECS = new Set(["V_MPEG4/ISO/SP", "V_MPEG4/ISO/ASP", "V_MPEG4/ISO/AP"]);

const ID_EBML = 0x1a45dfa3;
const ID_SEGMENT = 0x18538067;
const ID_SEEK_HEAD = 0x114d9b74;
const ID_SEEK = 0x4dbb;
const ID_SEEK_ID = 0x53ab;
const ID_SEEK_POSITION = 0x53ac;
const ID_INFO = 0x1549a966;
const ID_TIMESTAMP_SCALE = 0x2ad7b1;
const ID_DURATION = 0x4489;
const ID_CLUSTER = 0x1f43b675;
const ID_CUES = 0x1c53bb6b;
const ID_CUE_POINT = 0xbb;
const ID_CUE_TIME = 0xb3;
const ID_CUE_TRACK_POSITIONS = 0xb7;
const ID_CUE_TRACK = 0xf7;
const ID_CUE_CLUSTER_POSITION = 0xf1;
const ID_CUE_DURATION = 0xb2;
const ID_CRC32 = 0xbf;
const ID_VOID = 0xec;
const ID_TIMESTAMP = 0xe7;
const ID_SIMPLE_BLOCK = 0xa3;
const ID_BLOCK_GROUP = 0xa0;
const ID_BLOCK = 0xa1;
/** A block's header: a track number of up to 8 bytes, a 2-byte time, a flags byte (RFC 9559 §10.2). */
const MAX_BLOCK_HEADER_BYTES = 8 + 2 + 1;
/** The flags bits that say a block is laced (RFC 9559 §10.2.3); a laced block's frame count minus one follows its header. */
const LACING_FLAGS = 0x06;
const ID_BLOCK_DURATION = 0x9b;
const ID_TRACKS = 0x1654ae6b;
const ID_TRACK_ENTRY = 0xae;
const ID_TRACK_NUMBER = 0xd7;
const ID_TRACK_TYPE = 0x83;
const ID_TRACK_UID = 0x73c5;
const ID_FLAG_ENABLED = 0xb9;
const ID_FLAG_DEFAULT = 0x88;
const ID_FLAG_FORCED = 0x55aa;
const ID_FLAG_HEARING = 0x55ab;
const ID_FLAG_VISUAL = 0x55ac;
const ID_FLAG_TEXT_DESCR = 0x55ad;
const ID_FLAG_ORIGINAL = 0x55ae;
const ID_FLAG_COMMENTARY = 0x55af;
const ID_CODEC_ID = 0x86;
const ID_CODEC_PRIVATE = 0x63a2;
const ID_LANGUAGE = 0x22b59c;
const ID_LANGUAGE_BCP47 = 0x22b59d;
const ID_NAME = 0x536e;
const ID_VIDEO = 0xe0;
const ID_AUDIO = 0xe1;
const ID_PIXEL_WIDTH = 0xb0;
const ID_PIXEL_HEIGHT = 0xba;
const ID_DISPLAY_WIDTH = 0x54b0;
const ID_DISPLAY_HEIGHT = 0x54ba;
const ID_SAMPLING_FREQUENCY = 0xb5;
const ID_CHANNELS = 0x9f;
const ID_AUDIO_BIT_DEPTH = 0x6264;

/** RFC 9559 §5.1.2.1: nanoseconds per tick when Info omits TimestampScale. */
const DEFAULT_TIMESTAMP_SCALE = 1_000_000;
/** RFC 9559 §5.1.4.1.19: what an absent or empty `Language` element means. */
const DEFAULT_LANGUAGE = "eng";

const TRACK_TYPE_VIDEO = 1;
const TRACK_TYPE_AUDIO = 2;
const TRACK_TYPE_SUBTITLE = 17;

/**
 * ReadOrder, Layer, Style, Name, MarginL, MarginR, MarginV, Effect — the eight
 * fields Matroska writes before the text of an SSA/ASS event. See
 * {@link MatroskaContainer.cueTextOf} for the quotation this comes from.
 */
const ASS_FIELDS_BEFORE_TEXT = 8;

function readString(buf, el) {
  return stripTrailingNuls(buf.toString("utf8", el.dataOffset, el.limit));
}

/**
 * @typedef {object} SegmentLayout
 * @property {number} segmentDataOffset - Where the Segment's data begins.
 * @property {number} segmentEnd - One past its last byte (the file's end for an
 *   unknown-sized Segment).
 * @property {number} secondsPerTick
 * @property {number | null} infoAt - Positions of the top-level elements, from
 *   the walk to the first cluster or from the SeekHead.
 * @property {number | null} tracksAt
 * @property {number | null} cuesAt
 * @property {number | null} tagsAt
 * @property {number | null} chaptersAt
 * @property {number | null} attachmentsAt
 * @property {string | null} segmentTitle - `Info/Title`, RFC 9559 §5.1.2.12.
 * @property {number | null} firstClusterAt
 */

/**
 * @typedef {object} CuePoint
 * @property {number} ticks
 * @property {Array<{ track: number, clusterAt: number, durationTicks: number | null }>} positions -
 *   `durationTicks` is null where the entry states no CueDuration.
 */

/**
 * @typedef {object} CuesTable
 * @property {CuePoint[]} points - Every entry that was read, for whoever needs some of them.
 * @property {string | null} unread - Why the table may hold entries that are not in `points`, of any track: it was not
 *   read to its end, or an entry was not understood. Null when it was read whole.
 * @property {Map<number, string>} lacking - Per track, what an entry of it lacks to be used: its time or its place.
 */

export class MatroskaContainer extends Container {
  async readChapters(held) {
    return readMatroskaChapters(this, held);
  }
  /** @type {Buffer | null} */
  #declarations = null;

  /** @type {SegmentLayout | null} */
  #layout = null;
  #sourceElementEnds = new Map();
  #sourceSeekPoints = null;

  /** @type {Array<import("../tracks/ContainerTrack.js").ContainerTrack> | null} */
  #tracks = null;
  #packets = null;
  /**
   * Per track, the readings of its packets in file order: each began where a
   * request first needed it, records that track alone, and adjoins the next
   * once it reaches it. One table per track per stretch of the file, and no
   * packet in two of them (torrent-tv/meta#178).
   *
   * @type {Map<number, Array<{ startAt: number, at: number, cluster: object | null, packets: Map<number, import("./PacketRecords.js").PacketRecords>, next?: object, reachedEnd?: boolean, holdsUnended?: boolean }>>}
   */
  #packetReadings = new Map();
  /** Per track, the walk under way: one at a time, so two cannot record one block. */
  #packetWalks = new Map();
  /**
   * Whether a Cluster starts at a place: true for each one a subtitle's walk
   * has entered, false for a place the Cues name for a line and where none
   * starts. Of the file, not of a track. Only subtitles' walks write it, since
   * only they are asked about: an entry per Cluster, 46 bytes each measured
   * over 7200 (Node 24), 0.3 MB.
   *
   * @type {Map<number, boolean>}
   */
  #clusterStarts = new Map();
  /**
   * One entry per subtitle track whose Cues are not used to find its lines,
   * with the first reason met; the owner of the logger says it.
   *
   * @type {Map<number, { trackNumber: number, reason: string }>}
   */
  refusedSubtitleIndexes = new Map();
  /**
   * One entry per subtitle track whose `TrackTimestampScale` is not a finite number above 0 and is taken as 1; the
   * owner of the logger says it.
   *
   * @type {Map<number, { trackNumber: number }>}
   */
  refusedTimestampScales = new Map();

  /**
   * The Cues reading: undefined until read, null when the file has none.
   * @type {CuesTable | null | undefined}
   */
  #cues = undefined;
  /** Why Cues the file is said to have could not be read at all; null where they were read, or the file names none. */
  #cuesUnreadable = null;

  /** @type {import("./work-tags.js").WorkTags | null} */
  #workTags = null;

  /**
   * Where the cover's data lies: undefined until looked for, null for none.
   * @type {{ at: number, size: number, mediaType: string } | null | undefined}
   */
  #coverAt = undefined;

  get formatName() {
    return "matroska";
  }

  packetIndexBytes() {
    return [...this.#packetReadings.values()].flat().reduce((sum, reading) => sum +
      [...(reading.packets?.values() ?? [])].reduce((bytes, records) => bytes + records.allocatedBytes, 0), 0);
  }

  static detect(head) {
    return isMatroska(head);
  }

  /**
   * The keyframe times this container's own index states, in ascending seconds.
   *
   * Static so a caller that has bytes and no container can ask; the reading is
   * the instance's, over a container built for the purpose.
   *
   * @param {(start:number,end:number)=>Promise<Buffer|null>} readRange
   * @param {number} fileSize
   * @returns {Promise<number[]|null>} Null where the container has no index.
   */
  static async readKeyframeTimes(readRange, fileSize) {
    const index = await new MatroskaContainer({ readRange, fileSize }).parseKeyframeIndex();
    return index ? index.times : null;
  }

  /**
   * @param {(start:number,end:number)=>Promise<Buffer|null>} readRange
   * @param {number} fileSize
   * @returns {Promise<object|null>}
   */
  static readSubtitlePlan(readRange, fileSize) {
    return new MatroskaContainer({ readRange, fileSize }).readSubtitlePlan();
  }

  /**
   * The blocks one track has inside a cluster held whole in a buffer.
   *
   * @param {Buffer} bytes - The cluster, from its own element header onward.
   * @param {number} trackNumber
   * @param {number} secondsPerTick
   * @returns {{ startSeconds: number, endSeconds: number | null, payload: Buffer }[]}
   */
  static blocksInCluster(bytes, trackNumber, secondsPerTick) {
    return harvestCluster(bytes, trackNumber, secondsPerTick);
  }

  /**
   * The blocks one track has inside a cluster whose bounds are already known —
   * RFC 9559 §5.1.3.4 (SimpleBlock) and §5.1.3.5 (BlockGroup).
   *
   * @param {Buffer} buffer
   * @param {{ dataOffset: number, size: number }} cluster
   * @param {number} trackNumber
   * @param {number} secondsPerTick
   * @returns {{ startSeconds: number, durationSeconds: number | null, payload: Buffer }[]}
   */
  static blocksOfTrack(buffer, cluster, trackNumber, secondsPerTick) {
    return blocksOfTrack(buffer, cluster, trackNumber, secondsPerTick);
  }

  /**
   * A reader for the inside of one element: a portion at a time, never past
   * the element's end — so a Cues table of thousands of CuePoints costs a few
   * reads rather than one per CuePoint, and nothing after the element is
   * fetched for it.
   *
   * @param {number} end - One past the element's last byte.
   * @returns {ElementReader}
   */
  #readerWithin(end) {
    return new ElementReader({
      read: this.readRange,
      fileSize: this.fileSize,
      portionBytes: this.portionBytes,
      prefetch: true,
      readableUntil: () => end
    });
  }

  /**
   * Where the Segment's top-level elements are.
   *
   * Found by walking their HEADERS from the Segment's start to the first
   * cluster — each one costs the bytes of its header and nothing of its data —
   * and, for what lies after the clusters, from the SeekHead. RFC 9559 §6.4: a
   * Cues element SHOULD be stored before the first cluster or be referenced by
   * a SeekHead, so the two together find it wherever a conforming file puts it.
   *
   * @returns {Promise<SegmentLayout | null>} Null for bytes that are not a
   *   Matroska Segment.
   */
  async #segmentLayout() {
    if (this.#layout !== null) {
      return this.#layout;
    }
    const reader = new ElementReader({ read: this.readRange, fileSize: this.fileSize, portionBytes: this.portionBytes });
    let segment = null;
    for (let at = 0; at < this.fileSize;) {
      const header = await reader.header(at, this.fileSize);
      if (!header || (at === 0 && header.id !== ID_EBML)) return null;
      if (header.end !== null && header.end > this.fileSize) throw new Statement("Matroska top-level element exceeds the file.");
      if (header.id === ID_SEGMENT) { segment = header; break; }
      if (header.end === null || header.end <= at) throw new Statement("Matroska top-level element has no bounded next position.");
      at = header.end;
    }
    if (!segment) {
      return null;
    }
    const segmentDataOffset = segment.dataOffset;
    const segmentEnd = segment.size === null ? this.fileSize : Math.min(this.fileSize, segmentDataOffset + segment.size);

    /** @type {Map<number, number>} */
    const found = new Map();
    /** @type {Map<number, number>} */
    const seeks = new Map();
    let firstClusterAt = null;
    let at = segmentDataOffset;
    while (at < segmentEnd) {
      const header = await reader.header(at, segmentEnd);
      if (!header) {
        break;
      }
      if (header.id === ID_CLUSTER) {
        firstClusterAt = at;
        break;
      }
      if (!found.has(header.id)) {
        found.set(header.id, at);
      }
      if (header.id === ID_SEEK_HEAD && header.size !== null) {
        const data = await reader.data(header);
        if (data) {
          for (const [id, position] of readSeekEntries(data)) {
            seeks.set(id, segmentDataOffset + position);
          }
        }
      }
      if (header.end === null) {
        break;
      }
      at = header.end;
    }
    const positionOf = (id) => found.get(id) ?? seeks.get(id) ?? null;

    let secondsPerTick = DEFAULT_TIMESTAMP_SCALE / 1e9;
    let segmentTitle = null;
    const infoAt = positionOf(ID_INFO);
    if (infoAt !== null) {
      const info = await reader.header(infoAt, segmentEnd);
      const data = info && info.id === ID_INFO ? await reader.data(info) : null;
      if (data) {
        for (const field of iterateElements(data)) {
          if (field.id === ID_TIMESTAMP_SCALE) {
            const scale = readUint(data, field);
            if (scale > 0) {
              secondsPerTick = scale / 1e9;
            }
          } else if (field.id === ID_INFO_TITLE) {
            segmentTitle = readString(data, field);
          }
        }
      }
    }
    this.#layout = {
      segmentDataOffset,
      segmentEnd,
      secondsPerTick,
      infoAt,
      tracksAt: positionOf(ID_TRACKS),
      cuesAt: positionOf(ID_CUES),
      tagsAt: positionOf(ID_TAGS),
      chaptersAt: positionOf(ID_CHAPTERS),
      attachmentsAt: positionOf(ID_ATTACHMENTS),
      segmentTitle,
      firstClusterAt: firstClusterAt ?? seeks.get(ID_CLUSTER) ?? null
    };
    return this.#layout;
  }

  /**
   * Duration and the start of this file's own timeline, per RFC 9559 §5.1.2.
   *
   * Duration is stated in `Info` as a FLOAT in ticks. The start of the timeline
   * is not stated anywhere — Matroska has no such element — so it is the
   * timestamp of the first Cluster, which is what the first frame is placed
   * against.
   *
   * Kept only once it has been read: a head that had not arrived used to leave
   * an empty answer here for the life of the container.
   *
   * `Duration` is optional (RFC 9559 §5.1.2.4), and a file written as it was
   * streamed states none. Such a film lasts to the end of its last frame, which
   * the complete packet index knows: the plan asks for that index when no
   * length is stated and then asks here again, and an answer kept from before
   * the index ended the opening with `media-duration-unavailable`
   * (torrent-tv/meta#178).
   *
   * @returns {Promise<import("./Container.js").ContainerMediaInfo>}
   */
  async readMediaInfo() {
    if (this.mediaInfo) {
      if (this.mediaInfo.durationSeconds === null && this.#packets) {
        this.mediaInfo = { ...this.mediaInfo, durationSeconds: await this.#lastFrameEnd(this.mediaInfo.startTimeSeconds) };
      }
      return this.mediaInfo;
    }
    /** @type {import("./Container.js").ContainerMediaInfo} */
    const info = { format: this.formatName, durationSeconds: null, startTimeSeconds: null };
    const layout = await this.#segmentLayout();
    if (!layout) {
      this.mediaInfo = info;
      return info;
    }
    const reader = new ElementReader({ read: this.readRange, fileSize: this.fileSize, portionBytes: this.portionBytes });
    if (layout.infoAt !== null) {
      const header = await reader.header(layout.infoAt, layout.segmentEnd);
      const data = header && header.id === ID_INFO ? await reader.data(header) : null;
      if (data) {
        for (const field of iterateElements(data)) {
          if (field.id === ID_DURATION) {
            const ticks = readFloat(data, field);
            // A length that is not a finite number states none.
            if (Number.isFinite(ticks) && ticks > 0) {
              info.durationSeconds = ticks * layout.secondsPerTick;
            }
          }
        }
      }
    }
    if (layout.firstClusterAt !== null) {
      info.startTimeSeconds = await clusterTimestampSeconds(reader, layout.firstClusterAt, layout);
      // A block byte that has not arrived throws `BytesUnavailable` out of here,
      // and nothing is kept: the next ask reads it (torrent-tv/meta#502).
      info.trackStarts = await this.#firstBlockStarts(reader, layout);
      await this.#measurePictureRate(reader, layout);
      // The timeline begins where the picture does: the first Cluster's
      // timestamp is the time of whichever track's block is written first, and
      // a soundtrack's block ahead of the picture's would leave the picture
      // starting after the grid's first boundary (torrent-tv/meta#502).
      const video = info.trackStarts.find((entry) => entry.type === "video");
      if (video) {
        info.startTimeSeconds = video.startSeconds;
        info.startTimeSource = video.source;
      }
    }
    // `Duration` runs from the Segment's timestamp zero, and a muxer that keeps
    // its source's timestamps (FFmpeg's does) puts the first Cluster later. The
    // plan's timeline begins where the video's first block does (the first
    // Cluster, when the video has no entry), as every other container states
    // its length, so what lies before it is not the film's: counted in, a file
    // starting at 5 s listed five seconds past its last frame
    // (torrent-tv/meta#178).
    if (info.durationSeconds !== null && info.startTimeSeconds > 0) {
      const shown = info.durationSeconds - info.startTimeSeconds;
      info.durationSeconds = shown > 0 ? shown : null;
    }
    if (info.durationSeconds === null && this.#packets) info.durationSeconds = await this.#lastFrameEnd(info.startTimeSeconds);
    this.mediaInfo = info;
    return info;
  }

  /**
   * The time of the first block of the first usable video track and of the
   * first usable audio track in the first Cluster, as the packet index stamps
   * it: `(cluster ticks + relative ticks x track scale) x secondsPerTick - codec
   * delay` (`matroska-packets.js`). No later Cluster is read; a track with no
   * block in the first Cluster has no entry. A damaged Cluster or track table
   * gives no entry and costs nothing else.
   *
   * A byte of the first Cluster's blocks that has not arrived throws
   * `BytesUnavailable`: that is not a statement that the tracks have no start.
   *
   * @param {ElementReader} reader
   * @param {SegmentLayout} layout
   * @returns {Promise<Array<{ trackNumber: number, type: "video" | "audio", startSeconds: number, source: "first-block" }>>}
   */
  async #firstBlockStarts(reader, layout) {
    try {
      const tracks = await this.readTracks();
      const wanted = new Map();
      for (const type of ["video", "audio"]) {
        const track = ContainerTrack.firstUsable(tracks, type);
        if (track && Number.isSafeInteger(track.trackNumber)) wanted.set(track.trackNumber, track);
      }
      if (wanted.size === 0) return [];
      const found = await firstBlockTimes(reader, layout.firstClusterAt, layout, wanted);
      // A block time that is not a finite number (a `TrackTimestampScale` of NaN
      // or infinity) is not a statement of when the track starts: no entry.
      return [...wanted.values()].filter((track) => Number.isFinite(found.get(track.trackNumber)))
        .map((track) => ({ trackNumber: track.trackNumber, type: track.type, startSeconds: found.get(track.trackNumber), source: "first-block" }));
    } catch (error) {
      if (isUnavailable(error)) throw error;
      return [];
    }
  }

  /**
   * The picture rate of the first usable video track from the presentation times of its blocks, when nothing the file
   * states gave it one (torrent-tv/meta#520, `picture-rate.js`): every block header of the track in the first Cluster, and
   * in the Clusters after it while fewer than `2G + 2` distinct times are held (`blockTimesOf`).
   *
   * A block byte that has not arrived throws `BytesUnavailable` and leaves the track without a rate, so the next ask
   * reads it. A damaged Cluster, or any other failure of the read, gives no rate and costs nothing else: the
   * complete packet index states it at plan time (`read-playback-declarations.js`).
   *
   * @param {ElementReader} reader
   * @param {SegmentLayout} layout
   * @returns {Promise<void>}
   */
  async #measurePictureRate(reader, layout) {
    try {
      const video = ContainerTrack.firstUsable(await this.readTracks(), "video");
      if (!video || video.fps !== null || !Number.isSafeInteger(video.trackNumber)) return;
      const blocks = await blockTimesOf(reader, layout.firstClusterAt, layout, video, timesNeededFor(gapBoundOf(video)));
      const fps = blocks && rateFromPresentationTimes(blocks);
      if (fps) Object.assign(video, { fps, fpsSource: FPS_SOURCE.FRAME_TIMESTAMPS });
    } catch (error) {
      if (isUnavailable(error)) throw error;
    }
  }

  /**
   * How long after the start of the timeline the last picture or sound frame
   * of the complete packet index ends; null when none does.
   *
   * @param {number | null} startSeconds
   */
  async #lastFrameEnd(startSeconds) {
    const ends = (await this.readTracks())
      .filter(track => ["video", "audio"].includes(track.type))
      .map(track => this.#packets.boundsOf(track.trackNumber)?.end)
      .filter(Number.isFinite);
    const length = ends.length > 0 ? ends.reduce((last, end) => Math.max(last, end)) - (startSeconds ?? 0) : 0;
    return length > 0 ? length : null;
  }

  /**
   * What the file states about the work: `Info/Title`, the `Tags` that apply
   * to the whole file, the titles of its chapters and tracks, and whether it
   * carries a cover (see `matroska-work-tags.js`).
   *
   * Each element is read on its own, so one that lies outside the bytes this
   * reading may fetch costs only itself. A reading that left something out is
   * not kept: the bytes may be held by the next ask.
   *
   * @param {(start: number, end: number) => boolean} mayFetch
   * @returns {Promise<import("./work-tags.js").WorkTags>}
   */
  async readWorkTags(mayFetch) {
    if (this.#workTags) return this.#workTags;
    const tags = emptyWorkTags();
    const layout = await this.#segmentLayout();
    if (!layout) {
      this.#workTags = tags;
      return tags;
    }
    tags.segmentTitle = text(layout.segmentTitle);
    const reader = new ElementReader({ read: edgeReader(this.readRange, mayFetch, isUnavailable), fileSize: this.fileSize, portionBytes: this.portionBytes });
    const leftOut = (error) => {
      if (!(error instanceof OutsideReadableEdges)) throw error;
      tags.outsideEdges = true;
    };
    const dataOf = async (at, id) => {
      if (at === null) return null;
      const header = await reader.header(at, layout.segmentEnd);
      return header && header.id === id ? reader.data(header) : null;
    };
    try {
      const data = await dataOf(layout.tagsAt, ID_TAGS);
      if (data) Object.assign(tags, workFromTags(data));
    } catch (error) { leftOut(error); }
    try {
      const data = await dataOf(layout.chaptersAt, ID_CHAPTERS);
      if (data) tags.chapterTitles = textList(chapterTitlesOf(data).filter((title) => !isNumberingOnly(title)));
    } catch (error) { leftOut(error); }
    try {
      const cover = await this.#coverAddress(reader, layout);
      if (cover && cover.size > 0 && cover.size <= MAX_COVER_BYTES) tags.cover = { type: cover.mediaType, size: cover.size };
    } catch (error) { leftOut(error); }
    tags.trackTitles = await this.trackTitlesForWork();
    if (!tags.outsideEdges) this.#workTags = tags;
    return tags;
  }

  /**
   * The cover the file carries as an attachment, its bytes checked to be the
   * image its type says. `null` where there is none, it is larger than
   * {@link MAX_COVER_BYTES}, or its bytes are not an image a browser shows.
   *
   * @param {(start: number, end: number) => boolean} mayFetch
   * @returns {Promise<{ type: string, bytes: Buffer } | null>}
   */
  async readCover(mayFetch) {
    const layout = await this.#segmentLayout();
    if (!layout) return null;
    const read = edgeReader(this.readRange, mayFetch, isUnavailable);
    const reader = new ElementReader({ read, fileSize: this.fileSize, portionBytes: this.portionBytes });
    const cover = await this.#coverAddress(reader, layout);
    if (!cover || cover.size === 0 || cover.size > MAX_COVER_BYTES) return null;
    const bytes = Buffer.from(await read(cover.at, cover.at + cover.size - 1));
    const type = imageTypeOf(bytes);
    return type && COVER_TYPES.has(type) ? { type, bytes } : null;
  }

  /**
   * Where the cover's data lies, from the headers of the attachments: each
   * `AttachedFile`'s name and media type are read, its data never — fonts of
   * an anime release are megabytes each.
   *
   * @param {ElementReader} reader
   * @param {SegmentLayout} layout
   * @returns {Promise<{ at: number, size: number, mediaType: string } | null>}
   */
  async #coverAddress(reader, layout) {
    if (this.#coverAt !== undefined) return this.#coverAt;
    if (layout.attachmentsAt === null) return (this.#coverAt = null);
    const attachments = await reader.header(layout.attachmentsAt, layout.segmentEnd);
    if (!attachments || attachments.id !== ID_ATTACHMENTS || attachments.end === null) return (this.#coverAt = null);
    const files = [];
    for (let at = attachments.dataOffset; at < attachments.end;) {
      const file = await reader.header(at, attachments.end);
      if (!file || file.end === null) break;
      if (file.id === ID_ATTACHED_FILE) {
        const found = { name: "", mediaType: "", at: null, size: 0 };
        for (let inner = file.dataOffset; inner < file.end;) {
          const field = await reader.header(inner, file.end);
          if (!field || field.end === null) break;
          if (field.id === ID_FILE_NAME || field.id === ID_FILE_MEDIA_TYPE) {
            // One that runs past the attachment is not read: it would be the bytes behind it.
            const bytes = field.end <= file.end ? await reader.data(field) : null;
            const value = bytes ? stripTrailingNuls(bytes.toString("utf8")) : "";
            if (field.id === ID_FILE_NAME) found.name = value;
            else found.mediaType = value.toLowerCase();
          } else if (field.id === ID_FILE_DATA) {
            found.at = field.dataOffset;
            found.size = field.size ?? 0;
          }
          inner = field.end;
        }
        if (found.at !== null) files.push(found);
      }
      at = file.end;
    }
    const index = coverIndexOf(files);
    this.#coverAt = index < 0 ? null : { at: files[index].at, size: files[index].size, mediaType: files[index].mediaType || "image/jpeg" };
    return this.#coverAt;
  }

  /**
   * Every track the file declares, in its order, read once.
   *
   * @returns {Promise<import("../tracks/index.js").ContainerTrack[]>}
   */
  async readTracks() {
    this.#declarations ??= new RetainedReads(this.packetMemory);
    if (this.#tracks !== null) {
      return this.#tracks;
    }
    const layout = await this.#segmentLayout();
    if (!layout || layout.tracksAt === null) {
      this.#tracks = [];
      return this.#tracks;
    }
    const reader = new ElementReader({ read: this.readRange, fileSize: this.fileSize, portionBytes: this.portionBytes });
    const tracksHeader = await reader.header(layout.tracksAt, layout.segmentEnd);
    if (!tracksHeader || tracksHeader.id !== ID_TRACKS || tracksHeader.end === null) {
      this.#tracks = [];
      return this.#tracks;
    }
    /** @type {import("../tracks/index.js").ContainerTrack[]} */
    const result = [];
    const counters = { video: -1, audio: -1, subtitle: -1 };
    /** @type {Map<string, import("../tracks/index.js").ContainerTrack>} */
    const byUid = new Map();
    const within = this.#readerWithin(tracksHeader.end);
    let at = tracksHeader.dataOffset;
    while (at < tracksHeader.end) {
      const entry = await within.header(at, tracksHeader.end);
      if (!entry || entry.end === null) {
        break;
      }
      if (entry.id === ID_TRACK_ENTRY) {
        const data = entry.size === 0 ? Buffer.alloc(0) : entry.size > this.portionBytes ? null
          : await this.#declarations.read(entry.dataOffset, entry.end - 1, () => within.data(entry));
        // An entry larger than one portion is refused rather than assembled.
        // Its type cannot be known without its data, so it is kept as a track
        // of no kind — which makes the count of its kind short by one, and
        // `alignWithBanner` then refuses to line the two readings up rather
        // than pairing them wrongly.
        const fields = data ? parseTrackEntry(data) : { refused: true, trackNumber: null };
        const track = trackFrom(fields, counters);
        if (track) {
          if (["V_MPEG4/ISO/AVC", "V_MPEGH/ISO/HEVC"].includes(track.codecId) && track.codecPrivateB64) {
            const configuration = (track.codecId === "V_MPEG4/ISO/AVC" ? h264Configuration : hevcConfiguration)(Buffer.from(track.codecPrivateB64, "base64"));
            track.codecConfiguration = configuration;
            track.reorderDepth = configuration.reorderDepth;
            track.width = configuration.width;
            track.height = configuration.height;
            track.bitDepth = configuration.bitDepth;
          }
          if (track.type === "video") Object.assign(track, pictureRateOf(track, fields));
          track.defaultDurationSeconds = fields.defaultDurationSeconds || track.defaultDurationSeconds || 0;
          track.seekPrerollSeconds = Math.max(fields.seekPrerollSeconds ?? 0, track.seekPrerollSeconds ?? 0);
          track.codecDelaySeconds = fields.codecDelaySeconds ?? 0;
          track.timestampScale = fields.timestampScale ?? 1;
          // A subtitle's lines are timed with it (`blockSeconds`), so one that is no scale counts as the format's default.
          // A picture keeps what is stated: its rate from block times is not taken then (`blockTimesOf`).
          if (track.type === "subtitle" && !(Number.isFinite(track.timestampScale) && track.timestampScale > 0)) {
            track.timestampScale = 1;
            this.refusedTimestampScales.set(track.trackNumber, this.refusedTimestampScales.get(track.trackNumber) ??
              { trackNumber: track.trackNumber });
          }
          track.codecRanges = [[entry.dataOffset, entry.end - 1]];
          if (fields.trackUid && (track.type === "video" || track.type === "audio")) byUid.set(fields.trackUid, track);
          result.push(track);
        }
      }
      at = entry.end;
    }
    await this.#readTrackRates(reader, layout, byUid);
    this.#tracks = result;
    return result;
  }

  /**
   * The average rate each picture and soundtrack's statistics state, written
   * onto the track as `bitrateKbps` (`trackRatesFromTags`), and, for a picture
   * that has no rate yet, the frames its statistics count over their duration
   * as `fps` with source `frame count` (`trackFrameRatesFromTags`).
   *
   * Read strictly with the track table, like the table itself: a `Tags`
   * element whose bytes have not arrived is not an answer that the file states
   * none, so the whole reading is asked again when they have. A `Tags`
   * element larger than one portion is not read, and one that cannot be parsed
   * states no rates: a damaged tag costs the rate, never the track table.
   *
   * @param {ElementReader} reader
   * @param {SegmentLayout} layout
   * @param {Map<string, import("../tracks/index.js").ContainerTrack>} byUid
   * @returns {Promise<void>}
   */
  async #readTrackRates(reader, layout, byUid) {
    if (byUid.size === 0 || layout.tagsAt === null) return;
    const header = await reader.header(layout.tagsAt, layout.segmentEnd);
    if (!header || header.id !== ID_TAGS || header.size === null || header.size > this.portionBytes) return;
    const data = await reader.data(header);
    if (!data) return;
    let rates, frameRates;
    try {
      rates = trackRatesFromTags(data);
      frameRates = trackFrameRatesFromTags(data);
    } catch (error) {
      if (isUnavailable(error)) throw error;
      return;
    }
    for (const [uid, kbps] of rates) {
      const track = byUid.get(uid);
      if (track) track.bitrateKbps = kbps;
    }
    // The frames a picture holds over its duration, where nothing earlier in the order of sources stated a rate.
    for (const [uid, fps] of frameRates) {
      const track = byUid.get(uid);
      if (track?.type === "video" && track.fps === null && Number.isFinite(fps) && fps > 0) {
        Object.assign(track, { fps, fpsSource: FPS_SOURCE.FRAME_COUNT });
      }
    }
  }

  /** Original-file ranges from Cues alone, without reading media block headers.
   * FFmpeg needs the declarations, the Clusters its stream search reads from the
   * first one, and the seek table as well as complete clusters.
   * One preceding cluster retains preroll; one following cluster covers demux
   * lookahead beyond the presentation cut. No packet payload is parsed here.
   */
  async supportsOriginalSourceRanges(interval = null) {
    const cues = await this.readCues();
    if (!cues?.points.length) return false;
    const video = ContainerTrack.firstUsable(await this.readTracks(), "video");
    // Sound alone is read from its own packets, as an AVI's is
    // (`AviContainer`). From the original file it was given whole clusters,
    // picture included: 260 MB for 23 pieces of a soundtrack, 38 MB for one of
    // 171 KB, on Home Assistant (r44, r46). Proxy 2.99.6 did so and no film
    // started: every stretch the download map asked for kept a table for every
    // track, 38.7 MB in a minute (r47); the soundtrack is now one chain of
    // tables of its own (`#readTrackPackets`, torrent-tv/meta#178). Asked of
    // the file as a whole, the answer is the picture's.
    if (video && interval?.trackIds?.length && !interval.trackIds.includes(video.trackNumber)) return false;
    return cues.points.some(point => point.positions.some(position => !video || position.track === video.trackNumber));
  }

  /**
   * Whether `statement` is answered from what this container has already
   * read, so it may be answered beside a read of the same file in progress
   * (`ContainerOrchestrator.inspect`), as an AVI's are. The picture's
   * ranges are arithmetic over the Cues once they are read; asked behind a
   * soundtrack's packet walk in the file's one queue, the picture's next
   * input after a seek was ready only after the sound's, one piece every
   * 7-8 s, where the two had been prepared side by side every 2 s (r57 against
   * r50, torrent-tv/meta#178).
   *
   * @param {string} statement
   * @returns {boolean}
   */
  answersWithoutReading(statement) {
    if (statement === "media-info") return this.mediaInfo?.durationSeconds != null;
    if (statement === "source-navigation") return this.#cues !== undefined && this.#tracks !== null;
    if (statement === "source-ranges") return this.#sourceSeekPoints !== null;
    return false;
  }

  async readMappedSourceRanges(interval) { return this.readSourceRanges(interval); }

  /**
   * The bytes a packet table of `interval` is read from: the clusters the
   * Cues name for it, as for the original file. Every block header in them is
   * read, and the headers lie throughout. Null without Cues, where the walk
   * itself finds what it needs.
   */
  async packetWalkRanges(interval) {
    if (!await this.supportsOriginalSourceRanges()) return null;
    const ranges = await this.readSourceRanges(interval);
    return ranges.kind === "result" ? ranges : null;
  }

  async readSourceRanges(interval) {
    if (!Number.isFinite(interval?.from) || !Number.isFinite(interval?.to) || interval.to <= interval.from) {
      throw new TypeError("Source ranges require a finite increasing interval.");
    }
    const layout = await this.#segmentLayout();
    if (!layout || layout.firstClusterAt === null) return { kind: "terminal", reason: "source-has-no-clusters" };
    const cues = await this.readCues();
    if (!await this.supportsOriginalSourceRanges()) return { kind: "needs-index", reason: "source-has-no-cue-map" };
    const tracks = await this.readTracks();
    const requested = tracks.filter(track => !interval.trackIds?.length || interval.trackIds.includes(track.trackNumber));
    const video = ContainerTrack.firstUsable(tracks, "video");
    const points = this.#sourceSeekPoints ??= cues.points.flatMap(point => point.positions
      .filter(position => !video || position.track === video.trackNumber)
      .map(position => ({ at: position.clusterAt, seconds: point.ticks * layout.secondsPerTick })))
      .sort((left, right) => left.seconds - right.seconds || left.at - right.at);
    if (!points.length) return { kind: "needs-index", reason: "source-has-no-cue-map" };
    const preroll = requested.reduce((most, track) => Math.max(most, track.seekPrerollSeconds ?? 0), 0);
    const firstAt = (seconds, strict) => {
      let low = 0, high = points.length;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (points[middle].seconds < seconds || strict && points[middle].seconds === seconds) low = middle + 1;
        else high = middle;
      }
      return low;
    };
    const first = Math.max(0, firstAt(interval.from - preroll, true) - 2);
    const beyond = firstAt(interval.to, false);
    const following = points[beyond + 1];
    const mediaEnd = following ? following.at - 1 : layout.segmentEnd - 1;
    const elementEnd = async at => {
      if (this.#sourceElementEnds.has(at)) return this.#sourceElementEnds.get(at);
      const reader = new ElementReader({ read: this.readRange, fileSize: this.fileSize, portionBytes: this.portionBytes });
      const header = await reader.header(at, layout.segmentEnd);
      if (!header || header.end === null) return null;
      this.#sourceElementEnds.set(at, header.end);
      return header.end;
    };
    const cuesEnd = await elementEnd(layout.cuesAt);
    if (cuesEnd === null) return { kind: "terminal", reason: "source-seek-index-is-unbounded" };
    const requestBytes = 1024 * 1024;
    const paddedEnd = end => Math.min(this.fileSize - 1, end + requestBytes);
    // FFmpeg's stream search reads on from the first Cluster for its stated
    // media time and stops on the first packet past it, which lies before the
    // first Cue later than that time; the padding holds its read-ahead.
    const searchEnd = points[firstAt(points[0].seconds + FFMPEG_STREAM_SEARCH_SECONDS, true)];
    const commonRanges = [[0, paddedEnd((searchEnd ? searchEnd.at : layout.segmentEnd) - 1)],
      [layout.cuesAt, paddedEnd(cuesEnd - 1)],
      [Math.max(0, this.fileSize - requestBytes), this.fileSize - 1]];
    // SeekHead may name top-level declarations after media clusters. Preserve
    // their original bytes instead of reconstructing declarations for FFmpeg.
    for (const at of [layout.infoAt, layout.tracksAt, layout.tagsAt, layout.chaptersAt, layout.attachmentsAt]) {
      if (at === null || at < layout.firstClusterAt) continue;
      const end = await elementEnd(at);
      if (end === null) return { kind: "terminal", reason: "source-declarations-are-unbounded" };
      commonRanges.push([at, paddedEnd(end - 1)]);
    }
    const intervalRanges = [[points[first].at, paddedEnd(mediaEnd)]];
    const ranges = [...commonRanges, ...intervalRanges];
    return { kind: "result", from: interval.from, to: interval.to, ranges: unionInclusive(ranges), commonRanges, intervalRanges, fileLength: this.fileSize,
      streamSearchSeconds: FFMPEG_STREAM_SEARCH_SECONDS, demuxer: "matroska" };
  }

  /**
   * @param {object} [interval]
   * @param {{ isCurrent?: () => boolean, readRange?: (start: number, end: number) => Promise<Buffer | null> | Buffer | null }} [options]
   *   A walk whose request is no longer current stops between clusters and
   *   answers null. `readRange`, when given, is where this one walk reads
   *   instead of the file's own reader; what it does not hold is unavailable.
   *   `account`, when given, is told how long each track's walk waited for
   *   that track's earlier walks and what it read (`lockMs`, `reads`, `bytes`).
   */
  async readPacketIndex(interval, { isCurrent, readRange, holdsUntil, account } = {}) {
    if (this.#packets) return this.#packets;
    const layout = await this.#segmentLayout();
    if (!layout) throw new Statement("Matroska Segment is absent.");
    const tracks = await this.readTracks();
    const info = await this.readMediaInfo();
    const declared = new Map(tracks.filter(track => ["video", "audio", "subtitle"].includes(track.type))
      .map(track => [track.trackNumber, track]));
    // The tracks this request reads: those it names, the picture and sound
    // when it names none, and every track for the whole file.
    const requested = [...declared.values()].filter(track => interval?.trackIds ? interval.trackIds.includes(track.trackNumber)
      : !interval || ["video", "audio"].includes(track.type));
    let lines = await this.#clustersOfLines(layout, requested, interval);
    let start = interval ? await this.#packetStart(layout, tracks, interval, lines) : (layout.firstClusterAt ?? layout.segmentEnd);
    if (lines.size > 0 && this.#clusterStarts.get(start) === false) {
      // The Cues are wrong about this stretch, as this request's walk or an earlier one of any track found: it is read
      // as if they stated no line.
      for (const [id, { first }] of lines) if (first === start) this.#refuseIndex(id, "an entry names a place where no cluster starts");
      lines = new Map();
      start = await this.#packetStart(layout, tracks, interval, lines);
    }
    // The last frame ends where the film does, on the packets' own clock.
    const endSeconds = info.durationSeconds === null ? null : info.durationSeconds + (info.startTimeSeconds ?? 0);
    const streams = new Map();
    const complete = new Set();
    let whole = true;
    for (const track of requested) {
      const lastLineAt = lines.get(track.trackNumber)?.last ?? null;
      if (lines.has(track.trackNumber) && lastLineAt === null) {
        // No line of this track is shown in the interval: nothing to read, and the answer is an empty one.
        streams.set(track.trackNumber, new PacketRecords());
        continue;
      }
      const chain = await this.#readTrackPackets(layout, tracks, track, start, interval, isCurrent,
        readRange ? strictReader(readRange, this.fileSize) : this.readRange, account, readRange ? holdsUntil : null, lastLineAt);
      if (!chain) return null;
      if (chain.misplaced) {
        this.#clusterStarts.set(start, false);
        return this.readPacketIndex(interval, { isCurrent, readRange, holdsUntil, account });
      }
      // Found in this read: `#clustersOfLines` refuses the track's index now.
      if (lines.has(track.trackNumber) && this.#holdsUnendedLine(track.trackNumber)) {
        return this.readPacketIndex(interval, { isCurrent, readRange, holdsUntil, account });
      }
      streams.set(track.trackNumber, chain.records);
      if (chain.reachesEnd) complete.add(track.trackNumber);
      if (!chain.reachesEnd || chain.startAt !== layout.firstClusterAt) whole = false;
    }
    const index = buildMatroskaIndex({ declared, streams, endSeconds, complete, covered: interval ?? null,
      packetMemory: this.packetMemory });
    if (!interval && whole) this.#packets = index;
    return index;
  }

  /**
   * Record these tracks' packets over `interval` from bytes another reader
   * already holds, reading nothing of the file itself.
   *
   * A soundtrack's piece is walked over the clusters the Cues name for its
   * interval, the picture's bytes with it: about 20 MB for 0.3 MB of sound on
   * the field's 1080p film, read through the torrent thread a second time
   * after the picture's input had copied the same clusters. Walked from that
   * copy while it is held, the sound's input later reads only its own packets
   * and the gaps of at most `RANGE_COST_BYTES` among them (r61,
   * torrent-tv/meta#178).
   *
   * @param {{ from: number, to: number, trackIds: number[] }} interval
   * @param {(start: number, end: number) => Buffer | null} readRange - Null where it does not hold the bytes.
   * @param {(start: number) => number | null} [holdsUntil] - One past the last byte held from `start` on, if known.
   * @returns {Promise<"walked" | "missing" | "memory">} Whether the
   *   interval's packets are recorded, or what stopped the walk: bytes the
   *   copy does not hold, or memory refused.
   */
  async learnPackets(interval, readRange, holdsUntil = null) {
    try {
      return await this.readPacketIndex(interval, { readRange, holdsUntil }) !== null ? "walked" : "missing";
    } catch (error) {
      // The sound's own walk reads the rest later, from where this one stopped.
      if (isUnavailable(error)) return "missing";
      if (error instanceof IndexMemoryUnavailable) return "memory";
      throw error;
    }
  }

  /**
   * One track's packets from `start` on, read as far as the interval needs.
   *
   * The reading that holds `start` goes on; with none, one begins there. A
   * reading that reaches the next begins nothing new: the two adjoin and the
   * walk goes on where the next one stopped. Before this, every request the
   * download map made for a stretch not yet read began a reading of its own
   * with a table for every track of the file; a 25-minute film's soundtrack
   * asked 147 of them and held 38.7 MB of mostly empty tables in its first
   * minute, and the rest was refused memory (r47, torrent-tv/meta#178).
   *
   * `lastLineAt` is the last cluster of the interval's lines where the Cues
   * state them (`#clustersOfLines`): the walk ends once it has passed that
   * cluster. Without it the walk ends when the packet tail covers the interval,
   * which for a subtitle before a silence may lie far on. A video copy must
   * also settle the closing sync, including one in an earlier reading.
   *
   * With it, `start` is a place the Cues name for a line, and a Cluster must
   * start there. A reading that has gone past it knows (`#clusterStarts`);
   * otherwise the walk finds out when it comes to it. A reading begun there is
   * kept only once it has: left inside a cluster, it would be joined by every
   * later walk that reaches it.
   *
   * @returns {Promise<{ records: PacketRecordsChain, startAt: number, reachesEnd: boolean } | { misplaced: true } | null>}
   *   `misplaced` where `start` is a line's place with no Cluster at it; null for a request no longer current.
   */
  async #readTrackPackets(layout, tracks, track, start, interval, isCurrent, reader, account = null, holdsUntil = null, lastLineAt = null) {
    const id = track.trackNumber;
    const previous = this.#packetWalks.get(id) ?? Promise.resolve();
    let finished;
    const walk = previous.then(() => new Promise(resolve => { finished = resolve; }));
    this.#packetWalks.set(id, walk);
    const work = account?.begin?.();
    work?.link("track", id);
    const waitedFrom = Date.now();
    await previous;
    const locked = work?.now();
    if (work) {
      work.observation("packet-lock", { sampleEnd: locked, activeMs: 0, blockedMs: locked - work.started,
        calibration: "track-lock" });
      work.member("join", "competing");
    }
    let packets;
    const read = account ? async (start, end) => {
      const sampleStart = work?.now();
      let bytes;
      try {
        bytes = await reader(start, end);
      } finally {
        if (bytes) work?.observation("packet-read", { sampleStart, unit: "bytes", done: bytes.length });
        work?.observation("packet-read", { sampleStart, reason: "not-observed" });
      }
      account.reads += 1;
      account.bytes += bytes.length;
      return bytes;
    } : reader;
    if (account) account.lockMs += Date.now() - waitedFrom;
    const readings = this.#packetReadings.get(id) ?? [];
    this.#packetReadings.set(id, readings);
    let begun = null;
    try {
      const position = reading => reading.cluster ? reading.cluster.cursor : reading.at;
      let first = readings.find(reading => reading.startAt <= start && position(reading) >= start);
      if (lastLineAt !== null && first && position(first) > start && !this.#clusterStarts.get(start)) return { misplaced: true };
      if (!first) {
        first = begun = { startAt: start, at: start, cluster: null };
        readings.push(first);
        readings.sort((left, right) => left.startAt - right.startAt);
      }
      const chainOf = () => {
        const parts = [first];
        while (parts.at(-1).next) parts.push(parts.at(-1).next);
        return parts;
      };
      const viewOf = parts => new PacketRecordsChain(parts.map(reading => reading.packets?.get(id))
        .filter(Boolean));
      // Asked after every block of a walk: the reading being extended answers
      // alone once it holds the packets the question looks at.
      const asked = interval ? { ...interval, trackIds: [id] } : null;
      const depth = track.type === "video" ? track.reorderDepth : 0;
      // WHERE THE WALK WILL READ, as the Cues name it (`packetWalkRanges`):
      // read a portion at a time across cluster boundaries too. Read a
      // cluster's header and its contents apart, a soundtrack piece took
      // about sixteen reads of the torrent thread, each waiting for its loop
      // (0.5-0.8 s late on Home Assistant), and 7-12 s to prepare with every
      // byte held (r56, torrent-tv/meta#178).
      // The lines' own clusters are read up to the last one's header, which
      // states where that cluster ends.
      const walked = interval && lastLineAt === null ? await this.packetWalkRanges(interval) : null;
      const readsThrough = lastLineAt !== null ? () => lastLineAt : walked ? start => {
        const range = walked.ranges.find(([from, to]) => from <= start && start <= to);
        return range ? range[1] + 1 : null;
      } : null;
      // A reading stands at the start of a cluster until it has read it whole.
      const passedLastLine = reading => reading.at > lastLineAt;
      // Each joined reading keeps the proof with its own records, so a walk
      // interrupted by missing bytes resumes the same search on its next call.
      const closingSyncAt = matroskaClosingSyncAt(asked?.to);
      for (;;) {
        const parts = chainOf();
        const current = parts.at(-1);
        if (current.reachedEnd) break;
        let earlierSync, view;
        const covered = () => {
          if (!asked || !Number.isFinite(asked.to)) return false;
          if (lastLineAt !== null) return passedLastLine(current);
          const own = current.packets?.get(id);
          const closingSync = () => {
            earlierSync ??= parts.slice(0, -1).some(reading => closingSyncAt(reading.packets.get(id)));
            return earlierSync || closingSyncAt(own);
          };
          if (own && Number.isSafeInteger(depth) && own.length > depth) return matroskaTrackCovered(track, own, asked, closingSync);
          if (!parts.every(reading => reading.packets)) return false;
          view ??= viewOf(parts);
          return matroskaTrackCovered(track, view, asked, closingSync);
        };
        const following = readings.find(reading => reading.startAt > current.startAt);
        const outcome = await walkMatroskaPackets({ readRange: read, fileSize: this.fileSize,
          portionBytes: this.portionBytes, layout, tracks, trackIds: [id], interval, packetMemory: this.packetMemory,
          state: current, until: following?.startAt ?? null, isCovered: covered, readsThrough, isCurrent, holdsUntil,
          clusterAt: lastLineAt === null ? null : start, clusterStarts: track.type === "subtitle" ? this.#clusterStarts : null });
        if (outcome === "obsolete") return null;
        if (outcome === "misplaced") return { misplaced: true };
        if (outcome !== "until") break;
        current.next = following;
      }
      // The request reads as far as its interval reaches, not every reading
      // adjoined since: each of its packets is looked at once per request.
      const parts = chainOf();
      if (asked && Number.isSafeInteger(depth)) {
        let closingSync = false;
        const reaching = parts.findIndex(reading => {
          if (lastLineAt !== null) return passedLastLine(reading);
          const own = reading.packets.get(id);
          if (track.type === "video" && asked.modes?.[id] === "copy") closingSync ||= closingSyncAt(own);
          return own.length > depth && matroskaTrackCovered(track, own, asked, () => closingSync);
        });
        if (reaching >= 0) parts.length = reaching + 1;
      }
      const records = viewOf(parts);
      packets = records.length;
      return { records, startAt: first.startAt, reachesEnd: parts.at(-1).reachedEnd === true };
    } finally {
      // This count includes already retained packet records. It cannot
      // measure newly walked packets or the active work between file reads.
      if (packets !== undefined) work?.observation("packet-walk", { sampleStart: locked, unit: "packets",
        total: packets, calibration: "packet-table-coverage" });
      work?.observation("packet-walk", { sampleStart: locked, reason: "not-observed" });
      work?.member("leave", "competing");
      work?.end(packets === undefined ? "failed" : "success");
      if (begun && lastLineAt !== null && !this.#clusterStarts.get(start)) {
        readings.splice(readings.indexOf(begun), 1);
        begun.packets?.get(id)?.dispose();
      }
      finished();
      if (this.#packetWalks.get(id) === walk) this.#packetWalks.delete(id);
    }
  }

  /**
   * Per subtitle track, the first and the last cluster of its lines shown in
   * `interval`, where the Cues state every line of the track: null for both
   * when no line is shown there. A track the Cues do not state is absent, and
   * its reason is in `refusedSubtitleIndexes`: the table was not read whole, it
   * has no entry of the track, an entry of it has no time, no place, no duration
   * or one of 0, or names a place outside the clusters, or a block of it was
   * read that has no duration. Such a line ends with the next one, which a read
   * of the stretch alone does not see. Every track of a request for picture or
   * sound is absent too.
   *
   * On Home Assistant a seek to 900 s with an embedded subtitle chosen took
   * 185 s where the picture was there after 40 s: the subtitle was read through
   * the file from where its last read had stopped (torrent-tv/meta#261).
   *
   * One pass over the Cues a request, with no table of its own beside them.
   *
   * @returns {Promise<Map<number, { first: number | null, last: number | null }>>}
   */
  async #clustersOfLines(layout, requested, interval) {
    const lines = new Map();
    if (!Number.isFinite(interval?.from) || !Number.isFinite(interval.to) || layout.firstClusterAt === null ||
      !requested.every(track => track.type === "subtitle")) return lines;
    const cues = await this.readCues();
    if (!cues && !this.#cuesUnreadable) return lines;
    const asked = new Set(requested.map(track => track.trackNumber));
    const refuse = (track, reason) => {
      this.#refuseIndex(track, reason);
      asked.delete(track);
      lines.delete(track);
    };
    for (const track of [...asked]) {
      const reason = this.#cuesUnreadable ?? cues.unread ?? cues.lacking.get(track) ?? (this.#holdsUnendedLine(track) ? "a block has no duration" : null);
      if (reason) refuse(track, reason);
    }
    for (const { ticks, positions } of cues?.points ?? []) {
      if (asked.size === 0) break;
      const seconds = ticks * layout.secondsPerTick;
      for (const { track, clusterAt, durationTicks } of positions) {
        if (!asked.has(track)) continue;
        if (!durationTicks) {
          refuse(track, durationTicks === null ? "an entry has no CueDuration" : "an entry has a CueDuration of 0");
          continue;
        }
        if (clusterAt < layout.firstClusterAt || clusterAt >= layout.segmentEnd) {
          refuse(track, "an entry names a place outside the clusters");
          continue;
        }
        let clusters = lines.get(track);
        if (!clusters) lines.set(track, clusters = { first: null, last: null });
        // Seconds are added as the packets' own are (`PacketIndex.inputFor`), so both agree on a line that ends at `from`.
        if (seconds >= interval.to || seconds + durationTicks * layout.secondsPerTick <= interval.from) continue;
        clusters.first = Math.min(clusters.first ?? clusterAt, clusterAt);
        clusters.last = Math.max(clusters.last ?? clusterAt, clusterAt);
      }
    }
    for (const track of asked) if (!lines.has(track)) refuse(track, "they have no entry of it");
    return lines;
  }

  #refuseIndex(trackNumber, reason) {
    if (!this.refusedSubtitleIndexes.has(trackNumber)) this.refusedSubtitleIndexes.set(trackNumber, { trackNumber, reason });
  }

  /** Whether a block of this subtitle track that has no duration of its own was read. */
  #holdsUnendedLine(trackNumber) {
    return this.#packetReadings.get(trackNumber)?.some(reading => reading.holdsUnended) === true;
  }

  /**
   * The cluster a request's walk starts at. `lines` is what `#clustersOfLines`
   * answers for it.
   */
  async #packetStart(layout, tracks, interval, lines) {
    const first = layout.firstClusterAt ?? layout.segmentEnd;
    const requested = tracks.filter(track => interval.trackIds ? interval.trackIds.includes(track.trackNumber)
      : ["video", "audio"].includes(track.type));
    // A subtitle can remain visible across arbitrarily many picture Clusters;
    // only its own cues can say that an earlier line has ended. Where a track's
    // do not, the request starts at the first cluster.
    if (requested.every(track => track.type === "subtitle")) {
      const starts = [...lines.values()].map(clusters => clusters.first).filter(at => at !== null);
      return starts.length > 0 && requested.every(track => lines.has(track.trackNumber)) ? starts.reduce((least, at) => Math.min(least, at)) : first;
    }
    if (!Number.isFinite(interval.from) || interval.from <= 0) return first;
    const cues = await this.readCues();
    const cueTrack = requested.find(track => track.type === "video") ??
      ContainerTrack.firstUsable(tracks, "video") ?? requested[0];
    if (!cueTrack) return first;
    const points = (cues?.points ?? []).flatMap(point => point.positions
      .filter(position => position.track === cueTrack.trackNumber && position.clusterAt >= first && position.clusterAt < layout.segmentEnd)
      .map(position => ({ at: position.clusterAt, seconds: point.ticks * layout.secondsPerTick })))
      .sort((a, b) => a.seconds - b.seconds);
    const preroll = requested.reduce((most, track) =>
      Math.max(most, track.seekPrerollSeconds ?? 0, track.defaultDurationSeconds ?? 0), 0);
    let preceding = -1;
    for (let index = 0; index < points.length && points[index].seconds <= interval.from - preroll; index++) preceding = index;
    // A picture's leading frames may depend on the Cluster before its cue, so
    // a picture begins one cue earlier. Sound and subtitles do not: the
    // preroll above already reaches the cue whose Cluster holds a frame that
    // overlaps the cut and the frames a decoder needs before it. Begun a cue
    // earlier as well, a soundtrack's walk started a Cluster before the bytes
    // the picture's input had copied for the same piece and could not be
    // walked from them (r65, torrent-tv/meta#178).
    const back = requested.some(track => track.type === "video") ? 1 : 0;
    return preceding < 0 ? first : points[Math.max(0, preceding - back)].at;
  }

  /**
   * The Cues table, read once, every CuePoint with every track it names.
   *
   * @returns {Promise<CuesTable | null>}
   *   Null where the file has no Cues element, or one that cannot be read at
   *   all (`#cuesUnreadable`) — a statement about the file, kept. A Cues
   *   element that has not downloaded throws and is not kept.
   */
  async readCues() {
    if (this.#cues !== undefined) {
      return this.#cues;
    }
    const layout = await this.#segmentLayout();
    if (!layout || layout.cuesAt === null) {
      this.#cues = null;
      return null;
    }
    const reader = new ElementReader({ read: this.readRange, fileSize: this.fileSize, portionBytes: this.portionBytes });
    const cues = await reader.header(layout.cuesAt, layout.segmentEnd);
    if (!cues || cues.id !== ID_CUES || cues.end === null) {
      // The SeekHead names a position with no Cues element at it. The file is
      // wrong there, and the same bytes will say the same thing next time. Or
      // they have no stated size, which only a Segment and a Cluster may.
      this.#cues = null;
      this.#cuesUnreadable = cues?.id === ID_CUES ? "they have no stated size" : "the SeekHead names a place that holds none";
      return null;
    }
    const points = [];
    const lacking = new Map();
    let unread = null;
    const within = this.#readerWithin(cues.end);
    let at = cues.dataOffset;
    while (at < cues.end) {
      const point = await within.header(at, cues.end);
      if (!point || point.end === null) {
        unread ??= "they could not be read to their end";
        break;
      }
      if (point.end > cues.end) {
        unread ??= "their last element is cut short";
      }
      if (point.id === ID_CUE_POINT) {
        const data = await within.data(point);
        if (data) {
          const parsed = parseCuePoint(data, layout.segmentDataOffset);
          unread ??= parsed.unread;
          for (const [track, reason] of parsed.lacking) if (!lacking.has(track)) lacking.set(track, reason);
          if (parsed.point) {
            points.push(parsed.point);
          }
        } else {
          unread ??= "an entry is larger than one read";
        }
      } else if (point.id !== ID_VOID && point.id !== ID_CRC32) {
        unread ??= "they hold an element that is no entry";
      }
      at = point.end;
    }
    this.#cues = { points, unread, lacking };
    return this.#cues;
  }

  /**
   * This container's subtitle tracks, the Cues table and the clusters it
   * names — everything the cue walk starts from.
   *
   * `cuesState` says whether the file has a Cues table at all; where it has
   * none, the walk finds clusters from the downloaded bytes themselves.
   *
   * @returns {Promise<object | null>} Null for bytes that are not Matroska.
   */
  async readSubtitlePlan() {
    const layout = await this.#segmentLayout();
    if (!layout) {
      return null;
    }
    const allTracks = await this.readTracks();
    const cues = await this.readCues();
    const subtitles = allTracks.filter((track) => track.type === "subtitle");
    const declared = subtitles.map((track) => ({
      trackNumber: track.trackNumber,
      codecId: track.codecId,
      // The three-letter code: this list is lined up against ffmpeg's banner,
      // which prints that form. The RFC 5646 tag rides beside it.
      language: track.languageCode || track.language,
      languageBcp47: track.languageBcp47,
      declaresLanguage: track.declaresLanguage,
      languageSource: track.languageSource,
      name: track.name,
      isDefault: track.isDefault,
      declaresDefault: track.declaresDefault,
      isEnabled: track.isEnabled,
      isForced: track.isForced === true,
      isHearingImpaired: track.isHearingImpaired === true
    }));
    /** @type {Map<number, Set<number>>} */
    const byTrack = new Map();
    /** @type {Map<number, number>} */
    const entrySeconds = new Map();
    for (const point of cues?.points ?? []) {
      const seconds = point.ticks * layout.secondsPerTick;
      for (const { track, clusterAt } of point.positions) {
        if (!byTrack.has(track)) {
          byTrack.set(track, new Set());
        }
        byTrack.get(track).add(clusterAt);
        // The cluster begins at or before the earliest frame that names it.
        const known = entrySeconds.get(clusterAt);
        if (known === undefined || seconds < known) {
          entrySeconds.set(clusterAt, seconds);
        }
      }
    }
    const tracks = subtitles
      .filter((track) => TEXT_CODECS_MATROSKA.has(track.codecId) && track.isEnabled)
      .map((track) => ({
        trackNumber: track.trackNumber,
        declaredIndex: track.declaredIndex,
        codecId: track.codecId,
        language: track.language,
        languageBcp47: track.languageBcp47,
        declaresLanguage: track.declaresLanguage,
        languageSource: track.languageSource,
        name: track.name,
        isDefault: track.isDefault,
        isForced: track.isForced === true,
        isHearingImpaired: track.isHearingImpaired === true,
        codecPrivate: track.codecPrivateB64,
        // What the time of a block of the track is counted with (`blockSeconds`).
        timestampScale: track.timestampScale,
        codecDelaySeconds: track.codecDelaySeconds,
        clusterPositions: [...(byTrack.get(track.trackNumber) ?? [])].sort((left, right) => left - right)
      }));
    return {
      tracks,
      declared,
      secondsPerTick: layout.secondsPerTick,
      segmentDataOffset: layout.segmentDataOffset,
      fileSize: this.fileSize,
      segmentEnd: layout.segmentEnd,
      firstClusterAt: layout.firstClusterAt,
      cuesState: cues ? "complete" : "absent",
      entryPoints: [...entrySeconds].map(([at, seconds]) => ({ at, seconds })).sort((left, right) => left.at - right.at),
      subtitleTrackNumbers: tracks.map((track) => track.trackNumber),
      allTrackNumbers: allTracks.map((track) => track.trackNumber).filter((number) => Number.isFinite(number))
    };
  }

  get walksEveryTrack() {
    return true;
  }

  /**
   * The cues this file holds now, for every text track at once — see
   * `matroska-clusters.js` for how clusters are found and in what order read.
   *
   * @param {object} plan
   * @param {object} track
   * @param {object} progress
   * @param {import("./Container.js").HeldReader} held
   * @returns {Promise<{ found: Map<number, object[]>, covered: number, indexed: number, withdrawn: number[], stats: object }>}
   */
  async readHeldCues(plan, track, progress, held) {
    const walked = await walkHeldClusters({ plan, progress, held });
    const found = new Map();
    for (const candidate of plan.tracks) {
      const blocks = walked.found.get(candidate.trackNumber);
      if (!blocks) {
        continue;
      }
      found.set(
        candidate.trackNumber,
        blocks.map((block) => ({
          startSeconds: block.startSeconds,
          endSeconds: block.endSeconds,
          // The block's bytes become text HERE, where the container that
          // framed them is known.
          text: MatroskaContainer.cueTextOf(block.payload, candidate.codecId),
          source: block.source
        }))
      );
    }
    return { ...walked, found };
  }

  /**
   * The text field of one cue as Matroska frames it.
   *
   * Two rules, both from `matroska.org/technical/subtitles.html`, "Now, how are
   * they stored in Matroska?":
   *
   * 1. "All text is converted to UTF-8", so the block is decoded as UTF-8 and
   *    no other encoding is guessed at. A subtitle FILE is a different matter —
   *    there the bytes may be Windows-1251 and `decodeSubtitleBytes` sniffs for
   *    it — but a muxer had to convert before writing the block.
   * 2. "Events are stored in the Block in this order: ReadOrder, Layer, Style,
   *    Name, MarginL, MarginR, MarginV, Effect, Text", and "Start & End field
   *    are used to set TimeStamp and the BlockDuration element". So eight fields
   *    stand before the text, the two timing fields of the file's own row are
   *    NOT among them, and a read order takes their place at the front. The text
   *    itself may hold commas, so everything from the ninth field on is joined
   *    back together.
   *
   * `S_TEXT/UTF8` and `S_TEXT/WEBVTT` have no such framing: the block holds the
   * cue text and nothing else.
   *
   * @param {Buffer} payload - The block's own bytes.
   * @param {string} codecId - Matroska CodecID of the track the block belongs to.
   * @returns {string}
   */
  static cueTextOf(payload, codecId) {
    const text = Buffer.isBuffer(payload) ? payload.toString("utf8") : String(payload ?? "");
    if (String(codecId).startsWith("D_WEBVTT/")) {
      // WebM blocks prefix the cue with its identifier and settings lines.
      const first = text.indexOf("\n"), second = text.indexOf("\n", first + 1);
      if (first < 0 || second < 0) throw new Statement("WebM subtitle cue prefixes are truncated.");
      return text.slice(second + 1);
    }
    if (!["S_TEXT/ASS", "S_TEXT/SSA", "S_ASS", "S_SSA"].includes(codecId)) {
      return text;
    }
    const fields = text.split(",");
    return fields.length > ASS_FIELDS_BEFORE_TEXT ? fields.slice(ASS_FIELDS_BEFORE_TEXT).join(",") : "";
  }

  /**
   * The keyframe times of the first usable video track, from the one Cues reading.
   *
   * A CuePoint belongs to the track named inside its CueTrackPositions, and a
   * muxer indexes whatever tracks it likes — field files index their subtitle
   * tracks too, and read without the track those times entered the cut list as
   * though they were keyframes (2026-08-18). Where the filter leaves nothing
   * although a table exists, the unfiltered table is used: less exact than the
   * picture's own keyframes, better than an even grid that has nothing to do
   * with the file.
   *
   * @returns {Promise<{ times: number[], tolerance: number } | null>}
   */
  async parseKeyframeIndex() {
    const layout = await this.#segmentLayout();
    if (!layout) {
      return null;
    }
    const cues = await this.readCues();
    if (!cues) {
      return null;
    }
    const tracks = await this.readTracks();
    // The picture's own entries: a video track the file marks unusable is not
    // played, so its keyframes are not where the picture can be cut.
    const video = ContainerTrack.firstUsable(tracks, "video")?.trackNumber ?? null;
    const timesFor = (wanted) =>
      cues.points
        .filter((point) => wanted === null || point.positions.some((position) => position.track === wanted))
        .map((point) => point.ticks * layout.secondsPerTick)
        .sort((left, right) => left - right);
    const times = timesFor(video);
    if (times.length > 0) {
      return { times, tolerance: 0 };
    }
    if (video === null) {
      return null;
    }
    const unfiltered = timesFor(null);
    return unfiltered.length > 0 ? { times: unfiltered, tolerance: 0 } : null;
  }
}

/**
 * Whether this looks like a Matroska file (the EBML magic `0x1A45DFA3`).
 *
 * @param {Buffer} head
 * @returns {boolean}
 */
function isMatroska(head) {
  return head.length >= 4 && head.readUInt32BE(0) === ID_EBML;
}

/**
 * The SeekHead's entries, id to position relative to the Segment's data.
 *
 * @param {Buffer} data - The SeekHead's data.
 * @returns {Map<number, number>}
 */
function readSeekEntries(data) {
  const entries = new Map();
  for (const seek of iterateElements(data)) {
    if (seek.id !== ID_SEEK) {
      continue;
    }
    let targetId = null;
    let position = null;
    for (const field of iterateElements(data, seek.dataOffset, seek.limit)) {
      if (field.id === ID_SEEK_ID) {
        targetId = readUint(data, field);
      } else if (field.id === ID_SEEK_POSITION) {
        position = readUint(data, field);
      }
    }
    if (targetId !== null && position !== null && !entries.has(targetId)) {
      entries.set(targetId, position);
    }
  }
  return entries;
}

/**
 * The timestamp of a cluster, from its leading children.
 *
 * §5.1.3.1: the Timestamp SHOULD be the first child, or the second after a
 * CRC-32. Children before it are stepped over by their headers; reading stops
 * at the first block, so a cluster's megabytes are never pulled for this.
 *
 * @param {ElementReader} reader
 * @param {number} at
 * @param {SegmentLayout} layout
 * @returns {Promise<number | null>}
 */
async function clusterTimestampSeconds(reader, at, layout) {
  const cluster = await reader.header(at, layout.segmentEnd);
  if (!cluster || cluster.id !== ID_CLUSTER) {
    return null;
  }
  const limit = cluster.end ?? layout.segmentEnd;
  let cursor = cluster.dataOffset;
  while (cursor < limit) {
    const child = await reader.header(cursor, limit);
    if (!child || child.size === null) {
      return null;
    }
    if (child.id === ID_TIMESTAMP) {
      const ticks = await reader.uint(child, limit);
      return ticks === null ? null : ticks * layout.secondsPerTick;
    }
    if (child.id === ID_SIMPLE_BLOCK || child.id === ID_BLOCK_GROUP) {
      return null;
    }
    cursor = child.end;
  }
  return null;
}

/**
 * The time of each wanted track's first block in a cluster, from the block
 * headers alone: the cluster's timestamp, then each `SimpleBlock` and each
 * `BlockGroup`'s `Block` (§10.2, §10.3), stopping when every wanted track has
 * one, or at the end of the cluster. A block's own header is a track number
 * and three bytes, so only that is read, whatever the frame's size; an element
 * of unknown size, a header that does not fit or a block before the
 * Timestamp ends the reading with what it has.
 *
 * @param {ElementReader} reader
 * @param {number} at - The cluster's first byte.
 * @param {SegmentLayout} layout
 * @param {Map<number, { timestampScale?: number, codecDelaySeconds?: number }>} wanted - By track number.
 * @returns {Promise<Map<number, number>>} Seconds, by track number; a track's
 *   first block is the one kept, and its time is not a finite number when the
 *   track's scale is not.
 */
async function firstBlockTimes(reader, at, layout, wanted) {
  const found = new Map();
  const cluster = await reader.header(at, layout.segmentEnd);
  if (!cluster || cluster.id !== ID_CLUSTER) return found;
  const limit = cluster.end ?? layout.segmentEnd;
  let ticks = null;
  const note = async (element) => {
    // A block's header: a track number of up to 8 bytes, then 2 + 1 bytes.
    const head = await reader.peek(element, Math.min(element.size, MAX_BLOCK_HEADER_BYTES));
    const header = readBlockHeader(head, 0, head.length);
    const track = header && wanted.get(header.trackNumber);
    if (!track || found.has(header.trackNumber)) return;
    found.set(header.trackNumber, blockSeconds(ticks, header.relativeTicks, track, layout.secondsPerTick));
  };
  let cursor = cluster.dataOffset;
  while (cursor < limit && found.size < wanted.size) {
    const child = await reader.header(cursor, limit);
    if (!child || child.size === null || child.id === ID_CLUSTER) break;
    if (child.id === ID_TIMESTAMP) {
      ticks = await reader.uint(child, limit);
      if (ticks === null) break;
    } else if (child.id === ID_SIMPLE_BLOCK || child.id === ID_BLOCK_GROUP) {
      if (ticks === null) break;
      if (child.id === ID_SIMPLE_BLOCK) await note(child);
      else {
        for (let inner = child.dataOffset; inner < child.end;) {
          const part = await reader.header(inner, child.end);
          if (!part || part.size === null) break;
          if (part.id === ID_BLOCK) {
            await note(part);
            break;
          }
          inner = part.end;
        }
      }
    }
    cursor = child.end;
  }
  return found;
}

/**
 * The presentation time and frame count of every block of one track in the first Cluster, and in the Clusters after
 * it while the distinct times held are fewer than `needed`. The Cluster in which `needed` is reached is read to its end.
 * A map from each distinct time to its frame count (the larger of two blocks at one time) is held, so memory follows
 * the distinct times, not the blocks read.
 *
 * A Cluster is read as `firstBlockTimes` reads one: block headers only (`SimpleBlock`, and the `Block` of a
 * `BlockGroup`). A Cluster after the first is the next top-level `Cluster` element, elements between them stepped over
 * by their headers; an element of unknown size that is not a Cluster ends the read, as no Cluster follows it that
 * this reader can find. The Segment's end ends it too, with the times held: the blocks that follow a window's last
 * anchor in display order are then in the file, so the window is the whole of it: a track with fewer than `needed`
 * distinct times in the whole file gives no times, and the complete index states its rate. A `TrackTimestampScale`
 * that is not finite and greater than 0 gives none either, before any Cluster is read.
 *
 * @param {ElementReader} reader
 * @param {number} at - The first Cluster's first byte.
 * @param {SegmentLayout} layout
 * @param {{ trackNumber: number, timestampScale?: number }} track
 * @param {number} needed - Distinct times that end the read.
 * @returns {Promise<Array<{ seconds: number, frames: number }> | null>} One entry per distinct time, in the order each
 *   was first read; null when a Cluster is damaged, the scale is not usable or fewer than `needed` distinct times exist.
 */
async function blockTimesOf(reader, at, layout, track, needed) {
  const scale = track.timestampScale ?? 1;
  if (!(Number.isFinite(scale) && scale > 0)) return null;
  const framesAt = new Map();
  let cursor = at;
  while (cursor !== null && cursor < layout.segmentEnd && framesAt.size < needed) {
    const element = await reader.header(cursor, layout.segmentEnd);
    if (!element || element.end === null && element.id !== ID_CLUSTER) break;
    if (element.id !== ID_CLUSTER) {
      cursor = element.end;
      continue;
    }
    const cluster = await clusterBlockTimes(reader, element, layout, track);
    // A damaged Cluster gives no times, and so none from the Clusters before it: a window too short to tell
    // a step from a gap would state a wrong rate.
    if (!cluster) return null;
    for (const { seconds, frames } of cluster.blocks) {
      if (Number.isFinite(seconds)) framesAt.set(seconds, Math.max(framesAt.get(seconds) ?? 0, frames));
    }
    cursor = cluster.next;
  }
  if (framesAt.size < needed) return null;
  return [...framesAt].map(([seconds, frames]) => ({ seconds, frames }));
}

/**
 * Every block of `track` in one Cluster: its time (the Cluster's `Timestamp` plus the block's relative ticks times the
 * track's scale, in seconds) and its frame count (1, or a laced block's count, the byte after its header plus 1).
 *
 * A Cluster is damaged, and gives nothing, when a child's header cannot be read or overruns the Cluster, a child
 * other than the Cluster that ends one of unknown size has an unknown size, the `Timestamp` is wider than 8 bytes
 * (RFC 8794 §7.1), a block precedes the `Timestamp`, or a block has no complete header or lacing byte. This is a choice
 * the spec leaves open (a block or lacing byte that cannot be read: skip it or end the read); a rate read from the
 * blocks that remain would rest on a window with an unknown gap in it, so the read ends and the index states the rate.
 *
 * @returns {Promise<{ blocks: Array<{ seconds: number, frames: number }>, next: number | null } | null>} `next`: where
 *   the following Cluster may begin, null when none can follow.
 */
async function clusterBlockTimes(reader, cluster, layout, track) {
  const blocks = [];
  const limit = cluster.end ?? layout.segmentEnd;
  let ticks = null;
  const note = async (element) => {
    if (ticks === null) return false;
    // A block's header, and a laced block's frame count after it.
    const head = await reader.peek(element, Math.min(element.size, MAX_BLOCK_HEADER_BYTES + 1));
    const header = readBlockHeader(head, 0, head.length);
    if (!header) return false;
    if (header.trackNumber !== track.trackNumber) return true;
    const laced = (header.flags & LACING_FLAGS) !== 0;
    if (laced && header.dataOffset >= head.length) return false;
    blocks.push({ seconds: (ticks + header.relativeTicks * (track.timestampScale ?? 1)) * layout.secondsPerTick,
      frames: laced ? head[header.dataOffset] + 1 : 1 });
    return true;
  };
  for (let cursor = cluster.dataOffset; cursor < limit;) {
    const child = await reader.header(cursor, limit);
    if (!child) return null;
    if (child.id === ID_CLUSTER && cluster.end === null) return { blocks, next: child.at };
    if (child.end === null || child.end > limit) return null;
    if (child.id === ID_TIMESTAMP) {
      ticks = await reader.uint(child, limit);
      if (ticks === null) return null;
    } else if (child.id === ID_SIMPLE_BLOCK) {
      if (!await note(child)) return null;
    } else if (child.id === ID_BLOCK_GROUP) {
      for (let inner = child.dataOffset; inner < child.end;) {
        const part = await reader.header(inner, child.end);
        if (!part || part.end === null) return null;
        if (part.id === ID_BLOCK) {
          if (!await note(part)) return null;
          break;
        }
        inner = part.end;
      }
    }
    cursor = child.end;
  }
  return { blocks, next: cluster.end };
}

/**
 * One CuePoint: its time and every track position it names.
 *
 * @param {Buffer} data
 * @param {number} segmentDataOffset - CueClusterPosition is relative to it.
 * @returns {{ point: CuePoint | null, unread: string | null, lacking: Array<[number, string]> }}
 *   `point` is what was read of it, null without a time; `unread` and `lacking`
 *   are this entry's part of what {@link CuesTable} says.
 */
function parseCuePoint(data, segmentDataOffset) {
  let ticks = null;
  const positions = [];
  const named = [];
  const lacking = [];
  const { elements, whole } = elementsWithin(data, 0, data.length);
  let unread = whole ? null : "an entry could not be read whole";
  // A size changed to reach over what follows still parses to its end, but the entries it covers are not read.
  if (elements.some(field => field.id === ID_CUE_POINT)) unread ??= "an entry holds another entry";
  for (const field of elements) {
    if (field.id === ID_CUE_TIME) {
      ticks = readUint(data, field);
      continue;
    }
    if (field.id !== ID_CUE_TRACK_POSITIONS) {
      continue;
    }
    let track = null;
    let cluster = null;
    let durationTicks = null;
    const inside = elementsWithin(data, field.dataOffset, field.limit);
    if (!inside.whole) unread ??= "an entry could not be read whole";
    if (inside.elements.some(({ id }) => id === ID_CUE_POINT || id === ID_CUE_TRACK_POSITIONS)) unread ??= "an entry holds another entry";
    for (const inner of inside.elements) {
      if (inner.id === ID_CUE_TRACK) {
        track = readUint(data, inner);
      } else if (inner.id === ID_CUE_CLUSTER_POSITION) {
        cluster = readUint(data, inner);
      } else if (inner.id === ID_CUE_DURATION) {
        durationTicks = readUint(data, inner);
      }
    }
    if (track === null) {
      unread ??= "an entry names no track";
      continue;
    }
    named.push(track);
    if (cluster === null) {
      lacking.push([track, "an entry has no CueClusterPosition"]);
    } else {
      positions.push({ track, clusterAt: segmentDataOffset + cluster, durationTicks });
    }
  }
  if (named.length === 0) unread ??= "an entry names no track";
  if (ticks === null) {
    for (const track of named) lacking.push([track, "an entry has no CueTime"]);
  }
  return { point: ticks === null ? null : { ticks, positions }, unread, lacking };
}

/** The elements directly inside a span, and whether they fill it to its end. */
function elementsWithin(data, start, end) {
  const elements = [...iterateElements(data, start, end)];
  const last = elements.at(-1);
  return { elements, whole: (last ? last.dataOffset + last.size : start) === end };
}

/**
 * Every field of one TrackEntry this proxy reads, with RFC 9559's defaults.
 *
 * @param {Buffer} data - The TrackEntry's data.
 * @returns {object}
 */
function parseTrackEntry(data) {
  const fields = {
    refused: false,
    trackNumber: null,
    trackUid: "",
    type: null,
    codecId: "",
    language: null,
    languageBcp47: "",
    name: "",
    codecPrivateB64: "",
    isEnabled: true,
    // FlagDefault DEFAULTS TO 1; whether the file wrote it is kept apart,
    // because once the default is applied "no track marked" and "every track
    // marked" look the same.
    isDefault: true,
    declaresDefault: false,
    isForced: false,
    isHearing: false,
    isVisual: false,
    isOriginal: false,
    isCommentary: false,
    pixelWidth: null,
    pixelHeight: null,
    displayWidth: null,
    displayHeight: null,
    samplingFreq: null,
    channels: null
  };
  /** A time stated in nanoseconds, or null where it is no integer. */
  const secondsOf = (field) => {
    const nanoseconds = readUint(data, field);
    return nanoseconds === null ? null : nanoseconds / 1e9;
  };
  /** A flag that is no integer counts as set. */
  const isSet = (field) => field.size > 0 && readUint(data, field) !== 0;
  for (const f of iterateElements(data)) {
    switch (f.id) {
      case 0x23e383: fields.defaultDurationSeconds = secondsOf(f); break;
      case 0x56bb: fields.seekPrerollSeconds = secondsOf(f); break;
      case 0x56aa: fields.codecDelaySeconds = secondsOf(f); break;
      case 0x23314f: fields.timestampScale = readFloat(data, f); break;
      case ID_TRACK_NUMBER: fields.trackNumber = readUint(data, f) ?? Number.NaN; break;
      case ID_TRACK_UID: fields.trackUid = uidKeyOf(data, f); break;
      case ID_TRACK_TYPE: fields.type = readUint(data, f); break;
      case ID_CODEC_ID: fields.codecId = readString(data, f); break;
      case ID_CODEC_PRIVATE: fields.codecPrivateB64 = data.toString("base64", f.dataOffset, f.limit); break;
      // An empty element carries its default (RFC 8794 §6.3 and §11.1.19).
      case ID_LANGUAGE: fields.language = f.size === 0 ? DEFAULT_LANGUAGE : readString(data, f); break;
      case ID_LANGUAGE_BCP47: fields.languageBcp47 = readString(data, f); break;
      case ID_NAME: fields.name = readString(data, f); break;
      // Zero length carries the default, which is 1; only an explicit zero
      // takes a track away.
      case ID_FLAG_ENABLED: fields.isEnabled = f.size === 0 || readUint(data, f) !== 0; break;
      case ID_FLAG_DEFAULT: fields.isDefault = f.size === 0 || readUint(data, f) === 1; fields.declaresDefault = true; break;
      case ID_FLAG_FORCED: fields.isForced = isSet(f); break;
      case ID_FLAG_HEARING: fields.isHearing = isSet(f); break;
      case ID_FLAG_VISUAL: fields.isVisual = isSet(f); break;
      case ID_FLAG_TEXT_DESCR: break;
      case ID_FLAG_ORIGINAL: fields.isOriginal = isSet(f); break;
      case ID_FLAG_COMMENTARY: fields.isCommentary = isSet(f); break;
      case ID_VIDEO: {
        for (const vf of iterateElements(data, f.dataOffset, f.limit)) {
          if (vf.id === ID_PIXEL_WIDTH) fields.pixelWidth = readUint(data, vf);
          else if (vf.id === ID_PIXEL_HEIGHT) fields.pixelHeight = readUint(data, vf);
          else if (vf.id === ID_DISPLAY_WIDTH) fields.displayWidth = readUint(data, vf);
          else if (vf.id === ID_DISPLAY_HEIGHT) fields.displayHeight = readUint(data, vf);
        }
        break;
      }
      case ID_AUDIO: {
        for (const af of iterateElements(data, f.dataOffset, f.limit)) {
          if (af.id === ID_SAMPLING_FREQUENCY) {
            fields.samplingFreq = readFloat(data, af);
          } else if (af.id === ID_CHANNELS) {
            fields.channels = readUint(data, af);
          } else if (af.id === ID_AUDIO_BIT_DEPTH) {
            fields.bitDepth = readUint(data, af);
          }
        }
        break;
      }
      default: break;
    }
  }
  return fields;
}

/**
 * The track object one TrackEntry describes.
 *
 * The language follows RFC 9559's order: a `LanguageBCP47` element wins and
 * `Language` is then ignored; otherwise `Language`; otherwise its default,
 * `eng` — which a reader MUST apply (RFC 8794 §11.1.19). Where it came from is
 * kept as `languageSource`.
 *
 * @param {object} fields - From {@link parseTrackEntry}.
 * @param {{ video: number, audio: number, subtitle: number }} counters
 * @returns {import("../tracks/ContainerTrack.js").ContainerTrack | null}
 */
function trackFrom(fields, counters) {
  if (fields.trackNumber === null && !fields.refused) {
    return null;
  }
  const declaresLanguage = fields.languageBcp47.length > 0 || fields.language !== null;
  const languageSource = fields.languageBcp47 ? "bcp47" : fields.language !== null ? "language" : "default";
  const language = fields.languageBcp47 || (fields.language !== null ? fields.language : DEFAULT_LANGUAGE);
  const common = {
    trackNumber: fields.trackNumber,
    codecId: fields.codecId,
    language,
    languageBcp47: fields.languageBcp47,
    declaresLanguage,
    languageSource,
    languageCode: fields.language !== null ? fields.language : DEFAULT_LANGUAGE,
    name: fields.name,
    isEnabled: fields.isEnabled,
    isDefault: fields.isDefault,
    declaresDefault: fields.declaresDefault,
    codecPrivateB64: fields.codecPrivateB64
  };
  if (fields.type === TRACK_TYPE_VIDEO) {
    counters.video += 1;
    return new VideoTrack({
      ...common,
      declaredIndex: counters.video,
      width: fields.pixelWidth,
      height: fields.pixelHeight,
      displayWidth: fields.displayWidth,
      displayHeight: fields.displayHeight
    });
  }
  if (fields.type === TRACK_TYPE_AUDIO) {
    counters.audio += 1;
    return new AudioTrack({
      ...common,
      declaredIndex: counters.audio,
      isOriginal: fields.isOriginal,
      isCommentary: fields.isCommentary,
      isVisualImpaired: fields.isVisual,
      channels: fields.channels,
      samplingFrequency: fields.samplingFreq,
      bitDepth: fields.bitDepth
    });
  }
  if (fields.type === TRACK_TYPE_SUBTITLE) {
    counters.subtitle += 1;
    // A track the file marks unusable is still COUNTED: ffmpeg creates and
    // numbers a stream for it, so leaving it out would shift `declaredIndex`
    // off `0:s:N` for every track after it. It is refused where it is offered.
    const isText = TEXT_CODECS_MATROSKA.has(fields.codecId);
    const Target = isText ? TextSubtitleTrack : ImageSubtitleTrack;
    return new Target({
      ...common,
      declaredIndex: counters.subtitle,
      isForced: fields.isForced,
      isHearingImpaired: fields.isHearing,
      clusterPositions: []
    });
  }
  return new ContainerTrack({ ...common, declaredIndex: -1, type: "other" });
}

/**
 * The picture rate a video track states, from the most exact statement its file
 * makes (torrent-tv/meta#520): the codec's own, then the container's.
 *
 * 1. The codec header's rate, by codec: an H.264 or HEVC configuration with a fixed
 *    rate (`track.codecConfiguration`); for `V_MPEG1` and `V_MPEG2`, the sequence
 *    header in `CodecPrivate`; for `V_AV1`, the `av1C` sequence header's `timing_info`;
 *    for `V_MPEG4/ISO/SP|ASP|AP`, the VOL's `fixed_vop_rate`; for `V_MS/VFW/FOURCC`
 *    of `WVC1`, the VC-1 advanced sequence header. A header that is absent, invalid
 *    or truncated states none, and never fails the track table.
 * 2. `1 / DefaultDuration`, which is seconds per frame (RFC 9559).
 *
 * What a track still lacks is measured later, in this order: the `Tags`
 * statistics (`#readTrackRates`), then the first Clusters' block times
 * (`readMediaInfo`).
 *
 * @param {import("../tracks/VideoTrack.js").VideoTrack} track - With its codec configuration, if any.
 * @param {{ defaultDurationSeconds?: number | null }} fields - From {@link parseTrackEntry}.
 * @returns {{ fps: number | null, fpsSource: string | null }}
 */
function pictureRateOf(track, fields) {
  const codecRate = track.codecConfiguration?.fps ?? codecHeaderRate(track);
  if (codecRate > 0) return { fps: codecRate, fpsSource: FPS_SOURCE.CODEC_HEADER };
  if (fields.defaultDurationSeconds > 0) return { fps: 1 / fields.defaultDurationSeconds, fpsSource: FPS_SOURCE.CONTAINER_HEADER };
  return { fps: null, fpsSource: null };
}

/** The rate the codec header in `CodecPrivate` states, for the codecs whose header can; null otherwise. */
function codecHeaderRate(track) {
  if (!track.codecPrivateB64) return null;
  const codecPrivate = Buffer.from(track.codecPrivateB64, "base64");
  if (["V_MPEG1", "V_MPEG2"].includes(track.codecId)) return mpegSequenceRate(codecPrivate);
  if (track.codecId === "V_AV1") return av1SequenceRate(codecPrivate);
  if (MPEG4_PART2_CODECS.has(track.codecId)) return mpeg4VolRate(codecPrivate);
  if (track.codecId === "V_MS/VFW/FOURCC") return vc1SequenceRate(codecPrivate);
  return null;
}

function mpegSequenceRate(codecPrivate) {
  try {
    return mpegVideoConfiguration(codecPrivate)?.fps ?? null;
  } catch {
    return null;
  }
}

/**
 * Every block of one track inside one cluster held whole in a buffer.
 *
 * @param {Buffer} buffer - Bytes holding the cluster's payload.
 * @param {{ dataOffset: number, size: number }} cluster - Where that payload is.
 * @param {number} trackNumber - The track to keep.
 * @param {number} secondsPerTick - From the segment's timestamp scale.
 * @returns {{ startSeconds: number, durationSeconds: number | null, payload: Buffer }[]}
 */
function blocksOfTrack(buffer, cluster, trackNumber, secondsPerTick) {
  const blocks = [];
  let clusterTicks = null;
  const pending = [];

  const take = (blockStart, blockEnd, durationTicks) => {
    const header = readBlockHeader(buffer, blockStart, blockEnd);
    if (!header || header.trackNumber !== trackNumber) {
      return;
    }
    const payloadAt = firstFrameOffset(buffer, header.dataOffset, blockEnd, header.flags);
    if (payloadAt === null || payloadAt >= blockEnd) {
      return;
    }
    pending.push({ relativeTicks: header.relativeTicks, durationTicks, payload: buffer.subarray(payloadAt, blockEnd) });
  };

  for (const element of iterateElements(buffer, cluster.dataOffset, cluster.dataOffset + cluster.size)) {
    if (element.id === ID_TIMESTAMP) {
      clusterTicks = readUint(buffer, element);
      continue;
    }
    if (element.id === ID_SIMPLE_BLOCK) {
      take(element.dataOffset, element.limit, null);
      continue;
    }
    if (element.id !== ID_BLOCK_GROUP) {
      continue;
    }
    let blockStart = null;
    let blockEnd = null;
    let durationTicks = null;
    for (const field of iterateElements(buffer, element.dataOffset, element.limit)) {
      if (field.id === ID_BLOCK) {
        blockStart = field.dataOffset;
        blockEnd = field.limit;
      } else if (field.id === ID_BLOCK_DURATION) {
        durationTicks = readUint(buffer, field);
      }
    }
    if (blockStart !== null) {
      take(blockStart, blockEnd, durationTicks);
    }
  }
  // The Timestamp SHOULD come first (§5.1.3.1), not MUST: blocks before it are
  // placed once the cluster's time is known.
  if (clusterTicks === null) {
    return blocks;
  }
  for (const block of pending) {
    blocks.push({
      startSeconds: (clusterTicks + block.relativeTicks) * secondsPerTick,
      durationSeconds: block.durationTicks === null ? null : block.durationTicks * secondsPerTick,
      payload: block.payload
    });
  }
  return blocks;
}

/**
 * The cues of one track inside one cluster held whole in a buffer.
 *
 * @param {Buffer} bytes - The cluster, from its own element header onward.
 * @param {number} trackNumber
 * @param {number} secondsPerTick
 * @returns {{ startSeconds: number, endSeconds: number | null, payload: Buffer }[]}
 */
function harvestCluster(bytes, trackNumber, secondsPerTick) {
  const header = [...iterateElements(bytes, 0, bytes.length)][0];
  if (!header) {
    return [];
  }
  return blocksOfTrack(bytes, { dataOffset: header.dataOffset, size: header.size }, trackNumber, secondsPerTick).map(
    (block) => ({
      startSeconds: block.startSeconds,
      endSeconds: block.durationSeconds === null ? null : block.startSeconds + block.durationSeconds,
      payload: block.payload
    })
  );
}
