/**
 * @file Outbound WebSocket tunnel from the proxy to the registry server.
 *
 * The proxy opens one persistent connection on startup.  Through it the
 * server can:
 *   - forward WebRTC signalling messages (offers, ICE candidates) between
 *     the browser and the proxy's WebRTC manager.
 *
 * The tunnel reconnects automatically with a fixed back-off after any
 * unexpected close.
 *
 * A server being replaced by a release asks its proxies to move
 * (`server-moving`). The proxy then opens a second connection, which reaches the
 * new server, and keeps the old one until the old server closes it. While both
 * are open each reply goes over the connection its request arrived on: a
 * browser that signalled through the old server is answered there, because the
 * new one does not know that browser.
 *
 * A connection that stops answering is replaced. The server answers each
 * keepalive `link.ping` with a `link.probe` at once, and `ws` detects no dead peer of
 * its own, so a ping with no probe for longer than the connection's deadline
 * (`tunnel-liveness.js`: the keepalive interval while no reply is measured, then
 * what the connection measured) is the
 * verdict that the connection is dead. The replacement opens first. A proxy
 * without a key terminates the dead connection once the replacement is open. A
 * proxy with a key sends a ping on the replacement as soon as its proof is sent,
 * and terminates the dead connection on the first `link.probe` read on the live
 * connection that is not dead: the server answers a ping only on a registered
 * connection, so that first probe is the acknowledgement of the registration,
 * and the dead connection is not terminated before the replacement is known to
 * carry the tunnel. A probe on an older connection that is not the live one
 * terminates nothing. A replacement that closes first leaves the dead connection
 * open; one that stays silent is judged dead by its own watch. The planned
 * renewal needs none of this, because the server closes the old connection
 * itself when the new one registers. A viewer's hint (`verify`) only starts a
 * ping early; only a missing reply replaces a connection.
 */

import { WebSocket } from "ws";
import { bytesOf, createDropLog, isOpeningId, MAX_MESSAGE_BYTES, read, sourceOf, write } from "../../contract/envelope.js";
import { proofText } from "../identity/proxy-key.js";
import { createReplyWatch } from "./tunnel-liveness.js";


/**
 * Configuration for the tunnel client.
 *
 * @typedef {Object} TunnelClientOptions
 * @property {string}  serverUrl
 *   Base URL of the registry server (http or https — converted to ws/wss automatically).
 * @property {string}  proxyId
 *   Stable ID used to identify this proxy on the server.
 * @property {string}  token
 *   Auth token sent as the `x-proxy-id` / `x-proxy-token` headers during the WS handshake.
 * @property {string}  [baseUrl]
 *   Advertised direct URL, sent with every connection for the same reason.
 * @property {(sessionId: string, signal: WebRtcSignal, openingRoute?: () => boolean) => void} [onSignal]
 *   Called when the server forwards a WebRTC signal (SDP offer or ICE candidate)
 *   from a browser to this proxy. The optional openingRoute only verifies an observation still owns its tunnel.
 * @property {() => void} [onConnect]
 *   Called each time the WebSocket connection becomes open (including reconnects),
 *   and again after each identity proof (see `identity`). Use it to send what a
 *   new connection has not heard (the proxy's state and endpoint); it must be
 *   safe to run twice per connection.
 * @property {(mediaInfo: object) => { copy: number[], transcode: number[] } | null} [onCanServeRequest]
 *   Called when the server asks whether this host could sustain a file it has
 *   been DESCRIBED — height, rate, bitrate, codec — rather than one it holds.
 *   Answered from this host's startup benchmarks alone: no torrent is added, no
 *   bytes are fetched and ffmpeg is not run, so it costs milliseconds and can
 *   be asked of every proxy in the pool at once.
 * @property {{ id?: string, publicKey: string, sign: (text: string) => string }} [identity]
 *   The proxy's key. When the server sends an `identity.challenge`, the proxy
 *   answers with a proof signed with it, on the connection that was challenged,
 *   and runs `onConnect` again (a new server drops what arrived before the proof).
 *   Nothing is sent without a challenge: an older server sends none.
 * @property {import("../../utils/logger.js").ProxyLogger} [logger]
 *   Optional level-aware log sink.
 * @property {{ now: () => number, setTimeout: Function, clearTimeout: Function, setInterval: Function, clearInterval: Function, defer: (callback: () => void) => unknown }} [timing]
 *   The clock of the keepalive and the reply watch: `now` is monotonic, `defer`
 *   runs a callback after the reads queued so far. Defaults to the globals
 *   (`performance.now`, `setImmediate`); a check hands in a clock it moves. The
 *   renewal and reconnect timers are not on it.
 */

