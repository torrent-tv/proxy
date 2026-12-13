import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";

import * as proxyShutdown from "../../services/server/proxy-shutdown.js";

// Use the worker's exit grace as a backstop, not as the wait for any test event.
const SHUTDOWN_TIMEOUT_MS = 5_000;

function fakeStartupProcesses({ aborts = [], closed = Promise.resolve() } = {}) {
  const controller = new AbortController();
  return {
    signal: controller.signal,
    abort() {
      aborts.push("cancel");
      controller.abort();
    },
    waitForChildren: () => closed
  };
}

function startupCleanup(startupProcesses = fakeStartupProcesses()) {
  const { createServerStartupCleanup } = proxyShutdown;
  assert.equal(typeof createServerStartupCleanup, "function", "shutdown must distinguish measurement from managed startup");
  return createServerStartupCleanup({ startupProcesses });
}

function settlesThisTurn(promise) {
  return Promise.race([promise.then(() => true), setImmediate().then(() => false)]);
}

test("operator shutdown cancels host measurement and exits after child closure and output cleanup", {
  timeout: SHUTDOWN_TIMEOUT_MS
}, async () => {
  const childClosed = Promise.withResolvers();
  const releaseOutput = Promise.withResolvers();
  const events = [];
  const startupProcesses = fakeStartupProcesses({ aborts: events, closed: childClosed.promise });
  const cleanup = startupCleanup(startupProcesses);
  const controller = proxyShutdown.createProxyShutdown({
    disconnectTunnel: () => undefined,
    closeResources: () => cleanup.close(),
    exit: (code) => events.push(["exit", code])
  });
  const startup = childClosed.promise.then(async () => {
    events.push("child closed");
    try {
      startupProcesses.signal.throwIfAborted();
      cleanup.onManagedStartup();
      events.push("app allocated");
      return { app: { close: async () => undefined } };
    } finally {
      await releaseOutput.promise;
      events.push("output removed");
    }
  });
  void startup.catch(() => undefined);
  cleanup.track(startup);

  const stopped = controller.shutdown("SIGTERM");
  try {
    assert.equal(await settlesThisTurn(stopped), false, "shutdown exited before the measurement child closed");
    assert.deepEqual(events, ["cancel"]);
    childClosed.resolve();
    assert.equal(await settlesThisTurn(stopped), false, "shutdown exited before output cleanup completed");
    assert.deepEqual(events, ["cancel", "child closed"]);
  } finally {
    childClosed.resolve();
    releaseOutput.resolve();
  }
  await stopped;
  assert.deepEqual(events, ["cancel", "child closed", "output removed", ["exit", 0]]);
});

test("shutdown does not hide an unrelated startup failure", {
  timeout: SHUTDOWN_TIMEOUT_MS
}, async () => {
  const startup = Promise.withResolvers();
  const cleanup = startupCleanup();
  const failure = new Error("Startup failed independently of cancellation.");
  cleanup.track(startup.promise);

  const stopped = assert.rejects(cleanup.close(), (error) => error === failure);
  void startup.promise.catch(() => undefined);
  startup.reject(failure);
  await stopped;
});

test("managed startup cleanup waits for both the application and its close", {
  timeout: SHUTDOWN_TIMEOUT_MS
}, async () => {
  const startup = Promise.withResolvers();
  const closing = Promise.withResolvers();
  const releaseClose = Promise.withResolvers();
  const cleanup = startupCleanup();
  cleanup.track(startup.promise);
  cleanup.onManagedStartup();

  const stopped = cleanup.close();
  assert.equal(await settlesThisTurn(stopped), false, "cleanup finished before startup returned an app");

  startup.resolve({
    app: {
      async close() {
        closing.resolve();
        await releaseClose.promise;
      }
    }
  });
  assert.equal(await settlesThisTurn(closing.promise), true, "cleanup did not close the returned app");
  assert.equal(await settlesThisTurn(stopped), false, "cleanup completed while app.close was still running");
  releaseClose.resolve();
  await stopped;
});

test("managed startup cleanup completes when startup returns without an app", {
  timeout: SHUTDOWN_TIMEOUT_MS
}, async () => {
  const startup = Promise.withResolvers();
  const cleanup = startupCleanup();
  cleanup.track(startup.promise);
  cleanup.onManagedStartup();

  const stopped = cleanup.close();
  startup.resolve(null);
  await stopped;
});
