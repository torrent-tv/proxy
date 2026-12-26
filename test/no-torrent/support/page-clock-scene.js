/**
 * @file A film of real MP4 pieces for the clock they are placed on (torrent-tv/meta#263, spec `media-clock`): the
 * pieces' boxes are written here and read by the proxy's own format, and the page reports what it holds of them.
 *
 * Every picture sample has a composition offset of one frame, 42 ms, which the edit list of its init takes back, and
 * every sound is encoded by AAC with a delay of 1024 samples, as FFmpeg writes both. Plain bytes and values; nothing
 * here reaches a torrent.
 */

import { fmp4Format } from "../../../services/encode/segment-formats/fmp4.js";
import { box, fullBox, u32 } from "../helpers/mp4-file.js";
import { CAPTURE, demandReport, outputFacts, request, segmentPath, stream, withResourceFacts } from "./request-demand.js";
import { packetRunFacts } from "./run-facts.js";

const MOVIE_TIMESCALE = 1000;
const NOW = 1_000_000;

/** Ticks a second, ticks of a frame and the media time of the init's edit, of each kind of track. */
const PICTURE = Object.freeze({ id: 1, handler: "vide", timescale: 24_000, frame: 1008, mediaTime: 1008 });
const SOUND = Object.freeze({ id: 2, handler: "soun", timescale: 48_000, frame: 1024, mediaTime: 1024 });

export const PICTURE_PIECE_BYTES = 7_700_000;
export const SOUND_PIECE_BYTES = 169_000;
export const FILM_SECONDS = 5031.25;
/** The pieces of the film that matter to a viewer near 5000 s, and the first; each is `[start, end]` in seconds. */
export const CUTS = Object.freeze({ 0: [0, 10.417], 478: [4979.167, 4989.583], 479: [4989.583, 5000],
  480: [5000, 5010.417], 481: [5010.417, 5020.833], 482: [5020.833, 5031.25] });
export const SEGMENT_COUNT = 483;
/** What the page holds when it seeks to 5000 s: what it played before, and the piece that ends at the cut. */
export const PAGE_HOLDS = Object.freeze([{ start: 41.667, end: 177.083 }, { start: 4989.583, end: 5000 }]);
export const PAGE_HOLDS_SOUND = Object.freeze([{ start: 32.481, end: 187.492 }, { start: 4989.562, end: 4999.978666 }]);
/** Seconds the sound of a piece lies before its cut: the encoder's delay. */
const SOUND_DELAY_SECONDS = SOUND.mediaTime / SOUND.timescale;

const int64 = value => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigInt64BE(BigInt(value));
  return bytes;
};

/** A track of a piece's own init: an edit that waits `emptyMs` and then plays from the track's media time. */
function trackBox({ id, handler, timescale, mediaTime }, emptyMs) {
  const wait = emptyMs > 0 ? [u32(emptyMs, -1, 0x10000)] : [];
  return box("trak", fullBox("tkhd", u32(0, 0, id, 0)),
    box("edts", fullBox("elst", Buffer.concat([u32(wait.length + 1), ...wait, u32(0, mediaTime, 0x10000)]))),
    box("mdia", fullBox("mdhd", u32(0, 0, timescale, 0)), fullBox("hdlr", Buffer.concat([u32(0), Buffer.from(handler)]))));
}

/** The samples of a track from its first decode time on: a short one that takes the remainder, then whole frames. */
function fragmentBox({ id, frame }, decodeTime, ticks, composition) {
  const whole = Math.floor(ticks / frame);
  const rest = ticks - whole * frame;
  const durations = [...(rest > 0 ? [rest] : []), ...Array.from({ length: whole }, () => frame)];
  const trun = Buffer.concat([u32(0x900, durations.length), ...durations.map(duration => u32(duration, composition))]);
  return box("moof", box("traf", fullBox("tfhd", u32(id)),
    fullBox("tfdt", int64(decodeTime), { version: 1 }), box("trun", trun)));
}

/**
 * The bytes of a piece with an init of its own, as the encoder leaves them. The picture's place is in its empty edit
 * and its decode times start at 0; the sound's place is in its decode times.
 *
 * @param {{ picture?: number[], sound?: number[] }} media - Where each track is presented, `[start, end]` in seconds.
 * @returns {Buffer}
 */
export function pieceBytes({ picture = null, sound = null }) {
  const tracks = [];
  const fragments = [];
  const ticksOf = ({ timescale }, [start, end]) => [start, end].map(seconds => Math.round(seconds * timescale));
  if (picture) {
    const [start, end] = ticksOf(PICTURE, picture);
    tracks.push(trackBox(PICTURE, Math.round(picture[0] * MOVIE_TIMESCALE)));
    fragments.push(fragmentBox(PICTURE, 0, end - start, PICTURE.mediaTime));
  }
  if (sound) {
    const [start, end] = ticksOf(SOUND, sound);
    tracks.push(trackBox(SOUND, 0));
    fragments.push(fragmentBox(SOUND, start + SOUND.mediaTime, end - start, 0));
  }
  return Buffer.concat([box("moov", fullBox("mvhd", u32(0, 0, MOVIE_TIMESCALE, 0)), ...tracks), ...fragments]);
}

