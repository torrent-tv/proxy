/**
 * @file Codec headers written bit by bit from the documents that define them,
 * for the checks of the picture rate a codec header states (torrent-tv/meta#520):
 *
 * - AV1 sequence header OBU: AV1 specification §5.5.1 and §5.5.3, in an `av1C`
 *   (AV1 Codec ISOBMFF binding §2.3).
 * - MPEG-4 Part 2 Video Object Layer: ISO/IEC 14496-2 §6.2.3.
 * - VC-1 advanced profile sequence header: field order of FFmpeg
 *   `libavcodec/vc1.c` `decode_sequence_header_adv`, after the 40-byte
 *   `BITMAPINFOHEADER` of a Matroska `V_MS/VFW/FOURCC` track.
 *
 * They import nothing of the proxy.
 */

/** MSB-first bits to bytes, the last byte padded with zero bits. */
export function bitsToBytes(fields) {
  let bits = "";
  for (const [value, count] of fields) {
    if (count === 0) continue;
    bits += BigInt(value).toString(2).padStart(count, "0");
  }
  return Buffer.from(bits.padEnd(Math.ceil(bits.length / 8) * 8, "0").match(/.{8}/g).map((byte) => Number.parseInt(byte, 2)));
}

/**
 * An unsigned `uvlc()` of the AV1 specification §4.10.3, as bit fields: `leadingZeros` zeros, a one, then `leadingZeros`
 * bits; 32 or more zeros are followed by the one alone and stand for 2^32 - 1.
 */
function uvlc(value) {
  if (value >= 2 ** 32 - 1) return [[0, 32], [1, 1]];
  const coded = value + 1;
  const length = coded.toString(2).length;
  return [[0, length - 1], [coded, length]];
}

/**
 * An `leb128` of the AV1 specification §4.10.5 holding `value` in exactly `bytes` bytes (a non-minimal form when `bytes`
 * is more than the value needs): seven bits a byte, least significant first, bit 7 set on every byte but the last.
 */
export function leb128(value, bytes = 1) {
  const out = [];
  for (let at = 0; at < bytes; at += 1) out.push((Math.floor(value / 2 ** (7 * at)) % 128) | (at < bytes - 1 ? 0x80 : 0));
  return Buffer.from(out);
}

/**
 * An OBU of the AV1 specification §5.3.1: `obu_header` (type in bits 3-6, `obu_extension_flag` bit 2, `obu_has_size_field`
 * bit 1), the extension byte when flagged, the `leb128` `obu_size` when flagged, then the payload.
 *
 * @param {object} options
 * @param {number} options.type - `obu_type`.
 * @param {Buffer} [options.payload]
 * @param {boolean} [options.extension] - `obu_extension_flag` 1, with `temporal_id` 1 and `spatial_id` 0.
 * @param {boolean} [options.sizeField] - `obu_has_size_field`; false leaves the OBU to run to the end of the data.
 * @param {number} [options.sizeBytes] - How many bytes the `obu_size` takes.
 * @returns {Buffer}
 */
export function av1Obu({ type, payload = Buffer.alloc(0), extension = false, sizeField = true, sizeBytes = 1 }) {
  const header = Buffer.from([(type << 3) | (extension ? 0x04 : 0) | (sizeField ? 0x02 : 0)]);
  return Buffer.concat([header, extension ? Buffer.from([0x20]) : Buffer.alloc(0), sizeField ? leb128(payload.length, sizeBytes) : Buffer.alloc(0), payload]);
}

