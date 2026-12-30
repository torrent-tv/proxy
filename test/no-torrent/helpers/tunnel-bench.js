/**
 * @file A tunnel client against a real `ws` registry on 127.0.0.1, with a clock
 * the check moves. Shared by the checks of torrent-tv/meta#541: a tunnel that no
 * longer answers is replaced, and a viewer's hint starts a check.
 *
 * Nothing here sleeps. The client gets a fake `timing` (its keepalive, its reply
 * watch and the verdict deferral); the registry spends fake time inside its own
 * handlers (the handshake, a reply), so the client reads exactly the durations
 * the check names. Waiting is for an event the check is about, never for a
 * period: `waitFor` re-asks on every registry event and every client log line.
 * Its real-time limit is only a backstop that turns a wait that never ends into
 * a failure that names it.
 */

import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { WebSocketServer } from "ws";

import { createTunnelClient } from "../../../services/transport/tunnel-client.js";
import { eventOf, typeOf } from "./contract-events.js";
import { recordingLogger } from "./logger.js";
import { proxyStores, serve, serverProcess } from "./server-process.js";

// Taken at load: a check may replace the global `setTimeout` (to move the
// client's reconnect delay), and the backstop must stay on the real one.
// CHOSEN: the one real timer the bench keeps, for the backstop below; it is a limit, not a period.
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;

/** The keepalive period of `tunnel-client.js`; the check moves the fake clock by it. */
export const KEEPALIVE_MS = 30_000;

/**
 * A clock the check moves. `advance` fires the timers that fall due, in order,
 * with `now` at each one's due time; the deferred callbacks (`timing.defer`, the
 * verdict's `setImmediate`) run after each timer unless `hold` keeps them back.
 * `skip` moves `now` without firing anything: an event loop that was blocked.
 */
export function fakeTiming() {
  let nowMs = 0;
  let sequence = 0;
  let held = false;
  /** @type {Map<number, { at: number, every: number | null, callback: () => void }>} */
  const timers = new Map();
  /** @type {Array<() => void>} */
  const queued = [];

  const handleFor = (id) => ({ id, unref() { return this; }, ref() { return this; } });
  const arm = (callback, delay, every) => {
    sequence += 1;
    timers.set(sequence, { at: nowMs + delay, every, callback });
    return handleFor(sequence);
  };
  const disarm = (handle) => { timers.delete(handle?.id); };
  const flushDeferred = () => {
    while (queued.length > 0) {
      queued.shift()();
    }
  };
  const earliest = (limit) => {
    let found = null;
    for (const [id, timer] of timers) {
      if (timer.at <= limit && (found === null || timer.at < found.timer.at)) {
        found = { id, timer };
      }
    }
    return found;
  };

  return {
    now: () => nowMs,
    // CHOSEN: `setTimeout` and `setInterval` are the member names the client's `timing` option reads;
    // they arm entries of the fake clock above, no real timer, and the check moves them by `advance`.
    setTimeout: (callback, delay = 0) => arm(callback, delay, null), // CHOSEN: fake clock member, no real timer
    clearTimeout: disarm,
    setInterval: (callback, delay) => arm(callback, delay, delay), // CHOSEN: fake clock member, no real timer
    clearInterval: disarm,
    defer: (callback) => { queued.push(callback); },
    advance(ms) {
      const target = nowMs + ms;
      for (let next = earliest(target); next; next = earliest(target)) {
        const { id, timer } = next;
        nowMs = Math.max(nowMs, timer.at);
        if (timer.every === null) {
          timers.delete(id);
        } else {
          timer.at += timer.every;
        }
        timer.callback();
        if (!held) {
          flushDeferred();
        }
      }
      nowMs = Math.max(nowMs, target);
      if (!held) {
        flushDeferred();
      }
    },
    skip(ms) { nowMs += ms; },
    /** Keep deferred callbacks back until `flushDeferred` (or `hold(false)`). */
    hold(on = true) { held = on; },
    flushDeferred,
    armed: () => timers.size,
    queued: () => queued.length
  };
}

