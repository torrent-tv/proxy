import { RANGE_COST_BYTES, unionInclusive } from "../../utils/byte-ranges.js";

/** The one conversion of a source interval into complete decode input. */
export class SegmentInputs {
  #index;
  #tracks;

  constructor({ index, tracks }) {
    if (typeof index?.inputFor !== "function" || !Array.isArray(tracks)) {
      throw new TypeError("Segment input requires a packet index and declared tracks.");
    }
    this.#index = index;
    this.#tracks = tracks;
  }

  forInterval({ from, to, tracks = this.#tracks, mode = "transcode", endsWithSource = false }) {
    const packets = [];
    for (const track of tracks) {
      if (!["audio", "video"].includes(track.type)) continue;
      const trackMode = typeof mode === "function" ? mode(track) : mode;
      const input = this.#index.inputFor({ trackId: track.trackNumber, from, to, mode: trackMode, endsWithSource });
      if (input.kind !== "result") return { ...input, trackId: track.trackNumber };
      packets.push({ ...input, track, mode: trackMode });
    }
    if (packets.length === 0) return { kind: "terminal", reason: "source-has-no-media-tracks" };
    return { kind: "result", from, to, tracks: packets,
      ranges: packets.length === 1 ? packets[0].ranges : unionInclusive(packets.flatMap(input => input.ranges), RANGE_COST_BYTES + 1) };
  }

  downloadZones(zones) {
    const converted = [];
    for (const zone of zones) {
      const input = this.forInterval(zone);
      if (input.kind !== "result") return input;
      for (const [byteStart, byteEnd] of input.ranges) converted.push({ ...zone, byteStart, byteEnd });
    }
    return { kind: "result", zones: converted };
  }
}

