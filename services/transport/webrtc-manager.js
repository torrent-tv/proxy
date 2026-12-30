/**
 * @file WebRTC connection manager for the proxy (Node.js side).
 *
 * Maintains a media connection and an optional independent control connection
 * per browser session. Control signals carry a generation's `connectionId`.
 * Receives SDP offers and ICE candidates through the signalling tunnel
 * and responds with SDP answers and its own candidates through the same channel.
 *
 * Data channels for actual streaming are handed off to `transport/data-channel-handler.js`
 * via the `onDataChannel` callback — this module only owns the signalling phase.
 */

import { isOpeningId, logText, OPENING_MAX_OPERATIONS } from "../../contract/envelope.js";

/** @import { WebRtcSignal } from './tunnel-client.js' */

// Two STUN servers from different operators, both with IPv6 (AAAA) records, so
// the proxy gathers a server-reflexive candidate over BOTH v4 and (when the
// host has global v6) v6 — enabling a direct IPv6 path on v6-native networks.
const ICE_SERVERS = ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"];

// Symmetric-NAT port prediction window. For each real srflx candidate we offer
// this many extra candidates at ports base + delta*k (k = 1..N), because the
// number of NAT mappings the router allocates between STUN gathering and the
// browser connectivity check is unknown — a small window covers the likely
// values without bloating the SDP.
const PORT_PREDICTION_WINDOW = 16;

// Max size of a single data-channel message the proxy advertises (SDP
// `a=max-message-size`) and will accept: libdatachannel's own default.
//
// It was 16 MiB so that a page could send a large .torrent in one message
// (Poirot: ~560 KB base64). The page has cut every request body above 128 KiB
// into 64 KiB frames since server 0.8.58 (`REQUEST_CHUNK_BYTES`), and the
// proxy's responses go in reader-sized frames, so no message needs more.
//
// What 16 MiB also did: libdatachannel sizes usrsctp's send buffer to at least
// this value (`SctpTransport`, v0.24.2), and its queue is shared by every
// channel of a connection. A forecast answer or a probe then waited behind up
// to 16 MiB of video: 2.8-5.1 s on Home Assistant while copied 1080p pieces
// crossed (r46, torrent-tv/meta#178). At the default the buffer is the 1 MiB
// libdatachannel gives usrsctp (`SctpTransport::SetSettings`).
export const MAX_DC_MESSAGE_BYTES = 256 * 1024;

/**
 * The data channels the page opens, by connection: it makes each once, with the connection it belongs to
 * (`public/domain/webrtc-proxy.js`, `public/domain/transport/control-connection.js`), so a connection keeps one open
 * channel of each name and every other is closed.
 */
const MEDIA_CHANNELS = ["proxy", "proxy-fast"];
const CONTROL_CHANNELS = ["proxy-control"];

/**
 * Build predicted srflx ICE candidates for a symmetric NAT.
 *
 * A symmetric NAT assigns a different external port per destination, so the
 * STUN-learned srflx port is not the port the NAT will use toward the browser.
 * Given the per-destination port `delta` measured at startup, we offer ports
 * `base + delta*k` (k = 1..window) so the browser also probes them; if one
 * matches the mapping the NAT creates for the proxy→browser path, ICE connects.
 * This is the practical, signalling-only form of the birthday-paradox trick —
 * it works for sequential/predictable symmetric NATs, not fully random ones.
 *
 * Each predicted candidate gets a unique foundation so ICE treats it as a
 * distinct candidate. Returns [] for non-srflx, IPv6, missing/zero delta, or a
 * candidate string we cannot parse.
 *
 * @param {string} candidate - Raw candidate string (with or without `a=`).
 * @param {number} delta - Per-destination external-port delta (from NAT classification).
 * @param {number} [windowSize]
 * @returns {Array<{ candidate: string, port: number }>}
 */
