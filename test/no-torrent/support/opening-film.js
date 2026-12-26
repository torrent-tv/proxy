/**
 * @file Films whose encoder runs cost an opening (torrent-tv/meta#263): the even film of the change
 * `date-a-piece-by-its-own-run`, the film of the field of 2026-12-26, and drawn ones. Plain values only; nothing here
 * reaches a torrent.
 */

import { unboundedMemory } from "./memory-facts.js";
import { madeByRuns, stopSecondsOf } from "./page-playback.js";
import { CAPTURE, demandReport, outputFacts, stream } from "./request-demand.js";
import { packetRunFacts } from "./run-facts.js";

const NOW = 10_000;
const LOOKAHEAD_SECONDS = 120;
/** A processor of which every run gets its measured speed, however many of up to 8 others run beside it. */
const processor = () => ({ capacityShare: 1, capacityKnown: true, background: { outputs: [], costSecondsPerSecond: 0 },
  penalties: piecesBetween(0, 9).map(others => ({ others, penalty: 1, measured: false })) });
/** What a piece of the even film reads of its source. */
const INPUT_BYTES = 2_000_000;
const PICTURE_BYTES = 4_000_000;

export const piecesBetween = (first, end) => Array.from({ length: Math.max(0, end - first) }, (_, index) => first + index);

/** A live run that makes pieces `first` to `end - 1`, with this much of its opening left. */
export const liveRun = (first, end, openingRemainingSeconds, pieceSeconds = 10) => ({ start: first * pieceSeconds,
  end: end * pieceSeconds, state: "producing", hold: null, openingRemainingSeconds, copyRemainingSeconds: 0 });

/** What a track's runs read: nothing is copied before the answer, the bytes the pieces read beside the opening. */
const inputOf = (path, { stretchBytes, copyBytesPerSecond }) => ({ ...packetRunFacts().input, path,
  ...(path === "packets" ? {} : { stretchBytes }),
  ...(path === "original-copy" ? { copyBytesPerSecond, copySplitAt: stretch => ({ headerBytes: 0, singleRange: false,
    deferredBytes: stretch.reduce((sum, { first, last }) => sum + last - first + 1, 0) }) } : {}) });

/**
 * A film in even pieces, its near window apart from the rest as the server gives it, and an idle page that holds the same
 * from the position on of every track.
 *
 * @param {object} film
 * @param {Array<object>} film.tracks - The picture and, if any, the soundtrack: `missing` pieces to make, `runs` that live,
 *   `openSeconds`, `encoderSpeed`, `pieceBytes`, `input`, `rangeOf` a piece's bytes of its source.
 */
export function filmInput({ pieceSeconds, pieces, positionSeconds, heldPieces, limitSeconds, sources, linkTransfers,
  linkBitsPerSecond = 100e6, tracks }) {
  const durationSeconds = pieces * pieceSeconds;
  const nearEnd = positionSeconds + LOOKAHEAD_SECONDS;
  const first = Math.floor(positionSeconds / pieceSeconds + 1e-9);
  const names = ["video", "audio"].slice(0, tracks.length);
  return { now: NOW, positionSeconds, durationSeconds, bufferedAheadSeconds: heldPieces * pieceSeconds, bufferLimitSeconds: 600,
    reserveSeconds: 4, lookaheadSeconds: LOOKAHEAD_SECONDS, sourceStorageBytes: 1e12, requiredAudio: tracks.length === 2,
    resources: { processor: processor(), memory: unboundedMemory() },
    sources, linkReadings: [{ at: NOW, value: linkBitsPerSecond }], linkTransfers,
    tracks: tracks.map(({ missing, runs = [], openSeconds, encoderSpeed, pieceBytes, input, rangeOf }, index) => {
      const lacking = new Set(missing);
      const all = piecesBetween(0, pieces).map(piece => ({ index: piece, startSeconds: piece * pieceSeconds,
        endSeconds: (piece + 1) * pieceSeconds, sourceInputs: [{ sourceId: "source", ranges: [rangeOf(piece)] }] }));
      return { id: names[index], sourceIds: ["source"], processedSeconds: (missing[0] ?? pieces) * pieceSeconds,
        openSeconds, runs, input, bitsPerMediaSecond: pieceBytes * 8 / pieceSeconds, durationSeconds, segmentCount: pieces,
        readings: [{ at: NOW, value: encoderSpeed }],
        segments: all.filter(({ startSeconds }) => startSeconds < nearEnd),
        tailSegments: all.filter(({ startSeconds }) => startSeconds >= nearEnd),
        readySegmentIndices: piecesBetween(0, pieces).filter(piece => !lacking.has(piece)),
        segmentSizesBytes: new Map(all.map(({ index: piece }) => [piece, pieceBytes])),
        clientRanges: heldPieces > 0 ? [{ start: positionSeconds, end: (first + heldPieces) * pieceSeconds }] : [] };
    }),
    requestDemand: { capture: CAPTURE, receivedAtAgeMs: 0, outputs: names.map(name => outputFacts(`session-${name}`)),
      report: demandReport({ streams: Object.fromEntries(names.map(name => [name, stream("IDLE")])),
        forwardLimitSeconds: limitSeconds }) } };
}

