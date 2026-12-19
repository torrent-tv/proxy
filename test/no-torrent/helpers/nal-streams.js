/**
 * @file H.264 and HEVC access units in Annex B form, built bit by bit, for the checks of an elementary stream carried
 * in a transport stream: parameter sets in the first access unit and one slice in each, with or without the VUI
 * timing information of the sequence parameter set.
 *
 * It imports nothing of the proxy.
 */

import { configuration as avcConfiguration } from "./avc-configuration.js";

const START_CODE = Buffer.from([0, 0, 1]);
const unit = (bytes) => Buffer.concat([START_CODE, bytes]);

const ue = (value) => {
  const binary = (value + 1).toString(2);
  return "0".repeat(binary.length - 1) + binary;
};
const packed = (binary) => Buffer.from(binary.padEnd(Math.ceil(binary.length / 8) * 8, "0").match(/.{8}/g).map((value) => Number.parseInt(value, 2)));

/** Emulation prevention (ISO/IEC 14496-10 §7.4.1): 0x03 after two zeros before a byte of 3 or less. */
function escaped(bytes) {
  const out = [];
  let zeroes = 0;
  for (const byte of bytes) {
    if (zeroes === 2 && byte <= 3) {
      out.push(3);
      zeroes = 0;
    }
    out.push(byte);
    zeroes = byte === 0 ? zeroes + 1 : 0;
  }
  return Buffer.from(out);
}

/**
 * The access units of an H.264 stream of `count` frames in display order, no B-pictures: the first holds the SPS, the
 * PPS and an IDR slice, each other one a non-IDR slice.
 *
 * @param {{ count: number, timing: boolean }} stream - `timing`: whether the SPS carries VUI timing information.
 * @returns {Buffer[]}
 */
export function h264AccessUnits({ count, timing }) {
  const record = avcConfiguration({ timing, reorder: 0 });
  const sps = record.subarray(8, 8 + record.readUInt16BE(6));
  const pps = Buffer.from([0x68, 0xe0]);
  return Array.from({ length: count }, (_, at) => {
    // first_mb_in_slice, slice_type, pic_parameter_set_id as ue(0); frame_num and pic_order_cnt_lsb of four bits.
    const bits = `111${(at % 16).toString(2).padStart(4, "0")}${at === 0 ? "1" : ""}${((2 * at) % 16).toString(2).padStart(4, "0")}1`;
    const slice = unit(Buffer.concat([Buffer.from([at === 0 ? 0x65 : 0x41]), packed(bits)]));
    return at === 0 ? Buffer.concat([unit(sps), unit(pps), slice]) : slice;
  });
}

/**
 * An HEVC sequence parameter set of 64x64 pictures (ISO/IEC 23008-2 §7.3.2.2.1), with VUI timing information of one
 * unit in 10 ticks when `timing` is set, and none otherwise, holding back `reorder` pictures
 * (`sps_max_num_reorder_pics`).
 */
function hevcSps(timing, reorder = 1) {
  const vuiTiming = timing ? `1${(1).toString(2).padStart(32, "0")}${(10).toString(2).padStart(32, "0")}0` : "0";
  const fields = "00000001" + "0".repeat(96) + ue(0) + ue(1) + ue(64) + ue(64) + "0" + ue(0) + ue(0) + ue(0)
    + "1" + ue(reorder + 1) + ue(reorder) + ue(0) + ue(0).repeat(6) + "0000" + ue(0) + "0001" + "0".repeat(8) + vuiTiming + "0001";
  return Buffer.concat([Buffer.from([66, 1]), escaped(packed(fields))]);
}

/**
 * The access units of an HEVC stream of `count` frames in display order: the first holds the VPS, the SPS, the PPS and an
 * IDR slice, each other one a trailing slice.
 *
 * @param {{ count: number, timing: boolean }} stream
 * @returns {Buffer[]}
 */
export function hevcAccessUnits({ count, timing }) {
  const vps = Buffer.from("40010c01ffff01600000030090000003000003001e959809", "hex");
  const pps = Buffer.from("4401c172b42240", "hex");
  const slice = (type, at) => {
    const bits = `1${type === 19 ? "0" : ""}${ue(0)}${ue(2)}${type === 19 ? "" : (at % 16).toString(2).padStart(4, "0")}1`;
    return unit(Buffer.concat([Buffer.from([type << 1, 1]), packed(bits)]));
  };
  return Array.from({ length: count }, (_, at) => (at === 0
    ? Buffer.concat([unit(vps), unit(hevcSps(timing)), unit(pps), slice(19, at)])
    : slice(1, at)));
}

/**
 * An `hvcC` (ISO/IEC 14496-15 §8.3.3.1.2): its 22 fixed bytes, then one array holding the sequence parameter set of
 * 64x64 pictures that holds back `reorder` pictures.
 *
 * @param {{ reorder?: number, timing?: boolean }} [options]
 * @returns {Buffer}
 */
export function hevcConfigurationRecord({ reorder = 1, timing = false } = {}) {
  const sps = hevcSps(timing, reorder);
  const fixed = Buffer.alloc(23);
  // configurationVersion 1; the length-size field of byte 21 says 4-byte NAL lengths; one array.
  fixed[0] = 1;
  fixed[21] = 3;
  fixed[22] = 1;
  const array = Buffer.alloc(5);
  // array_completeness 1, NAL_unit_type 33 (SPS), one unit of the length of the SPS.
  array[0] = 0x80 | 33;
  array.writeUInt16BE(1, 1);
  array.writeUInt16BE(sps.length, 3);
  return Buffer.concat([fixed, array, sps]);
}