/**
 * An `av1C` (4 bytes, then `configOBUs`): one sequence header OBU for a 720x480 stream.
 *
 * @param {object} [options]
 * @param {{ unitsInTick: number, timeScale: number, equalPictureInterval: boolean, ticksPerPicture?: number } | null} [options.timing] - `timing_info`; none when null.
 * @param {boolean} [options.reduced] - `reduced_still_picture_header` 1.
 * @param {number} [options.reducedLevel] - `seq_level_idx[0]` of a reduced header.
 * @param {number} [options.operatingPoints] - How many operating points the header lists, each with `operating_point_idc` `operatingIdc`.
 * @param {number} [options.operatingIdc]
 * @param {number[] | null} [options.colorDescription] - `color_primaries`, `transfer_characteristics` and `matrix_coefficients`
 *   written after `color_description_present_flag` 1; the flag is 0 when null.
 * @param {boolean} [options.colorRange] - `color_range` 1.
 * @param {number} [options.cutAfterBits] - Keep only the OBU's first bits (a truncated header), rounded up to whole bytes.
 * @param {number} [options.obuType] - The OBU's `obu_type`; 1 is the sequence header.
 * @param {boolean} [options.withObu] - False for an `av1C` with no `configOBUs`.
 * @param {Buffer[]} [options.before] - Whole OBUs placed before the sequence header OBU.
 * @param {Buffer[]} [options.after] - Whole OBUs placed after the sequence header OBU.
 * @param {boolean} [options.extension] - The sequence header OBU carries an extension byte.
 * @param {boolean} [options.sizeField] - False writes the sequence header OBU with no `obu_size`: it runs to the end of the data.
 * @param {number} [options.sizeBytes] - How many bytes its `obu_size` takes.
 * @returns {Buffer}
 */
export function av1Configuration({ timing = null, reduced = false, reducedLevel = 4, operatingPoints = 1, operatingIdc = 0, colorDescription = null, colorRange = false, cutAfterBits = null,
  obuType = 1, withObu = true, before = [], after = [], extension = false, sizeField = true, sizeBytes = 1 } = {}) {
  // av1C: marker 1, version 1; profile 0, level 4; tier 0, 8 bit, 4:2:0; no initial presentation delay.
  const record = bitsToBytes([[1, 1], [1, 7], [0, 3], [4, 5], [0, 1], [0, 1], [0, 1], [0, 1], [1, 1], [1, 1], [0, 2], [0, 3], [0, 1], [0, 4]]);
  if (!withObu) return record;
  const fields = [[0, 3], [0, 1], [reduced ? 1 : 0, 1]];
  if (reduced) {
    fields.push([reducedLevel, 5]);
  } else {
    if (timing) {
      fields.push([1, 1], [timing.unitsInTick, 32], [timing.timeScale, 32], [timing.equalPictureInterval ? 1 : 0, 1]);
      if (timing.equalPictureInterval) fields.push(...uvlc((timing.ticksPerPicture ?? 1) - 1));
      fields.push([0, 1]);
    } else {
      fields.push([0, 1]);
    }
    // initial_display_delay_present_flag, operating_points_cnt_minus_1, then per operating point operating_point_idc 12,
    // seq_level_idx 5 and, for a level above 7, seq_tier 1.
    fields.push([0, 1], [operatingPoints - 1, 5]);
    for (let point = 0; point < operatingPoints; point += 1) fields.push([operatingIdc, 12], [8, 5], [0, 1]);
  }
  // frame_width_bits_minus_1 9, frame_height_bits_minus_1 8, max sizes of 720x480.
  fields.push([9, 4], [8, 4], [719, 10], [479, 9]);
  if (!reduced) fields.push([0, 1]);
  // use_128x128_superblock, enable_filter_intra, enable_intra_edge_filter.
  fields.push([0, 1], [0, 1], [0, 1]);
  if (!reduced) {
    // interintra, masked, warped motion, dual filter, order hint, choose screen content tools, force screen content tools = 0.
    fields.push([0, 1], [0, 1], [0, 1], [0, 1], [0, 1], [0, 1], [0, 1]);
  }
  // enable_superres, enable_cdef, enable_restoration; color_config: high_bitdepth, mono_chrome, color_description_present_flag
  // (with its three 8-bit fields when set), color_range, chroma_sample_position 2, separate_uv_delta_q;
  // film_grain_params_present_flag; trailing bits.
  fields.push([0, 1], [0, 1], [0, 1], [0, 1], [0, 1], [colorDescription ? 1 : 0, 1]);
  if (colorDescription) fields.push(...colorDescription.map((value) => [value, 8]));
  fields.push([colorRange ? 1 : 0, 1], [0, 2], [0, 1], [0, 1], [1, 1]);
  let payload = bitsToBytes(fields);
  if (cutAfterBits !== null) payload = payload.subarray(0, Math.ceil(cutAfterBits / 8));
  return Buffer.concat([record, ...before, av1Obu({ type: obuType, payload, extension, sizeField, sizeBytes }), ...after]);
}