const WHOLE_SOURCE = Object.freeze({ id: "source", complete: true, readings: [] });
const ownBytes = piece => ({ start: piece * INPUT_BYTES, end: (piece + 1) * INPUT_BYTES });

/** The even film's source with the bytes of these pieces here only in so many seconds. */
const lateSource = (pieces, late) => ({ id: "source", complete: false, fileOffset: 0, fileLength: pieces * INPUT_BYTES,
  pieceLength: INPUT_BYTES, downloadRateReadings: [{ at: NOW, value: 5_000_000 }],
  residence: piecesBetween(0, pieces).filter(piece => !late.has(piece)).map(piece => ({ ...ownBytes(piece), location: "memory" })),
  downloadForecast: { measuredAt: NOW, ranges: [...late].map(([piece, seconds]) => ({ ...ownBytes(piece),
    availableAt: NOW + seconds * 1000 })) } });

/** A track of the even film: everything after the 12 pieces held to make, one piece a run, ten times as fast as the film. */
const evenTrack = ({ openSeconds = 4, piecesARun = 1, path = "original-copy", missing = piecesBetween(12, 360), runs,
  encoderSpeed = 10, pieceBytes = PICTURE_BYTES }) => ({ missing, runs, openSeconds, encoderSpeed, pieceBytes, rangeOf: ownBytes,
  input: inputOf(path, { stretchBytes: piecesARun * INPUT_BYTES, copyBytesPerSecond: 100e6 }) });

/**
 * The even film: 3,600 s in pieces of 10 s, a source that is here but for the `late` pieces, 1 s of link for a piece of the
 * picture and a tenth for one of the soundtrack.
 */
export const evenFilm = ({ positionSeconds = 0, heldPieces = 12, late = [], sound = null, ...picture } = {}) =>
  filmInput({ pieceSeconds: 10, pieces: 360, positionSeconds, heldPieces, limitSeconds: 120,
    sources: [late.length > 0 ? lateSource(360, new Map(late)) : WHOLE_SOURCE],
    linkTransfers: [{ startedAt: 0, endedAt: 1000, bytes: PICTURE_BYTES, open: false }],
    tracks: [evenTrack(picture), ...(sound ? [evenTrack({ pieceBytes: PICTURE_BYTES / 10, ...sound })] : [])] });

/**
 * The first 16 pieces of the even film, the third of the rest lasting 100 s, and no page limit that gates them. Pieces 12
 * to 15 are to make, at 0.8 s for a second of film, by a run of three that opens in 50 s and a run of one.
 */
