/** First in, first out. What was taken is cut off once it is more than half of the list, so taking one moves nothing. */
export class Queue {
  #items = [];
  #head = 0;

  /** The oldest item, undefined when there is none. */
  get first() { return this.#items[this.#head]; }

  push(item) { this.#items.push(item); }

  /** Takes the oldest item. */
  shift() {
    const item = this.first;
    this.#items[this.#head++] = undefined;
    if (this.#head > this.#items.length / 2) {
      this.#items = this.#items.slice(this.#head);
      this.#head = 0;
    }
    return item;
  }
}
