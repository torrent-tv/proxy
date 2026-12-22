// Frames the WMA Pro decoder drops at the start of each input before it outputs sound. Measured on the Home Assistant
// host, ffmpeg 8.1.3, torrent-tv/meta#239 diagnosis M2.10 and M3.6: the labels of the frames before the first timed frame
// are 4072-4120 samples early, 2 x 2048, in 11 of 11 starts (a constant chosen from that measurement, not derived: one of
// the two is `skip_frame` in wmaprodec.c, the other is not traced in the source).
const WMA_PRO_FRAMES_WITHOUT_OUTPUT = 2;
// WAVEFORMATEX extra data of a WMA Pro track: 18 bytes, `decode_flags` the UInt16LE at byte 14 (design `decoder-start-delay`,
// 2.1 and fact 3). A track with less private data has no known frame length, so no delay.
const EXTRA_DATA_BYTES = 18;
const DECODE_FLAGS_OFFSET = 14;

/**
 * The frame length in bits of a WMA Pro (version 3) track: `ff_wma_get_frame_len_bits(sample_rate, 3, decode_flags)` of
 * FFmpeg release/8.1 `libavcodec/wma_common.c`.
 *
 * @param {number} sampleRate
 * @param {number} decodeFlags
 * @returns {number}
 */
function frameLengthBits(sampleRate, decodeFlags) {
  let bits;
  if (sampleRate <= 16000) bits = 9;
  else if (sampleRate <= 22050) bits = 10;
  else if (sampleRate <= 48000) bits = 11;
  else if (sampleRate <= 96000) bits = 12;
  else bits = 13;
  switch (decodeFlags & 6) {
    case 2: return bits + 1;
    case 4: return bits - 1;
    case 6: return bits - 2;
    default: return bits;
  }
}

/**
 * The samples the track's decoder drops at the start of an input, 0 unless the track is WMA Pro with the private data
 * that says its frame length.
 *
 * @param {{ codecId?: string, codecPrivateB64?: string, samplingFrequency?: number } | null | undefined} track
 * @returns {number}
 */
export function decoderStartDelaySamples(track) {
  if (track?.codecId !== "wmapro") return 0;
  const bytes = Buffer.from(track.codecPrivateB64 ?? "", "base64");
  if (bytes.length < EXTRA_DATA_BYTES) return 0;
  const sampleRate = track.samplingFrequency;
  if (!(Number.isFinite(sampleRate) && sampleRate > 0)) return 0;
  return WMA_PRO_FRAMES_WITHOUT_OUTPUT * 2 ** frameLengthBits(sampleRate, bytes.readUInt16LE(DECODE_FLAGS_OFFSET));
}