/**
 * A single WebRTC signal message forwarded through the tunnel.
 *
 * @typedef {Object} WebRtcSignal
 * @property {string}  type       - Signal kind: "offer" | "answer" | "candidate".
 * @property {string}  [sdp]      - SDP string (for "offer" and "answer").
 * @property {string}  [candidate] - ICE candidate string (for "candidate").
 * @property {string}  [mid]      - SDP media ID associated with the candidate.
 */

/**
 * The object returned by {@link createTunnelClient}.
 *
 * @typedef {Object} TunnelClient
 * @property {() => void}   connect      - Open the tunnel; reconnects on drop.
 * @property {(code?: number, reason?: string) => Promise<void>} disconnect
 * @property {(sessionId: string, signal: WebRtcSignal) => void} sendSignal
 *   Send a WebRTC signal (answer / candidate) back to the browser.
 * @property {(endpoint: { externalIp: string | null, externalPort: number, protocol: string }) => void} sendEndpoint
 *   Report this proxy's UPnP-mapped external endpoint to the server so it can
 *   dial back and verify reachability.
 * @property {(tag: string) => void} verify
 *   A viewer says the server does not list this proxy (`tag` is the session's,
 *   for the log). Starts a ping now; never replaces a connection by itself.
 */

/** The types a server may send, and the kinds it still sends in their own form. */
const INBOUND_TYPES = ["link.probe", "identity.challenge"];
const INBOUND_LEGACY = ["signal", "can-serve-request", "server-moving"];

const RECONNECT_DELAY_MS = 5_000;
/** Send a keepalive ping every 30 s to prevent Cloudflare's idle WebSocket timeout (~100 s). */
const KEEPALIVE_INTERVAL_MS = 30_000;
/**
 * Replace the connection before anything upstream ends it for us.
 *
 * Something between this process and the server closes the socket after
 * exactly **100 min 15 s**, whatever is flowing over it. It is not an idle
 * timeout — the keepalive above has been running for months — it is a lifetime
 * cap. Measured across one day of logs (2026-08-20): 01:54:12 → 03:34:27 →
 * ... the same 100:15 apart wherever a restart did not reset the clock, and
 * with `code=1006`, an abrupt close with no closing handshake, which is what an
 * intermediary killing a connection looks like.
 *
 * Reconnecting after the fact costs 5 s during which this proxy does not exist
 * as far as the registry is concerned, and a viewer arriving in that window is
 * told there is no proxy. So the connection is replaced BEFORE the cap, and the
 * replacement is seamless: the new socket registers itself with the server,
 * which atomically supersedes the old one, and only then does the old one
 * close. There is no moment with nothing registered.
 *
 * Ninety minutes leaves ten minutes of margin against a cap that has been
 * exact, and makes the replacement a quiet event rather than a race.
 */
const CONNECTION_LIFETIME_MS = 90 * 60_000;

/** The globals, as the clock of the keepalive and the reply watch. */
const REAL_TIMING = {
  now: () => performance.now(),
  setTimeout: (callback, delay) => setTimeout(callback, delay),
  clearTimeout: (handle) => clearTimeout(handle),
  setInterval: (callback, delay) => setInterval(callback, delay),
  clearInterval: (handle) => clearInterval(handle),
  defer: (callback) => setImmediate(callback)
};

/**
 * A time for the log: whole milliseconds, or one decimal when it is fractional.
 *
 * @param {number} value
 * @returns {string}
 */
function ms(value) {
  return `${Math.round(value * 10) / 10}ms`;
}

