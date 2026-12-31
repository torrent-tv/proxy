/**
 * @file The torrent thread's one way to receive and to send: every message is
 * an event of the contract (`contract/inside.js`), checked before anything acts
 * on it, and a question is answered under its own id whatever becomes of it.
 *
 * Apart from `worker.js` because that file starts the torrent client, and no
 * check may load it.
 */

import { createDropLog, PREFIX } from "../../../contract/envelope.js";
import { readObject, writeObject } from "../../../contract/inside.js";
import { escapeLogLine } from "../../../utils/log-line.js";
import { isStated } from "../../../utils/own-words.js";
import { ownsItsMemory } from "./held-bytes.js";
import { Command, Event, FACTS, MAIN_THREAD, TORRENT_THREAD } from "./protocol.js";

/** What the main thread says: its commands, that it has done with a fragment, and what its replica of the facts asks. */
const RECEIVED = Object.freeze([...Object.values(Command), Event.FRAGMENT_DONE, FACTS]);
/** Nobody waits for an answer to these, so a wrong one is answered to nobody. */
const UNANSWERED = new Set([Event.FRAGMENT_DONE, FACTS].map((type) => PREFIX + type));
/** What tells the main thread to go by the facts, so none that changed before may come after it. */
const AFTER_FACTS = new Set([Event.RESULT, Event.ERROR, Event.FILE_COMPLETE, Event.HOLDINGS_CHANGED]);
/** An id that an answer can name: the form of the envelope's. */
const EVENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The memory that goes with an answer. A held read's bytes are handed over
 * rather than copied, and only when the buffer is the whole of its own memory
 * (`ownsItsMemory`): anything else would take memory the store or another read
 * still uses with it.
 */
function memoryOf(command, result) {
  if (command === Command.READ_HELD) return ownsItsMemory(result?.bytes) ? [result.bytes.buffer] : [];
  if (command === Command.READ_HELD_RANGES) return result?.buffers?.every(ownsItsMemory) ? result.buffers.map((bytes) => bytes.buffer) : [];
  return [];
}

/** An error as data: `Error`s do not survive the boundary, nor does the mark of the proxy's own words by itself. */
function errorData(error) {
  return {
    error: String(error?.message ?? error),
    ...(typeof error?.code === "string" ? { code: error.code } : {}),
    ...(isStated(error) ? { isStated: true } : {})
  };
}

/**
 * @param {object} side
 * @param {{ postMessage: (message: object, transfer?: Transferable[]) => void }} side.port
 * @param {(event: object, opening: object | null) => unknown} side.run - Runs a question, begun in the order they came.
 *   What it returns is the answer; what it throws or rejects with, the error.
 * @param {{ ipc: (data: object) => object | null, reply: (witness: object) => string | null }} [side.links] - The trace of
 *   an opening, for the question that adds a source.
 * @param {{ receive: (event: object) => void, flush: () => Promise<unknown> | null | void }} side.facts - What this
 *   thread holds (`torrent-facts.js`): it gets the messages of its store, and writes what has changed when `flush` is
 *   called, which returns what to wait for when that is not sent yet.
 * @param {(readId: string) => void} side.fragmentDone - The main thread reads the fragment of this read no more.
 * @param {(line: string) => void} side.warn
 */
export function createResponder({ port, run, links, facts, fragmentDone, warn }) {
  const drops = createDropLog({ from: "main-thread", warn });
  /**
   * The messages that wait for facts written before them, in order; empty almost always.
   *
   * @type {{ message: object, transfer?: Transferable[], after: Promise<unknown> | null | void }[]}
   */
  const waiting = [];

  function post(message, transfer) {
    try {
      port.postMessage(message, transfer);
    } catch (error) {
      if (message.type !== PREFIX + Event.RESULT) throw error;
      // What was returned cannot cross to the other thread, and whoever asked is told that.
      const { causationid, data: { openingLink } } = message;
      port.postMessage(writeObject(Event.ERROR, TORRENT_THREAD, { ...errorData(error), ...(openingLink ? { openingLink } : {}) }, { causationid }));
    }
  }

  async function postWaiting() {
    while (waiting.length > 0) {
      await waiting[0].after;
      const { message, transfer } = waiting.shift();
      try {
        post(message, transfer);
      } catch (error) {
        warn(`a message to the main thread was not sent: ${escapeLogLine(error?.message ?? error)}`);
      }
    }
  }

  /**
   * Send a message. One that tells the main thread to go by the facts waits for those that are not sent yet, and the
   * messages after it wait behind it. A fact waits for nothing, and neither does a fragment, which says nothing of them.
   *
   * @param {string} type - One of `Event`, or `FACTS`.
   * @param {object} [data]
   * @param {{ causationid?: string, subject?: string, transfer?: Transferable[] }} [about] - The question or the read it
   *   belongs to, the store it is of, and the memory that goes with it.
   */
  function say(type, data = {}, { causationid, subject, transfer } = {}) {
    const after = AFTER_FACTS.has(type) ? facts.flush() : null;
    const message = writeObject(type, TORRENT_THREAD, data, { causationid, subject });
    const isFree = type === FACTS || type === Event.FRAGMENT;
    if (isFree || (!after && waiting.length === 0)) {
      post(message, transfer);
      return;
    }
    waiting.push({ message, transfer, after });
    if (waiting.length === 1) void postWaiting();
  }

  function refuse(message, refusal) {
    drops.dropped(refusal);
    // Without an id nobody can be told.
    if (UNANSWERED.has(message?.type) || typeof message?.id !== "string" || !EVENT_ID.test(message.id)) return;
    say(Event.ERROR, { error: `The torrent worker refused the message: ${refusal.reason} ${refusal.path}` }, { causationid: message.id });
  }

  return {
    say,

    /** @param {unknown} message - As the port gave it. */
    async receive(message) {
      const read = readObject(message, { source: MAIN_THREAD, types: RECEIVED });
      if (!read.event) {
        refuse(message, read);
        return;
      }
      const { event } = read;
      if (event.type === Event.FRAGMENT_DONE) {
        fragmentDone(event.causationid);
        return;
      }
      if (event.type === FACTS) {
        facts.receive(event);
        return;
      }
      const about = { causationid: event.id };
      const opening = event.type === Command.ADD_SOURCE ? links?.ipc(event.data) ?? null : null;
      let result;
      let failure = null;
      try {
        result = await run(event, opening);
      } catch (error) {
        failure = errorData(error);
      }
      const openingLink = opening ? links.reply(opening) : null;
      const link = openingLink ? { openingLink } : {};
      if (failure) say(Event.ERROR, { ...failure, ...link }, about);
      else say(Event.RESULT, { result, ...link }, { ...about, transfer: memoryOf(event.type, result) });
    }
  };
}