/** The init every viewer is served: the first piece's, without its place. */
export function sharedInitOf(firstPiece) {
  return fmp4Format.prepareSharedInit(fmp4Format.extractInit(firstPiece));
}

/** The media of a piece as the forecast is given it. The shared init is handed over too, and must have no part in it. */
export function servedMedia(bytes, initBytes) {
  return fmp4Format.servedMediaRanges(fmp4Format.readMediaRanges(bytes), { initBytes });
}

/** The start and the end of a served piece in seconds, to the microsecond. */
export function edgesOf({ timescale, ranges }) {
  const seconds = ticks => Number((Number(ticks) / Number(timescale)).toFixed(6));
  return [seconds(ranges[0].start), seconds(ranges.at(-1).end)];
}

/** A sound's place for a piece cut at these seconds. */
export const soundOf = cut => cut.map(seconds => seconds - SOUND_DELAY_SECONDS);

/** One output of the film as the forecast's track. `mediaOf` states where the media of a piece really lies. */
function trackOf({ id, cuts, kind, mediaOf, pieceBytes: size, clientRanges, clockOffsetSeconds }) {
  const bytesOf = index => pieceBytes({ [kind]: mediaOf(index) });
  const init = sharedInitOf(bytesOf(0));
  const indexes = Object.keys(cuts).map(Number);
  return { id, sourceIds: ["source"], processedSeconds: 0, ...packetRunFacts(), clientRanges, clockOffsetSeconds,
    bitsPerMediaSecond: size * 8 / 10.417, readings: [{ at: NOW, value: 10 }], readySegmentIndices: indexes,
    segmentSizesBytes: new Map(indexes.map(index => [index, size])), segmentCount: indexes.at(-1) + 1,
    segments: indexes.map(index => ({ index, startSeconds: cuts[index][0], endSeconds: cuts[index][1],
      mediaRanges: servedMedia(bytesOf(index), init) })) };
}

/**
 * The forecast's input for a film whose pieces are all made, on a link of 20 Mbit/s.
 *
 * @param {object} [scene]
 * @param {number} [scene.positionSeconds]
 * @param {number | null} [scene.loading] - The fragment every stream of the page loads; null when it names none.
 * @param {object[]} [scene.holds] - The page's ranges of the picture.
 * @param {number} [scene.offsetSeconds] - The page's `timestampOffset`.
 * @param {Record<number, number[]>} [scene.media] - Pieces whose picture lies elsewhere than their cuts.
 * @param {Record<number, number[]>} [scene.cuts]
 * @param {number} [scene.durationSeconds]
 * @param {boolean} [scene.withSound] - Whether a soundtrack is served beside the picture.
 * @returns {object}
 */
export function clockScene({ positionSeconds = 5000, loading = null, holds = PAGE_HOLDS, offsetSeconds = 0, media = {},
  cuts = CUTS, durationSeconds = FILM_SECONDS, withSound = false } = {}) {
  const tracks = [trackOf({ id: "video", cuts, kind: "picture", mediaOf: index => media[index] ?? cuts[index],
    pieceBytes: PICTURE_PIECE_BYTES, clientRanges: holds, clockOffsetSeconds: offsetSeconds })];
  if (withSound) {
    tracks.push(trackOf({ id: "audio", cuts, kind: "sound", mediaOf: index => soundOf(cuts[index]),
      pieceBytes: SOUND_PIECE_BYTES, clientRanges: PAGE_HOLDS_SOUND, clockOffsetSeconds: offsetSeconds }));
  }
  const outputs = tracks.map(({ id }) => outputFacts(`session-${id}`));
  const report = demandReport({
    streams: Object.fromEntries(tracks.map(({ id }) =>
      [id, loading === null ? stream("IDLE") : stream("FRAG_LOADING", loading, 0)])),
    open: loading === null ? []
      : outputs.map(({ sessionId }) => request(segmentPath(sessionId, loading), { releasedAgeMs: 0 }))
  });
  return withResourceFacts({ now: NOW, positionSeconds, durationSeconds, bufferedAheadSeconds: 0, reserveSeconds: 4,
    lookaheadSeconds: 120, requiredAudio: withSound, sources: [{ id: "source", complete: true }],
    linkReadings: [{ at: NOW, value: 20_000_000 }], tracks,
    requestDemand: { capture: CAPTURE, report, receivedAtAgeMs: 0, outputs } });
}
