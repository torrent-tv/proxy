import assert from "node:assert/strict";
import { once } from "node:events";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import Fastify from "fastify";
import { WebSocketServer } from "ws";

import { handleHealthGet } from "../../routes/health/get.js";
import { handleHealthzGet } from "../../routes/healthz/get.js";
import { createTunnelClient } from "../../services/transport/tunnel-client.js";
import { fakePool } from "./helpers/fake-torrent-worker.js";
import { recordingLogger } from "./helpers/logger.js";
import { proxyStores, serve, serverProcess } from "./helpers/server-process.js";
import { assertProblem } from "./helpers/problem-answers.js";

const REASON = "torrent-worker-ended";
const VERSION = "test-version";
const HEALTH_ROUTES = [["/health", handleHealthGet], ["/healthz", handleHealthzGet]];
// Use the tunnel client's reconnect delay as the backstop. Network checks wait
// for loopback socket events, never for the interval to elapse.
const SHUTDOWN_TIMEOUT_MS = 5_000;

async function shutdownController(options) {
  const moduleUrl = new URL("../../services/server/proxy-shutdown.js", import.meta.url);
  const controller = await import(moduleUrl.href).catch((error) => {
    if (error.code !== "ERR_MODULE_NOT_FOUND" || error.url !== moduleUrl.href) {
      throw error;
    }
    assert.fail("Worker exit cannot initiate the proxy shutdown path.");
  });
  return controller.createProxyShutdown(options);
}

function healthApp(t, getHealthReason) {
  const app = Fastify();
  t.after(() => app.close());
  for (const [path, handler] of HEALTH_ROUTES) {
    app.get(path, (request, reply) => handler(request, reply, {
      version: VERSION,
      getHealthReason
    }));
  }
  return app;
}

for (const [path] of HEALTH_ROUTES) {
  test(`${path} reports an unavailable proxy while retaining the current version`, {
    timeout: SHUTDOWN_TIMEOUT_MS }, async (t) => {
    let healthReason = null;
    const app = healthApp(t, () => healthReason);

    const healthy = await app.inject({ method: "GET", url: path });
    assert.equal(healthy.statusCode, 200);
    assert.deepEqual(healthy.json(), { ok: true, version: VERSION });

    healthReason = REASON;
    const failed = await app.inject({ method: "GET", url: path });
    assert.equal(failed.statusCode, 503);
    assertProblem(failed.json(), 503, { ok: false, reason: REASON, version: VERSION });
  });
}

test("an unplanned worker exit makes both health endpoints unavailable during shutdown", {
  timeout: SHUTDOWN_TIMEOUT_MS }, async (t) => {
  const disconnection = Promise.withResolvers();
  const controller = await shutdownController({
    disconnectTunnel: () => disconnection.promise,
    closeResources: async () => undefined,
    exit: () => undefined
  });
  let stopped;
  const { worker } = await fakePool((code) => { stopped = controller.onWorkerEnded(code); });
  const app = healthApp(t, controller.getHealthReason);

  worker.emit("exit", 1);
  try {
    for (const [path] of HEALTH_ROUTES) {
      const response = await app.inject({ method: "GET", url: path });
      assert.equal(response.statusCode, 503, path);
      assertProblem(response.json(), 503, { ok: false, reason: REASON, version: VERSION });
    }
  } finally {
    disconnection.resolve();
    await stopped;
  }
});

test("worker failure becomes visible before disconnection and exits once after cleanup", {
  timeout: SHUTDOWN_TIMEOUT_MS
}, async () => {
  const disconnection = Promise.withResolvers();
  const cleanupStarted = Promise.withResolvers();
  const cleanup = Promise.withResolvers();
  const steps = [];
  const controller = await shutdownController({
    disconnectTunnel: async (code, reason) => {
      assert.equal(controller.getHealthReason(), REASON);
      steps.push(["disconnect", code, reason]);
      await disconnection.promise;
      steps.push(["disconnected"]);
    },
    closeResources: () => {
      steps.push(["cleanup"]);
      cleanupStarted.resolve();
      return cleanup.promise;
    },
    exit: (code) => steps.push(["exit", code])
  });

  const first = controller.onWorkerEnded(0);
  const duplicate = controller.onWorkerEnded(1);
  const signal = controller.shutdown("SIGTERM");
  assert.equal(controller.getHealthReason(), REASON);
  assert.equal(steps.some(([step]) => step === "exit"), false);
  disconnection.resolve();
  await cleanupStarted.promise;
  assert.equal(steps.some(([step]) => step === "exit"), false);
  cleanup.resolve();
  await Promise.all([first, duplicate, signal]);

  assert.deepEqual(steps.slice(0, -1), [["disconnect", 1011, REASON], ["disconnected"], ["cleanup"]]);
  assert.equal(steps.at(-1)[0], "exit");
  assert.ok(Number.isInteger(steps.at(-1)[1]) && steps.at(-1)[1] > 0);
});

