/**
 * @file The one form of a message between page, proxy and server: a
 * CloudEvents 1.0.2 event in JSON. Writes it, checks it where it enters, and
 * logs what was refused. Types and data: `asyncapi.json`.
 *
 * Runs in Node and in the browser, and imports nothing but the validators.
 */

import { validateEvent } from "./validators.js";

/** What every `type` of an event begins with. */
export const PREFIX = "courses.webauth.";

/** The longest text message, in bytes: the limit of a data channel message (`MAX_DC_MESSAGE_BYTES`, webrtc-manager.js). */
export const MAX_MESSAGE_BYTES = 262_144;
/** The longest event sent as frames. Chosen; `[sync] first store= bytes=` measures it. */
export const MAX_FRAMED_EVENT_BYTES = 4_194_304;
/** The flags of a binary frame: it is the last of its id. */
export const FRAME_LAST = 1;
/** The flags of a binary frame: its bytes are those of an event, not of a body. */
export const FRAME_EVENT = 2;
/** Lines about dropped messages for one connection. Chosen. */
export const MAX_DROP_LINES = 20;
/**
 * The longest request ids of a `*.sync` message, in bytes, as TinyBase 10.1.0 makes them (`synchronizers/index.js`):
 * a transaction's is `~` and 11 characters (`getTransactionId`), a question's adds `.` and 4 more (`request`).
 */
const MAX_TRANSACTION_ID_BYTES = 12;
const MAX_QUESTION_ID_BYTES = 17;
/** The library's messages that carry a transaction's id: hashes of the content, and a change. */
const TRANSACTION_MESSAGES = new Set([2, 3]);
/** Characters of the other side's text in a log line. Chosen. */
const MAX_LOGGED_CHARACTERS = 64;

const encoder = new TextEncoder();

/**
 * @param {string} text
 * @returns {number} Its length in UTF-8.
 */
export function bytesOf(text) {
  return encoder.encode(text).length;
}

/**
 * The other side's text as a log line may hold it: one word, bounded, `-` for none.
 *
 * @param {string} text
 * @param {number} [most] - The characters of `text` that the line holds at most.
 * @returns {string}
 */
