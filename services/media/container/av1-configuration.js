/**
 * @file The picture rate an AV1 sequence header states: `timing_info` with `equal_picture_interval`
 * (AV1 specification §5.5.1 and §5.5.3), read from an `av1C` (AV1 Codec ISOBMFF binding §2.3), which is a Matroska
 * `V_AV1` track's `CodecPrivate` and an MP4 `av01` sample entry's `av1C` box (torrent-tv/meta#520).
 */

import { Bits } from "./bitstream.js";

/** AV1 specification §6.2.2, `obu_type` of a sequence header OBU. */
const OBU_SEQUENCE_HEADER = 1;
/** `av1C` is 4 bytes of configuration, then the `configOBUs` (binding §2.3). */
const AV1C_BYTES = 4;
/** AV1 specification §4.10.5: a `leb128` is at most 8 bytes. */
const LEB128_BYTES = 8;

/**
 * The rate of the first sequence header OBU of an `av1C`.
 *
 * A header that is absent, truncated or invalid, one with `reduced_still_picture_header`, with no `timing_info`, with
 * `equal_picture_interval` 0 or with a zero tick or scale states none: null, never an error.
 *
 * @param {Buffer} av1c
 * @returns {number | null} Frames per second.
 */
export function av1SequenceRate(av1c) {
  try {
    const payload = sequenceHeaderOf(av1c);
    return payload && rateOf(payload);
  } catch {
    return null;
  }
}

/** The payload of the first sequence header OBU among the `configOBUs`; null when there is none or an OBU is invalid. */
function sequenceHeaderOf(av1c) {
  if (!Buffer.isBuffer(av1c)) return null;
  for (let at = AV1C_BYTES; at < av1c.length;) {
    // §5.3.2 obu_header: forbidden bit, obu_type(4), obu_extension_flag, obu_has_size_field, reserved bit.
    const header = av1c[at++];
    if (header & 0x80) return null;
    if (header & 0x04) at++;
    let size = av1c.length - at;
    if (header & 0x02) {
      size = 0;
      let ended = false;
      for (let byte = 0; byte < LEB128_BYTES && at < av1c.length; byte++) {
        const value = av1c[at++];
        size += (value & 0x7f) * 2 ** (7 * byte);
        if (!(value & 0x80)) { ended = true; break; }
      }
      if (!ended) return null;
    }
    if (at + size > av1c.length) return null;
    if (((header >> 3) & 0x0f) === OBU_SEQUENCE_HEADER) return av1c.subarray(at, at + size);
    at += size;
  }
  return null;
}

function rateOf(payload) {
  const bits = new Bits(payload, "AV1 sequence header");
  bits.uint(3);
  bits.uint(1);
  if (bits.uint(1)) return null;
  if (!bits.uint(1)) return null;
  const unitsInDisplayTick = bits.uint(32), timeScale = bits.uint(32);
  if (!bits.uint(1)) return null;
  const ticksPerPicture = uvlc(bits) + 1;
  return unitsInDisplayTick > 0 && timeScale > 0 ? timeScale / (unitsInDisplayTick * ticksPerPicture) : null;
}

/** AV1 specification §4.10.3. */
function uvlc(bits) {
  let leadingZeros = 0;
  while (!bits.uint(1)) leadingZeros++;
  if (leadingZeros >= 32) return 2 ** 32 - 1;
  return bits.uint(leadingZeros) + 2 ** leadingZeros - 1;
}