test("failure to clean up cannot turn a worker failure into a successful exit", {
  timeout: SHUTDOWN_TIMEOUT_MS
}, async () => {
  const exitCodes = [];
  const controller = await shutdownController({
    disconnectTunnel: async () => undefined,
    closeResources: async () => { throw new Error("Cannot close proxy resources."); },
    exit: (code) => exitCodes.push(code)
  });

  await controller.onWorkerEnded(1);

  assert.equal(exitCodes.length, 1);
  assert.ok(Number.isInteger(exitCodes[0]) && exitCodes[0] > 0);
});

test("a requested shutdown preserves healthy state and a graceful exit", {
  timeout: SHUTDOWN_TIMEOUT_MS
}, async () => {
  const exitCodes = [];
  const controller = await shutdownController({
    disconnectTunnel: async () => undefined,
    closeResources: async () => undefined,
    exit: (code) => exitCodes.push(code)
  });

  await controller.shutdown("SIGTERM");

  assert.equal(controller.getHealthReason(), null);
  assert.deepEqual(exitCodes, [0]);
});

for (const timing of ["in the same turn", "while the tunnel is closing"]) {
  test(`an operator signal retains graceful shutdown when the worker exits ${timing}`, {
    timeout: SHUTDOWN_TIMEOUT_MS
  }, async () => {
    const disconnectStarted = Promise.withResolvers();
    const disconnectFinished = Promise.withResolvers();
    const steps = [];
    const controller = await shutdownController({
      disconnectTunnel: async (code = 1000, reason = "shutdown") => {
        steps.push(["disconnect", code, reason]);
        disconnectStarted.resolve();
        await disconnectFinished.promise;
      },
      closeResources: async () => steps.push(["cleanup"]),
      exit: (code) => steps.push(["exit", code])
    });

    const planned = controller.shutdown("SIGTERM");
    if (timing === "while the tunnel is closing") {
      await disconnectStarted.promise;
    }
    const reported = controller.onWorkerEnded(1);
    const healthDuringShutdown = controller.getHealthReason();
    disconnectFinished.resolve();
    await Promise.all([planned, reported]);

    assert.equal(healthDuringShutdown, null);
    assert.equal(controller.getHealthReason(), null);
    assert.deepEqual(steps, [["disconnect", 1000, "shutdown"], ["cleanup"], ["exit", 0]]);
  });
}

test("planned cleanup and process exit do not wait for tunnel close completion", {
  timeout: SHUTDOWN_TIMEOUT_MS
}, async () => {
  const tunnel = Promise.withResolvers();
  const steps = [];
  const controller = await shutdownController({
    disconnectTunnel: async (code = 1000, reason = "shutdown") => {
      steps.push(["disconnect", code, reason]);
      await tunnel.promise;
    },
    closeResources: async () => steps.push(["cleanup"]),
    exit: (code) => steps.push(["exit", code])
  });

  const planned = controller.shutdown("SIGTERM");
  try {
    const finished = await Promise.race([planned.then(() => true), setImmediate().then(() => false)]);
    assert.equal(finished, true, "planned shutdown still waits for the tunnel peer");
    assert.deepEqual(steps, [["disconnect", 1000, "shutdown"], ["cleanup"], ["exit", 0]]);
  } finally {
    tunnel.resolve();
    await planned;
  }
});

