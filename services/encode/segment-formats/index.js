/**
 * @file Selectable HLS segment container formats.
 *
 * Everything that differs between fMP4/CMAF and MPEG-TS output lives behind one
 * interface, so the encoding and the serving never branch on the container: they
 * hold a format object and ask it. Adding a container means adding a module
 * here, not editing either of them.
 *
 * The choice is per-proxy (CLI `--segment-format`), mirroring how Jellyfin lets
 * the operator pick the transcoding container. fMP4 is the default; MPEG-TS is
 * the fallback for hosts or players where fMP4 misbehaves.
 */

import { fmp4Format } from "./fmp4.js";
import { mpegtsFormat } from "./mpegts.js";

/**
 * @typedef {Object} PrepareSegmentContext
 * @property {number} startSeconds - Position of this segment on the 0-based
 *   output timeline, from the session's segment-boundary table.
 * @property {Buffer | null} initBytes - The init segment being served for this
 *   session, when the format has one (fMP4 needs it to read track timescales).
 * @property {Buffer} [rawBytes] - Self-contained bytes before removing their init.
 */

/**
 * One container format's complete behaviour.
 *
 * @typedef {Object} SegmentFormat
 * @property {string} id - Stable identifier, also the CLI value ("fmp4" | "mpegts").
 * @property {string | null} initFileName - Init segment name, or null when the
 *   format has none (MPEG-TS).
 * @property {number} maxSegments - How many segments of one output have a name.
 * @property {string | null} initContentType - MIME type for the init segment.
 * @property {string} segmentContentType - MIME type for a media segment.
 * @property {number} playlistVersion - `#EXT-X-VERSION` the playlist must declare.
 * @property {() => string[]} muxerArgs - ffmpeg arguments selecting this
 *   container (including `-hls_segment_filename`).
 * @property {() => string[]} playlistHeaderLines - Extra playlist header lines
 *   (e.g. `#EXT-X-MAP` for fMP4); empty for formats that need none.
 * @property {(index: number) => string} segmentFileName - File name for a
 *   zero-based segment index.
 * @property {(fileName: string) => boolean} isSegmentFileName - Whether a name
 *   is one of this format's media segments.
 * @property {(fileName: string) => number} segmentIndexFromName - Index encoded
 *   in a segment file name, or -1.
 * @property {boolean} needsSegmentRewrite - Whether a segment must be read into
 *   memory and passed through `prepareSegmentBytes` before being served. False
 *   lets the caller stream straight from disk.
 * @property {(bytes: Buffer, context: PrepareSegmentContext) => Buffer}
 *   prepareSegmentBytes - Correct a segment before serving. Identity for
 *   formats that need nothing.
 * @property {(bytes: Buffer, context?: Partial<PrepareSegmentContext>) =>
 *   Generator<undefined, MediaCoverage | undefined>} [mediaRangeSteps] - What a piece's samples say
 *   it holds, or undefined until its header is available. A generator that stops where the thread may be handed back.
 * @property {(bytes: Buffer, options?: { expectedCount?: number, withRanges?: boolean }) => Generator<undefined, object | null>} [pictureSampleSteps] - Strict
 *   decode-order video samples with complete payloads on their declared clock, walked over the bytes and kept nowhere;
 *   optionally with their track ranges. A generator as above.
 * @property {number} [copyProofEnvelopeLength] - The fixed storage-only identity length.
 * @property {(bytes: Buffer) => { checksum: string | null, bytes: Buffer } | null} [copyProofEnvelope]
 *   - Recognize and unwrap the private durable proof identity.
 * @property {(bytes: Buffer, checksum: string) => Buffer} [sealCopyProof]
 *   - Prefix the private durable proof identity; unwrapping restores original media offsets.
 * @property {(proof: object, bytes: Buffer, ranges: MediaCoverage, binding: { address: string, index: number, run?: string }) => boolean} [holdsCopyBoundaryProof]
 *   - Whether a record is that of these bytes and of the ranges read of them, without reading a sample.
 * @property {(proof: object, bytes: Buffer, binding: { address: string, index: number, run?: string, withRanges?: boolean }) => boolean | MediaCoverage} [validateCopyBoundaryProof]
 *   - Whether the durable exceptional copy record matches this piece's actual bytes and declared clock; optionally returns the validated ranges.
 * @property {(coverage: MediaCoverage) => number | null} [producedThroughSeconds]
 *   - How far a closed piece holds media on every track, in seconds of its own
 *   timeline, or null when a track holds none.
 * @property {(coverage: MediaCoverage) => ServedRanges} [servedMediaRanges] - The
 *   same media on the presentation timeline; the page's offset places it.
 */

/**
 * What a piece holds, per track, in the integer ticks of that track's
 * timescale: presentation intervals joined only where they touch or overlap,
 * and `frame`, the coded-frame duration a browser allows the interval when it
 * decides whether a neighbour joins it. Values cross the interface as plain
 * data; whether a browser joins a gap is decided by the viewer component.
 *
 * @typedef {{ tracks: Array<{ id: number, kind?: string, timescale: bigint,
 *   firstSampleStart?: bigint, positionErrorTicks?: bigint,
 *   ranges: Array<{ start: bigint, end: bigint, frame: bigint }> }> }} MediaCoverage
 */

/**
 * @typedef {{ timescale: bigint | null,
 *   ranges: Array<{ start: bigint, end: bigint, frame: bigint }> }} ServedRanges
 */

/** @type {Readonly<Record<string, SegmentFormat>>} */
const FORMATS = Object.freeze({
  [fmp4Format.id]: fmp4Format,
  [mpegtsFormat.id]: mpegtsFormat
});

/** The container used unless the operator selects otherwise. */
export const DEFAULT_SEGMENT_FORMAT_ID = fmp4Format.id;

/** Identifiers accepted by {@link resolveSegmentFormat}, for CLI help/validation. */
export const SEGMENT_FORMAT_IDS = Object.freeze(Object.keys(FORMATS));

/**
 * Resolve a format by id, falling back to the default for an unknown or absent
 * value (a bad CLI value must not stop the proxy from starting).
 *
 * @param {string | undefined | null} id
 * @returns {SegmentFormat}
 */
export function resolveSegmentFormat(id) {
  if (typeof id === "string" && Object.hasOwn(FORMATS, id)) {
    return FORMATS[id];
  }
  return FORMATS[DEFAULT_SEGMENT_FORMAT_ID];
}
