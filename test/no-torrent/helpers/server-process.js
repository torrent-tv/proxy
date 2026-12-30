/**
 * @file A server process as the proxy sees it through the two shared stores, and
 * the proxy's side of them (torrent-tv/meta#574, AC 5.1 to 5.4).
 *
 * A server process is the one writer of `server.sync` and a reader of
 * `proxy.sync`, both by `contract/replica.js`, under one `source`. `wire`
 * connects it to the proxy's stores in memory: every message is an event, read
 * as the other side reads it, in order, in a later turn of the event loop.
 * `serve` does the same over a WebSocket the server accepted. No torrent.
 */

import { randomUUID } from "node:crypto";

import { read } from "../../../contract/envelope.js";
import { createReader, createWriter } from "../../../contract/replica.js";
import { eventOf } from "./contract-events.js";
import { settle } from "./wait.js";

const PROXY_SOURCE = "/proxies/p-541";
const STORE_TYPES = ["server.sync", "proxy.sync"];
const STORES = "../../../services/transport/ServerStores.js";

const load = () => import(STORES);

/**
 * The proxy's stores of its servers, with what they logged and the connections they were told to leave.
 *
 * @param {object} [ports] - Further options of `createServerStores`.
 */
export async function proxyStores(ports = {}) {
  const { createServerStores } = await load();
  /** @type {string[]} */
  const lines = [];
  /** @type {object[][]} */
  const leaving = [];
  const stores = createServerStores({
    createReader,
    createWriter,
    log: (line) => { lines.push(line); },
    now: Date.now,
    onLeaving: (connections) => { leaving.push([...connections]); },
    ...ports
  });
  return { stores, lines, leaving };
}

/**
 * @param {import("node:test").TestContext} t
 * @param {{ writer?: { attach: Function, receive: Function, detach: Function, store: object }, source?: string }} [options]
 *   `writer`: a writer of `server.sync` that checks nothing, for a faulty or hostile server.
 *   `source`: the process's sender, where the check says other things in its name.
 */
export function serverProcess(t, { writer, source = `/servers/${randomUUID()}` } = {}) {
  /** @type {string[]} */
  const lines = [];
  const log = (line) => { lines.push(line); };
  /** @type {object[]} */
  const refused = [];
  const reader = createReader({ type: "proxy.sync", log, onRefused: (refusal) => { refused.push(refusal); } });
  const own = writer ?? createWriter({ type: "server.sync", log });
  // What a server says from the start: it is not leaving.
  if (!writer) own.set("leaving", false);
  /** The lines of this process, ended with the check: a question left open holds a timer for days. */
  const wires = new Set();
  t.after(() => {
    for (const line of wires) line.end();
    reader.close();
  });
  return {
    wires,
    source,
    writer: own,
    reader,
    lines,
    refused,
    /** A fact of the proxy's store, as this process has it. */
    fact: (name) => reader.replica?.getValue(name),
    leaving: (value) => own.set("leaving", value)
  };
}

/** A message of one of the two stores, read as the side that gets it reads it; null when it is refused. */
function eventFrom(source, message, rejected) {
  const text = JSON.stringify(eventOf(message.type, source, message.data, { subject: message.subject }));
  const { event, reason } = read(text, { source, types: STORE_TYPES });
  if (!event) rejected.push({ type: message.type, reason });
  return event ?? null;
}

/**
 * One connection between a server process and the proxy's stores.
 *
 * @param {ReturnType<typeof serverProcess>} server
 * @param {{ receive: Function, disconnected: Function }} stores
 */
export function wire(server, stores) {
  const line = {
    /** The events that arrived. */
    toServer: [],
    toProxy: [],
    /** What a side would not read. */
    rejected: [],
    closedByProxy: 0,
    closedByServer: 0,
    open: true,
    inFlight: 0
  };
  const carry = (source, message, record, take) => {
    const event = eventFrom(source, message, line.rejected);
    if (!event) return;
    line.inFlight += 1;
    setImmediate(() => {
      line.inFlight -= 1;
      if (!line.open) return;
      record.push(event);
      take(event);
    });
  };
  line.end = () => {
    if (!line.open) return;
    line.open = false;
    stores.disconnected(line.proxyEnd);
    server.writer.detach(line.serverEnd);
    server.reader.disconnected(line.serverEnd);
  };
  line.proxyEnd = {
    send: (message) => carry(PROXY_SOURCE, message, line.toServer, (event) => {
      if (event.type === "proxy.sync") server.reader.receive(line.serverEnd, event);
      else server.writer.receive(line.serverEnd, event);
    }),
    close: () => { line.closedByProxy += 1; queueMicrotask(line.end); }
  };
  line.serverEnd = {
    send: (message) => carry(server.source, message, line.toProxy, (event) => stores.receive(line.proxyEnd, event)),
    close: () => { line.closedByServer += 1; queueMicrotask(line.end); }
  };
  server.wires.add(line);
  server.reader.connected(line.serverEnd);
  server.writer.attach(line.serverEnd);
  return line;
}

/** Resolves once nothing is in flight on any of `lines` and two turns of the event loop have brought nothing new. */
export async function quiet(...lines) {
  const crossed = () => lines.reduce((sum, line) => sum + line.toServer.length + line.toProxy.length, 0);
  let before;
  do {
    before = crossed();
    await settle(3);
  } while (crossed() !== before || lines.some((line) => line.inFlight > 0));
}

/**
 * The stores of a server process over a socket it accepted.
 *
 * @param {ReturnType<typeof serverProcess>} server
 * @param {import("ws").WebSocket} socket
 * @returns {{ receive: (message: object) => boolean, rejected: object[] }} `receive` takes a parsed message of the
 *   proxy and says whether it was one of a store.
 */
export function serve(server, socket) {
  const rejected = [];
  const end = {
    send: ({ type, subject, data }) => {
      if (socket.readyState === 1) socket.send(JSON.stringify(eventOf(type, server.source, data, { subject })));
    },
    close: () => socket.close(1008, "bad store")
  };
  server.reader.connected(end);
  server.writer.attach(end);
  socket.on("close", () => {
    server.writer.detach(end);
    server.reader.disconnected(end);
  });
  return {
    rejected,
    receive(message) {
      const type = String(message?.type).replace("courses.webauth.", "");
      if (message?.specversion !== "1.0" || !STORE_TYPES.includes(type)) return false;
      const { event, reason } = read(JSON.stringify(message), { source: "/proxies/", types: STORE_TYPES });
      if (!event) rejected.push({ type, reason });
      else if (type === "proxy.sync") server.reader.receive(end, event);
      else server.writer.receive(end, event);
      return true;
    }
  };
}