/**
 * The registry and the client of one check.
 *
 * Registry options:
 * - `handshakeMs`: fake time one upgrade takes, a number or `(attempt) => number`
 *   (attempts count from 0, refused ones included);
 * - `refuse(attempt)`: true turns the upgrade away with 503;
 * - `autoAnswer`: answer each `link.ping` with `link.probe` (a connection with `deaf`
 *   set is never answered); `replyMs` is the fake time a reply takes;
 * - `supersede`: a new registration closes the previous connection, as the real
 *   server does (`everEmpty` then says whether the registry was ever left with none).
 *
 * A keyed registry (`keyed`) is the real server's behaviour for a proxy with a
 * key (server `routes/ws/proxy-tunnel/get.js:96-140`, `services/proxy-tunnel-server.js:196-199, 280`):
 * - the client gets an identity (unless `client.identity` is given);
 * - a connection is registered only after its `identity.proof` was processed,
 *   and every message before it is discarded; an unkeyed registry registers at
 *   the upgrade;
 * - a `link.ping` is answered with `link.probe` only on a registered connection;
 * - `autoChallenge` (default: the value of `keyed`) sends the `identity.challenge`
 *   at the upgrade; with false the check sends it with `challenge`;
 * - `refuseProof(index)`: true closes that connection with code 1008 when its
 *   proof is processed (a proof the server refuses);
 * - `silent(index)`: true makes that connection never answer a ping, though
 *   it registers (a replacement that stays open and says nothing);
 * - `registry.holdProofs`: while true, a connection accepted from then on keeps
 *   everything it receives unprocessed (the proof and the ping behind it are
 *   still on their way to the server) until `release(connection)`.
 *
 * `stores`: the registry is a server process with stores of its own
 * (`helpers/server-process.js`), which it attaches to a connection when it
 * registers it, and the client keeps the proxy's stores of its servers as
 * `bin/cli.js` wires them (`proxyStores` of the bench). `processOf(index)`:
 * the process of a connection, where a check needs it named beforehand;
 * otherwise a connection belongs to the process the registry is then. `writer`:
 * the faulty writer of the first process.
 *
 * @param {import("node:test").TestContext} t
 * @param {{ handshakeMs?: number | ((attempt: number) => number), refuse?: (attempt: number) => boolean,
 *   autoAnswer?: boolean, replyMs?: number, supersede?: boolean, keyed?: boolean, autoChallenge?: boolean,
 *   refuseProof?: (index: number) => boolean, silent?: (index: number) => boolean, client?: object,
 *   stores?: boolean | { processOf?: (index: number, processes: object[]) => object, writer?: object } }} [options]
 */
