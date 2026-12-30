/**
 * @file The events of the message contract as a check writes and reads them
 * (torrent-tv/meta#574, OpenSpec change `message-contract`, design.md "Events").
 *
 * Written from the specification and without `contract/envelope.js`, so that a
 * check of that file, or of a module that uses it, has a second opinion. No
 * socket, no torrent.
 */

import { randomUUID } from "node:crypto";

export const PREFIX = "courses.webauth.";
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const REPORT = {
  visibility: "visible",
  loopLagMs: 3,
  handlerMaxMs: 0.5,
  transportBytesReceived: 1000,
  channels: { proxy: { messages: 4, bytes: 900 }, "proxy-fast": { messages: 1, bytes: null }, "proxy-control": { messages: null, bytes: 0 } },
  pending: 0
};

/**
 * One valid event of each type. `answers`: it has a `causationid`. `optional`:
 * the fields that may be left out, as JSON pointers. `texts`: the objects that
 * take any name, each value a text.
 *
 * @type {Record<string, { from: string[], data: any, answers?: boolean, optional?: string[], texts?: string[] }>}
 */
export const EVENTS = {
  "link.ping": { from: ["viewers", "proxies"], data: {} },
  "link.probe": { from: ["proxies", "servers"], data: { sentAt: 1766588400000.5, seq: 1 }, optional: ["/data/seq"] },
  "link.echo": { from: ["proxies"], data: { sentAt: 1766588400000 }, answers: true, optional: ["/data/sentAt"] },
  "link.report": {
    from: ["viewers"],
    data: { seen: { proxy: 1, "proxy-fast": 2, "proxy-control": 3 }, seenAt: { proxy: 10.5, "proxy-fast": 11, "proxy-control": 12 }, sentAt: 13, report: REPORT },
    optional: ["seen", "seenAt", "report/channels"].flatMap((at) => ["proxy", "proxy-fast", "proxy-control"].map((label) => `/data/${at}/${label}`))
  },
  "link.sample": { from: ["viewers"], data: { mbps: 9.5, medianMbps: 8, startedAt: 10.5, completedAt: 20, clockEpoch: 1766588400000.5 } },
  "link.tunnel-unseen": { from: ["viewers"], data: {} },
  "identity.challenge": { from: ["servers"], data: { nonce: "n" } },
  "identity.proof": { from: ["proxies"], data: { publicKey: "k", signature: "s" }, answers: true },
  "http.request": {
    from: ["viewers"],
    data: { method: "GET", path: "/healthz", query: "", headers: { accept: "*/*" }, bodyBytes: 0 },
    optional: ["/data/headers/accept"],
    texts: ["/data/headers"]
  },
  "http.response": {
    from: ["proxies"],
    data: { status: 200, headers: { "content-type": "text/plain" } },
    answers: true,
    optional: ["/data/headers/content-type"],
    texts: ["/data/headers"]
  },
  "http.cancel": { from: ["viewers", "proxies"], data: { reason: "left" }, answers: true, optional: ["/data/reason"] }
};

/** The stores of this stage: their events carry the library's message, `[text or null, integer, any]`. */
export const SYNC_TYPES = ["viewer.sync", "viewing.sync", "material.sync"];
/** The stores of the tunnel: what the server writes and what the proxy writes. */
export const SERVER_SYNC_TYPES = ["server.sync", "proxy.sync"];
/** The stores of the page's socket: what the page writes and what the server writes to it. */
export const PAGE_SYNC_TYPES = ["connecting.sync", "signalling.sync"];

/** An event as an object; `over` replaces attributes, and one that is `undefined` is left out. */
export function eventOf(type, source, data = {}, over = {}) {
  const event = { specversion: "1.0", id: randomUUID(), source, type: PREFIX + type, data, ...over };
  for (const [name, value] of Object.entries(event)) {
    if (value === undefined) delete event[name];
  }
  return event;
}

/** A valid event of a type, from `source` or from a sender the table allows. */
export function sampleOf(type, source = `/${EVENTS[type].from[0]}/${randomUUID()}`) {
  const { data, answers } = EVENTS[type];
  return eventOf(type, source, structuredClone(data), answers ? { causationid: randomUUID() } : {});
}

/** The type of a message without its prefix, or null for one that is no event of the contract. */
export function typeOf(message) {
  return message?.specversion === "1.0" && typeof message.type === "string" && message.type.startsWith(PREFIX)
    ? message.type.slice(PREFIX.length)
    : null;
}

const wrongFor = (value) => (typeof value === "string" ? 7 : "7");

/**
 * Every way to spoil one field of a type's `data`: each required field left out,
 * each field of another JSON type, and a field added to each object.
 *
 * @param {string} type
 * @returns {Array<{ what: string, path: string, event: object }>} `path` is the pointer of the wrong field.
 */
export function wrongFields(type) {
  const { data, optional = [], texts = [] } = EVENTS[type];
  const found = [];
  const spoiled = (what, path, change) => {
    const event = sampleOf(type);
    change(event);
    found.push({ what: `${what} ${path}`, path, event });
  };
  const at = (event, keys) => keys.reduce((inner, key) => inner[key], event);
  const walk = (value, keys) => {
    const path = `/${keys.join("/")}`;
    const parent = keys.slice(0, -1);
    const key = keys.at(-1);
    if (!optional.includes(path)) {
      spoiled("without", path, (event) => { delete at(event, parent)[key]; });
    }
    spoiled("another JSON type in", path, (event) => { at(event, parent)[key] = wrongFor(value); });
    if (value !== null && typeof value === "object") {
      if (texts.includes(path)) {
        spoiled("no text in", `${path}/added`, (event) => { at(event, keys).added = 7; });
      } else {
        spoiled("an added", `${path}/added`, (event) => { at(event, keys).added = 1; });
      }
      for (const [name, inner] of Object.entries(value)) walk(inner, [...keys, name]);
    }
  };
  walk(data, ["data"]);
  return found;
}

/** A body frame: `[flags][length of the id][id][bytes]`; bit 0 of `flags` is "last". */
export function frameOf(id, bytes, flags) {
  const name = Buffer.from(id, "ascii");
  return Buffer.concat([Buffer.from([flags, name.length]), name, Buffer.from(bytes ?? [])]);
}

/** A text of the other side as a log line holds it: its first 64 characters, escaped, and `-` for none. */
export const inLine = (text) => text.slice(0, 64)
  .replace(/[^!-~]/g, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`) || "-";

/** Lines about dropped messages. */
export const droppedLines = (lines) => lines.filter((line) => line.startsWith("[contract] dropped"));