/**
 * A Video Object Layer of ISO/IEC 14496-2 §6.2.3, after a visual object sequence and a visual object header as
 * a Matroska `CodecPrivate` or an MP4 `esds` holds it.
 *
 * @param {object} [options]
 * @param {number} [options.resolution] - `vop_time_increment_resolution`.
 * @param {boolean} [options.fixedRate] - `fixed_vop_rate`.
 * @param {number} [options.increment] - `fixed_vop_time_increment`.
 * @param {boolean} [options.identifier] - `is_object_layer_identifier` 1 with verid 2, priority 1.
 * @param {number} [options.aspect] - `aspect_ratio_info`; 15 adds the 8-bit extended width and height.
 * @param {boolean} [options.control] - `vol_control_parameters` 1 with `vbv_parameters` 1.
 * @param {number} [options.shape] - `video_object_layer_shape`; 0 is rectangular.
 * @param {number | null} [options.cutAfterBits] - Keep the VOL's first bits only, rounded up to whole bytes.
 * @param {boolean} [options.withStartCode] - False for the VOL bits with no start code.
 * @param {number[]} [options.startCode] - The four bytes that open the VOL: `00 00 01` and the start code value, 0x20 to 0x2f for a VOL.
 * @param {Buffer} [options.tail] - Bytes that follow the VOL.
 * @returns {Buffer}
 */
export function mpeg4Configuration({ resolution = 30000, fixedRate = true, increment = 1001, identifier = false, aspect = 1, control = false,
  shape = 0, cutAfterBits = null, withStartCode = true, startCode = [0, 0, 1, 0x20], tail = Buffer.alloc(0) } = {}) {
  const fields = [[0, 1], [1, 8], [identifier ? 1 : 0, 1]];
  if (identifier) fields.push([2, 4], [1, 3]);
  fields.push([aspect, 4]);
  if (aspect === 15) fields.push([4, 8], [3, 8]);
  fields.push([control ? 1 : 0, 1]);
  if (control) {
    // chroma_format 2, low_delay 1, vbv_parameters 1, then the 79 bits of the VBV parameters with their marker bits.
    fields.push([1, 2], [0, 1], [1, 1], [100, 15], [1, 1], [100, 15], [1, 1], [100, 15], [1, 1], [1, 3], [1, 11], [1, 1], [1, 15], [1, 1]);
  }
  fields.push([shape, 2], [1, 1], [resolution, 16], [1, 1], [fixedRate ? 1 : 0, 1]);
  if (fixedRate) fields.push([increment, Math.max(1, Math.ceil(Math.log2(resolution)))]);
  // The rest of a VOL (data_partitioned, no complexity estimation) is not needed for the rate; a stop bit ends it.
  fields.push([1, 1]);
  let vol = bitsToBytes(fields);
  if (cutAfterBits !== null) vol = vol.subarray(0, Math.ceil(cutAfterBits / 8));
  // visual_object_sequence_start_code and its profile and level, visual_object_start_code, then the VOL start code.
  const sequence = Buffer.from([0, 0, 1, 0xb0, 0x01, 0, 0, 1, 0xb5, 0x09]);
  return Buffer.concat([withStartCode ? Buffer.concat([sequence, Buffer.from(startCode)]) : Buffer.alloc(0), vol, tail]);
}