for (const [label, begin, reason] of [
  ["operator shutdown", (controller) => controller.shutdown("SIGINT"), null],
  ["worker failure", (controller) => controller.onWorkerEnded(1), REASON]
]) {
  test(`startup sees ${label} as soon as shutdown is requested`, {
    timeout: SHUTDOWN_TIMEOUT_MS
  }, async () => {
    const controller = await shutdownController({
      disconnectTunnel: async () => undefined,
      closeResources: async () => undefined,
      exit: () => undefined
    });

    assert.equal(typeof controller.isShuttingDown, "function", "startup cannot observe requested shutdown");
    assert.equal(controller.isShuttingDown(), false);
    const completion = begin(controller);
    assert.equal(controller.isShuttingDown(), true);
    assert.equal(controller.getHealthReason(), reason);
    await completion;
  });
}

async function localTunnel(t) {
  const blockedHandshake = Promise.withResolvers();
  let holdNextHandshake = false;
  let blockedSocket;
  const registry = new WebSocketServer({
    host: "127.0.0.1",
    port: 0,
    verifyClient(info, accept) {
      if (holdNextHandshake) {
        const socket = info.req.socket;
        blockedSocket = socket;
        const closed = once(socket, "close");
        // HTTP has handed off the stream. Drain it to see the peer's EOF and
        // close the local write side, since HTTP accepts half-open sockets.
        socket.once("end", () => socket.end());
        socket.resume();
        blockedHandshake.resolve({ closed });
      } else {
        accept(true);
      }
    }
  });
  await once(registry, "listening");
  // Each connection reaches a server process of its own, with stores of its own.
  const processOf = new WeakMap();
  registry.on("connection", (socket) => {
    const process = serverProcess(t);
    processOf.set(socket, process);
    const served = serve(process, socket);
    socket.on("message", (data) => { served.receive(JSON.parse(data.toString())); });
  });
  let connectionCount = 0;
  let nextOpen = Promise.withResolvers();
  const { stores } = await proxyStores({ onLeaving: (connections) => client.moveFrom(connections) });
  const client = createTunnelClient({
    serverUrl: `http://127.0.0.1:${registry.address().port}`,
    proxyId: "test-proxy",
    token: "test-only",
    onStoreEvent: (connection, event) => { stores.receive(connection, event); },
    onStoreClosed: (connection) => { stores.disconnected(connection); },
    logger: recordingLogger((line) => {
      if (line !== "Tunnel connected.") return;
      connectionCount += 1;
      nextOpen.resolve();
      nextOpen = Promise.withResolvers();
    })
  });
  t.after(async () => {
    const completion = client.disconnect();
    for (const socket of registry.clients) socket.terminate();
    blockedSocket?.destroy();
    await completion;
    await new Promise((resolve) => registry.close(resolve));
  });

  /** The server process of this socket says that it is leaving. */
  function leave(socket) {
    assert.equal(processOf.get(socket).leaving(true), true, "the server cannot say that it is leaving");
  }

  async function connectPeer(trigger) {
    const opened = nextOpen.promise;
    const accepted = once(registry, "connection");
    trigger();
    const [[socket]] = await Promise.all([accepted, opened]);
    return socket;
  }

  const first = await connectPeer(() => client.connect());
  return {
    first,
    client,
    connectionCount: () => connectionCount,
    replace(socket) {
      return connectPeer(() => leave(socket));
    },
    holdReplacement(socket) {
      holdNextHandshake = true;
      leave(socket);
      return blockedHandshake.promise;
    }
  };
}

test("each open registry socket observes the fatal close while a replacement handshake is canceled", {
  timeout: SHUTDOWN_TIMEOUT_MS
}, async (t) => {
  const tunnel = await localTunnel(t);
  const second = await tunnel.replace(tunnel.first);
  const handshake = await tunnel.holdReplacement(second);
  const firstClose = once(tunnel.first, "close");
  const secondClose = once(second, "close");
  const completion = tunnel.client.disconnect(1011, REASON);
  const [first, replacement] = await Promise.all([firstClose, secondClose, handshake.closed, completion]);

  for (const [code, reason] of [first, replacement]) {
    assert.deepEqual([code, String(reason)], [1011, REASON]);
  }
  assert.equal(tunnel.connectionCount(), 2);
});

test("an ordinary tunnel disconnect still sends the graceful close to the registry", {
  timeout: SHUTDOWN_TIMEOUT_MS
}, async (t) => {
  const { client, first } = await localTunnel(t);
  const moved = once(first, "close");
  client.disconnect();

  const [code, reason] = await moved;
  assert.deepEqual([code, String(reason)], [1000, "shutdown"]);
});