/**
 * Create and manage the outbound WebSocket tunnel to the registry server.
 *
 * @param {TunnelClientOptions} options
 * @returns {TunnelClient}
 */
export function createTunnelClient({
  serverUrl,
  proxyId,
  token,
  baseUrl = "",
  onSignal,
  onConnect,
  onCanServeRequest,
  identity,
  logger,
  connectionLifetimeMs = CONNECTION_LIFETIME_MS,
  timing = REAL_TIMING
}) {
  const wsUrl = serverUrl.replace(/^http/, "ws").replace(/\/+$/, "") + "/ws/proxy-tunnel";

  // The `Host` header the ws client sends: host and port, lower case, the port
  // omitted when it is the scheme's default. The proof is signed over it.
  const host = new URL(wsUrl).host;
  const source = sourceOf("proxies", proxyId);

  /** @type {WebSocket | null} */
  let socket = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let reconnectTimer = null;
  /**
   * The renewal that will replace the live connection before the upstream cap
   * ends it. Owned by the connection it belongs to, and cancelled with it.
   *
   * @type {ReturnType<typeof setTimeout> | null}
   */
  let renewalTimer = null;
  let stopped = false;
  let disconnection;
  /**
   * All connections until their close event, including pending handshakes.
   *
   * @type {Set<WebSocket>}
   */
  const connections = new Set();
  const cancelledHandshakes = new WeakSet();
  /**
   * The connection each browser session signalled through. The proxy's answer
   * and its ICE candidates go back the same way, because only the server
   * instance that holds that browser's signalling socket can deliver them.
   *
   * @type {Map<string, WebSocket>}
   */
  const signalRoutes = new Map();
  // Only a valid observed offer needs an identity for this route lifetime.
  let openingRoutes;
  /**
   * What each open connection's liveness is: its reply watch, whether it is
   * established (open and, for a proxy with a key, its proof sent: the server
   * registers the connection on the proof and answers no ping before that),
   * whether it was judged dead, and whether its outstanding ping was started by
   * a viewer's hint.
   *
   * @type {Map<WebSocket, { handshakeMs: number, watch: ReturnType<typeof createReplyWatch>, established: boolean, dead: boolean, hintPing: boolean }>}
   */
  const liveness = new Map();
  /**
   * Live connections judged dead whose replacement has not answered yet. They
   * stay open, so the tunnel is not left without one. A proxy without a key
   * terminates them when a replacement is open; a proxy with a key, on the
   * first `link.probe` read on the live connection when it is not dead: the
   * server answers only on a registered connection, so that probe is the
   * replacement's registration acknowledged. A probe on an older connection
   * that is not the live one terminates nothing.
   *
   * @type {Set<WebSocket>}
   */
  const awaitingReplacement = new Set();
  /** When the last ping that a viewer's hint started was sent: one value for the whole proxy. @type {number | null} */
  let lastHintPingAt = null;
  /** Hints that wrote no line since the last hint-started ping; the count goes on that ping's line. */
  let hintsStartedNothing = 0;
  /** When the last line about a hint that started nothing was written: one value for the whole proxy. @type {number | null} */
  let lastIgnoredLineAt = null;


  /**
   * Open a new WebSocket connection to the server.
   * Automatically schedules a reconnect after any unintentional close.
   *
   * @returns {void}
   */
  function connect() {
    if (stopped) {
      return;
    }
    logger?.info(`Connecting tunnel to ${wsUrl}`);
    // The handshake is read from here to the `open` event: it holds name
    // resolution, TCP, TLS and the upgrade, the path a ping then takes.
    const startedAt = timing.now();

    // The connection being opened, held separately from `socket` so that a
    // socket which has been SUPERSEDED can still recognise itself. During a
    // renewal two exist for a moment, and the old one's close must not be
    // mistaken for the tunnel going down.
    const connection = new WebSocket(wsUrl, {
      headers: {
        "x-proxy-id": proxyId,
        "x-proxy-token": token,
        // The advertised direct URL, on the connection itself: a server
        // instance reached during a release learns it from the connection alone.
        "x-proxy-base-url": baseUrl,
        // This proxy answers on the connection a request arrived on and opens a
        // new connection when the server says `server-moving`, so the server
        // may wait for it to arrive at the new instance.
        "x-proxy-follows-moves": "1",
        "user-agent": "torrent-tv-proxy/1.0"
      }
    });
    /** @type {ReturnType<typeof setInterval> | null} */
    let keepaliveTimer = null;
    // Who sends on this connection: any server until its first valid event says
    // which. During a move two server processes each have a connection.
    let sender = "/servers/";
    const drops = createDropLog({ from: "server", warn: (line) => logger?.warn(line) });
    socket = connection;
    connections.add(connection);

    connection.addEventListener("open", () => {
      logger?.info("Tunnel connected.");
      const handshakeMs = timing.now() - startedAt;
      const state = {
        handshakeMs,
        watch: createReplyWatch({
          handshakeMs,
          intervalMs: KEEPALIVE_INTERVAL_MS,
          timing,
          onDead: (details) => judgeDead(connection, details),
          onLate: (sinceVerdictMs, deadlineMs) => {
            logger?.info(`Tunnel: the reply came ${ms(sinceVerdictMs)} after its verdict (deadline was ${ms(deadlineMs)}); the verdict was late`);
          }
        }),
        // A proxy with a key is established when its proof has been sent.
        established: !identity,
        dead: false,
        hintPing: false
      };
      liveness.set(connection, state);
      // Start keepalive pings to prevent Cloudflare's idle WebSocket timeout.
      keepaliveTimer = timing.setInterval(() => {
        sendPing(connection);
      }, KEEPALIVE_INTERVAL_MS);
      // And replace this connection before the upstream lifetime cap does.
      if (renewalTimer !== null) {
        clearTimeout(renewalTimer);
      }
      renewalTimer = setTimeout(() => {
        if (stopped || socket !== connection) {
          return;
        }
        logger?.info("Tunnel renewing before the upstream lifetime cap; the replacement takes over first.");
        connect();
      }, connectionLifetimeMs);
      if (typeof onConnect === "function") {
        onConnect();
      }
      // Without a key this connection is established now and the dead one is
      // terminated. With a key the connection is established when its proof has
      // been sent, and the dead one is terminated when the replacement's first
      // `link.probe` arrives (the `identity.challenge` and `link.probe` branches).
      if (state.established) {
        terminateUnanswered("the replacement is established");
      }
    });

    connection.addEventListener("message", (event) => {
      if (stopped) {
        return;
      }
      const received = read(event.data, { source: sender, types: INBOUND_TYPES, legacy: INBOUND_LEGACY });
      if (received.reason) {
        drops.dropped(received);
        return;
      }
      if (received.event) {
        sender = received.event.source;
      }
      const message = received.event ?? received.legacy;

      // The server is being replaced. A new connection reaches its successor;
      // this one stays open until the old server has finished with the
      // browsers it is still signalling for, and then it closes it.
      if (message.type === "server-moving") {
        if (connection === socket && !stopped) {
          logger?.info("Tunnel: the server is being replaced; connecting to its successor before this connection closes.");
          connect();
        }
        return;
      }

      // The server asks for proof of the key behind this proxy's id. It is
      // answered on the connection that was challenged (during a move two
      // exist), and the connect actions run again: a server that checks the
      // proof drops what arrived before it.
      if (message.type === "identity.challenge") {
        if (!identity) {
          logger?.warn("Tunnel: identity challenge ignored: this proxy has no key.");
          return;
        }
        const proof = { publicKey: identity.publicKey, signature: identity.sign(proofText(message.data.nonce, host)) };
        sendText(write("identity.proof", source, proof, { causationid: message.id }).text, connection);
        logger?.info(`Tunnel: identity proof sent for ${String(identity.id ?? "").slice(0, 11)}`);
        const state = liveness.get(connection);
        if (state) {
          state.established = true;
        }
        if (typeof onConnect === "function") {
          onConnect();
        }
        // The server registers the connection on this proof and answers a ping
        // only on a registered one, so the first `link.probe` of this connection
        // is the acknowledgement that nothing else gives. The dead connection
        // stays open until then: it is terminated in the `link.probe` branch.
        sendPing(connection);
        return;
      }

      // WebRTC signalling: server forwards a signal from a browser session.
      if (message.type === "signal") {
        if (typeof message.sessionId === "string" && message.signal && typeof onSignal === "function") {
          const { sessionId } = message;
          signalRoutes.set(sessionId, connection);
          let owner = openingRoutes?.size ? openingRoutes.get(sessionId) : null;
          if (owner && owner.connection !== connection) {
            openingRoutes.delete(sessionId);
            owner = null;
          }
          const { signal } = message;
          if (!Object.hasOwn(signal, "openingTraceId")) {
            onSignal(sessionId, signal);
          } else {
            const { openingTraceId, ...ordinary } = signal;
            if (ordinary.type !== "offer" || typeof ordinary.sdp !== "string" || !isOpeningId(openingTraceId)) {
              onSignal(sessionId, ordinary);
            } else {
              if (!owner) (openingRoutes ??= new Map()).set(sessionId, owner = { connection });
              onSignal(sessionId, signal, () => {
                const status = liveness.get(connection);
                return !stopped && openingRoutes.get(sessionId) === owner && connection.readyState === WebSocket.OPEN &&
                  status?.established === true && !status.dead;
              });
            }
          }
        }
        return;
      }

      // The server's answer to this proxy's keepalive, echoed at once on the
      // same connection: the server measures the tunnel round trip from it on
      // its own clock, and chooses proxies partly by that.
      if (message.type === "link.probe") {
        // Read first: the watch measures the arrival, not the echo.
        noteReply(connection);
        // A probe on the live connection, when it is not dead, is the
        // registration of that connection acknowledged: the connections judged
        // dead have nothing left to hand over. A probe on a dead connection, or
        // on an older connection that is not the live one, terminates nothing.
        if (connection === socket && liveness.get(connection)?.dead === false) {
          terminateUnanswered("the replacement answered a ping (registered)");
        }
        sendText(write("link.echo", source, { sentAt: message.data.sentAt }, { causationid: message.id }).text, connection);
        return;
      }

      // Could this host serve a file it is only told ABOUT? Asked when the
      // proxy a viewer landed on has refused the file, so the browser can be
      // sent somewhere that will work instead of being shown an error. The
      // description travels because the refusing proxy has already probed the
      // file: the expensive half is done once, and every other proxy answers
      // by arithmetic.
      if (message.type === "can-serve-request") {
        let offer = null;
        try {
          offer = typeof onCanServeRequest === "function"
            ? onCanServeRequest(message.mediaInfo ?? {})
            : null;
        } catch {
          // silent-ok: an unanswerable question is answered "no", which is what
          // a null offer means to the caller.
        }
        send({ type: "can-serve-response", requestId: message.requestId, offer }, connection);
        return;
      }
    });

    connection.addEventListener("close", (event) => {
      if (keepaliveTimer !== null) {
        timing.clearInterval(keepaliveTimer);
        keepaliveTimer = null;
      }
      liveness.get(connection)?.watch.stop();
      liveness.delete(connection);
      drops.close();
      awaitingReplacement.delete(connection);
      connections.delete(connection);
      for (const [sessionId, route] of signalRoutes) {
        if (route === connection) {
          signalRoutes.delete(sessionId);
          if (openingRoutes?.size) openingRoutes.delete(sessionId);
        }
      }
      // Closed because this proxy is stopping (`disconnect`), which clears the
      // connection before its close arrives. Read as a handover, a stopping
      // proxy said a replacement carried its tunnel while viewers found no
      // proxy at all (r48, torrent-tv/meta#178).
      if (stopped) {
        logger?.info(`Tunnel closed (code=${event.code}): this proxy is stopping.`);
        return;
      }
      // A connection this one replaced. The server closes it as soon as the
      // replacement registers, which is the whole point of renewing early —
      // there is nothing to report and nothing to reconnect, because the tunnel
      // never went down.
      if (socket !== connection) {
        logger?.info(`Tunnel handed over (code=${event.code}); the replacement is already carrying it.`);
        return;
      }
      // The newest connection ended while an older one is still open: a move
      // whose new connection did not get through. The older one goes on
      // carrying the tunnel until its server closes it, and the move is tried
      // again meanwhile.
      const survivor = [...connections].findLast(candidate => candidate.readyState === WebSocket.OPEN);
      if (survivor) {
        socket = survivor;
        logger?.warn(`Tunnel connection ended (code=${event.code}) while the previous one is still open; it carries the tunnel, and a new connection is tried in ${RECONNECT_DELAY_MS}ms.`);
        scheduleReconnect();
        return;
      }
      logger?.warn(`Tunnel disconnected (code=${event.code}). Reconnecting in ${RECONNECT_DELAY_MS}ms...`);
      socket = null;
      if (renewalTimer !== null) {
        clearTimeout(renewalTimer);
        renewalTimer = null;
      }
      scheduleReconnect();
    });

    connection.addEventListener("error", (event) => {
      if (cancelledHandshakes.has(connection)) return;
      logger?.warn(`Tunnel WebSocket error: ${event.message ?? "unknown"}`);
    });
  }

  /**
   * Connect again after a fixed back-off, unless a reconnect is already due.
   *
   * @returns {void}
   */
  function scheduleReconnect() {
    if (stopped || reconnectTimer !== null) {
      return;
    }
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, RECONNECT_DELAY_MS);
  }

  /**
   * Serialise a message of a kind that still has its own form, and send it.
   *
   * @param {object} message
   * @param {WebSocket | null} [over]
   * @returns {void}
   */
  function send(message, over = null) {
    sendText(JSON.stringify(message), over);
  }

  /**
   * Send a text through the WebSocket if open.
   *
   * @param {string} text
   * @param {WebSocket | null} [over]
   * @returns {void}
   */
  function sendText(text, over = null) {
    // What the proxy says on its own goes over the LIVE connection. `over` is
    // for what belongs to a particular socket rather than to the tunnel: its
    // own keepalive, and every reply, which goes back over the connection its
    // request arrived on — during a move that is the old server, the only one
    // still waiting for it.
    const target = over ?? socket;
    if (target && target.readyState === WebSocket.OPEN) {
      target.send(text);
    }
  }

  /**
   * Send a `link.ping` over a connection and start waiting for its `link.probe`.
   * Nothing is sent, and nothing is waited for, when the connection is not
   * established (a server that checks a key answers nothing before the proof),
   * was judged dead, or still has a ping unanswered and inside its deadline.
   *
   * @param {WebSocket} connection
   * @returns {boolean} Whether a ping went out.
   */
  function sendPing(connection) {
    const state = liveness.get(connection);
    if (
      !state || state.dead || !state.established
      || connection.readyState !== WebSocket.OPEN
      || !state.watch.pingSent()
    ) {
      return false;
    }
    sendText(write("link.ping", source, {}).text, connection);
    return true;
  }

  /**
   * The text of a `proxy-state`. The server closes a tunnel that sends it a
   * longer message than `MAX_MESSAGE_BYTES`, so films are left out from the end
   * of `holds` until the text fits.
   *
   * @param {{ metrics?: object, holds?: object[] }} state
   * @returns {string}
   */
  function stateText(state) {
    const holds = Array.isArray(state?.holds) ? state.holds : [];
    const textWith = (films) => JSON.stringify({ type: "proxy-state", metrics: state?.metrics ?? {}, holds: films });
    const text = textWith(holds);
    const bytes = bytesOf(text);
    if (bytes <= MAX_MESSAGE_BYTES) {
      return text;
    }
    let kept = holds.length;
    let size = bytes;
    while (size > MAX_MESSAGE_BYTES && kept > 0) {
      kept -= 1;
      // The film, and the comma before it unless it is the first.
      size -= bytesOf(JSON.stringify(holds[kept])) + (kept > 0 ? 1 : 0);
    }
    logger?.warn(`[tunnel] state left out films=${holds.length - kept} bytes=${bytes}`);
    return textWith(holds.slice(0, kept));
  }

  /**
   * A replacement carries the tunnel, so the connections that stopped answering
   * have nothing left to hand over. Terminated, not closed: `close()` waits 30 s
   * for a peer that will never answer.
   *
   * @param {string} why - What made the replacement the carrier, for the log.
   * @returns {void}
   */
  function terminateUnanswered(why) {
    for (const unanswered of awaitingReplacement) {
      awaitingReplacement.delete(unanswered);
      logger?.info(`Tunnel: the unanswered connection is terminated; ${why}`);
      unanswered.terminate();
    }
  }

  /**
   * The server's `link.probe` arrived on a connection. When the ping it answers
   * was started by a viewer's hint, the outcome is the one line that says the
   * hint found nothing wrong.
   *
   * @param {WebSocket} connection
   * @returns {void}
   */
  function noteReply(connection) {
    const state = liveness.get(connection);
    const reply = state?.watch.replyArrived();
    if (reply?.first) {
      logger?.info(`Tunnel: the first reply of this connection came ${ms(reply.replyMs)} after its ping (handshake ${ms(state.handshakeMs)})`);
    }
    if (reply?.raisedDeadline) {
      logger?.info(`Tunnel: a reply of ${ms(reply.replyMs)} is the slowest of this connection and longer than its handshake (${ms(state.handshakeMs)}); its deadline is now ${ms(reply.replyMs)}`);
    }
    if (reply && state.hintPing) {
      state.hintPing = false;
      logger?.info(`Tunnel: the server answers this proxy (reply ${ms(reply.replyMs)}, deadline ${ms(reply.deadlineMs)}); the viewer's hint did not find a dead tunnel`);
    }
  }

  /**
   * A hint started nothing. The first one after a keepalive interval since the
   * previous line about such a hint writes `line` and is not counted; every other
   * is counted, and the count goes on the next hint line. One timestamp for the
   * whole proxy bounds what a viewer can make the log hold.
   *
   * @param {string | null} line - The line of this form; null for the form that has none.
   * @returns {void}
   */
  function hintStartedNothing(line) {
    const now = timing.now();
    if (line !== null && (lastIgnoredLineAt === null || now - lastIgnoredLineAt >= KEEPALIVE_INTERVAL_MS)) {
      lastIgnoredLineAt = now;
      logger?.info(line);
      return;
    }
    hintsStartedNothing += 1;
  }

  /**
   * A connection's ping got no `link.probe` for longer than its deadline. The
   * live connection is replaced: the new one opens first, and this one is kept
   * until the replacement is known to carry the tunnel: at its `open` for a proxy
   * without a key, at the first `link.probe` on the live connection for a proxy with
   * one (the server answers a ping only on a registered connection, so that
   * probe is the acknowledgement of the registration). A replacement that closes leaves this
   * connection open. A connection that is no longer the live one is only
   * terminated: the connection that replaced it carries the tunnel.
   *
   * @param {WebSocket} connection
   * @param {{ waitedMs: number, deadlineMs: number, handshakeMs: number, slowestReplyMs: number | null }} details
   * @returns {void}
   */
  function judgeDead(connection, { waitedMs, deadlineMs, handshakeMs, slowestReplyMs }) {
    const state = liveness.get(connection);
    if (state) {
      state.dead = true;
      state.hintPing = false;
    }
    const live = connection === socket;
    const basis = slowestReplyMs === null
      ? `the keepalive interval, no reply measured on this connection yet; handshake ${ms(handshakeMs)}`
      : `max(handshake ${ms(handshakeMs)}, slowest reply ${ms(slowestReplyMs)})`;
    logger?.warn(
      `Tunnel: no link.probe for ${ms(waitedMs)} (deadline ${ms(deadlineMs)} = ${basis}); `
      + `judging this connection dead${live ? ", it is the live one: connecting a replacement first" : ""}`
    );
    if (!live) {
      connection.terminate();
      return;
    }
    awaitingReplacement.add(connection);
    connect();
  }

  return {
    /**
     * Start the tunnel.  Connects immediately and auto-reconnects on drop.
     *
     * @returns {void}
     */
    connect() {
      stopped = false;
      disconnection = undefined;
      connect();
    },

    /**
     * Close every connection and suppress automatic reconnects. A connection
     * that is still handshaking is canceled by WebSocket.close().
     *
     * @returns {Promise<void>} Settles when all sockets have closed.
     */
    disconnect(code = 1000, reason = "shutdown") {
      if (disconnection) {
        return disconnection;
      }
      stopped = true;
      if (renewalTimer !== null) {
        clearTimeout(renewalTimer);
        renewalTimer = null;
      }
      if (reconnectTimer != null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      socket = null;
      for (const { watch } of liveness.values()) {
        watch.stop();
      }
      const unanswered = new Set(awaitingReplacement);
      awaitingReplacement.clear();
      // ws bounds its close handshake and destroys the socket if the peer
      // does not complete it. Wait for close so process exit cannot cut off
      // delivery of a failure close frame. A connection judged dead is
      // terminated: its close would wait the whole bound for a peer that
      // does not answer.
      disconnection = Promise.all([...connections].map(connection => {
        return new Promise(resolve => {
          connection.once("close", resolve);
          if (connection.readyState === WebSocket.CONNECTING) cancelledHandshakes.add(connection);
          if (unanswered.has(connection)) {
            connection.terminate();
          } else {
            connection.close(code, reason);
          }
        });
      })).then(() => undefined);
      return disconnection;
    },

    /**
     * Tell the server this proxy's state: its load, its room for one more
     * encode and the films it holds (`transport/proxy-state.js`). Over every
     * open connection: during a move between server instances both keep a
     * table of proxies, and each chooses from its own.
     *
     * @param {{ metrics?: object, holds?: object[] }} state
     * @returns {void}
     */
    sendState(state) {
      const text = stateText(state);
      for (const connection of connections) {
        sendText(text, connection);
      }
    },

    /**
     * Forward a WebRTC signal (SDP answer or ICE candidate) from this proxy
     * to the browser via the server tunnel.
     *
     * @param {string} sessionId   - Scopes the signal to a single P2P session.
     * @param {WebRtcSignal} signal
     * @returns {void}
     */
    sendSignal(sessionId, signal) {
      // Back over the connection this session signalled through, while it is
      // open; the server instance at the other end holds that browser.
      const route = signalRoutes.get(sessionId);
      send({ type: "signal", sessionId, signal }, route?.readyState === WebSocket.OPEN ? route : null);
    },

    /**
     * Report this proxy's UPnP-mapped external endpoint to the server.
     * No-op if the tunnel is not currently open (the caller re-sends on
     * connect / reconnect).
     *
     * @param {{ externalIp: string | null, externalPort: number, protocol: string }} endpoint
     * @returns {void}
     */
    sendEndpoint(endpoint) {
      send({ type: "proxy-endpoint", endpoint });
    },

    /**
     * A viewer says the server does not list this proxy. That is a hint, never
     * a fact: it starts a ping now instead of at the next keepalive, and only
     * a missing reply (`judgeDead`) replaces a connection. The viewer's message
     * is read for nothing else and nothing is kept per viewer: one timestamp
     * and one counter bound the whole proxy to one hint-started ping per
     * keepalive interval, the keepalive's own period.
     *
     * @param {string} tag - The viewer's session tag, for the log.
     * @returns {void}
     */
    verify(tag) {
      const state = socket ? liveness.get(socket) : undefined;
      if (!socket || !state || state.dead || !state.established || socket.readyState !== WebSocket.OPEN) {
        hintStartedNothing("Tunnel: hint ignored: no live tunnel");
        return;
      }
      if (state.watch.waiting()) {
        hintStartedNothing("Tunnel: hint joined the ping already waiting");
        return;
      }
      const now = timing.now();
      if (lastHintPingAt !== null && now - lastHintPingAt < KEEPALIVE_INTERVAL_MS) {
        hintStartedNothing(null);
        return;
      }
      lastHintPingAt = now;
      const earlier = hintsStartedNothing;
      hintsStartedNothing = 0;
      logger?.info(`Tunnel: a viewer says the server does not list this proxy (session ${tag}); pinging now${earlier > 0 ? `, ${earlier} earlier hint(s) started nothing` : ""}`);
      state.hintPing = sendPing(socket);
    }
  };
}
