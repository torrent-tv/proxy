/**
 * @file A film that ffprobe reads, from the viewers' map to the ranges of its pieces and to the encoder's input, joined by
 * the statements of `server.js` taken from its source (torrent-tv/meta#574, AC 6). The real `PlaybackResolution`,
 * `SegmentSourceRanges`, `ContainerOrchestrator`, `ProbeRequests`, `probePackets`, `MediaReadRequests`, `DownloadMaps`,
 * `EncodeInputs` and playback planner run; ffprobe is a stand-in process and the torrent a stand-in object. No torrent.
 */

import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";

import { EncodeInputResolution } from "../../../services/encode/EncodeInputResolution.js";
import { EncodeInputs } from "../../../services/encode/EncodeInputs.js";
import { Timeline } from "../../../services/encode/output/Timeline.js";
import { CONTAINER_HEAD_BYTES, ContainerOrchestrator } from "../../../services/media/ContainerOrchestrator.js";
import { KeyframeTables } from "../../../services/media/KeyframeTables.js";
import { MediaReadRequests } from "../../../services/media/MediaReadRequests.js";
import { createPlaybackPlanner } from "../../../services/media/playback-planner.js";
import { probePackets } from "../../../services/media/probe-packets.js";
import { ProbeRequests } from "../../../services/media/ProbeRequests.js";
import { readPlaybackDeclarations } from "../../../services/media/read-playback-declarations.js";
import { readingInterval, segmentReading, selectTracks, trackFor } from "../../../services/media/segment-reading.js";
import { SegmentSourceRanges } from "../../../services/media/SegmentSourceRanges.js";
import { MediaReadParams } from "../../../services/server/MediaReadParams.js";
import { publishPlaybackBeforePreparationRefresh } from "../../../services/server/publish-playback-before-preparation-refresh.js";
import { coalescedZones, withoutRepeatedZones } from "../../../services/torrent/map-zones.js";
import { PlaybackResolution } from "../../../services/torrent/PlaybackResolution.js";
import { DownloadMaps } from "../../../services/viewer/DownloadMaps.js";
import { escapeLogLine, logger } from "../../../utils/logger.js";
import { reserveOpening } from "../../../utils/opening-owner.js";
import { property, statement } from "./server-joins.js";

const SOURCE = "source";
const FILE_BYTES = Buffer.alloc(4096, "text ");
/** Where the packet of piece `index` is: each piece of one second is one keyframe of two bytes. */
const packetAt = (index) => 1000 + index * 2;

function packetLine(index) {
  const at = packetAt(index);
  const hash = createHash("sha256").update(FILE_BYTES.subarray(at, at + 2)).digest("hex");
  return `packet|stream_index=0|pts_time=${index}|dts_time=${index}|duration_time=1|size=2|pos=${at}|flags=K__|data_hash=SHA256:${hash}\n`;
}

/**
 * @param {object} [options]
 * @param {number} [options.pieces]
 * @param {number} [options.outputs] - How many outputs are played of the film's picture.
 * @param {string} [options.rate] - The picture's rate as ffprobe states it; of `0/0` a plan reads the whole scan.
 */
