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
import { isStated } from "../../../utils/own-words.js";
import { ownsItsMemory } from "./held-bytes.js";
import { Command, Event, MAIN_THREAD, TORRENT_THREAD } from "./protocol.js";

/** What the main thread says: its commands, and that it has done with a fragment. */
const RECEIVED = Object.freeze([...Object.values(Command), Event.FRAGMENT_DONE]);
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
 * @param {(readId: string) => void} side.fragmentDone - The main thread reads the fragment of this read no more.
 * @param {(line: string) => void} side.warn
 */
export function createResponder({ port, run, links, fragmentDone, warn }) {
  const drops = createDropLog({ from: "main-thread", warn });

  /**
   * @param {string} type - One of `Event`.
   * @param {object} [data]
   * @param {{ causationid?: string, transfer?: Transferable[] }} [about] - The question or the read it belongs to, and
   *   the memory that goes with it.
   */
  function say(type, data = {}, { causationid, transfer } = {}) {
    port.postMessage(writeObject(type, TORRENT_THREAD, data, { causationid }), transfer);
  }

  function refuse(message, refusal) {
    drops.dropped(refusal);
    // Nobody waits for an answer to the end of a fragment, and without an id nobody can be told.
    if (message?.type === PREFIX + Event.FRAGMENT_DONE || typeof message?.id !== "string" || !EVENT_ID.test(message.id)) return;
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
      if (!failure) {
        try {
          say(Event.RESULT, { result, ...link }, { ...about, transfer: memoryOf(event.type, result) });
          return;
        } catch (error) {
          // What was returned cannot cross to the other thread.
          failure = errorData(error);
        }
      }
      say(Event.ERROR, { ...failure, ...link }, about);
    }
  };
}
