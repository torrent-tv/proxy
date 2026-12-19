/**
 * @file Matroska files with only a track table, for the checks of what a track
 * states about itself: a TrackEntry with its Video size, its `DefaultDuration`
 * and its `CodecPrivate`, built element by element and read through `readTracks()`.
 */

import { MatroskaContainer } from "../../../services/media/container/MatroskaContainer.js";
import { ID, buildMatroska, element, trackEntry, uintElement } from "./matroska-file.js";

const ID_VIDEO = 0xe0;
const ID_PIXEL_WIDTH = 0xb0;
const ID_PIXEL_HEIGHT = 0xba;
const ID_DEFAULT_DURATION = 0x23e383;
const ID_CODEC_PRIVATE = 0x63a2;
const TYPE_VIDEO = 1;
const TYPE_AUDIO = 2;

/**
 * One TrackEntry of a video track, with the optional `DefaultDuration` (nanoseconds)
 * and `CodecPrivate` bytes.
 *
 * @param {{ number?: number, codecId: string, width?: number, height?: number, defaultDuration?: number | null, codecPrivate?: Buffer | null }} track
 * @returns {Buffer}
 */
export function videoEntry({ number = 1, codecId, width = 720, height = 480, defaultDuration = null, codecPrivate = null }) {
  return element(ID.TRACK_ENTRY, Buffer.concat([
    trackEntry({ number, type: TYPE_VIDEO, codecId }).subarray(5),
    element(ID_VIDEO, Buffer.concat([uintElement(ID_PIXEL_WIDTH, width), uintElement(ID_PIXEL_HEIGHT, height)])),
    ...(defaultDuration === null ? [] : [uintElement(ID_DEFAULT_DURATION, defaultDuration)]),
    ...(codecPrivate === null ? [] : [element(ID_CODEC_PRIVATE, codecPrivate)])
  ]));
}

/**
 * One TrackEntry of a soundtrack, with the optional `DefaultDuration` (nanoseconds).
 *
 * @param {{ number?: number, codecId?: string, defaultDuration?: number | null }} track
 * @returns {Buffer}
 */
export function audioEntry({ number = 2, codecId = "A_AC3", defaultDuration = null }) {
  return element(ID.TRACK_ENTRY, Buffer.concat([
    trackEntry({ number, type: TYPE_AUDIO, codecId }).subarray(5),
    ...(defaultDuration === null ? [] : [uintElement(ID_DEFAULT_DURATION, defaultDuration)])
  ]));
}

/**
 * What `readTracks()` answers for a file holding these TrackEntry elements.
 *
 * @param {...Buffer} entries
 */
export async function tracksOf(...entries) {
  const { file } = buildMatroska({ tracks: entries, clusters: [], cues: null });
  const container = new MatroskaContainer({ fileSize: file.length, readRange: async (from, to) => file.subarray(from, to + 1) });
  return container.readTracks();
}
