/**
 * @file The formats ffprobe is allowed to read a file of a torrent as; `probe-packets.js` passes them as
 * `-format_whitelist` (torrent-tv/meta#588). The names are ffprobe's own (`ffprobe -demuxers`); a name an older
 * ffprobe lacks has no effect there. No format here opens another file or address: `mov` can, only with
 * `enable_drefs`, which is off by default and never set.
 */

/** Formats that an extension offered as a film or a soundtrack names (`torrent/files.js`). */
const OF_OFFERED_EXTENSIONS = [
  "mov", "matroska", "avi", "mpeg", "mpegts", "asf", "flv", "ogg", "mpegvideo", "mxf", "rm",
  "aac", "loas", "ac3", "eac3", "dts", "dtshd", "flac", "mp3", "wav", "w64", "spdif", "truehd", "mlp"
];

/** Formats whose generated files play today. */
const PLAYED_TODAY = ["m4v", "obu", "aiff", "au", "caf", "voc"];

/** Recording, film and sound formats that carry codecs the proxy passes on (`matroskaIdOf`). */
const OF_PASSED_CODECS = [
  "av1", "h264", "hevc", "ivf", "nut", "wtv", "gxf", "dv", "nsv", "pva", "ty", "dhav", "lmlm4", "lxf", "kux",
  "live_flv", "tta", "wv"
];

export const FFPROBE_FORMATS = Object.freeze([...OF_OFFERED_EXTENSIONS, ...PLAYED_TODAY, ...OF_PASSED_CODECS]);