export function longLastPieceOfRun() {
  const film = filmInput({ pieceSeconds: 10, pieces: 16, positionSeconds: 0, heldPieces: 12, limitSeconds: 600,
    sources: [WHOLE_SOURCE], linkTransfers: [{ startedAt: 0, endedAt: 1000, bytes: PICTURE_BYTES, open: false }],
    tracks: [evenTrack({ openSeconds: 50, encoderSpeed: 1.25, piecesARun: 3, missing: piecesBetween(12, 16) })] });
  const [track] = film.tracks;
  const [, , long, last] = track.tailSegments;
  long.endSeconds += 90;
  last.startSeconds += 90;
  last.endSeconds += 90;
  track.durationSeconds = film.durationSeconds = last.endSeconds;
  return film;
}

// The film of the field: the opening of 2026-12-26 10:00:12 UTC, from the table of the change's design and AC-1 of its tasks.
const FIELD = Object.freeze({ pieces: 691, durationSeconds: 7_194.917, bytes: 6_709_135_485, pieceReads: 40_300_000,
  pictureBytes: 9_700_000, soundBytes: 250_000 });
const MEGABYTE = 1_000_000;

/** What the proxy measured at each moment: pieces of the picture and of the sound made and held, sizes in megabytes. */
export const FIELD_MOMENTS = Object.freeze([
  ["10:01:30", 3, 3, 1, 0.99, 47.6, 47.1, 1.99],
  ["10:01:48", 12, 6, 5, 1.91, 51.4, 98.4, 3.33],
  ["10:02:14", 28, 16, 9, 2.45, 46.1, 112.8, 6.93],
  ["10:02:18", 31, 18, 10, 2.47, 27.4, 67.7, 7.18],
  ["10:02:40", 50, 28, 12, 3.5, 16.9, 59.3, 8.63],
  ["10:03:10", 84, 43, 12, 4.39, 19.6, 86.2, 9.55],
  ["10:03:12.5", 88, 43, 12, 4.28, 23.7, 101.6, 9.57, 100],
  ["10:03:14", 88, 44, 12, 4.28, 28.4, 121.4, 9.58, 100]
].map(([at, made, soundMade, heldPieces, openSeconds, copyRate, stretch, downloadRate, liveTo = null]) => Object.freeze({ at, made,
  soundMade, heldPieces, openSeconds, copyRate, stretch, downloadRate, liveTo })));

/** The film of the field with these pieces to make, and `[start, end]` of its file here. */
function fieldFilm({ positionSeconds, heldPieces, missing, soundMissing, openSeconds, copyRate, stretch, downloadRate, here, runs,
  speeds, linkTransfers, linkBitsPerSecond }) {
  const { pieces, durationSeconds, bytes, pieceReads, pictureBytes, soundBytes } = FIELD;
  const at = piece => Math.round(bytes * piece / pieces);
  const around = piece => ({ start: Math.max(0, Math.round(at(piece + 0.5) - pieceReads / 2)),
    end: Math.min(bytes, Math.round(at(piece + 0.5) + pieceReads / 2)) });
  return filmInput({ pieceSeconds: durationSeconds / pieces, pieces, positionSeconds, heldPieces, limitSeconds: 120, linkTransfers,
    linkBitsPerSecond,
    sources: [{ id: "source", complete: false, fileOffset: 0, fileLength: bytes, pieceLength: 4 * 1024 * 1024,
      residence: [{ start: here[0], end: Math.min(bytes, here[1]), location: "memory" }],
      downloadForecast: { measuredAt: NOW, ranges: [] }, downloadRateReadings: [{ at: NOW, value: downloadRate * MEGABYTE }] }],
    tracks: [{ missing, runs, openSeconds, encoderSpeed: speeds[0], pieceBytes: pictureBytes, rangeOf: around,
      input: inputOf("original-copy", { stretchBytes: stretch * MEGABYTE, copyBytesPerSecond: copyRate * MEGABYTE }) },
    { missing: soundMissing, openSeconds: 1, encoderSpeed: speeds[1], pieceBytes: soundBytes,
      rangeOf: piece => ({ start: at(piece), end: at(piece + 1) }), input: inputOf("packets", {}) }] });
}

