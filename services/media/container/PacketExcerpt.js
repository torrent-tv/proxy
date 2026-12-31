/**
 * @file The packets of one interval, named by their places in the table that states them. None is copied or built ahead: a
 * reader is given one at a time, and the memory of a table is its owner's however many packets an interval holds
 * (torrent-tv/meta#588).
 */
export class PacketExcerpt {
  #table;
  #first;
  #last;

  /** @param {object} table - As it stood when asked (`snapshot`): the one it was taken from may be let go of. */
  constructor(table, first, last) {
    this.#table = table;
    this.#first = first;
    this.#last = last;
  }

  get length() { return this.#last - this.#first + 1; }

  ordinalAt(index) { return index >= 0 && index < this.length ? this.#first + index : undefined; }

  at(index) { return index >= 0 && index < this.length ? this.#table.at(this.#first + index) : undefined; }

  *[Symbol.iterator]() { for (let index = this.#first; index <= this.#last; index++) yield this.#table.at(index); }

  /** The bytes of its packets `first`..`last` together, with none made: more than they lie in where some share bytes. */
  bytesOf(first, last) { return this.#table.bytesOf(this.#first + first, this.#first + last); }

  /** The packets by the runs of their table: how many, where the first lies, the bytes of each, and the packet of one by its place in the run. */
  runs() { return this.#table.runs(this.#first, this.#last); }
}
