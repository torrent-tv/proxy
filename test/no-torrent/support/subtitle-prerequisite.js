/**
 * @file A film with embedded subtitle tracks whose cues are read by the real `SubtitleOrchestrator`, and a source as the
 * progress request measures it (torrent-tv/meta#261). The packets are addresses in a real `PacketIndex`, their bytes are
 * filler and the time a read takes is what the check says, so nothing here reaches a torrent.
 */

import assert from "node:assert/strict";
import { PacketIndex } from "../../../services/media/container/PacketIndex.js";
import { walkOver } from "./cue-readers.js";

/** The container's own number of the track declared at `trackIndex`: another number, so that the two cannot be mixed up. */
const trackNumberOf = trackIndex => trackIndex + 40;

/**
 * @param {object} facts
 * @param {(ms: number) => void} facts.advance - Moves the clock of the check; a packet's bytes are read while it moves.
 * @param {Record<number, Array<[number, number, number]>>} facts.tracks - Per declared track index the packets, each as
 *   its start in seconds, its first byte and its last byte. A packet lasts one second.
 * @param {string} [facts.sourceKey]
 * @returns {object}
 */
export function filmWithSubtitles({ advance, tracks, sourceKey = "torrent:abc", trackCues }) {
  const index = new PacketIndex();
  const declared = Object.keys(tracks).map(Number).map(trackIndex => ({ type: "subtitle", declaredIndex: trackIndex,
    trackNumber: trackNumberOf(trackIndex), codecId: "S_TEXT/UTF8", isTextBased: () => true }));
  for (const [trackIndex, packets] of Object.entries(tracks)) {
    const id = trackNumberOf(Number(trackIndex));
    index.declareTrack(id, { type: "subtitle" });
    for (const [pts, first, last] of packets) index.append(id, { pts, duration: 1, ranges: [[first, last]] });
    index.complete(id);
  }
  const container = { readTracks: async () => declared, readPacketIndex: async () => index,
    cueTextOf: bytes => bytes.toString("utf8") };
  const { subtitles } = walkOver({ containerFor: async () => container, forget() {} }, trackCues ? { trackCues } : {});
  // As `PreparationReads` keeps them: how many, where they lie, and their runs.
  const packetsOf = (trackIndex, from, to) => {
    const input = index.inputFor({ trackId: trackNumberOf(trackIndex), from, to });
    assert.equal(typeof input.packets.runs, "function", "the packets of an interval are not given by runs");
    return { count: input.packetCount, ranges: input.ranges, runs: () => input.packets.runs() };
  };
  return {
    subtitles,
    container,
    packetsOf,
    /**
     * Reads the cues of a stretch, each packet taking `msPerPacket`.
     * @returns {Promise<object>} The read's own result.
     */
    readCues(trackIndex, { from, to, msPerPacket, missingFrom = Number.POSITIVE_INFINITY, fileIndex = 0, observation = {}, beforePacket = () => {} }) {
      return subtitles.inspectPackets({ sourceKey, fileIndex, subtitleTrackIndex: trackIndex, fileSize: 100_000_000,
        packetInterval: { from, to, trackIds: [trackNumberOf(trackIndex)] },
        ...observation,
        readRange: async (first, last) => {
          beforePacket(first);
          advance(msPerPacket);
          return first >= missingFrom ? null : Buffer.alloc(last - first + 1, "a");
        } });
    },
    /** The pending read of a stretch's cues, as `SourcePreparation.subtitleReadOf` states it. */
    pendingRead(trackIndex, { from, to, fileIndex = 0 }) {
      return { operationId: `cues of ${trackIndex} at ${from}`, step: "subtitle-cues", sourceKey, fileIndex, trackIndex,
        packets: packetsOf(trackIndex, from, to) };
    },
    /** The work of a pending read, as the orchestrator states it. */
    cueWorkOf(read, actionId) {
      assert.equal(typeof subtitles.cueWorkOf, "function", "the subtitle orchestrator does not state the work of a pending cue read");
      return subtitles.cueWorkOf(read, actionId);
    }
  };
}

/**
 * The statistics of the played file, as `ViewerRequests` keeps them for the forecast.
 *
 * @param {{ held?: Array<[number, number]>, arrivals?: object[], delivering?: boolean | null, valid?: boolean }} facts -
 *   `held`: byte ranges with exclusive ends.
 * @returns {object}
 */
export function measuredSource({ held = [], arrivals = [], delivering = true, valid = true } = {}) {
  const capture = { validity: valid ? "valid" : "unknown", unknownReason: valid ? null : "source-capture-unavailable" };
  return { id: "torrent:abc:0", serviceKey: "torrent:abc", complete: valid ? false : null,
    hasDeliveringPeer: valid ? delivering : null,
    residence: valid ? held.map(([start, end]) => ({ start, end, location: "disk" })) : null,
    fileOffset: valid ? 0 : null, fileLength: valid ? 100_000_000 : null, pieceLength: valid ? 1_000 : null,
    capture: { ...capture, downloadForecast: { ...capture } }, downloadForecast: { ranges: valid ? arrivals : [] } };
}
