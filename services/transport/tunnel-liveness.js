/**
 * @file The reply watch of one tunnel connection: how long the proxy waits for
 * the server's `link.probe` after a `link.ping`, and when it gives up.
 *
 * `ws` detects no dead peer of its own, so a connection that stopped answering
 * stays open for ever. The server answers every `link.ping` with a `link.probe` at
 * once; a ping with no probe for longer than the connection has ever needed is
 * the evidence of a dead path.
 *
 * ## The deadline
 *
 * On one connection, on the monotonic clock handed in:
 *
 *     no reply measured yet:  deadline = the keepalive interval
 *     from the first reply:   deadline = max(handshake time, slowest reply)
 *
 * The handshake measures name resolution, TCP, TLS and the HTTP upgrade, not
 * the time of a reply, so it does not bound the first reply: a first reply
 * slower than the handshake is a measurement, not evidence of death. With no
 * reply measured the only evidence is that a whole keepalive interval (the
 * moment the next ping falls due) passed with no answer. From the first
 * measured reply on, the connection shows its own worst case. There is no factor
 * and no margin: a reply later than everything this connection has shown while
 * healthy is the evidence. The deadline never falls after the first reply, and a
 * reply that comes after its verdict is not learned from, so a dead tunnel
 * cannot raise its own deadline. A replacement connection has its own watch and
 * starts with no reply measured.
 *
 * ## The verdict
 *
 * One timer per outstanding ping, armed when the ping is sent and cleared by the
 * reply: its duration is the deadline, not a period. The verdict is taken in
 * `timing.defer` (`setImmediate`), not in the timer callback. After the event
 * loop was blocked Node runs expired timers before it reads the sockets, so a
 * reply that arrived during the block would be read after the timer; the check
 * phase follows the poll phase, so by then it has been read.
 *
 * This module imports nothing: it holds no socket and is exercised with a clock
 * the caller moves.
 */

/**
 * @typedef {Object} WatchTiming
 * @property {() => number} now - A monotonic clock, in milliseconds.
 * @property {(callback: () => void, delay: number) => unknown} setTimeout
 * @property {(handle: unknown) => void} clearTimeout
 * @property {(callback: () => void) => unknown} defer
 *   Runs the callback after the reads queued so far (`setImmediate`).
 */

/**
 * What a verdict names.
 *
 * @typedef {Object} DeadDetails
 * @property {number} waitedMs - From the ping to the verdict.
 * @property {number} deadlineMs
 * @property {number} handshakeMs
 * @property {number | null} slowestReplyMs - Null until a reply was measured.
 */

/**
 * What an answered ping names.
 *
 * @typedef {Object} ReplyDetails
 * @property {number} replyMs - From the ping to its reply.
 * @property {number} deadlineMs - The deadline the ping was sent under.
 * @property {boolean} first - The first reply measured on this connection.
 * @property {boolean} raisedDeadline
 *   Longer than the handshake and than every earlier reply (equal does not raise).
 */

/**
 * Create the watch of one connection.
 *
 * @param {Object} options
 * @param {number} options.handshakeMs
 *   From the call that opened the connection to its `open` event.
 * @param {number} options.intervalMs
 *   The keepalive interval: the deadline while no reply is measured.
 * @param {WatchTiming} options.timing
 * @param {(details: DeadDetails) => void} options.onDead
 *   Called once: a ping has had no reply for longer than the deadline.
 * @param {(sinceVerdictMs: number, deadlineMs: number) => void} options.onLate
 *   Called once: the reply to the ping that was judged dead arrived after all.
 * @returns {{
 *   pingSent: () => boolean,
 *   waiting: () => boolean,
 *   replyArrived: () => ReplyDetails | null,
 *   deadlineMs: () => number,
 *   slowestReplyMs: () => number | null,
 *   stop: () => void
 * }}
 */
export function createReplyWatch({ handshakeMs, intervalMs, timing, onDead, onLate }) {
  /** @type {number | null} */
  let slowestReplyMs = null;
  /** The outstanding ping: when it was sent, under which deadline, and its number. @type {{ sentAt: number, deadlineMs: number, number: number } | null} */
  let outstanding = null;
  let pingsSent = 0;
  /** @type {unknown} */
  let timer = null;
  /** When the verdict was taken, until the late reply (or nothing) follows. @type {number | null} */
  let judgedAt = null;
  let judged = false;
  let stopped = false;

  /** The interval until a reply is measured, then the larger of the handshake and the slowest reply. */
  function deadlineMs() {
    if (slowestReplyMs === null) {
      return intervalMs;
    }
    return Math.max(handshakeMs, slowestReplyMs);
  }

  function clearTimer() {
    if (timer !== null) {
      timing.clearTimeout(timer);
      timer = null;
    }
  }

  /**
   * Take the verdict of one ping, after the reads queued when its timer fired.
   *
   * @param {number} number - The ping the timer was armed for.
   * @returns {void}
   */
  function judge(number) {
    // A reply read in between answered it; a stop or a later ping ended it.
    if (stopped || outstanding === null || outstanding.number !== number) {
      return;
    }
    const { sentAt } = outstanding;
    outstanding = null;
    judged = true;
    judgedAt = timing.now();
    onDead({
      waitedMs: judgedAt - sentAt,
      deadlineMs: deadlineMs(),
      handshakeMs,
      slowestReplyMs
    });
  }

  return {
    /**
     * A ping is about to be sent: start waiting for its reply. False when it
     * must not be sent: one is outstanding, the connection was judged dead (one
     * verdict per connection) or the watch is stopped.
     *
     * @returns {boolean}
     */
    pingSent() {
      if (stopped || judged || outstanding !== null) {
        return false;
      }
      pingsSent += 1;
      const number = pingsSent;
      outstanding = { sentAt: timing.now(), deadlineMs: deadlineMs(), number };
      timer = timing.setTimeout(() => {
        timer = null;
        timing.defer(() => judge(number));
      }, outstanding.deadlineMs);
      return true;
    },

    /** @returns {boolean} A ping is sent and neither answered nor judged. */
    waiting() {
      return outstanding !== null;
    },

    /**
     * The server's `link.probe` arrived. Alive when it arrives before the
     * verdict, however long it took; a reply after the verdict is reported late
     * once; a reply no ping waits for is nothing.
     *
     * @returns {ReplyDetails | null} What the answered ping took; null when no ping waited.
     */
    replyArrived() {
      if (stopped) {
        return null;
      }
      if (outstanding === null) {
        if (judgedAt !== null) {
          const sinceVerdictMs = timing.now() - judgedAt;
          judgedAt = null;
          onLate(sinceVerdictMs, deadlineMs());
        }
        return null;
      }
      clearTimer();
      const { sentAt, deadlineMs: pingDeadlineMs } = outstanding;
      const replyMs = timing.now() - sentAt;
      outstanding = null;
      const first = slowestReplyMs === null;
      const raisedDeadline = replyMs > Math.max(handshakeMs, slowestReplyMs ?? 0);
      slowestReplyMs = Math.max(slowestReplyMs ?? 0, replyMs);
      return { replyMs, deadlineMs: pingDeadlineMs, first, raisedDeadline };
    },

    deadlineMs,

    /** @returns {number | null} The longest ping-to-reply time seen; null before any. */
    slowestReplyMs() {
      return slowestReplyMs;
    },

    /** The connection is gone: no timer, no verdict, no reply counted. */
    stop() {
      stopped = true;
      outstanding = null;
      clearTimer();
    }
  };
}
