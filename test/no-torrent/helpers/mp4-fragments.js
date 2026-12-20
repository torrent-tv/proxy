/**
 * @file The fragments of a fragmented MP4 built byte by byte (ISO/IEC 14496-12 §8.8): `moof` with `mfhd` and one
 * `traf` per track (`tfhd`, `tfdt`, `trun`), then the `mdat` its samples address.
 *
 * It imports nothing of the proxy. Every sample is two bytes of `mdat`.
 */

import { box, u32 } from "./mp4-file.js";

const SAMPLE_BYTES = 2;
const BOX_FLAGS = (version, flags) => Buffer.from([version, (flags >> 16) & 0xff, (flags >> 8) & 0xff, flags & 0xff]);

/**
 * @typedef {object} TrackRun
 * @property {number} id - `tfhd` track id.
 * @property {number} samples - The number of samples of the run.
 * @property {number} [defaultDuration] - `tfhd` `default_sample_duration`; none when absent.
 * @property {number[]} [durations] - The `trun` per-sample durations, one per sample; none when absent.
 * @property {number} [decodeTime] - `tfdt` `baseMediaDecodeTime`.
 * @property {Buffer} [sample] - The bytes of every sample of the run; two bytes of 1 when absent.
 */

/** One `traf`; its `trun` addresses `dataOffset` bytes from the start of the `moof` (default-base-is-moof). */
function traf({ id, samples, defaultDuration, durations, decodeTime = 0, sample }, dataOffset) {
  // tfhd flags: 0x20000 default-base-is-moof, 0x08 default_sample_duration, 0x10 default_sample_size.
  const tfhdFlags = 0x20000 | 0x10 | (defaultDuration === undefined ? 0 : 0x08);
  const tfhd = box("tfhd", BOX_FLAGS(0, tfhdFlags), u32(id), ...(defaultDuration === undefined ? [] : [u32(defaultDuration)]), u32(sample?.length ?? SAMPLE_BYTES));
  const tfdt = box("tfdt", BOX_FLAGS(0, 0), u32(decodeTime));
  // trun flags: 0x01 data_offset, 0x100 sample_duration.
  const trun = box("trun", BOX_FLAGS(0, 0x01 | (durations ? 0x100 : 0)), u32(samples), u32(dataOffset), ...(durations ? [u32(...durations)] : []));
  return box("traf", tfhd, tfdt, trun);
}

/**
 * One fragment: its `moof` and `mdat`.
 *
 * @param {{ sequence?: number, runs: TrackRun[] }} fragment
 * @returns {Buffer}
 */
export function movieFragment({ sequence = 1, runs }) {
  const moofOf = (offsets) => box("moof", box("mfhd", BOX_FLAGS(0, 0), u32(sequence)), ...runs.map((run, at) => traf(run, offsets[at])));
  const length = moofOf(runs.map(() => 0)).length;
  const offsets = [];
  let at = length + 8;
  const media = [];
  for (const run of runs) {
    offsets.push(at);
    const sample = run.sample ?? Buffer.alloc(SAMPLE_BYTES, 1);
    media.push(...Array.from({ length: run.samples }, () => sample));
    at += run.samples * sample.length;
  }
  return Buffer.concat([moofOf(offsets), box("mdat", ...media)]);
}