export async function startBench(t, options = {}) {
  const clock = fakeTiming();
  /** The server process that the registry is now, and those before it. */
  const stores = options.stores ? { ...(options.stores === true ? {} : options.stores) } : null;
  const processes = stores ? [serverProcess(t, { writer: stores.writer })] : [{ source: `/servers/${randomUUID()}` }];
  const { source } = processes[0];
  /** The next server process: connections accepted from now on are its. */
  const successor = () => {
    processes.push(stores ? serverProcess(t) : { source: `/servers/${randomUUID()}` });
    return processes.at(-1);
  };
  const changed = new EventEmitter();
  changed.setMaxListeners(0);
  /** @type {string[]} */
  const lines = [];
  /** @type {Array<{ index: number, socket: import("ws").WebSocket, headers: object, received: any[], pings: number, echoes: number, closed: boolean, closeCode: number | null, deaf: boolean, registered: boolean, held: boolean, queue: any[] }>} */
  const accepted = [];
  /**
   * What happened at the registry, in order: `accept:<i>`, `refuse:<attempt>`,
   * `close:<i>:<code>`, and for a keyed registry `register:<i>` and `refuse-proof:<i>`.
   */
  const events = [];
  const keyed = options.keyed ?? false;
  const registry = { autoAnswer: options.autoAnswer ?? true, replyMs: options.replyMs ?? 0, attempts: 0, everEmpty: false, holdProofs: false };
  let current = null;
  let probes = 0;
  const say = (connection, type, data) => {
    const event = eventOf(type, connection.server.source, data);
    connection.socket.send(JSON.stringify(event));
    return event.id;
  };
  let challenges = 0;

  const server = new WebSocketServer({
    port: 0,
    host: "127.0.0.1",
    verifyClient: (_info, done) => {
      const attempt = registry.attempts;
      registry.attempts += 1;
      const handshake = typeof options.handshakeMs === "function" ? options.handshakeMs(attempt) : (options.handshakeMs ?? 40);
      clock.skip(handshake);
      if (options.refuse?.(attempt)) {
        events.push(`refuse:${attempt}`);
        done(false, 503);
        changed.emit("change");
        return;
      }
      done(true);
    }
  });
  await new Promise((resolve) => { server.on("listening", resolve); });
  /** The connection is the registry's current one: the server lists it. */
  function register(connection) {
    const previous = current;
    current = connection;
    connection.registered = true;
    if (stores) {
      connection.store = serve(connection.server, connection.socket);
    }
    if (keyed) {
      events.push(`register:${connection.index}`);
    }
    if (options.supersede && previous && previous.socket.readyState < 2) {
      previous.socket.close(1000, "replaced");
    }
  }

  /** What the registry does with one message it has read, as the server does. */
  function handleMessage(connection, message) {
    if (keyed && !connection.registered) {
      // A keyed connection is not listed before its proof; the server discards the rest.
      if (typeOf(message) !== "identity.proof") {
        return;
      }
      if (options.refuseProof?.(connection.index)) {
        events.push(`refuse-proof:${connection.index}`);
        connection.socket.close(1008, "identity proof failed");
        return;
      }
      register(connection);
      return;
    }
    if (connection.store?.receive(message)) {
      return;
    }
    if (typeOf(message) === "link.ping" && registry.autoAnswer && !connection.deaf) {
      clock.skip(registry.replyMs);
      probe(connection);
    }
  }

  server.on("connection", (socket, request) => {
    const connection = {
      index: accepted.length, socket, headers: request.headers, received: [],
      pings: 0, echoes: 0, closed: false, closeCode: null, deaf: options.silent?.(accepted.length) ?? false,
      registered: false, held: keyed && registry.holdProofs, queue: [], store: null,
      closeReason: null,
      server: stores?.processOf?.(accepted.length, processes) ?? processes.at(-1)
    };
    accepted.push(connection);
    events.push(`accept:${connection.index}`);
    if (!keyed) {
      register(connection);
    }
    socket.on("message", (data) => {
      const message = JSON.parse(data.toString());
      connection.received.push(message);
      if (typeOf(message) === "link.ping") {
        connection.pings += 1;
      }
      if (typeOf(message) === "link.echo") {
        connection.echoes += 1;
      }
      if (connection.held) {
        connection.queue.push(message);
      } else {
        handleMessage(connection, message);
      }
      changed.emit("change");
      // A replica applies what arrived in the microtasks that follow.
      setImmediate(() => changed.emit("change"));
    });
    socket.on("close", (code, reason) => {
      connection.closed = true;
      connection.closeCode = code;
      connection.closeReason = String(reason);
      events.push(`close:${connection.index}:${code}`);
      if (current === connection) {
        current = null;
        registry.everEmpty = true;
      }
      changed.emit("change");
    });
    if (keyed && (options.autoChallenge ?? true)) {
      say(connection, "identity.challenge", { nonce: "n" });
    }
    changed.emit("change");
  });
  const { port } = server.address();

  const logger = recordingLogger((line) => { lines.push(line); changed.emit("change"); });
  /** The proxy's stores, and the connections the client gave them and said had closed. */
  let kept = null;
  const told = { given: new Set(), closed: [] };
  let client = null;
  if (stores) {
    kept = await proxyStores({ onLeaving: (connections) => client.moveFrom(connections) });
  }
  client = createTunnelClient({
    serverUrl: `http://127.0.0.1:${port}`,
    proxyId: "p-541",
    token: "t",
    logger,
    connectionLifetimeMs: 60_000,
    timing: clock,
    ...(keyed ? { identity: { id: "k1-bench", publicKey: "public-key", sign: () => "signature" } } : {}),
    ...(kept ? {
      onStoreEvent: (connection, event) => {
        told.given.add(connection);
        kept.stores.receive(connection, event);
        changed.emit("change");
      },
      onStoreClosed: (connection) => {
        told.closed.push(connection);
        kept.stores.disconnected(connection);
        changed.emit("change");
      }
    } : {}),
    ...options.client
  });

  t.after(async () => {
    // The registry ends its sockets first, so no close handshake is left waiting on ws's 30 s close timer.
    for (const { socket } of accepted) {
      socket.terminate();
    }
    await client.disconnect();
    await new Promise((resolve) => { server.close(() => resolve()); });
  });

  /** Waits until `check()` is true, re-asked at every registry event and log line. */
  const waitFor = (check, what, limitMs = 3000) => new Promise((resolve, reject) => {
    const settle = (error) => {
      realClearTimeout(backstop);
      changed.off("change", ask);
      if (error) { reject(error); } else { resolve(); }
    };
    const ask = () => { if (check()) { settle(); } };
    // BACKSTOP: a limit that only rejects, so a wait that never ends fails and names itself; nothing waits for it.
    const backstop = realSetTimeout(() => settle(new Error(`gave up after ${limitMs} ms waiting for ${what}`)), limitMs);
    changed.on("change", ask);
    ask();
  });

  /** Sends `link.probe` over a connection: an answer the registry gives by hand. */
  function probe(connection) {
    probes += 1;
    say(connection, "link.probe", { sentAt: probes });
  }

  return {
    clock,
    client,
    lines,
    accepted,
    events,
    registry,
    /** The sender of every event of the first server process, and an event over a connection from its process. */
    source,
    say,
    processes,
    successor,
    /** The proxy's stores, when the bench was asked for stores. */
    stores: kept?.stores ?? null,
    storeLines: kept?.lines ?? [],
    told,
    waitFor,
    probe,
    /** The proxy has opened its n-th connection and its `open` listener has run (keepalive armed). */
    connected: (n) => waitFor(() => lines.filter((line) => line === "Tunnel connected.").length >= n, `the tunnel to connect ${n} time(s)`),
    /** The registry has received `n` pings on a connection. */
    pinged: (connection, n) => waitFor(() => connection.pings >= n, `${n} ping(s) on connection ${connection.index}`),
    /** The proxy has read the registry's reply on a connection: its echo is back. */
    echoed: (connection, n) => waitFor(() => connection.echoes >= n, `${n} echo(es) on connection ${connection.index}`),
    /**
     * Everything the proxy sent over a connection before now has reached the
     * registry: asked a question that only a read answers, and waited for the answer.
     */
    barrier: async (connection) => {
      challenges += 1;
      const requestId = `barrier-${challenges}`;
      connection.socket.send(JSON.stringify({ type: "can-serve-request", requestId, mediaInfo: {} }));
      await waitFor(
        () => connection.received.some((message) => message.type === "can-serve-response" && message.requestId === requestId),
        `the proxy's answer to ${requestId}`
      );
    },
    /** The registry has received the identity proof of a connection (held or not). */
    proved: (connection) => waitFor(() => connection.received.some((message) => typeOf(message) === "identity.proof"), `the identity proof on connection ${connection.index}`),
    /** The registry has listed a connection (its proof was processed and accepted). */
    listed: (connection) => waitFor(() => connection.registered, `connection ${connection.index} to be registered`),
    /** The registry processes what a held connection received, in the order it arrived, and holds nothing more. */
    release: (connection) => {
      connection.held = false;
      while (connection.queue.length > 0) {
        handleMessage(connection, connection.queue.shift());
      }
      changed.emit("change");
    },
    challenge: (connection, nonce = "n") => { say(connection, "identity.challenge", { nonce }); },
    /** The process of this connection is being replaced: connections from now on are its successor's. */
    moving: (connection) => {
      if (!stores) throw new Error("a move needs a bench with stores");
      successor();
      connection.server.leaving(false);
      if (!connection.server.leaving(true)) throw new Error("the server cannot say that it is leaving");
    },
    /** The log lines that match. */
    linesMatching: (pattern) => lines.filter((line) => pattern.test(line)),
    registered: () => (current && current.socket.readyState === 1 ? 1 : 0)
  };
}
