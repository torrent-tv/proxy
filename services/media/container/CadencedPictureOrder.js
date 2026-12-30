import { Queue } from "./Queue.js";
import { Statement } from "../../../utils/own-words.js";

/** A declared constant presentation cadence uses picture order as order, not time. */
export class CadencedPictureOrder {
  #track;
  #index;
  /** The pictures not appended yet, in decode order. */
  #pending = new Queue();
  /** Those of them with no time yet, in decode order: at most two more than the reorder depth. */
  #unassigned = [];
  /** The pictures given a time, in the order of their times, from the earliest one not appended on. */
  #assigned = new Queue();
  #next;
  #last = null;
  #covered = 0;

  constructor(track, index) {
    this.#track = track;
    this.#index = index;
    this.#next = track.startTimeSeconds;
  }

  push(packet, order, reset) {
    if (!Number.isSafeInteger(order)) throw new Statement("A cadenced picture has no declared order.");
    if (reset) { this.finish(); this.#last = null; }
    const depth = this.#track.reorderDepth;
    if (!Number.isSafeInteger(depth) || depth < 0 || depth > 16) throw new Statement("A cadenced picture has no bounded reorder declaration.");
    const one = { packet, order, assigned: false, appended: false };
    this.#pending.push(one);
    this.#unassigned.push(one);
    if (this.#unassigned.length > depth + 1) this.#assign();
  }

  #assign() {
    const one = this.#unassigned.reduce((first, next) => next.order < first.order ? next : first);
    if (this.#last !== null && one.order <= this.#last) throw new Statement("Picture order exceeds its declared reorder bound.");
    one.packet.pts = this.#next;
    one.packet.duration = this.#track.presentationCadenceSeconds;
    this.#next += one.packet.duration;
    this.#last = one.order;
    one.assigned = true;
    this.#unassigned.splice(this.#unassigned.indexOf(one), 1);
    this.#assigned.push(one);
    while (this.#pending.first?.assigned) {
      const next = this.#pending.shift();
      next.appended = true;
      this.#index.append(this.#track.trackNumber, next.packet);
    }
    while (this.#assigned.first?.appended) this.#assigned.shift();
    const through = this.#assigned.first?.packet.pts ?? this.#next;
    if (through > this.#covered) {
      this.#index.coverThrough(this.#track.trackNumber, through);
      this.#covered = through;
    }
  }

  finish() { while (this.#unassigned.length) this.#assign(); }
}
