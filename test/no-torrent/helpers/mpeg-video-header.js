/**
 * @file An MPEG-1/2 sequence header written bit by bit (ISO/IEC 13818-2 §6.2.2.1, §6.2.2.3), for the checks of the
 * picture rate a Matroska `CodecPrivate`, a program stream or a transport stream states. It imports nothing of the proxy.
 */

/**
 * An MPEG-1/2 sequence header of 720x480 with `frame_rate_code` `rateCode` and,
 * when `extension` is given, a sequence extension with those rate extensions.
 *
 * @param {{ width?: number, height?: number, rateCode: number, extension?: { n: number, d: number } | null }} header
 * @returns {Buffer}
 */
export function sequenceHeader({ width = 720, height = 480, rateCode, extension = null }) {
  let bits = "";
  const put = (value, count) => { bits += value.toString(2).padStart(count, "0"); };
  // sequence_header: size, aspect_ratio_information 2, frame_rate_code, bit_rate 18 bits, a marker bit,
  // vbv_buffer_size 10 bits, constrained_parameters_flag and no loaded quantiser matrix.
  put(width, 12); put(height, 12); put(2, 4); put(rateCode, 4); put(0x3ffff, 18); put(1, 1); put(112, 10); put(0, 1); put(0, 1); put(0, 1);
  const header = Buffer.concat([Buffer.from([0, 0, 1, 0xb3]), Buffer.from(bits.match(/.{8}/g).map((byte) => Number.parseInt(byte, 2)))]);
  if (extension === null) {
    return header;
  }
  bits = "";
  // sequence_extension: id 1, profile and level, progressive, 4:2:0, no size extensions, no bit rate
  // extension, a marker bit, no vbv extension, low_delay 0, then the two frame rate extensions.
  put(1, 4); put(0x48, 8); put(1, 1); put(1, 2); put(0, 2); put(0, 2); put(0, 12); put(1, 1); put(0, 8); put(0, 1);
  put(extension.n, 2); put(extension.d, 5);
  return Buffer.concat([header, Buffer.from([0, 0, 1, 0xb5]), Buffer.from(bits.match(/.{8}/g).map((byte) => Number.parseInt(byte, 2)))]);
}