export function logText(text, most = MAX_LOGGED_CHARACTERS) {
  return text.slice(0, most)
    .replace(/[^!-~]/g, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`) || "-";
}

/**
 * @param {"viewers" | "proxies" | "servers"} kind
 * @param {string} id
 * @returns {string} The `source` of whoever has this id.
 */
export function sourceOf(kind, id) {
  return `/${kind}/${encodeURIComponent(id)}`;
}

/**
 * @param {string} type - Without the prefix.
 * @param {string} source - The sender's own, from {@link sourceOf}.
 * @param {unknown} data
 * @param {{ subject?: string, causationid?: string }} [about] - The store, and the message this one answers or cancels.
 * @returns {{ id: string, text: string }}
 */
export function write(type, source, data, { subject, causationid } = {}) {
  const id = crypto.randomUUID();
  return {
    id,
    text: JSON.stringify({ specversion: "1.0", id, source, type: PREFIX + type, subject, causationid, data })
  };
}

/** Whether `source` is `expected`, or any well-formed sender when that is only a kind, such as `/viewers/`. */
function isSender(source, expected) {
  if (typeof source !== "string") return false;
  if (!expected.endsWith("/")) return source === expected;
  const id = source.slice(expected.length);
  try {
    return id !== "" && source.startsWith(expected) && encodeURIComponent(decodeURIComponent(id)) === id;
  } catch {
    return false; // a percent sign that escapes nothing
  }
}

/**
 * Whether the request id of a synchronizer's message is longer than the library makes it. The reader begins its
 * own questions with the id it gets, and keeps them.
 */
function hasLongId([requestId, message]) {
  return requestId !== null &&
    bytesOf(requestId) > (TRANSACTION_MESSAGES.has(message) ? MAX_TRANSACTION_ID_BYTES : MAX_QUESTION_ID_BYTES);
}

/**
 * Check a message before anything uses it. Never throws.
 *
 * @param {unknown} text
 * @param {{ source: string, types: string[], framed?: boolean }} expected - `source`: the sender
 *   this connection belongs to, or its kind while no event has named it. `framed`: the text was joined from frames, so it may be longer than one message.
 * @returns {{ event: object } | { reason: "size" | "json" | "type" | "source" | "schema" | "id", type: string, path: string }}
 *   The `type` of an event is without the prefix.
 */
export function read(text, { source, types, framed = false }) {
  if (typeof text !== "string") return { reason: "json", type: "", path: "" };
  // UTF-8 takes at least one byte for each character, so a long text is refused without encoding it.
  const limit = framed ? MAX_FRAMED_EVENT_BYTES : MAX_MESSAGE_BYTES;
  if (text.length > limit || bytesOf(text) > limit) return { reason: "size", type: "", path: "" };
  let event;
  try {
    event = JSON.parse(text);
  } catch {
    return { reason: "json", type: "", path: "" };
  }
  if (event === null || typeof event !== "object" || Array.isArray(event)) return { reason: "json", type: "", path: "" };
  const sent = typeof event.type === "string" ? event.type : "";
  const type = sent.slice(PREFIX.length);
  if (!sent.startsWith(PREFIX) || !types.includes(type)) return { reason: "type", type: sent, path: "/type" };
  if (!isSender(event.source, source)) return { reason: "source", type, path: "/source" };
  const error = validateEvent(type, event);
  if (error) return { reason: "schema", type, path: error.path };
  if (type.endsWith(".sync") && hasLongId(event.data)) return { reason: "id", type, path: "/data/0" };
  return { event: { ...event, type } };
}

/**
 * The lines about the dropped messages of one connection, bounded.
 *
 * @param {{ from: string, warn: (line: string) => void }} options - `from`: who sent them, for the line.
 * @returns {{ dropped: (refusal: { reason: string, type: string, path: string }) => void, close: () => void }}
 *   `close` is called once, at the end of the connection.
 */
export function createDropLog({ from, warn }) {
  let count = 0;
  return {
    dropped({ reason, type, path }) {
      count += 1;
      if (count <= MAX_DROP_LINES) {
        warn(`[contract] dropped type=${logText(type)} reason=${reason} path=${logText(path)} from=${from}`);
      }
    },
    close() {
      if (count > MAX_DROP_LINES) warn(`[contract] dropped more=${count - MAX_DROP_LINES} from=${from}`);
    }
  };
}

export {
  ACTUAL_TRACE_HEADER, FORECAST_PREDICTION_EVENTS, MAX_ACTUAL_TRACE_BYTES,
  MAX_FORECAST_PREDICTION_ATOMS, MAX_FORECAST_PREDICTION_PREDECESSORS, OPENING_CUT_KINDS, OPENING_GENERATION_HEADER, OPENING_MAX_INTERVALS_PER_OPERATION,
  OPENING_MAX_INTERVALS_PER_RECORD, OPENING_MAX_OPERATIONS, OPENING_ROW_IDS, createActualTrace,
  isOpeningId, matchesCaptureCheckpointReceipt, readActualContext, readCaptureCheckpointRef, readCaptureCheckpointRequest,
  readCaptureCheckpointReceipt, readOpeningContext, readOpeningGeneration, readTraceClock, reconstructActualTrace, validateActualTrace
} from "./actual-trace.js";
export { reconstructOpeningCut } from "./opening-trace-replay.js";

export { DELIVERY_CUT_KINDS, DELIVERY_ROW_IDS } from "./delivery-trace.js";
export { reconstructDeliveryCut } from "./delivery-trace-replay.js";
export { replayForecastPredictions } from "./forecast-prediction-replay.js";
