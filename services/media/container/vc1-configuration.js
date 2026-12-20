/**
 * @file The picture rate a VC-1 advanced profile sequence header states, read from a Matroska `V_MS/VFW/FOURCC`
 * `CodecPrivate` of `WVC1`: a 40-byte `BITMAPINFOHEADER`, then the sequence header start code and the header
 * (torrent-tv/meta#520).
 *
 * The field order is that of FFmpeg `libavcodec/vc1.c` `decode_sequence_header_adv` and the tables are
 * `ff_vc1_fps_nr` and `ff_vc1_fps_dr` of `libavcodec/vc1data.c`, read 2026-12-19; the proxy takes no code from it.
 */

import { Bits } from "./bitstream.js";

const BITMAPINFOHEADER_BYTES = 40;
const FOURCC_AT = 16;
const FOURCC = "WVC1";
/** The VC-1 sequence header start code, `00 00 01 0F`. */
const SEQUENCE_START_CODE = Buffer.from([0, 0, 1, 0x0f]);
const ADVANCED_PROFILE = 3;
/** `ff_vc1_fps_nr`, by `FRAMERATENR` - 1, and `ff_vc1_fps_dr`, by `FRAMERATEDR` - 1. */
const FPS_NUMERATORS = [24, 25, 30, 50, 60, 48, 72];
const FPS_DENOMINATORS = [1000, 1001];

/**
 * @param {Buffer} codecPrivate - The `CodecPrivate` of a `V_MS/VFW/FOURCC` track.
 * @returns {number | null} Frames per second; null for another FOURCC, a header that is absent, truncated or invalid,
 *   a profile that is not the advanced one, and a header that states no rate.
 */
export function vc1SequenceRate(codecPrivate) {
  if (!Buffer.isBuffer(codecPrivate) || codecPrivate.length < BITMAPINFOHEADER_BYTES) return null;
  if (codecPrivate.toString("latin1", FOURCC_AT, FOURCC_AT + 4) !== FOURCC) return null;
  const start = codecPrivate.indexOf(SEQUENCE_START_CODE, BITMAPINFOHEADER_BYTES);
  if (start < 0) return null;
  try {
    return rateOf(new Bits(codecPrivate.subarray(start + SEQUENCE_START_CODE.length), "VC-1 sequence header"));
  } catch {
    return null;
  }
}

function rateOf(bits) {
  if (bits.uint(2) !== ADVANCED_PROFILE) return null;
  // LEVEL, COLORDIFF_FORMAT, FRMRTQ_POSTPROC, BITRTQ_POSTPROC, POSTPROCFLAG, MAX_CODED_WIDTH, MAX_CODED_HEIGHT,
  // PULLDOWN, INTERLACE, TFCNTRFLAG, FINTERPFLAG, a reserved bit and PSF.
  bits.skip(3 + 2 + 3 + 5 + 1 + 12 + 12 + 1 + 1 + 1 + 1 + 1 + 1);
  if (!bits.uint(1)) return null;
  // DISP_HORIZ_SIZE and DISP_VERT_SIZE.
  bits.skip(14 + 14);
  if (bits.uint(1) && bits.uint(4) === 15) bits.skip(8 + 8);
  if (!bits.uint(1)) return null;
  if (bits.uint(1)) return (bits.uint(16) + 1) / 32;
  const numerator = bits.uint(8), denominator = bits.uint(4);
  if (!(numerator >= 1 && numerator <= FPS_NUMERATORS.length && denominator >= 1 && denominator <= FPS_DENOMINATORS.length)) return null;
  return (FPS_NUMERATORS[numerator - 1] * 1000) / FPS_DENOMINATORS[denominator - 1];
}
