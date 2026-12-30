/**
 * @file MPEG transport streams built byte by byte (ISO/IEC 13818-1): a PAT and a PMT that declare one video stream,
 * and PES packets of video access units cut into 188-byte transport packets.
 *
 * It imports nothing of the proxy; the section CRC is written here (§2.4.4, Annex B: CRC-32/MPEG-2).
 */

export const PMT_PID = 0x100;
export const VIDEO_PID = 0x101;
/** `stream_type` of MPEG-2 video, H.264 and HEVC (Table 2-34). */
export const STREAM_TYPE = { mpeg2: 0x02, h264: 0x1b, hevc: 0x24 };

/** CRC-32/MPEG-2: polynomial 0x04C11DB7, initial value all ones, no reflection, no final inversion. */
export function crc32Mpeg2(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte << 24;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 0x80000000 ? ((crc << 1) ^ 0x04c11db7) >>> 0 : (crc << 1) >>> 0;
  }
  return crc >>> 0;
}

/** A section: the bytes of its header and body with the length filled in, then its CRC. */
export function section(bytes) {
  const body = Buffer.from(bytes);
  const length = body.length + 4 - 3;
  body[1] = 0xb0 | (length >> 8);
  body[2] = length & 0xff;
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32Mpeg2(body));
  return Buffer.concat([body, crc]);
}

/**
 * One 188-byte packet of `pid` whose payload is `payload`: a PES packet is stuffed to size by an adaptation field,
 * a section by 0xff bytes after it.
 */
export function transportPacket(pid, payload, counter, start, { section: isSection = false } = {}) {
  const packet = Buffer.alloc(188, 0xff);
  const stuffing = isSection ? 0 : 184 - payload.length;
  packet.set([0x47, (start ? 0x40 : 0) | (pid >> 8), pid & 0xff, (stuffing > 0 ? 0x30 : 0x10) | (counter & 15)]);
  if (stuffing > 0) {
    packet[4] = stuffing - 1;
    if (stuffing > 1) packet[5] = 0;
  }
  payload.copy(packet, 4 + stuffing);
  return packet;
}

/** The PAT and the PMT of one program with one video stream of `streamType`, as packets. */
export function tables(streamType) {
  const pat = section([0, 0, 0, 0, 1, 0xc1, 0, 0, 0, 1, 0xe0 | (PMT_PID >> 8), PMT_PID & 0xff]);
  const pmt = section([2, 0, 0, 0, 1, 0xc1, 0, 0, 0xe0 | (VIDEO_PID >> 8), VIDEO_PID & 0xff, 0xf0, 0,
    streamType, 0xe0 | (VIDEO_PID >> 8), VIDEO_PID & 0xff, 0xf0, 0]);
  const withPointer = (bytes) => Buffer.concat([Buffer.from([0]), bytes]);
  return [transportPacket(0, withPointer(pat), 0, true, { section: true }), transportPacket(PMT_PID, withPointer(pmt), 0, true, { section: true })];
}

/** The five bytes of a PES time stamp with the given 4-bit prefix (§2.4.3.7). */
function timestamp(prefix, ticks) {
  const high = Math.floor(ticks / 2 ** 30) & 7;
  const middle = Math.floor(ticks / 2 ** 15) & 0x7fff;
  const low = ticks & 0x7fff;
  return Buffer.from([(prefix << 4) | (high << 1) | 1, middle >> 7, ((middle & 0x7f) << 1) | 1, low >> 7, ((low & 0x7f) << 1) | 1]);
}

/**
 * The packets of one video PES packet: its header with a PTS (and a DTS when it differs), none at all when `pts` is
 * null, and `payload`, cut into transport packets of the video PID.
 *
 * @param {Buffer} payload - The elementary stream bytes.
 * @param {{ pts: number | null, dts?: number | null }} clock - In ticks of 90 kHz.
 * @param {number} counter - The continuity counter of the first packet.
 * @returns {Buffer[]}
 */
export function videoPes(payload, { pts, dts = null }, counter) {
  const flags = pts === null ? 0x00 : dts === null ? 0x80 : 0xc0;
  const stamps = pts === null ? [] : dts === null ? [timestamp(2, pts)] : [timestamp(3, pts), timestamp(1, dts)];
  const stampBytes = Buffer.concat(stamps);
  const pes = Buffer.concat([Buffer.from([0, 0, 1, 0xe0, 0, 0, 0x80, flags, stampBytes.length]), stampBytes, payload]);
  const packets = [];
  for (let at = 0; at < pes.length; at += 184) {
    packets.push(transportPacket(VIDEO_PID, pes.subarray(at, at + 184), counter + packets.length, at === 0));
  }
  return packets;
}