/** The 21 transfers the page had of it: a piece of the picture in 4.1 s and one of the soundtrack in 0.1 s, by turns. */
function fieldTransfers() {
  let endedAt = 0;
  return piecesBetween(0, 21).map(index => {
    const [bytes, milliseconds] = index % 2 === 0 ? [FIELD.pictureBytes, 4100] : [FIELD.soundBytes, 100];
    const startedAt = endedAt;
    endedAt += milliseconds;
    return { startedAt, endedAt, bytes, open: false };
  });
}

/** The film of the field at one of its moments: seen from its start. */
export function fieldMoment({ made, soundMade, liveTo, ...measured }) {
  const pieceSeconds = FIELD.durationSeconds / FIELD.pieces;
  return fieldFilm({ ...measured, positionSeconds: 0, missing: piecesBetween(made, FIELD.pieces),
    soundMissing: piecesBetween(soundMade, FIELD.pieces), here: [0, Math.round(FIELD.bytes * made / FIELD.pieces) + 40 * MEGABYTE],
    runs: liveTo === null ? [] : [liveRun(made, liveTo, 0, pieceSeconds)], speeds: [10, 4.4], linkTransfers: fieldTransfers() });
}

/** The film of the field after a seek to 5,000 s, where nothing is held or made. */
export function fieldSeek() {
  const first = Math.floor(5000 / (FIELD.durationSeconds / FIELD.pieces));
  const here = Math.round(FIELD.bytes * 5000 / FIELD.durationSeconds);
  return fieldFilm({ positionSeconds: 5000, heldPieces: 0, missing: piecesBetween(first, FIELD.pieces),
    soundMissing: piecesBetween(first, FIELD.pieces), openSeconds: 3.81, copyRate: 24.9, stretch: 94.8, downloadRate: 11.18,
    here: [here, here + 276 * MEGABYTE], speeds: [8.66, 3.34], linkTransfers: [], linkBitsPerSecond: 29.8e6 });
}

/** A drawn track: which pieces it has to make by which runs, as the forecast is told and as they are made. */
function drawnTrack({ between, whole, pick, chance }, { from, nearEnd, pieces, pieceSeconds, path, pieceBytes }) {
  const openSeconds = chance(0.1) ? between(10, 16.7) : between(0.7, 9.2);
  const encoderSpeed = chance(0.25) ? between(0.6, 1.8) : between(2, 40);
  const piecesARun = whole(1, 7);
  const toMake = pick(["all", "stretches", "none"]);
  let missing = [];
  if (toMake === "all") missing = piecesBetween(from + whole(0, 20), pieces);
  if (toMake === "stretches") {
    let next = from + whole(0, 20);
    for (let left = whole(1, 3); left > 0; left -= 1) {
      const end = Math.min(pieces, next + whole(1, 60));
      missing.push(...piecesBetween(next, end));
      next = end + whole(1, 60);
    }
  }
  const live = [];
  const runs = [];
  if (chance(0.5)) {
    // A second live run is drawn only past the near window: inside it the forecast has live runs work side by side, which is
    // not what is judged here. Of several only the first has some of its opening left, as the rule counts no other.
    for (let left = whole(1, 3), place = 0; left > 0 && place < missing.length &&
      (place === 0 || missing[place] >= nearEnd); left -= 1) {
      // A run makes pieces that follow one another.
      const most = path === "packets" ? 7 : piecesARun;
      let count = 1;
      while (count < most && missing[place + count] === missing[place] + count) count += 1;
      const openingSeconds = place === 0 && chance(0.5) ? between(0, openSeconds) : 0;
      live.push({ pieces: count, openingSeconds });
      runs.push(liveRun(missing[place], missing[place] + count, openingSeconds, pieceSeconds));
      place += count;
    }
  }
  const made = madeByRuns({ missing, live, openSeconds, secondsAPiece: pieceSeconds / encoderSpeed,
    piecesARun: path === "packets" ? Number.POSITIVE_INFINITY : piecesARun });
  return { openSeconds, live: live.length, openingLeft: live.some(({ openingSeconds }) => openingSeconds > 0), madeAt: new Map(made), facts: { missing, runs, openSeconds, encoderSpeed, pieceBytes,
    rangeOf: ownBytes, input: inputOf(path, { stretchBytes: piecesARun * INPUT_BYTES, copyBytesPerSecond: 100e6 }) } };
}

