/**
 * @file A data channel of the native library whose queue a check holds: what is handed to it stays in the library until the
 * check says that usrsctp has taken it. No socket, no torrent.
 */

/** A channel whose library queue the check fills and empties by hand. */
export class QueueingChannel {
  /**
   * @param {string} label
   * @param {{ holdsTexts?: boolean }} [options] - Whether a text stays in the library's queue as a frame does.
   */
  constructor(label, { holdsTexts = false } = {}) {
    this.label = label;
    this.holdsTexts = holdsTexts;
    this.queued = 0;
    /** Everything handed over, in its order: texts as they are and frames. @type {Array<string | Buffer>} */
    this.sent = [];
    this.frames = [];
    this.messages = [];
    this.threshold = null;
    this.low = null;
    this.closed = null;
    this.onFrame = () => {};
  }

  getLabel() { return this.label; }
  onMessage(callback) { this.message = callback; }
  onClosed(callback) { this.closed = callback; }
  onError() {}
  bufferedAmount() { return this.queued; }
  setBufferedAmountLowThreshold(value) { this.threshold = value; }
  onBufferedAmountLow(callback) { this.low = callback; }
  sendMessage(message) {
    this.messages.push(JSON.parse(message));
    this.sent.push(message);
    if (this.holdsTexts) this.queued += Buffer.byteLength(message);
  }

  sendMessageBinary(frame) {
    this.frames.push(frame);
    this.sent.push(frame);
    // Everything handed over stays in the library until the check drains it.
    if (frame[0] !== 1) this.queued += frame.length;
    this.onFrame();
  }

  /** usrsctp takes everything; the library says its queue is at the threshold. */
  drain() {
    this.queued = 0;
    this.low?.();
  }

  close() { this.closed?.(); }
}

/** Resolves once `count` frames have been handed to the channel. */
export function framesHanded(channel, count) {
  return new Promise((resolve) => {
    const check = () => { if (channel.frames.length >= count) resolve(); };
    channel.onFrame = check;
    check();
  });
}
