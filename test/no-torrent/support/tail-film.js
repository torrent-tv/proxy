/**
 * @file A film for the arrival index (torrent-tv/meta#259, AC-9 and AC-10): two
 * tracks read one source, one up the file and one down it from its first piece,
 * so the tail's unique pieces come in deadline order and not in address order,
 * both read the first piece in the near window, and the torrent thread's plan
 * holds pieces above every one of them. Plain values; nothing here reaches a
 * torrent.
 */

import { RateTrend } from "../../../services/viewer/playback-readiness.js";
import { packetRunFacts } from "./run-facts.js";

export const NOW = 1_000_000;
/** Bytes of one source piece, and of the one segment that reads it. */
export const PIECE_BYTES = 1_000;
const SEGMENT_SECONDS = 3;

function summaryOf(value) {
  const trend = new RateTrend();
  trend.add(NOW - 2000, value);
  trend.add(NOW, value);
  return trend.snapshot();
}

/**
 * The planned pieces of the torrent thread, as `downloadForecast.ranges`.
 *
 * @param {number} above - The first address above every piece the film reads.
 * @param {boolean} inside - Add the plan that lies inside the film's pieces: one
 *   range across the boundary of pieces 4 and 5; one over pieces 7 and 8, whose
 *   end is the start of piece 9; and one early range from piece 6 into piece 9,
 *   which starts before that one and reaches past its end. They are named by
 *   piece, so the film needs at least 11 tail pieces.
 */
function plannedRanges(above, inside) {
  const planned = [
    { start: above + 5 * PIECE_BYTES, end: above + 6 * PIECE_BYTES, availableAt: NOW + 400_000 },
    { start: above + 2 * PIECE_BYTES, end: above + 3 * PIECE_BYTES, availableAt: NOW + 250_000 },
    { start: above, end: above + PIECE_BYTES, availableAt: NOW + 100_000 }
  ];
  if (inside) {
    planned.unshift(
      { start: 4 * PIECE_BYTES + 500, end: 5 * PIECE_BYTES + 500, availableAt: NOW + 300_000 },
      { start: 7 * PIECE_BYTES, end: 9 * PIECE_BYTES, availableAt: NOW + 500_000 },
      { start: 6 * PIECE_BYTES + 500, end: 9 * PIECE_BYTES + 500, availableAt: NOW + 30_000 });
  }
  return planned;
}

/**
 * A forecast input whose source has `nearPieces + tailPieces` pieces, the first
 * `nearPieces` segments of each track in the near window and the others in the tail. The first track
 * reads the pieces in address order, the second the first piece and then the
 * others in the reverse order.
 *
 * @param {object} [options]
 * @param {number} [options.tailPieces] - Tail segments of each track (0: no tail).
 * @param {number} [options.nearPieces] - Near-window segments of each track.
 * @param {boolean} [options.plannedInside] - See `plannedRanges`.
 * @returns {object} The input of `predictPlaybackReadiness`, without a request demand.
 */
export function tailFilm({ tailPieces = 11, nearPieces = 1, plannedInside = false } = {}) {
  const total = nearPieces + tailPieces;
  const segment = (place, piece) => ({
    index: place, startSeconds: place * SEGMENT_SECONDS, endSeconds: (place + 1) * SEGMENT_SECONDS,
    sourceInputs: [{ sourceId: "source", ranges: [{ start: piece * PIECE_BYTES, end: (piece + 1) * PIECE_BYTES }] }]
  });
  const reading = [
    Array.from({ length: total }, (_, place) => segment(place, place)),
    Array.from({ length: total }, (_, place) => segment(place, (total - place) % total))
  ];
  const above = total * PIECE_BYTES;
  return {
    now: NOW, positionSeconds: 0, durationSeconds: total * SEGMENT_SECONDS, bufferedAheadSeconds: 0, reserveSeconds: 0,
    lookaheadSeconds: nearPieces * SEGMENT_SECONDS, requiredAudio: true,
    sources: [{ id: "source", complete: false, fileOffset: 0, fileLength: above + 10 * PIECE_BYTES,
      pieceLength: PIECE_BYTES, residence: [],
      downloadForecast: { ranges: plannedRanges(above, plannedInside) }, downloadRateReadings: summaryOf(1_000) }],
    tracks: reading.map((segments, index) => ({
      id: `track-${index}`, sourceIds: ["source"], processedSeconds: 0, ...packetRunFacts(),
      bitsPerMediaSecond: 1_000, readings: summaryOf(1_000_000), segments,
      tailSegments: segments.filter(candidate => candidate.startSeconds >= nearPieces * SEGMENT_SECONDS),
      readySegmentIndices: [], segmentSizesBytes: new Map()
    })),
    linkReadings: summaryOf(1_000_000_000)
  };
}
