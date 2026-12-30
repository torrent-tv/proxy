/**
 * @file The page's side of the viewer's store (torrent-tv/meta#574, OpenSpec change `viewer-intents`): it alone writes
 * `viewer.sync`, and reads the proxy's `viewing.sync`. Both are the shipped `contract/replica.js`, so what crosses is what a
 * page sends. Every message goes through its text, in order, in a later turn of the event loop.
 *
 * What is told between two connections stays in the page's store, as in the page itself.
 */

import { randomUUID } from "node:crypto";

import { read, write } from "../../../contract/envelope.js";
import { createReader, createWriter } from "../../../contract/replica.js";
import { settle } from "../helpers/wait.js";

const PROXY = "/proxies/p1";

/**
 * @param {string} [viewerId]
 * @param {{ intents?: object }} [options] - `intents`: a writer in place of the shipped one, for a page that is hostile.
 */
export function openPage(viewerId = randomUUID(), { intents: given } = {}) {
  const source = `/viewers/${encodeURIComponent(viewerId)}`;
  const lines = [];
  const log = (line) => { lines.push(line); };
  const newIntents = () => createWriter({ type: "viewer.sync", log });
  let intents = given ?? newIntents();
  const arrivals = [];
  const viewing = createReader({ type: "viewing.sync", log,
    onChange: (facts) => { arrivals.push(Object.fromEntries(facts.map((fact) => [fact, viewing.replica.getValue(fact)]))); } });
  /** The open connections, each with the page's end of it. */
  const ends = new Set();

  const page = {
    viewerId,
    source,
    lines,
    /** The id of the store the page writes now. */
    get store() { return intents.id; },
    /** What the page has read of the proxy's store: which store of its own it is about, and the answer to a seek. */
    get read() {
      const replica = viewing.replica;
      return { viewing: replica?.getValue("viewing"), seekAnswer: replica?.getValue("seekAnswer") };
    },
    /** Every fact the page has read of the proxy's store. */
    get told() { return viewing.replica?.getValues() ?? {}; },
    /** The changes of that store in the order they came: the facts that changed together, with their values. */
    arrivals,
    /**
     * Facts of one call of the page: they arrive together or not at all.
     *
     * @param {Record<string, unknown>} facts
     */
    say(facts) {
      intents.together(() => {
        for (const [fact, value] of Object.entries(facts)) {
          if (!intents.set(fact, value)) throw new Error(`the page could not write ${fact}: ${lines.at(-1)}`);
        }
      });
    },
    /** The page has opened another file, or begun again: a store with nothing of the last one in it. */
    begins() {
      for (const end of ends) intents.detach(end);
      intents = newIntents();
      for (const end of ends) intents.attach(end);
    },
    /**
     * @param {(text: string) => void} toProxy - Takes each message of the page.
     * @returns {{ take: (text: string) => void, end: () => void, closedByPage: () => boolean }}
     */
    connect(toProxy) {
      let closed = false;
      const end = {
        send: ({ type, subject, data }) => toProxy(write(type, source, data, { subject }).text),
        close: () => { closed = true; }
      };
      ends.add(end);
      viewing.connected(end);
      intents.attach(end);
      return {
        take(text) {
          const { event } = read(text, { source: PROXY, types: ["viewer.sync", "viewing.sync"] });
          if (event?.type === "viewer.sync") intents.receive(end, event);
          if (event?.type === "viewing.sync") viewing.receive(end, event);
        },
        end() {
          ends.delete(end);
          intents.detach(end);
          viewing.disconnected(end);
        },
        closedByPage: () => closed
      };
    }
  };
  return page;
}

/**
 * Carries texts in order, each in a later turn of the event loop, and knows whether any is on its way.
 */
export function createWire() {
  let inFlight = 0;
  let crossed = 0;
  return {
    /** @param {() => void} arrive */
    carry(arrive) {
      inFlight += 1;
      setImmediate(() => {
        inFlight -= 1;
        crossed += 1;
        arrive();
      });
    },
    /** Resolves once nothing is on its way and two turns have brought nothing new: an answer is made of promises only. */
    async quiet() {
      let before;
      do {
        before = crossed;
        await settle(3);
      } while (crossed !== before || inFlight > 0);
    }
  };
}

/** A data channel of the native library, with the page at its other end. */
export class FakeDataChannel {
  /** @type {(text: string) => void} */
  #hear = () => {};
  #isOpen = true;

  constructor(label) {
    this.label = label;
    /** Everything the proxy sent on it: texts parsed, frames as they are. */
    this.texts = [];
    this.frames = [];
  }

  getLabel() { return this.label; }
  isOpen() { return this.#isOpen; }
  onMessage(callback) { this.message = callback; }
  onClosed(callback) { this.closed = callback; }
  onError() {}
  bufferedAmount() { return 0; }
  /** @param {(text: string) => void} listener - Gets each text the proxy sends. */
  heardBy(listener) { this.#hear = listener; }
  sendMessage(text) {
    this.texts.push(JSON.parse(text));
    this.#hear(text);
    return true;
  }
  sendMessageBinary(frame) { this.frames.push(Buffer.from(frame)); return true; }
  close() {
    if (!this.#isOpen) return;
    this.#isOpen = false;
    this.closed?.();
  }

  /** The answer to a request: its head, its body so far and whether its last frame came. Null before the head. */
  answerTo(id) {
    const head = this.texts.find((event) => event.causationid === id && event.type?.endsWith("http.response"));
    if (!head) return null;
    const frames = this.frames.filter((frame) => frame.toString("ascii", 2, 2 + frame[1]) === id);
    const body = Buffer.concat(frames.map((frame) => frame.subarray(2 + frame[1])));
    return { status: head.data.status, ended: frames.some((frame) => (frame[0] & 1) === 1), body,
      json: () => JSON.parse(body.toString("utf8")) };
  }
}
