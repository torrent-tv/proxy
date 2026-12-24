/**
 * @file Two ends of a shared store and the line between them, for the checks of
 * `contract/replica.js` (torrent-tv/meta#574, AC 2.3).
 *
 * `link` joins a writer and a reader as a data channel does: every message goes
 * through JSON, in order, in a later turn of the event loop. `rawWriter` and `rawReader` are
 * the library itself in either role, with none of the contract's checks: the
 * hostile peers that `createWriter` and `createReader` refuse to be. No socket,
 * no torrent, and no wait on a period: `quiet` ends when nothing is in flight.
 */

import { randomUUID } from "node:crypto";

export const DAY_MS = 86_400_000;
const TOLERANCE_SECONDS = 90 * 86_400;
/** The longest a timer takes, in seconds: a question of a raw peer never times out. */
const NO_TIMEOUT_SECONDS = 2_147_483;

const turn = () => new Promise((resolve) => setImmediate(resolve));

export const contractReplica = () => import("../../../contract/replica.js");

async function rawPeer(type, id, { now = Date.now, start }) {
  const { createMergeableStore } = await import("tinybase/mergeable-store");
  const { createCustomSynchronizer } = await import("tinybase/synchronizers");
  const store = createMergeableStore(randomUUID(), now, TOLERANCE_SECONDS);
  const peers = new Map();
  const errors = [];
  const open = (connection, subject) => {
    const peer = {};
    const synchronizer = createCustomSynchronizer(
      store,
      (_to, requestId, message, body) => connection.send({ type, subject, data: [requestId, message, body] }),
      (take, fail) => { Object.assign(peer, { take, fail }); },
      () => {},
      NO_TIMEOUT_SECONDS,
      undefined,
      undefined,
      (error) => errors.push(String(error))
    );
    // The question still open is ended first: `destroy` waits for it, and it for 24 days.
    peer.end = () => { peer.fail(new Error("the connection ended")); return synchronizer.destroy(); };
    peers.set(connection, peer);
    void synchronizer[start]();
    return peer;
  };
  const end = (connection) => {
    void peers.get(connection)?.end();
    peers.delete(connection);
  };
  return { type, id, store, errors, peers, open, end };
}

/**
 * The library as a writer that checks nothing it writes. With `sync` it also
 * takes what the other side sends, which `createWriter` must never do.
 */
export async function rawWriter({ type, now, sync = false }) {
  const id = randomUUID();
  const peer = await rawPeer(type, id, { now, start: sync ? "startSync" : "startAutoSave" });
  return {
    id,
    type,
    store: peer.store,
    errors: peer.errors,
    attach(connection) { peer.open(connection, id); },
    receive(connection, event) { peer.peers.get(connection)?.take("reader", ...event.data); },
    detach: peer.end
  };
}

/** The library as a reader that checks nothing it takes; with `offers` it also offers its own content. */
export async function rawReader({ type, offers = false }) {
  const peer = await rawPeer(type, null, { start: offers ? "startSync" : "startAutoLoad" });
  return {
    replica: peer.store,
    errors: peer.errors,
    connected() {},
    receive(connection, event) {
      (peer.peers.get(connection) ?? peer.open(connection, event.subject)).take("writer", ...event.data);
    },
    disconnected: peer.end,
    close() { for (const connection of [...peer.peers.keys()]) peer.end(connection); }
  };
}

/**
 * One connection between a writer and a reader.
 *
 * @param {object} writer
 * @param {object} reader
 * @param {{ source?: string, tamper?: (data: any[]) => any[] | null, holdQuestions?: boolean }} [options]
 *   `tamper` changes what the reader gets, or drops it with null. With `holdQuestions`
 *   what the reader asks waits for `release`, from its first question on.
 */
export function link(writer, reader, { source = "/viewers/7d1c1f0e-0f3b-4f5e-9a53-0a4c2f4be001", tamper = (data) => data, holdQuestions = false } = {}) {
  const line = {
    /** The library messages that arrived, `[requestId, message, body]`. */
    toReader: [], toWriter: [],
    /** How often each side closed the connection. */
    closedByReader: 0, closedByWriter: 0,
    open: true,
    inFlight: 0,
    /** While true, what the reader asks waits. */
    holdQuestions
  };
  const waiting = [];
  const eventFrom = (from, message) => ({
    specversion: "1.0", id: randomUUID(), source: from, type: message.type, subject: message.subject, data: message.data
  });
  const carry = (from, message, record, take) => {
    const text = JSON.stringify(eventFrom(from, message));
    line.inFlight += 1;
    setImmediate(() => {
      line.inFlight -= 1;
      if (!line.open) return;
      const event = JSON.parse(text);
      if (from === source) event.data = tamper(event.data);
      if (event.data === null) return;
      record.push({ data: event.data, bytes: Buffer.byteLength(text) });
      take(event);
    });
  };
  const ask = (message) => carry("/proxies/reader", message, line.toWriter, (event) => writer.receive(line.writerEnd, event));
  line.end = () => {
    if (!line.open) return;
    line.open = false;
    reader.disconnected(line.readerEnd);
    writer.detach(line.writerEnd);
  };
  line.writerEnd = {
    send: (message) => carry(source, message, line.toReader, (event) => reader.receive(line.readerEnd, event)),
    close: () => { line.closedByWriter += 1; queueMicrotask(line.end); }
  };
  line.readerEnd = {
    send: (message) => { if (line.holdQuestions) waiting.push(message); else ask(message); },
    close: () => { line.closedByReader += 1; queueMicrotask(line.end); }
  };
  line.release = () => {
    line.holdQuestions = false;
    for (const message of waiting.splice(0)) ask(message);
  };
  /** A message the reader never meant to send, as a hostile one would. */
  line.inject = (data, subject = writer.id) => ask({ type: writer.type, subject, data });
  reader.connected(line.readerEnd);
  writer.attach(line.writerEnd);
  return line;
}

/**
 * Resolves once nothing is in flight on any of `lines` and a turn of the event
 * loop has brought nothing new: an answer is made of promises only, which all
 * settle within the turn its question arrived in.
 */
export async function quiet(...lines) {
  const crossed = () => lines.reduce((sum, line) => sum + line.toReader.length + line.toWriter.length, 0);
  let before;
  do {
    before = crossed();
    await turn();
    await turn();
  } while (crossed() !== before || lines.some((line) => line.inFlight > 0));
}
