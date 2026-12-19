/**
 * @file The scene of the start forecast's scenarios about encoder runs
 * (torrent-tv/meta#256, #259): a track of pieces read from one source, the
 * runs and the input it states, and the figures the scenarios share. Pure
 * values; nothing here reaches a torrent.
 */

import assert from "node:assert/strict";
import { packetRunFacts } from "./run-facts.js";

export const MB = 1_000_000;
export const NOW = 10_000;
export const TRACK = "video";

/** A live run of a track as the viewer states it to the forecast. */
export function run(overrides = {}) {
  return { start: 0, end: 1, state: "starting", openingRemainingSeconds: 0, copyRemainingSeconds: 0, ...overrides };
}

/**
 * What `EncodeInputs.copySplitAt` answers for a run's stretch of an input whose
 * container states one header range of `headerBytes`: that range is copied
 * before the answer and the stretch of film, bytes from `first` to `last` of
 * each entry, while the run opens; with `whole` the input has one range per
 * source and all of the stretch is copied before the answer. `calls` takes each
 * argument it was asked with.
 */
export function splitting({ headerBytes = MB, whole = false, calls = null } = {}) {
  return stretch => {
    calls?.push(stretch);
    const bytes = stretch.reduce((sum, { first, last }) => sum + last - first + 1, 0);
    return whole ? { headerBytes: bytes, deferredBytes: 0, singleRange: true }
      : { headerBytes, deferredBytes: bytes, singleRange: false };
  };
}

/** What the input says of a copied original: the header range, then the rest of each stretch. */
export function copied(overrides = {}) {
  return { ...packetRunFacts().input, path: "original-copy", copySplitAt: splitting(),
    copyBytesPerSecond: MB, stretchBytes: 4 * MB, ...overrides };
}

/**
 * One track of `pieces` pieces, one second of media each, read from one source
 * whose bytes (`pieceBytes` per piece) arrive `arrival` seconds from now; 0 is
 * held. The viewer is at the start of the film.
 */
export function scene({ position = 0, pieces = 1, pieceSeconds = 1, pieceBytes = MB, arrival = 0, arrivals = null, open = 5, runs = [], input = packetRunFacts().input,
  rate = 1, processingRanges = [], lookaheadSeconds = 120, reserveSeconds = 0, clientRanges, tailSegments, extra = {} } = {}) {
  const total = pieces * pieceBytes;
  const segments = Array.from({ length: pieces }, (_, index) => ({ index, startSeconds: index * pieceSeconds,
    endSeconds: (index + 1) * pieceSeconds,
    sourceInputs: [{ sourceId: "source", ranges: [{ start: index * pieceBytes, end: (index + 1) * pieceBytes }] }] }));
  return {
    now: NOW, positionSeconds: position, durationSeconds: pieces * pieceSeconds, bufferedAheadSeconds: 0,
    bufferLimitSeconds: 600, reserveSeconds, lookaheadSeconds,
    sources: [{ id: "source", complete: false, fileOffset: 0, fileLength: total, pieceLength: pieceBytes,
      residence: arrivals ? [] : arrival > 0 ? [] : [{ start: 0, end: total, location: "memory" }],
      downloadForecast: { measuredAt: NOW, ranges: arrivals
        ? arrivals.map((at, index) => ({ start: index * pieceBytes, end: (index + 1) * pieceBytes, availableAt: NOW + at * 1000 }))
        : arrival > 0 ? [{ start: 0, end: total, availableAt: NOW + arrival * 1000 }] : [] } }],
    tracks: [{ id: TRACK, sourceIds: ["source"], processedSeconds: 0, bitsPerMediaSecond: 8,
      readings: [{ at: NOW - 1_000, value: rate }, { at: NOW, value: rate }],
      ...packetRunFacts({ openSeconds: open, runs, input }),
      processingRanges, segments, ...(clientRanges ? { clientRanges } : {}), ...(tailSegments ? { tailSegments } : {}),
      readySegmentIndices: [], segmentSizesBytes: new Map(), ...extra }],
    linkReadings: [{ at: NOW - 1_000, value: 1e12 }, { at: NOW, value: 1e12 }]
  };
}

export const first = forecast => forecast.firstRequiredStages[0];
export const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-3, `${message ?? ""} ${actual} against ${expected}`);
