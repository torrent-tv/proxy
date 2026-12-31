/**
 * @file The form of a message that stays inside a program, between two of its threads: the same CloudEvents 1.0.2 event
 * as on the wire (`envelope.js`), but the object itself and not its text, because it carries memory that is handed over
 * or shared. Types and data: the channels `torrentThread` and `cacheWorker` of `asyncapi.json`.
 *
 * Runs in Node and in the browser.
 */

import { PREFIX } from "./envelope.js";
import { validateEvent } from "./validators-inside.js";

export { validateAnswer } from "./validators-inside.js";

/**
 * @param {string} type - Without the prefix.
 * @param {string} source - The thread that sends it, such as `/threads/main`.
 * @param {object} data - Goes into the event as it is, not as a copy.
 * @param {{ subject?: string, causationid?: string }} [about] - The store, and the message this one answers or ends.
 * @returns {object}
 */
export function writeObject(type, source, data, { subject, causationid } = {}) {
  const event = { specversion: "1.0", id: crypto.randomUUID(), source, type: PREFIX + type };
  if (subject !== undefined) event.subject = subject;
  if (causationid !== undefined) event.causationid = causationid;
  event.data = data;
  return event;
}

/**
 * Check a message before anything uses it. Never throws, and reads none of the bytes that the message carries.
 *
 * @param {unknown} message
 * @param {{ source: string, types: readonly string[] }} expected - The thread it comes from, and the types this side takes.
 * @returns {{ event: object } | { reason: "json" | "type" | "source" | "schema", type: string, path: string }}
 *   The `type` of an event is without the prefix.
 */
export function readObject(message, { source, types }) {
  if (message === null || typeof message !== "object" || Array.isArray(message)) return { reason: "json", type: "", path: "" };
  const sent = typeof message.type === "string" ? message.type : "";
  const type = sent.slice(PREFIX.length);
  if (!sent.startsWith(PREFIX) || !types.includes(type)) return { reason: "type", type: sent, path: "/type" };
  if (message.source !== source) return { reason: "source", type, path: "/source" };
  const error = validateEvent(type, message);
  if (error) return { reason: "schema", type, path: error.path };
  return { event: { ...message, type } };
}
