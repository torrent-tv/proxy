/**
 * @file The two sides of the proxy's threads over a real port, without a thread
 * and without a torrent: the main thread's pool on one end and the torrent
 * thread's `createResponder` on the other, which runs what the check hands it.
 */

import { MessageChannel } from "node:worker_threads";

import { fakePool } from "./fake-torrent-worker.js";

/**
 * @param {import("node:test").TestContext} t
 * @param {{ run: (event: object, opening: object | null) => unknown, links?: object, fragmentDone?: (id: string) => void, options?: object }} side
 */
export async function joinedThreads(t, { run, links, fragmentDone = () => {}, options }) {
  const { createResponder } = await import("../../../services/torrent/worker/responder.js");
  const { port1, port2 } = new MessageChannel();
  const warned = [];
  const responder = createResponder({ port: port2, run, links, fragmentDone, warn: (line) => { warned.push(line); } });
  port2.on("message", responder.receive);
  const { pool, worker, sent } = await fakePool(() => {}, options);
  const post = worker.postMessage;
  worker.postMessage = (message, transfer) => { post(message); port1.postMessage(message, transfer); };
  port1.on("message", (message) => { worker.emit("message", message); });
  t.after(() => { port1.close(); port2.close(); });
  return { pool, responder, warned, sent };
}
