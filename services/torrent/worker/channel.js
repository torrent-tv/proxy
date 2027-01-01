/**
 * @file What the two sides of the torrent worker share beside the form of their
 * messages: the main thread's questions waiting for their answers, a body as an
 * ordinary stream, and the cancellation of a read.
 *
 * See `protocol.js` for why the design is what it is — every number in it came
 * from a measurement, not a preference.
 */

import { validateAnswer, writeObject } from "../../../contract/inside.js";
import { stated } from "../../../utils/own-words.js";
import { Event, MAIN_THREAD } from "./protocol.js";

/** What the kind of a question begins with; the schema of the answers has the rest of it. */
const KIND_PREFIX = "thread.";

/**
 * Preserve terminal source state when a failure crosses the thread boundary.
 *
 * @param {{ error?: string, code?: string, isStated?: boolean }} data - Of a `thread.error`.
 */
export function workerReplyError({ error: text, code, isStated }, fallback = "Torrent worker request failed.") {
  const error = new Error(text ?? fallback);
  if (code !== undefined) error.code = code;
  return isStated === true ? stated(error) : error;
}

/**
 * The end of a wait whose answer is not one of the contract.
 *
 * @param {{ reason: string, path: string }} refusal
 */
export function refusalError({ reason, path }) {
  return Object.assign(new Error(`The torrent worker sent a message that was refused: ${reason} ${path}`), { code: "MESSAGE_REFUSED" });
}

/**
 * Ask the other thread and wait for its answers.
 *
 * Callers get promises; the plumbing of matching replies to requests, and of
 * turning a worker-side failure back into a rejection, lives here. `Error`
 * objects do not survive a thread boundary, so failures cross as messages and
 * are rebuilt into `Error`s on arrival — a caller sees an ordinary rejection.
 *
 * An answer names its question by the id of the event that asked. A read is
 * asked with an event of its own and is not in the table here, so the two can
 * never be taken for each other.
 *
 * @param {import("node:worker_threads").MessagePort | import("node:worker_threads").Worker} port
 */
export function createCaller(port) {
  /** The questions without an answer, by the id of their event. */
  const pending = new Map();
  let closedReason = null;

  return {
    get closedReason() {
      return closedReason;
    },

    /**
     * @param {string} command - One of `Command`.
     * @param {object} [data]
     * @param {{ opening?: object | null, causationid?: string }} [about] - The trace of an opening, and the read that
     *   the question is about.
     */
    call(command, data = {}, { opening = null, causationid, signal } = {}) {
      if (closedReason) {
        return Promise.reject(closedReason);
      }
      if (signal?.aborted) return Promise.reject(signal.reason);
      return new Promise((resolve, reject) => {
        const openingLink = opening ? crypto.randomUUID() : null;
        const question = writeObject(command, MAIN_THREAD,
          openingLink ? { ...data, openingLink, openingContext: opening.context } : data, { causationid });
        const abort = () => {
          if (!pending.delete(question.id)) return;
          cleanup();
          reject(signal.reason);
        };
        const cleanup = () => signal?.removeEventListener("abort", abort);
        pending.set(question.id, { command, resolve, reject, openingLink, opening, cleanup });
        signal?.addEventListener("abort", abort, { once: true });
        try {
          port.postMessage(question);
        } catch (error) {
          pending.delete(question.id);
          cleanup();
          reject(error);
          return;
        }
        noteIpc(opening?.sent, openingLink);
      });
    },

    /**
     * End the question that an answer names.
     *
     * @param {object} event - A checked event of the other thread.
     * @returns {{ reason: string, type: string, path: string } | null} Why the answer is not one to its question.
     */
    answered(event) {
      const entry = pending.get(event.causationid);
      if (!entry) return null;
      if (event.type === Event.RESULT) {
        const wrong = validateAnswer(entry.command.slice(KIND_PREFIX.length), event.data.result);
        if (wrong) return { reason: "schema", type: event.type, path: `/data/result${wrong.path}` };
      } else if (event.type !== Event.ERROR) {
        return null;
      }
      pending.delete(event.causationid);
      entry.cleanup();
      // Keep the command result independent of optional evidence. A reply
      // belongs to this diagnostic only with BOTH the caller's id and nonce.
      if (entry.openingLink && entry.openingLink === event.data.openingLink) noteIpc(entry.opening?.received, entry.openingLink);
      if (event.type === Event.RESULT) entry.resolve(event.data.result);
      else entry.reject(workerReplyError(event.data));
      return null;
    },

    /**
     * End the question of this id with an error, if it still waits.
     *
     * @param {unknown} id
     * @param {Error} error
     */
    fail(id, error) {
      const entry = pending.get(id);
      pending.delete(id);
      entry?.cleanup();
      entry?.reject(error);
    },

    /**
     * Fail outstanding and future requests because the worker cannot reply.
     */
    close(reason) {
      closedReason ??= reason;
      for (const [, entry] of pending) {
        entry.cleanup();
        entry.reject(closedReason);
      }
      pending.clear();
    }
  };
}

function noteIpc(observe, link) {
  try { observe?.(link); } catch { /* The owning command still settles normally. */ }
}

/**
 * Receive a body as an ordinary `ReadableStream`, so callers treat it exactly
 * like any other body.
 *
 * Cancelling the stream — a viewer navigating away, a superseded seek — sends
 * the cancel command, so the worker stops reading rather than filling a queue
 * nobody will drain.
 *
 * @param {object} params
 * @param {() => void} params.onCancel - Sends CANCEL_READ for this request.
 * @returns {{ stream: ReadableStream<Uint8Array>, push: (bytes: Uint8Array) => void, close: () => void, fail: (error: Error) => void }}
 */
export function createReceiveStream({ onCancel }) {
  let controller = null;
  let finished = false;

  const stream = new ReadableStream({
    start(streamController) {
      controller = streamController;
    },
    cancel() {
      if (!finished) {
        finished = true;
        onCancel();
      }
    }
  });

  return {
    stream,

    push(bytes) {
      if (finished || !controller) {
        return;
      }
      controller.enqueue(bytes);
    },

    close() {
      if (finished || !controller) {
        return;
      }
      finished = true;
      controller.close();
    },

    fail(error) {
      if (finished || !controller) {
        return;
      }
      finished = true;
      controller.error(error);
    }
  };
}

/**
 * The cancellation of one read, on the worker's side.
 *
 * @returns {{ cancel: () => void, isCancelled: () => boolean, onCancel: (listener: () => void) => () => void }}
 */
export function createCancellation() {
  let cancelled = false;
  /** Told the moment the read is cancelled. @type {Set<() => void>} */
  const listeners = new Set();

  return {
    cancel() {
      cancelled = true;
      for (const listener of [...listeners]) {
        listener();
      }
      listeners.clear();
    },

    isCancelled() {
      return cancelled;
    },

    /**
     * Be told when this read is cancelled — at once if it already has been.
     *
     * @param {() => void} listener
     * @returns {() => void} Stop being told.
     */
    onCancel(listener) {
      if (cancelled) {
        listener();
        return () => {};
      }
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}

export { createSourceAddJobs } from "./source-add-jobs.js";
