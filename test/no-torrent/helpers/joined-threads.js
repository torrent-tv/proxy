/**
 * @file The two sides of the proxy's threads over a real port, without a thread
 * and without a torrent: the main thread's pool on one end and the torrent
 * thread's `createResponder` on the other, which runs what the check hands it.
 */

import { MessageChannel } from "node:worker_threads";

import { fakePool } from "./fake-torrent-worker.js";

/** What the torrent thread has before it has anything. */
const NOTHING = { wholeFiles: () => new Map(), wholeFileBytes: () => 0, spilledBytes: () => 0, memoryClaim: () => ({ held: 0, wanted: 0 }) };

/**
 * With `readings` the torrent thread also writes its facts to the store that the main thread reads, as `worker.js` does.
 * `said`: what the torrent thread posted. `refuses`: which of its messages the port does not take. `facts.changed()`: something of the readings may have changed.
 *
 * @param {import("node:test").TestContext} t
 * @param {{ run?: (event: object, opening: object | null) => unknown, links?: object, fragmentDone?: (id: string) => void, options?: object, readings?: object, refuses?: (message: object) => boolean }} [side]
 */
export async function joinedThreads(t, { run = () => true, links, fragmentDone = () => {}, options, readings, refuses = () => false } = {}) {
  const { createResponder } = await import("../../../services/torrent/worker/responder.js");
  const { port1, port2 } = new MessageChannel();
  const warned = [];
  const said = [];
  const warn = (line) => { warned.push(line); };
  let facts = { receive() {}, flush() {} };
  const port = { postMessage: (message, transfer) => {
    if (refuses(message)) throw new Error("The port does not take it.");
    port2.postMessage(message, transfer);
    said.push(message);
  } };
  // The facts are made after the responder that sends them, so it gets whatever they have at the time of the call.
  const factsOfNow = new Proxy({}, { get: (_target, name) => (typeof facts[name] === "function" ? (...given) => facts[name](...given) : facts[name]) });
  const responder = createResponder({ port, run, links, fragmentDone, warn, facts: factsOfNow });
  port2.on("message", responder.receive);
  const { pool, worker, sent } = await fakePool(() => {}, options);
  const post = worker.postMessage;
  worker.postMessage = (message, transfer) => { post(message); port1.postMessage(message, transfer); };
  port1.on("message", (message) => { worker.emit("message", message); });
  t.after(() => { port1.close(); port2.close(); });
  if (readings) {
    const { createTorrentFacts } = await import("../../../services/torrent/worker/torrent-facts.js");
    facts = createTorrentFacts({ readings: { ...NOTHING, ...readings }, log: warn, send: ({ type, subject, data }) => { responder.say(type, data, { subject }); } });
  }
  return { pool, responder, facts, warned, said, sent };
}