/**
 * A Matroska `V_MS/VFW/FOURCC` `CodecPrivate`: a 40-byte `BITMAPINFOHEADER` of `fourcc`, then, for an advanced profile,
 * the sequence header start code, the header and an entry point.
 *
 * @param {object} [options]
 * @param {string} [options.fourcc] - `biCompression`.
 * @param {number} [options.profile] - `PROFILE`; 3 is the advanced profile.
 * @param {{ indicator: 0 | 1, exp?: number, nr?: number, dr?: number } | null} [options.rate] - The frame rate fields; none when null.
 * @param {boolean} [options.displayExtension] - False writes `DISPLAY_EXT` 0, which cannot carry a rate.
 * @param {number | null} [options.aspect] - `ASPECT_RATIO` when the flag is set; 15 adds two 8-bit fields.
 * @param {number | null} [options.cutAfterBits] - Keep the sequence header's first bits only.
 * @param {boolean} [options.withStartCode] - False writes no sequence header start code.
 * @param {boolean} [options.colorFormat] - `COLOR_FORMAT_FLAG` 1 with its three 8-bit fields.
 * @param {Buffer | null} [options.tail] - The bytes that follow the sequence header; an entry point header when null.
 * @returns {Buffer}
 */
export function vc1Configuration({ fourcc = "WVC1", profile = 3, rate = { indicator: 0, nr: 2, dr: 1 }, displayExtension = true, aspect = null,
  cutAfterBits = null, withStartCode = true, colorFormat = false, tail = null } = {}) {
  const bitmap = Buffer.alloc(40);
  bitmap.writeUInt32LE(40, 0);
  bitmap.writeInt32LE(720, 4);
  bitmap.writeInt32LE(480, 8);
  bitmap.writeUInt16LE(1, 12);
  bitmap.writeUInt16LE(24, 14);
  bitmap.write(fourcc, 16, "latin1");
  // PROFILE, LEVEL, COLORDIFF_FORMAT, FRMRTQ_POSTPROC, BITRTQ_POSTPROC, POSTPROCFLAG, MAX_CODED_WIDTH, MAX_CODED_HEIGHT,
  // PULLDOWN, INTERLACE, TFCNTRFLAG, FINTERPFLAG, reserved, PSF, DISPLAY_EXT.
  const fields = [[profile, 2], [4, 3], [1, 2], [7, 3], [31, 5], [0, 1], [359, 12], [239, 12], [0, 1], [0, 1], [0, 1], [0, 1], [1, 1], [0, 1],
    [displayExtension ? 1 : 0, 1]];
  if (displayExtension) {
    fields.push([719, 14], [479, 14]);
    if (aspect === null) fields.push([0, 1]);
    else {
      fields.push([1, 1], [aspect, 4]);
      if (aspect === 15) fields.push([15, 8], [11, 8]);
    }
    if (rate === null) fields.push([0, 1]);
    else {
      fields.push([1, 1], [rate.indicator, 1]);
      if (rate.indicator === 1) fields.push([rate.exp, 16]);
      else fields.push([rate.nr, 8], [rate.dr, 4]);
    }
    // COLOR_FORMAT_FLAG, then COLOR_PRIM, TRANSFER_CHAR and MATRIX_COEF.
    fields.push([colorFormat ? 1 : 0, 1]);
    if (colorFormat) fields.push([1, 8], [1, 8], [1, 8]);
  }
  // HRD_PARAM_FLAG 0 and a stop bit.
  fields.push([0, 1], [1, 1]);
  let header = bitsToBytes(fields);
  if (cutAfterBits !== null) header = header.subarray(0, Math.ceil(cutAfterBits / 8));
  const startCode = withStartCode ? Buffer.from([0, 0, 1, 0x0f]) : Buffer.alloc(0);
  // A cut header ends the data: nothing after it can finish the field the cut falls in.
  const entryPoint = tail ?? (cutAfterBits === null ? Buffer.from([0, 0, 1, 0x0e, 0x5a, 0xa5, 0x5a]) : Buffer.alloc(0));
  return Buffer.concat([bitmap, startCode, header, entryPoint]);
}