export function filmJoins({ pieces = 5, outputs = 1, rate = "1/1" } = {}) {
  /**
   * How many readings of the declarations and how many scans of the packets ffprobe was started for, and how one that
   * starts now ends: null for a whole one, or `{ packets, stderr, code, signal, error }`, its `stderr` made of the address.
   */
  const scene = { declarations: 0, scans: 0, declarationsEnding: null, ending: null };
  const spawnProcess = (_bin, args) => {
    const child = Object.assign(new EventEmitter(), { kill() {} });
    for (const name of ["stdout", "stderr"]) child[name] = Object.assign(new EventEmitter(), { setEncoding() {} });
    const isScan = args.includes("-show_packets");
    const { stderr = () => "", code = 0, signal = null, error = null, packets = pieces } = (isScan ? scene.ending : scene.declarationsEnding) ?? {};
    scene[isScan ? "scans" : "declarations"] += 1;
    const printed = stderr(args.at(-1));
    const said = !isScan && scene.declarationsEnding ? "" : isScan ? Array.from({ length: packets }, (_, index) => packetLine(index)).join("")
      : `stream|index=0|codec_name=vp8|codec_type=video|width=64|height=64|has_b_frames=0|r_frame_rate=${rate}|avg_frame_rate=${rate}|start_time=0\n` +
        `format|format_name=other|start_time=0|duration=${pieces}\n`;
    setImmediate(() => {
      if (said) child.stdout.emit("data", said);
      if (printed) child.stderr.emit("data", printed);
      if (error) child.emit("error", error);
      child.emit("close", code, signal);
    });
    return child;
  };

  const timeline = new Timeline({ boundaries: Array.from({ length: pieces + 1 }, (_, index) => index), cutGrid: "keyframe" });
  const played = Array.from({ length: outputs }, (_, order) => ({ outputKey: `${SOURCE}:out-${order}`, timeline, revision: 0,
    choices: [{ type: "video", index: 0, mode: order ? "transcode" : "copy" }], sizes: () => new Map(), encodeSpeed: null, linkMbps: null, target: null }));
  const torrent = { pieceLength: 1, files: [{ name: "film.vid", length: FILE_BYTES.length, offset: 0 }, { name: "other.vid", length: FILE_BYTES.length, offset: 0 }] };
  /** The ranges that each piece of each output is read from, by `output#piece`. */
  const resolved = new Map();
  /** What `server.js` gives the owner of the probes. */
  let probeOptions;
  const given = {
    MediaReadRequests, MediaReadParams, KeyframeTables, EncodeInputResolution, PlaybackResolution, DownloadMaps, SegmentSourceRanges,
    ProbeRequests: class extends ProbeRequests { constructor(options) { super(options); probeOptions = options; } },
    createPlaybackPlanner, readPlaybackDeclarations, publishPlaybackBeforePreparationRefresh, coalescedZones, withoutRepeatedZones,
    selectTracks, readingInterval, trackFor, segmentReading, escapeLogLine, logger, reserveOpening, CONTAINER_HEAD_BYTES,
    probePackets: (request) => probePackets({ ...request, spawnProcess }),
    containerOrchestrator: new ContainerOrchestrator(),
    openingTraceFor: undefined, observeOpeningWork() {}, ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", transcodeAudio: true, localBaseUrl: "http://127.0.0.1:9",
    sourceRegistry: { get: (sourceKey) => (sourceKey === SOURCE ? { sourceType: "fake", source: "fake" } : undefined) },
    torrentPool: { knownTorrent: () => torrent, getTorrent: async () => torrent, setPriorityMap: async () => ({ appliedMs: 0 }),
      readHeldOf: async (_torrent, _fileIndex, start, end) => FILE_BYTES.subarray(start, end + 1) },
    contentsOf: () => ({ noteVideo() {}, sidecarsOf: () => ({ audio: [], subtitles: [], images: [] }) }),
    indexMemory: { forFile: () => ({ reserve: () => true, release() {} }) },
    waitTrace: { source() {} },
    subtitleWalk: { subtitles: {}, pushFreshCues: async () => {} },
    sourcePreparation: { refresh() {}, bytesChanged: async () => {} },
    segmentInputs: { set: (_sourceKey, _fileIndex, outputKey, index, ranges) => { resolved.set(`${outputKey.split(":")[1]}#${index}`, ranges); } },
    playedOutputsOf: () => played,
    outputs: new Map(),
    viewers: { forSource: () => [{}] },
    isFileWanted: () => true,
    quality: { predictOfferedHeights: () => null },
    encodeInputs: new EncodeInputs({ resolve: (...args) => joins.encodeInputResolution.resolve(...args), matroskaIdOf: () => "V_VP8",
      readRanges: async (_source, ranges) => ranges.map(([start, end]) => FILE_BYTES.subarray(start, end + 1)),
      reviseBudget: async () => {}, capacity: () => FILE_BYTES.length * 1024, grantable: () => FILE_BYTES.length * 1024, changed() {}, failed() {}, logger })
  };
  given.encodeInputs.allow(FILE_BYTES.length * 1024);
  const names = ["sourceRanges", "mediaReads", "probeReads", "mediaParams", "keyframeTables", "encodeInputResolution", "resolution", "downloadMaps", "playbackPlanner"];
  const body = [...names.map((name) => statement(`const ${name} =`)),
    `return { ${names.join(", ")}, setPriorityMap: ${property("setPriorityMap")}, readSourceMedia: ${property("readSourceMedia")}, onPiecesArrived: ${property("onPiecesArrived")} };`].join("\n");
  const joins = new Function(...Object.keys(given), body)(...Object.values(given));

  /** What an encoder run would be given for pieces of the first output. */
  const encoded = { outputKey: played[0].outputKey, timeline, file: { sourceKey: SOURCE }, spec: { video: { fileIndex: 0, encode: null } },
    segmentFormat: { supportsOriginalInput: false } };
  return {
    scene, resolved, playbackPlanner: joins.playbackPlanner, downloadMaps: joins.downloadMaps,
    /** The declarations of the film's file, as an output reads them for itself. */
    readSourceMedia: () => joins.readSourceMedia({ sourceKey: SOURCE, fileIndex: 0 }),
    /** A map of the viewers: the film is wanted from piece `from` on. It is done when it is published. */
    map: (from = 0) => joins.setPriorityMap({ sourceKey: SOURCE, fileIndex: 0, durationSeconds: pieces,
      zones: [{ from, to: pieces, priority: 100, urgent: true, deadlineAt: Date.now() + 10_000 }], openingDemands: [] }),
    /** A playback plan, as the page asks for it, at the first time and when the viewer asks to try again. */
    plan: () => joins.playbackPlanner.getPlan({ sourceKey: SOURCE, fileIndex: 0 }),
    /** Bytes of a file have arrived. */
    arrived: (fileIndex = 0) => joins.onPiecesArrived({ sourceKey: SOURCE, fileIndexes: [fileIndex], arrived: [{ fileIndex, start: 0, end: 99 }] }),
    /** The input of a run from piece `index`, or null while it is not there, as a pass of the encoders asks for it. */
    inputOf: (index) => given.encodeInputs.take(encoded, index, index),
    /** What `server.js` does with a probe whose repetition failed. */
    probeFailed: (...args) => probeOptions.failed(...args),
    /** What `server.js` does when a probe has another answer than its unexpected end. */
    probeAnswered: (...args) => probeOptions.answered(...args)
  };
}
