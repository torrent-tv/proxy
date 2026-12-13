import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";

const WORKER_CLIENT = new URL("../../../services/torrent/worker/client.js", import.meta.url).href;
const FAKE_THREADS = `data:text/javascript,${encodeURIComponent(
  `export { RefusingWorker as Worker } from ${JSON.stringify(import.meta.url)};`
)}`;
let fallbackWorker;

export class RefusingWorker {
  constructor() {
    assert.ok(fallbackWorker, "The worker boundary must be faked.");
    return fallbackWorker;
  }
}

// The old default constructs a real worker. Keep the client's default
// constructor faked even if factory injection regresses or startup is deferred.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "node:worker_threads" && context.parentURL === WORKER_CLIENT) {
      return { url: FAKE_THREADS, format: "module", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  }
});

export async function fakePool(onEnded) {
  const { WorkerTorrentPool } = await import("../../../services/torrent/worker/pool-adapter.js");
  const worker = new EventEmitter();
  const messages = [];
  let factoryUsed = false;
  worker.postMessage = (message) => messages.push(message.command);
  worker.terminate = () => Promise.reject(new Error("An exited worker cannot be terminated again."));

  fallbackWorker = worker;
  try {
    const pool = new WorkerTorrentPool({
      createWorker: () => {
        factoryUsed = true;
        return worker;
      },
      onEnded
    });
    return { worker, messages, pool, usedFactory: () => factoryUsed };
  } finally {
    fallbackWorker = undefined;
  }
}