function buildPredictedSrflxCandidates(candidate, delta, windowSize = PORT_PREDICTION_WINDOW) {
  if (!Number.isInteger(delta) || delta === 0) {
    return [];
  }
  const raw = candidate.replace(/^a=/, "");
  if (!/ typ srflx /.test(raw)) {
    return [];
  }
  // candidate:<foundation> <component> <proto> <priority> <ip> <port> typ srflx ...
  const parts = raw.split(" ");
  if (parts.length < 8 || !parts[0].startsWith("candidate:")) {
    return [];
  }
  const ip = parts[4];
  if (typeof ip !== "string" || ip.includes(":")) {
    // IPv6 has no NAT — port prediction is meaningless.
    return [];
  }
  const basePort = Number(parts[5]);
  if (!Number.isInteger(basePort)) {
    return [];
  }

  const out = [];
  const seen = new Set([basePort]);
  for (let k = 1; k <= windowSize; k++) {
    const port = basePort + delta * k;
    if (port < 1 || port > 65535 || seen.has(port)) {
      continue;
    }
    seen.add(port);
    const p = parts.slice();
    p[0] = `candidate:pp${k}`;
    p[5] = String(port);
    out.push({ candidate: p.join(" "), port });
  }
  return out;
}

/**
 * Classify an ICE candidate by its address family and scope, for diagnostics.
 *
 * Returns one of: `v4-private`, `v4-public`, `v6-global`, `v6-ula`,
 * `v6-linklocal`, `v6-loopback`, or `unknown`. This is logged for every
 * candidate so the field log shows whether a **global IPv6** path is being
 * offered (IPv6 has no NAT — if both sides have a global v6 address the
 * connection can go direct, which matters for v6-native mobile networks).
 *
 * Note on PNA: a `v4-private` host candidate triggers the browser's Private
 * Network Access permission prompt; the connection otherwise proceeds via the
 * public srflx candidate. We forward all candidates regardless (the browser
 * decides) — this only labels them.
 *
 * @param {string} candidate - Raw candidate attribute string (with or without `a=`).
 * @returns {"v4-private"|"v4-public"|"v6-global"|"v6-ula"|"v6-linklocal"|"v6-loopback"|"unknown"}
 */
function candidateAddrKind(candidate) {
  const parts = candidate.replace(/^a=/, "").split(" ");
  const ip = parts.length > 4 ? parts[4] : "";
  if (!ip) {
    return "unknown";
  }
  if (!ip.includes(":")) {
    // IPv4: RFC 1918 / loopback / link-local are private.
    if (/^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) {
      return "v4-private";
    }
    return "v4-public";
  }
  const low = ip.toLowerCase();
  if (low === "::1") {
    return "v6-loopback";
  }
  if (low.startsWith("fe80")) {
    return "v6-linklocal";
  }
  if (/^f[cd][0-9a-f]{2}:/.test(low)) {
    // Unique Local Address (fc00::/7).
    return "v6-ula";
  }
  return "v6-global";
}

/**
 * Configuration for the WebRTC manager.
 *
 * @typedef {Object} WebRtcManagerOptions
 * @property {typeof import("node-datachannel").default} rtc
 *   The peer connection implementation, supplied by the composition root.
 * @property {(sessionId: string, signal: WebRtcSignal) => void} sendSignal
 *   Send a WebRTC signal (answer or ICE candidate) back to the browser via
 *   the tunnel.  Typically wired to `tunnelClient.sendSignal`.
 * @property {(sessionId: string, channel: import("node-datachannel").DataChannel, onEnded: () => void) => void} onDataChannel
 *   Called when the browser opens a data channel that the connection keeps.  Receives the raw
 *   `node-datachannel` `DataChannel` object; hand it to `createDataChannelHandler`, which calls
 *   `onEnded` when the channel has ended and its name is free again.
 * @property {import("../../utils/logger.js").ProxyLogger} [logger]
 *   Optional level-aware log sink.
 * @property {() => ({ klass: string, portDelta: number|null } | null)} [getNatInfo]
 *   Returns the latest NAT classification (or null if not yet known). When it
 *   reports a symmetric NAT with a known port delta, each srflx candidate is
 *   accompanied by predicted-port candidates (see {@link buildPredictedSrflxCandidates}).
 * @property {number} [udpPort]
 *   When set, all WebRTC sessions are multiplexed onto this single UDP port so
 *   it can be statically UPnP-mapped (one mapping, one reachable port). A
 *   persistent {@link import("node-datachannel").IceUdpMuxListener} is created
 *   once at startup and owns the shared socket; every PeerConnection enables
 *   `enableIceUdpMux` on the same port and demuxes over it by ICE ufrag.
 *
 *   The persistent listener is the crucial part: per-PeerConnection
 *   `enableIceUdpMux` WITHOUT it ties the shared socket to a connection's
 *   lifetime, so a freshly-opened session fails to bind the port while a
 *   just-closed one still holds it → "Failed to gather local ICE candidates"
 *   (which crashed the proxy). The listener keeps the socket alive across
 *   sessions; verified with sequential + concurrent connections on one port.
 *   When omitted, node-datachannel uses an ephemeral UDP port.
 */