/** A drawn film with openings, as AC-9 of the change states it, and the same page for the model. */
export function drawnOpenings(random) {
  const between = (least, most) => least + random() * (most - least);
  const draws = { between, whole: (least, most) => Math.floor(between(least, most + 1)), chance: probability => random() < probability,
    pick: list => list[Math.floor(random() * list.length)] };
  const { whole, pick, chance } = draws;
  for (;;) {
    const pieceSeconds = pick([2, 4, 6, 10.4, 12]);
    const minutes = pick([5, 10, 45, 120, 180]);
    const limitSeconds = pick([30, 60, 120]);
    const pieces = Math.round(minutes * 60 / pieceSeconds);
    const first = Math.floor(pieces * (chance(0.6) ? 0 : pick([0.4, 0.8])));
    const heldPieces = whole(0, Math.ceil(limitSeconds / pieceSeconds));
    const pictureSeconds = pieceSeconds * between(0.05, 0.55);
    const soundPart = pick([5, 20]);
    const picturePath = chance(0.6) ? "original-copy" : pick(["original-file", "packets"]);
    const soundPath = chance(2 / 3) ? "packets" : "original-file";
    const place = { from: first + heldPieces, nearEnd: first + Math.ceil(LOOKAHEAD_SECONDS / pieceSeconds), pieces, pieceSeconds };
    const tracks = [drawnTrack(draws, { ...place, path: picturePath, pieceBytes: PICTURE_BYTES })];
    if (chance(0.5)) tracks.push(drawnTrack(draws, { ...place, path: soundPath, pieceBytes: PICTURE_BYTES / soundPart }));
    const positionSeconds = first * pieceSeconds;
    if (!tracks.some(({ facts }) => facts.missing.some(piece => piece * pieceSeconds >= positionSeconds + LOOKAHEAD_SECONDS))) continue;

    const linkSeconds = [pictureSeconds, pictureSeconds / soundPart].slice(0, tracks.length);
    const lacking = tracks.map(({ madeAt }, index) => piecesBetween(first + heldPieces, pieces).map(piece => ({
      distance: (piece - first) * pieceSeconds, readyAt: madeAt.get(piece) ?? 0, linkSeconds: linkSeconds[index] })));
    const stopsAt = waitSeconds => stopSecondsOf({ waitSeconds, limitSeconds, tracks: lacking });
    const leastStops = stopsAt(lacking.flat().reduce((latest, { readyAt }) => Math.max(latest, readyAt), 0) + limitSeconds);
    const kinds = { picture: picturePath, tracks: tracks.length, position: first === 0 ? "opening" : "seek", minutes,
      live: Math.min(2, Math.max(...tracks.map(({ live }) => live))), liveOpening: tracks.some(({ openingLeft }) => openingLeft) ? "left" : "none",
      opening: tracks.some(({ openSeconds }) => openSeconds >= 10) ? "long"
        : tracks.some(({ openSeconds }) => openSeconds > 0) ? "usual" : "none",
      runs: tracks.some(({ facts }) => facts.input.path !== "packets" && facts.missing.length > 7) ? "several" : "few",
      wait: stopsAt(0) > leastStops + 1e-6 ? "needed" : "none" };
    return { kinds, stopsAt, leastStops, pieceLinkSeconds: linkSeconds.reduce((sum, seconds) => sum + seconds, 0), pieceSeconds,
      longestOpening: Math.max(...tracks.map(({ openSeconds }) => openSeconds)),
      input: filmInput({ pieceSeconds, pieces, positionSeconds, heldPieces, limitSeconds, sources: [WHOLE_SOURCE],
        linkTransfers: [{ startedAt: 0, endedAt: pictureSeconds * 1000, bytes: PICTURE_BYTES, open: false }],
        tracks: tracks.map(({ facts }) => facts) }) };
  }
}
