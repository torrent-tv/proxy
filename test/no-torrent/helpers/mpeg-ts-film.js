/**
 * @file A transport stream of a picture and a sound, built byte by byte (ISO/IEC 13818-1), in packets of 188, 192 or
 * 204 bytes: a PAT and a PMT at the start and once more later, one PES packet per picture and per MPEG Layer II frame.
 *
 * It imports nothing of the proxy.
 */

import { createHash } from "node:crypto";

import { PMT_PID, STREAM_TYPE, VIDEO_PID, section, transportPacket, videoPes } from "./mpeg-ts-file.js";
import { sequenceHeader } from "./mpeg-video-header.js";
import { h264AccessUnits } from "./nal-streams.js";

export const SOUND_PID = 0x102;
/** ISO/IEC 13818-1 Table 2-34: MPEG-1 audio. */
const MPEG1_AUDIO = 0x03;
const PICTURES = 50;
/** A picture every 40 ms and, beside it, one Layer II frame of 24 ms, in ticks of 90 kHz. */
const PICTURE_TICKS = 3600;
const SOUND_TICKS = 2160;
const FIRST_TICKS = 135_000;
/** The picture after which the tables are sent again. */
const TABLES_AGAIN = 10;

const pid = (value) => [0xe0 | (value >> 8), value & 0xff];
const inSection = (bytes) => Buffer.concat([Buffer.from([0]), bytes]);

function programTables(videoType, counter) {
  const pat = section([0, 0, 0, 0, 1, 0xc1, 0, 0, 0, 1, ...pid(PMT_PID)]);
  const pmt = section([2, 0, 0, 0, 1, 0xc1, 0, 0, ...pid(VIDEO_PID), 0xf0, 0,
    videoType, ...pid(VIDEO_PID), 0xf0, 0, MPEG1_AUDIO, ...pid(SOUND_PID), 0xf0, 0]);
  return [transportPacket(0, inSection(pat), counter, true, { section: true }),
    transportPacket(PMT_PID, inSection(pmt), counter, true, { section: true })];
}

/** An MPEG-1 Layer II frame of 128 kbit/s at 48 kHz: 384 bytes (ISO/IEC 11172-3 §2.4). */
function soundFrame() {
  const frame = Buffer.alloc(384);
  frame.set([0xff, 0xfd, 0x84, 0x00]);
  return frame;
}

/** The packets of one sound PES packet with a PTS and its stated length. */
function soundPes(payload, pts, counter) {
  const stamp = Buffer.from([0x21 | ((Math.floor(pts / 2 ** 30) & 7) << 1), (pts >> 22) & 0xff, (((pts >> 15) & 0x7f) << 1) | 1,
    (pts >> 7) & 0xff, ((pts & 0x7f) << 1) | 1]);
  const header = Buffer.from([0, 0, 1, 0xc0, 0, 0, 0x80, 0x80, stamp.length]);
  header.writeUInt16BE(3 + stamp.length + payload.length, 4);
  const pes = Buffer.concat([header, stamp, payload]);
  const packets = [];
  for (let at = 0; at < pes.length; at += 184) {
    packets.push(transportPacket(SOUND_PID, pes.subarray(at, at + 184), counter + packets.length, at === 0));
  }
  return packets;
}

/** MPEG-2 pictures: the sequence header, its extension and a GOP header before the first, then an I picture and P pictures. */
function mpeg2Pictures(count) {
  return Array.from({ length: count }, (_, at) => Buffer.concat([...(at === 0 ? [sequenceHeader({ rateCode: 3, extension: { n: 0, d: 0 } }), Buffer.from([0, 0, 1, 0xb8, 1, 0, 0, 8, 0])] : []),
    Buffer.from([0, 0, 1, 0, 0, (at === 0 ? 1 : 2) << 3, 0xff, 0xff, 0xff, 0xff])]));
}

/**
 * The 188-byte packets of the stream.
 *
 * @param {"h264" | "mpeg2"} video
 * @returns {Buffer[]}
 */
export function filmPackets(video = "h264") {
  const units = video === "h264" ? h264AccessUnits({ count: PICTURES, timing: true }) : mpeg2Pictures(PICTURES);
  const packets = [...programTables(STREAM_TYPE[video], 0)];
  let pictureCounter = 0;
  let soundCounter = 0;
  units.forEach((unit, at) => {
    const ticks = FIRST_TICKS + at * PICTURE_TICKS;
    const picture = videoPes(unit, { pts: ticks, dts: ticks }, pictureCounter);
    const sound = soundPes(soundFrame(), FIRST_TICKS + at * SOUND_TICKS, soundCounter);
    pictureCounter += picture.length;
    soundCounter += sound.length;
    packets.push(...picture, ...sound);
    if (at === TABLES_AGAIN) packets.push(...programTables(STREAM_TYPE[video], 1));
  });
  return packets;
}

/**
 * The 188-byte packets as a file of `width` bytes a packet: of 192, four bytes of arrival time before each
 * (Blu-ray `.m2ts`); of 204, sixteen bytes of parity after each.
 */
export function inPacketsOf(width, packets) {
  return Buffer.concat(packets.flatMap((packet, at) => {
    if (width === 188) return [packet];
    if (width === 204) return [packet, Buffer.alloc(16)];
    const arrival = Buffer.alloc(4);
    arrival.writeUInt32BE(at * 3000);
    return [arrival, packet];
  }));
}

/** `count` bytes that are the same on every run and look random. */
export function noise(count, seed = "front") {
  return count === 0 ? Buffer.alloc(0) : createHash("shake256", { outputLength: count }).update(seed).digest();
}
