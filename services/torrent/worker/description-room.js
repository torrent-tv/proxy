/**
 * @file Whether the memory free at this moment holds the descriptions that are arriving from web servers, and what one
 * of them states (torrent-tv/meta#588, OpenSpec change `web-addresses`, design.md, "The room for a description"). One
 * room serves the pool: it owns how many bytes are here and keeps no copy of the free memory.
 */

import { bodyNeed, MAX_DC_MESSAGE_BYTES, statedNeed } from "../../../utils/body-need.js";

const MIB = 1024 * 1024;
const shortOf = (need, free, of) => `needs ${Math.ceil(need / MIB)} MiB of ${of}, ${Math.floor(free / MIB)} MiB free`;

export class DescriptionRoom {
  #freeBytes;
  #heapBytes;
  /** The bytes of every body that is open. */
  #here = 0;
  #hereWhenAsked = 0;

  /** @param {{ freeBytes: () => number, heapBytes: () => number }} ports - `heapBytes` is the room left in the heap. */
  constructor({ freeBytes, heapBytes }) {
    this.#freeBytes = freeBytes;
    this.#heapBytes = heapBytes;
  }

  /**
   * One body. `add` is told of bytes that arrived and `holds` of what the whole body states; each is false when there
   * is no room, and `shortage` then says why. `end` gives back what the body took.
   *
   * @returns {{ add: (bytes: number) => boolean, holds: (stated: { values: number, nameBytes: number },
   *   bytes: number) => boolean, shortage: string, end: () => void }}
   */
  open() {
    let taken = 0;
    const body = {
      shortage: "",
      add: (bytes) => {
        taken += bytes;
        this.#here += bytes;
        // What is never judged in all, as a request's body, and then each time as many more have come.
        if (this.#here <= MAX_DC_MESSAGE_BYTES || this.#here - this.#hereWhenAsked < MAX_DC_MESSAGE_BYTES) return true;
        const need = bodyNeed(this.#here);
        const free = this.#freeBytes();
        if (need <= free) {
          // Not after a refusal: the other bodies would bring as many more without a question.
          this.#hereWhenAsked = this.#here;
          return true;
        }
        body.shortage = shortOf(need, free, "memory");
        return false;
      },
      holds: (stated, bytes) => {
        const needed = statedNeed(stated, bytes);
        if (!needed) return true;
        const free = this.#freeBytes();
        const heap = this.#heapBytes();
        if (needed.need > free) body.shortage = shortOf(needed.need, free, "memory");
        else if (needed.heapNeed > heap) body.shortage = shortOf(needed.heapNeed, heap, "heap");
        else return true;
        return false;
      },
      end: () => {
        this.#here -= taken;
        taken = 0;
        this.#hereWhenAsked = Math.min(this.#hereWhenAsked, this.#here);
      }
    };
    return body;
  }
}
