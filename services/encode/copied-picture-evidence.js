/**
 * @file What the closed piece of a copied picture is proved against, taken from the bytes of its input while they are given
 * to the encoder (torrent-tv/meta#588): one digest over the pictures in order, and a record of each with its time, its
 * duration and three marks. No picture is read or hashed before the writing begins.
 */
import { createHash } from "node:crypto";
import { packetDuration, packetStamp } from "./MatroskaInput.js";
import { ffmpegSeconds } from "./run-command.js";
import { MICROS, micros } from "./segment-formats/copy-boundary-record.js";

/** The stamp the packet is written with and its duration in seconds, a double each, and a byte of marks. */
export const COPIED_PICTURE_RECORD_BYTES = 17;
const PART_BYTES = 64 * 1024;
const BEFORE = 1;
const AFTER = 2;
const SYNC = 4;

/**
 * The evidence of an admitted input's picture, attached to the input, which fills it as it is written. Null, and nothing
 * attached, where no picture is shown outside the cuts: such a piece is judged by its intervals.
 */
export function copiedPictureEvidence(admitted, { from, to, origin, index, address, run, hasNextCut }) {
  const input = admitted.tracks?.find(track => track.track.type === "video");
  if (!input?.packets?.length) return null;
  const fromMicros = micros(from), toMicros = micros(to);
  const beforeCounts = index > 0, afterCounts = hasNextCut;
  // A rounding to microseconds keeps the order of times, so the earliest and the latest picture answer for them all.
  if (!(beforeCounts && micros(input.shown.from) < fromMicros) && !(afterCounts && micros(input.shown.to) > toMicros)) return null;
  const evidence = new CopiedPictureEvidence(input, { beforeCounts, afterCounts, fromMicros, toMicros,
    originMicros: micros(Number(ffmpegSeconds(origin))), index, address, run });
  admitted.attachEvidence(evidence);
  return evidence;
}

export class CopiedPictureEvidence {
  #records;
  #written = 0;
  #hash = createHash("sha256");
  #digest = null;
  #beforeCounts;
  #afterCounts;
  #discarded = false;
  #release = null;

  constructor(input, { beforeCounts, afterCounts, fromMicros, toMicros, originMicros, index, address, run }) {
    /** The track of the admitted input whose pictures these are. */
    this.input = input;
    this.count = input.packets.length;
    Object.assign(this, { fromMicros, toMicros, originMicros, index, address, run });
    this.#beforeCounts = beforeCounts;
    this.#afterCounts = afterCounts;
    // A buffer of its own, so that nothing else keeps it or is kept by it.
    this.#records = Buffer.allocUnsafeSlow(this.count * COPIED_PICTURE_RECORD_BYTES);
  }

  /** What the records hold, which the input's reservation counts. */
  get bytes() { return this.#records.length; }

  /** Whether every picture of the input was written. */
  get whole() { return this.#written === this.count; }

  /** The bytes of one picture as the encoder is given them, in parts, each hashed before it is given. */
  *parts(packet, slices, origin) {
    const at = this.#written * COPIED_PICTURE_RECORD_BYTES;
    this.#records.writeDoubleLE(packetStamp(this.input, packet, origin), at);
    this.#records.writeDoubleLE(packet.duration, at + 8);
    this.#records[at + 16] = (this.#beforeCounts && micros(packet.pts) < this.fromMicros ? BEFORE : 0) |
      (this.#afterCounts && micros(packet.pts + packet.duration) > this.toMicros ? AFTER : 0) |
      (packet.keyframe === true ? SYNC : 0);
    this.#hash.update(lengthOf(slices.reduce((sum, slice) => sum + slice.length, 0)));
    for (const slice of slices) {
      for (let from = 0; from < slice.length; from += PART_BYTES) {
        const part = slice.subarray(from, from + PART_BYTES);
        this.#hash.update(part);
        yield part;
      }
    }
    this.#written++;
  }

  /**
   * A comparison of closed samples with the pictures written, once all are written: `add` the bytes of each sample in decode
   * order, then ask whether they are the `same`, each its own.
   */
  comparison() {
    this.#digest ??= this.#hash.digest();
    const hash = createHash("sha256"), written = this.#digest;
    return { add(bytes) { hash.update(lengthOf(bytes.length)).update(bytes); }, same: () => hash.digest().equals(written) };
  }

  /** The record of one picture as it was written. */
  at(index) {
    const at = index * COPIED_PICTURE_RECORD_BYTES;
    const seconds = this.#records.readDoubleLE(at + 8), marks = this.#records[at + 16];
    return { stamp: this.#records.readDoubleLE(at), duration: packetDuration({ duration: seconds }),
      durationFloor: Math.floor(seconds * Number(MICROS)), durationCeil: Math.ceil(seconds * Number(MICROS)),
      before: (marks & BEFORE) !== 0, after: (marks & AFTER) !== 0, sync: (marks & SYNC) !== 0 };
  }

  get discarded() { return this.#discarded; }

  /** Take what gives back the reservation of the records, which the input left held when it was released. */
  keptBy(release) { this.#release = release; }

  /** Nothing is compared with this any more: the reservation of the records is given back, by its input if that still holds it. */
  discard() {
    this.#discarded = true;
    this.#release?.();
    this.#release = null;
  }
}

/** The length of a picture before its bytes: with it, bytes moved across the border of two pictures give another digest. */
function lengthOf(bytes) {
  const length = Buffer.allocUnsafe(4);
  length.writeUInt32LE(bytes);
  return length;
}
