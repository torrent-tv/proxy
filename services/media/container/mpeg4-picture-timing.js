import { Bits } from "./bitstream.js";
import { RetainedBytes } from "./RetainedBytes.js";
import { Statement } from "../../../utils/own-words.js";

const VOL_LABEL = "MPEG-4 Visual SPS";

/** MPEG-4 Visual VOL/VOP clocks, committed only after packet admission. */
export class Mpeg4PictureTiming {
  #state = { resolution: null, seconds: 0, previousSeconds: 0, origin: null, reference: null };
  #memory;

  constructor(memory) { this.#memory = memory; }

  async read(readRange, start, end, startSeconds) {
    let length = Math.min(4, end - start + 1);
    while (true) {
      const bytes = await readRange(start, start + length - 1);
      try {
        const picture = this.prepare(bytes, startSeconds);
        if (!picture.packed) return { pictures: [{ ...picture, start, end }], packed: false, commit: picture.commit };
        const allocation = new RetainedBytes(this.#memory);
        try {
          const full = await allocation.read(end - start + 1, () => readRange(start, end));
          const starts = [];
          for (let at = 0; at + 4 <= full.length; at++) if (!full[at] && !full[at + 1] && full[at + 2] === 1 && full[at + 3] === 0xb6) starts.push(at);
          let state = this.#state;
          const pictures = starts.map((at, position) => {
            const first = position === 0 ? 0 : at, last = starts[position + 1] ?? full.length;
            const one = this.prepare(full.subarray(first, last), startSeconds, state);
            state = one.state;
            return { ...one, start: start + first, end: start + last - 1 };
          });
          return { pictures, packed: true, commit: () => { this.#state = state; } };
        } finally { allocation.dispose(); }
      }
      catch (error) {
        if (length === end - start + 1 || !/bits are truncated|no complete VOP header/.test(error.message)) throw error;
        length = Math.min(end - start + 1, length * 2);
      }
    }
  }

  prepare(bytes, startSeconds, previous = this.#state) {
    const state = { ...previous };
    state.packed ||= statesPackedStream(bytes);
    let picture = null;
    for (let at = 0; at + 4 <= bytes.length; at++) {
      if (bytes[at] || bytes[at + 1] || bytes[at + 2] !== 1) continue;
      const code = bytes[at + 3];
      if (code >= 0x20 && code <= 0x2f) state.resolution = resolutionOf(bytes.subarray(at + 4));
      if (code === 0xb3) {
        const bits = new Bits(bytes.subarray(at + 4), "MPEG-4 Visual SPS");
        const hours = bits.uint(5), minutes = bits.uint(6);
        marker(bits);
        const seconds = bits.uint(6);
        if (hours > 23 || minutes > 59 || seconds > 59) throw new Statement("MPEG-4 group clock is invalid.");
        state.seconds = hours * 3600 + minutes * 60 + seconds;
      }
      if (code !== 0xb6) continue;
      if (picture) {
        if (state.packed) break;
        throw new Statement("Multiple MPEG-4 pictures require a packed-stream declaration.");
      }
      if (!(state.resolution > 0)) throw new Statement("MPEG-4 picture precedes its VOL clock declaration.");
      const bits = new Bits(bytes.subarray(at + 4), "MPEG-4 Visual SPS");
      const type = bits.uint(2);
      let seconds = 0;
      while (bits.uint(1)) seconds++;
      marker(bits);
      const increment = bits.uint(Math.max(1, Math.ceil(Math.log2(state.resolution))));
      if (increment >= state.resolution) throw new Statement("MPEG-4 picture clock exceeds its resolution.");
      marker(bits);
      const coded = bits.uint(1) === 1;
      if (type !== 2) {
        state.previousSeconds = state.seconds;
        state.seconds += seconds;
      }
      const clock = (type === 2 ? state.previousSeconds + seconds : state.seconds) + increment / state.resolution;
      state.origin ??= clock - startSeconds;
      const pts = clock - state.origin;
      const coveredThrough = type === 2 ? null : state.reference;
      if (type !== 2) state.reference = pts;
      picture = { pts, keyframe: type === 0, coded, coveredThrough };
    }
    if (!picture) throw new Statement("MPEG-4 packet has no complete VOP header.");
    return { ...picture, packed: state.packed === true, state, commit: () => { this.#state = state; } };
  }
}

/** DivX user data of a packed stream: a NUL-delimited string that holds `DivX` and ends with `p`. */
function statesPackedStream(bytes) {
  for (let at = bytes.indexOf("DivX"); at !== -1;) {
    const nul = bytes.indexOf(0, at);
    const end = nul === -1 ? bytes.length : nul;
    if (bytes[end - 1] === 0x70) return true;
    at = bytes.indexOf("DivX", end);
  }
  return false;
}

/** The `vop_time_increment_resolution` of the VOL that `bytes` hold the data of. */
function resolutionOf(bytes) {
  return resolutionFrom(new Bits(bytes, VOL_LABEL));
}

/** Reads a VOL up to and including the marker bit that follows `vop_time_increment_resolution` (ISO/IEC 14496-2 §6.2.3). */
function resolutionFrom(bits) {
  bits.uint(1); bits.uint(8);
  if (bits.uint(1)) { bits.uint(4); bits.uint(3); }
  if (bits.uint(4) === 15) { bits.uint(8); bits.uint(8); }
  if (bits.uint(1)) {
    bits.uint(2); bits.uint(1);
    if (bits.uint(1)) {
      bits.uint(15); marker(bits); bits.uint(15); marker(bits);
      bits.uint(15); marker(bits); bits.uint(3); bits.uint(11); marker(bits);
      bits.uint(15); marker(bits);
    }
  }
  if (bits.uint(2) !== 0) throw new Statement("MPEG-4 nonrectangular pictures require shape-specific timing.");
  marker(bits);
  const resolution = bits.uint(16);
  marker(bits);
  if (!resolution) throw new Statement("MPEG-4 VOL clock resolution is zero.");
  return resolution;
}

/**
 * The picture rate a Video Object Layer states with `fixed_vop_rate` 1: `vop_time_increment_resolution` over
 * `fixed_vop_time_increment` (ISO/IEC 14496-2 §6.2.3, §6.3.3), read from a Matroska `V_MPEG4/ISO/*` `CodecPrivate` or an
 * MP4 `esds` DecoderSpecificInfo (torrent-tv/meta#520). It shares its reading up to the resolution with the picture clock.
 *
 * @param {Buffer} bytes - Holds a VOL start code (`00 00 01 20` to `00 00 01 2F`) and the VOL.
 * @returns {number | null} Frames per second; null where the header is absent, truncated or invalid, states
 *   `fixed_vop_rate` 0 or a zero increment, or is not a rectangular layer.
 */
export function mpeg4VolRate(bytes) {
  for (let at = 0; at + 4 <= bytes.length; at++) {
    if (bytes[at] || bytes[at + 1] || bytes[at + 2] !== 1 || bytes[at + 3] < 0x20 || bytes[at + 3] > 0x2f) continue;
    try {
      const bits = new Bits(bytes.subarray(at + 4), VOL_LABEL);
      const resolution = resolutionFrom(bits);
      if (!bits.uint(1)) return null;
      const increment = bits.uint(Math.max(1, Math.ceil(Math.log2(resolution))));
      return increment > 0 ? resolution / increment : null;
    } catch {
      return null;
    }
  }
  return null;
}

function marker(bits) { if (bits.uint(1) !== 1) throw new Statement("MPEG-4 picture marker bit is invalid."); }
