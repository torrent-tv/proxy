/**
 * @file The one reader of a `ctts` entry's composition offset
 * (torrent-tv/meta#504).
 */

/**
 * The composition offset of the `ctts` entry that starts at `at`, in media ticks.
 *
 * Signed for version 0 as well as version 1, as ffmpeg's mov demuxer reads it:
 * QuickTime writers put negative offsets into version 0 tables, and an
 * unsigned read turns one into about 2^32 ticks.
 *
 * @param {Buffer} bytes
 * @param {number} at - Where the entry's 32-bit count starts; the offset follows it.
 * @returns {number}
 */
export function compositionOffsetOf(bytes, at) {
  return bytes.readInt32BE(at + 4);
}