/**
 * The object returned by {@link createWebRtcManager}.
 *
 * @typedef {Object} WebRtcManager
 * @property {(sessionId: string, signal: WebRtcSignal, openingRoute?: () => boolean) => void} handleSignal
 *   Dispatch an incoming signal (offer / ICE candidate) from the browser to
 *   the matching peer connection, creating it if necessary.
 * @property {(sessionId: string) => void} closeSession
 *   Tear down and remove a peer connection by session ID.
 * @property {() => void} dispose
 *   Close all peer connections and stop the shared UDP mux listener. Call on
 *   proxy shutdown so the listener's socket is released.
 */

/**
 * Create the proxy-side WebRTC connection manager.
 *
 * @param {WebRtcManagerOptions} options
 * @returns {WebRtcManager}
 */
export function createWebRtcManager({ sendSignal, onDataChannel, logger, udpPort, getNatInfo, rtc, openingTrace }) {
  /**
   * A connection with the names of its open channels and the channels refused on it.
   *
   * @type {Map<string, { pc: import("node-datachannel").PeerConnection, names: Set<string>, refused: number }>}
   */
  const peers = new Map();
  const controlPeers = new Map();
  let openingPeers;
  let nonceOwners;
  const trace = openingTrace?.stream;
  const observe = (event, fields) => trace?.write(event, fields);

  function discardOpening(opening, reason) {
    const pending = opening.pending;
    if (!pending) return;
    opening.pending = null;
    nonceOwners.delete(pending.nonce);
    observe("opening-op", { ...pending.fields, phase: "discard", outcome: "cancelled", reason });
  }

  function expectAnswer(opening, nonce, current) {
    if (opening.awaiting) opening.ambiguous = true;
    opening.awaiting = true;
    const accepted = opening.accepted;
    if (accepted) nonceOwners.delete(accepted.nonce);
    opening.accepted = null;
    if (opening.ambiguous || accepted && nonce === accepted.nonce) {
      // The callback has no per-offer token. After an overlap we cannot tell
      // which offer its answers belong to, even after the first callback.
      discardOpening(opening, "ambiguous-signal");
      if (isOpeningId(nonce)) observe("opening-witness", { row: "Signal", link: nonce, phase: "reject", reason: "ambiguous-signal" });
      return;
    }
    if (!isOpeningId(nonce) || current?.() === false) return;
    const owner = nonceOwners.get(nonce);
    if (owner) {
      discardOpening(owner, "ambiguous-signal");
      owner.accepted = null;
      nonceOwners.delete(nonce);
      observe("opening-witness", { row: "Signal", link: nonce, phase: "reject", reason: "ambiguous-signal" });
      return;
    }
    if (nonceOwners.size >= OPENING_MAX_OPERATIONS) {
      observe("loss", { reason: "capacity" });
      return;
    }
    const peer = opening.peer ??= crypto.randomUUID();
    const fields = { row: "Signal", op: crypto.randomUUID(), resource: peer, peer };
    opening.pending = { nonce, fields, current };
    nonceOwners.set(nonce, opening);
    observe("opening-witness", { ...fields, link: nonce, phase: "signal-accept" });
    observe("opening-op", { ...fields, phase: "start", lane: "transport", statement: "signal", mark: "offer-received" });
  }

  // Base PeerConnection config shared by every session.
  const pcConfig = { iceServers: ICE_SERVERS, maxMessageSize: MAX_DC_MESSAGE_BYTES };

  // Single-port UDP mux: create ONE persistent listener that owns the shared
  // UDP socket for the proxy's whole lifetime, then have every PeerConnection
  // mux over it (enableIceUdpMux + the same fixed port). The listener must
  // outlive individual sessions — without it the socket is bound/freed per
  // connection and a repeat session fails to gather ICE candidates.
  /** @type {import("node-datachannel").IceUdpMuxListener | null} */
  let udpMuxListener = null;
  if (Number.isInteger(udpPort) && udpPort > 0 && udpPort <= 65535) {
    try {
      udpMuxListener = new rtc.IceUdpMuxListener(udpPort);
      // STUN that doesn't match an existing session (our PeerConnections are
      // created from the SDP offer before the browser's STUN arrives, so normal
      // traffic is "handled"). Stray/unhandled requests are simply dropped.
      udpMuxListener.onUnhandledStunRequest(() => {});
      pcConfig.enableIceUdpMux = true;
      pcConfig.portRangeBegin = udpPort;
      pcConfig.portRangeEnd = udpPort;
      logger?.info(`[webrtc] UDP mux listener bound on port ${udpPort}; all sessions share it`);
    } catch (error) {
      // Could not bind the mux port — fall back to ephemeral UDP ports (no
      // single-port reachability, but the proxy still works on LAN / via STUN).
      const message = error instanceof Error ? error.message : String(error);
      logger?.warn(`[webrtc] UDP mux listener failed on port ${udpPort} (${message}); using ephemeral ports`);
      udpMuxListener = null;
    }
  }

  /**
   * Retrieve an existing peer connection or create a new one for the session.
   *
   * A new `PeerConnection` is configured with the shared ICE server list and
   * wired up to forward local descriptions and candidates back to the browser.
   *
   * @param {string} sessionId
   * @returns {import("node-datachannel").PeerConnection}
   */
  function getOrCreatePeer(sessionId, connectionId = null, observeOffer = false) {
    const peerId = connectionId === null ? sessionId : `${sessionId}/${connectionId}`;
    const existing = peers.get(peerId);
    if (existing) {
      return existing.pc;
    }

    if (connectionId !== null) {
      const previous = controlPeers.get(sessionId);
      if (previous) closePeer(previous);
    }
    const pc = new rtc.PeerConnection(`proxy-${peerId}`, pcConfig);
    if (connectionId !== null) controlPeers.set(sessionId, peerId);
    // Only an observed first offer establishes a native answer lifetime.
    // An ordinary peer does not keep a history solely for future tracing.
    const opening = observeOffer ? {} : null;
    const signalBrowser = (signal) => sendSignal(sessionId, {
      ...signal,
      ...(connectionId === null ? {} : { connectionId })
    });

    // Forward all ICE candidates to the browser through the tunnel.
    //
    // All candidates — both private (RFC 1918) and public (srflx) — are sent
    // immediately. The browser will attempt all paths in parallel and use
    // whichever connects first. Private candidates trigger Chrome's Private
    // Network Access (PNA) permission dialog once; after the user allows it
    // the connection proceeds via the local LAN path.
    pc.onLocalCandidate((candidate, mid) => {
      const kind = candidateAddrKind(candidate);
      // Log the full candidate (addr:port typ …) with its address kind so we
      // can confirm WebRTC is pinned to the mapped UDP port, see whether a
      // global IPv6 path is offered, and diagnose which routes are available.
      logger?.info(
        `[webrtc] Session ${sessionId.slice(0, 8)}: sending ${kind} candidate: ${candidate.replace(/^a=/, "")}`
      );
      signalBrowser({ type: "candidate", candidate, mid });

      // Symmetric-NAT port prediction: offer extra srflx candidates at the
      // predicted external ports so the browser probes them too. No-op unless
      // the NAT is symmetric with a known delta and this is an IPv4 srflx
      // candidate. Best-effort — never let it break candidate forwarding.
      try {
        const nat = typeof getNatInfo === "function" ? getNatInfo() : null;
        if (nat && nat.klass === "symmetric") {
          const predicted = buildPredictedSrflxCandidates(candidate, nat.portDelta);
          if (predicted.length > 0) {
            logger?.info(
              `[webrtc] Session ${sessionId.slice(0, 8)}: symmetric NAT (delta=${nat.portDelta}) — injecting ${predicted.length} predicted srflx candidates: ${predicted.map((p) => p.port).join(",")}`
            );
            for (const p of predicted) {
              signalBrowser({ type: "candidate", candidate: p.candidate, mid });
            }
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger?.warn(`[webrtc] Session ${sessionId.slice(0, 8)}: port-prediction inject failed: ${message}`);
      }
    });

    pc.onGatheringStateChange((state) => {
      logger?.info(`[webrtc] Session ${sessionId.slice(0, 8)}: gathering → ${state}`);
    });

    // Forward our SDP answer to the browser through the tunnel.
    pc.onLocalDescription((sdp, type) => {
      logger?.info(`[webrtc] Session ${sessionId.slice(0, 8)}: sending ${type}`);
      // Pinned libdatachannel auto-answers an installed remote offer once:
      // processLocalDescription enqueues one description callback. A serial
      // next offer is observable only after that answer has actually drained,
      // even when the previous answer's tunnel lease no longer qualifies.
      if (opening && type === "answer") opening.awaiting = false;
      const pending = type === "answer" && opening?.pending;
      let matching;
      if (pending) {
        if (peers.get(peerId)?.pc === pc && pending.current?.() !== false) {
          matching = pending;
          opening.pending = null;
          observe("opening-witness", { ...pending.fields, link: pending.nonce, phase: "signal-answer" });
          opening.accepted = pending;
        } else discardOpening(opening, "stale-result");
      }
      signalBrowser({ type, sdp, ...(connectionId === null ? { separateControl: 2 } : {}),
        ...(matching ? { openingTraceId: matching.nonce } : {}) });
      if (matching) observe("opening-op", { ...matching.fields, phase: "end", outcome: "success", mark: "local-installed" });
    });

    pc.onStateChange((state) => {
      logger?.[state === "failed" ? "warn" : "info"](`[webrtc] Session ${sessionId.slice(0, 8)}: state → ${state}`);
      // On connect, log which candidate pair actually won — this is the single
      // most useful line for "did the open-port/WebRTC path work, and over
      // which route (LAN / public srflx v4 / v6)".
      if (state === "connected") {
        try {
          const pair = pc.getSelectedCandidatePair();
          if (pair) {
            const fmt = (c) => `${c.type} ${c.address}:${c.port}/${c.transportType}`;
            logger?.info(
              `[webrtc] Session ${sessionId.slice(0, 8)}: selected pair local=[${fmt(pair.local)}] remote=[${fmt(pair.remote)}]`
            );
          }
        } catch {
          // Diagnostics only — never let a logging call affect the connection.
        }
      }
      // "disconnected" is a transient state — ICE may recover on its own.
      // Only tear down on terminal states: "failed" and "closed".
      if (state === "failed" || state === "closed") {
        if (peers.get(peerId)?.pc === pc) closePeer(peerId);
      }
    });

    // Granular ICE-level transitions (checking → connected/failed) — finer than
    // the peer state above; pinpoints where a failing connection stalls.
    pc.onIceStateChange((state) => {
      logger?.[state === "failed" ? "warn" : "info"](`[webrtc] Session ${sessionId.slice(0, 8)}: ICE → ${state}`);
    });

    // Browser creates the data channel — we receive it here.
    pc.onDataChannel((channel) => {
      const record = peers.get(peerId);
      if (record?.pc !== pc) {
        channel.close();
        return;
      }
      const name = channel.getLabel();
      const isName = (connectionId === null ? MEDIA_CHANNELS : CONTROL_CHANNELS).includes(name);
      if (!isName || record.names.has(name)) {
        // The first one of a connection is named; the others are counted, so a flood writes two lines.
        if (record.refused === 0) {
          logger?.warn(`[webrtc] Session ${sessionId.slice(0, 8)}: channel refused name=${logText(name)} reason=${isName ? "open" : "name"}`);
        }
        record.refused += 1;
        channel.close();
        return;
      }
      record.names.add(name);
      logger?.info(`[webrtc] Session ${sessionId.slice(0, 8)}: ${connectionId === null ? "media" : `control ${connectionId}`} channel "${name}" opened`);
      const accepted = opening?.accepted;
      if (accepted && !accepted.channelRecorded && accepted.current?.() !== false) {
        // This is the native callback that accepted one channel, not the
        // browser's assertion that both of its application channels opened.
        accepted.channelRecorded = true;
        observe("opening-op", { ...accepted.fields, phase: "milestone", mark: connectionId === null ? "media-open" : "control-open" });
      }
      onDataChannel(peerId, channel, () => { record.names.delete(name); });
    });

    peers.set(peerId, { pc, names: new Set(), refused: 0 });
    if (opening) {
      (openingPeers ??= new Map()).set(pc, opening);
      nonceOwners ??= new Map();
    }
    return pc;
  }

  /**
   * Dispatch an incoming WebRTC signal from the browser.
   *
   * - `offer`: creates (or reuses) the peer connection and sets the remote
   *   description; the library fires `onLocalDescription` automatically with
   *   the SDP answer.
   * - `candidate`: adds the ICE candidate to the existing peer connection.
   *
   * @param {string} sessionId
   * @param {WebRtcSignal} signal
   * @param {() => boolean} [openingRoute] - Whether the observed offer still owns its tunnel.
   * @returns {void}
   */
  function handleSignal(sessionId, signal, openingRoute) {
    if (!signal || typeof signal.type !== "string") {
      return;
    }
    const connectionId = signal.connectionId ?? null;
    if (connectionId !== null && (typeof connectionId !== "string" || !/^[a-zA-Z0-9-]{1,64}$/.test(connectionId))) return;
    const peerId = connectionId === null ? sessionId : `${sessionId}/${connectionId}`;

    if (signal.type === "offer") {
      if (typeof signal.sdp !== "string") {
        return;
      }
      logger?.info(`[webrtc] Session ${sessionId.slice(0, 8)}: received offer`);
      // node-datachannel can throw SYNCHRONOUSLY here (e.g. "Failed to gather
      // local ICE candidates" when the pinned UDP port cannot be bound). A
      // single bad session must never crash the whole proxy — that would drop
      // every other viewer and the tunnel. Contain it: fail this session only.
      try {
        const nonce = signal.openingTraceId;
        const traced = nonce !== undefined && isOpeningId(nonce);
        const pc = getOrCreatePeer(sessionId, connectionId, traced);
        const opening = openingPeers?.size ? openingPeers.get(pc) : null;
        if (opening) expectAnswer(opening, nonce, openingRoute);
        else if (traced) {
          // A peer started without observation may still have queued native
          // answers. A later nonce cannot identify one of them retroactively.
          observe("opening-witness", { row: "Signal", link: nonce, phase: "reject", reason: "ambiguous-signal" });
        }
        pc.setRemoteDescription(signal.sdp, "offer");
        // `onLocalDescription` fires automatically with the SDP answer.
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger?.warn(`[webrtc] Session ${sessionId.slice(0, 8)}: failed to handle offer: ${message}`);
        closePeer(peerId);
      }
      return;
    }

    if (signal.type === "candidate") {
      const pc = peers.get(peerId)?.pc;
      if (!pc) {
        return;
      }
      if (typeof signal.candidate === "string" && typeof signal.mid === "string") {
        try {
          pc.addRemoteCandidate(signal.candidate, signal.mid);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          logger?.warn(`[webrtc] Session ${sessionId.slice(0, 8)}: failed to add candidate: ${message}`);
        }
      }
    }
  }

  /**
   * Close and remove the peer connection for a session.
   * Called automatically when the connection enters a terminal state.
   *
   * @param {string} sessionId
   * @returns {void}
   */
  function closePeer(peerId) {
    const record = peers.get(peerId);
    if (record) {
      const { pc, refused } = record;
      peers.delete(peerId);
      const opening = openingPeers?.size ? openingPeers.get(pc) : null;
      if (opening) {
        discardOpening(opening, "stale-result");
        if (opening.accepted) nonceOwners.delete(opening.accepted.nonce);
        opening.accepted = null;
        openingPeers.delete(pc);
      }
      const sessionId = peerId.split("/")[0];
      if (controlPeers.get(sessionId) === peerId) controlPeers.delete(sessionId);
      try { pc.close(); } catch { /* ignore */ }
      if (refused > 1) logger?.warn(`[webrtc] Session ${sessionId.slice(0, 8)}: channels refused more=${refused - 1}`);
      logger?.info(`[webrtc] Session ${sessionId.slice(0, 8)}: peer ${peerId} closed`);
    }
  }

  function closeSession(sessionId) {
    const control = controlPeers.get(sessionId);
    if (control) closePeer(control);
    closePeer(sessionId);
  }

  /**
   * Close all peer connections and stop the shared UDP mux listener.
   *
   * @returns {void}
   */
  function dispose() {
    for (const sessionId of [...peers.keys()]) {
      closePeer(sessionId);
    }
    if (udpMuxListener) {
      try { udpMuxListener.stop(); } catch { /* ignore */ }
      udpMuxListener = null;
    }
  }

  /**
   * What the transport itself is doing for one session.
   *
   * The discriminator for a send queue that stops draining. `bufferedAmount`
   * alone says only that bytes are stuck in OUR queue; these say whether they
   * are leaving the machine:
   *
   *  - `bytesSent` climbing while the queue climbs → packets ARE going out and
   *    nothing is acknowledging them: the path back is broken.
   *  - `bytesSent` flat while the queue climbs → SCTP is not transmitting at
   *    all: the peer's receive window is closed, or congestion control has
   *    collapsed. `bytesReceived` still climbing at the same time proves the
   *    peer is alive and its packets still reach us, i.e. the failure is
   *    one-directional.
    *  - both flat → nothing crosses in either direction.
    *
    * @param {string} sessionId
    * @returns {{ bytesSent: number, bytesReceived: number, rtt: number, pair: string, remote: { address: string, port: number } | null, state: string, iceState: string } | null}
    */
  function getTransportSnapshot(sessionId) {
    const pc = peers.get(sessionId)?.pc;
    if (!pc) {
      return null;
    }
    const read = (fn, fallback) => {
      try {
        return fn();
      } catch {
        return fallback;
      }
    };
    const pair = read(() => pc.getSelectedCandidatePair(), null);
    return {
      bytesSent: read(() => pc.bytesSent(), -1),
      bytesReceived: read(() => pc.bytesReceived(), -1),
      rtt: read(() => pc.rtt(), -1),
      pair: pair
        ? `${pair.local?.address}:${pair.local?.port}->${pair.remote?.address}:${pair.remote?.port}` +
          ` (${pair.local?.type}/${pair.remote?.type})`
        : "none",
      // Structured, for consumers that need to act on the endpoint itself (the
      // packet witness builds a tcpdump filter from it) rather than print it.
      remote:
        typeof pair?.remote?.address === "string" && Number.isFinite(pair?.remote?.port)
          ? { address: pair.remote.address, port: pair.remote.port }
          : null,
      state: read(() => pc.state(), "?"),
      iceState: read(() => pc.iceState(), "?")
    };
  }

  return { handleSignal, closeSession, dispose, getTransportSnapshot };
}
