/**
 * @file WebRTC connection manager for the proxy (Node.js side).
 *
 * One peer connection for each offer of a page, the media connection and the
 * control connection each with an offer of its own. The offers come from the
 * servers' stores (`ServerStores.js`); this module is the one owner of the
 * answer to each: the SDP answer and the candidates known so far.
 *
 * Data channels for actual streaming are handed off to `transport/data-channel-handler.js`
 * via the `onDataChannel` callback — this module only owns the signalling phase.
 */

import { fitSignal, MAX_OPEN } from "../../contract/bounds.js";
import { isOpeningId, logText } from "../../contract/envelope.js";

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
 * Which candidates of an answer are the first to be left out when it is above its bound, by the foundation and the type
 * that the text states: predicted ports (2, made above), then host addresses (1), then all others (0).
 *
 * @param {{ candidate: string }} entry
 * @returns {0 | 1 | 2}
 */
function rankOf({ candidate }) {
  if (/^(a=)?candidate:pp\d+ /.test(candidate)) return 2;
  return / typ host\b/.test(candidate) ? 1 : 0;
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
 * @property {(offerId: string, answer: Answer) => void} onAnswer
 *   Called with the answer to an offer after each change of it. Typically wired
 *   to the stores of the servers.
 * @property {(peerId: string, channel: import("node-datachannel").DataChannel, onEnded: () => void) => void} onDataChannel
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
 * An offer as a page wrote it into its store (`contract/asyncapi.json`, `offers`).
 *
 * @typedef {Object} Offer
 * @property {string} id
 * @property {"media" | "control"} role
 * @property {{ type: "offer", sdp: string }} description
 * @property {Array<{ candidate: string, sdpMid: string }>} candidates
 * @property {true} [openingTrace] - The page observes the opening of this connection.
 */

/**
 * @typedef {Object} Answer
 * @property {string} offerId
 * @property {{ type: "answer", sdp: string }} description
 * @property {Array<{ candidate: string, sdpMid: string }>} candidates
 */

/**
 * What is kept for one offer.
 *
 * @typedef {Object} Peer
 * @property {import("node-datachannel").PeerConnection | null} pc - Null once the connection has ended, or when the
 *   library did not take the offer: the record then stays while a server lists the offer, so no second peer is made.
 * @property {"media" | "control"} role
 * @property {boolean} isOffered - Whether a server lists the offer.
 * @property {boolean} isConnected - Whether the connection has been connected.
 * @property {Set<string>} taken - The candidates of the page that were added.
 * @property {{ type: "answer", sdp: string } | null} description
 * @property {Array<{ candidate: string, sdpMid: string }>} candidates - This proxy's, all of them.
 * @property {Answer | null} answer - The description with the candidates that fit.
 * @property {Set<string>} names - The open channels.
 * @property {number} refused - The channels refused.
 * @property {number} refusedCandidates - The candidates of the page that the library refused.
 * @property {{ fields: object, isAnswered: boolean, hasChannel: boolean } | null} opening - The rows of the opening
 *   trace, for an offer whose page observes.
 */

/**
 * The object returned by {@link createWebRtcManager}.
 *
 * @typedef {Object} WebRtcManager
 * @property {(offer: Offer) => Answer | null} takeOffer
 *   An offer a server lists. Makes its peer the first time; after that only the candidates not added yet are added.
 *   Returns the answer as it is now.
 * @property {(offerId: string) => void} offerGone
 *   No server lists the offer any more. A live peer goes on.
 * @property {(peerId: string) => void} closeSession
 *   Tear down the peer connection of one offer.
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
export function createWebRtcManager({ onAnswer, onDataChannel, logger, udpPort, getNatInfo, rtc, openingTrace }) {
  /** @type {Map<string, Peer>} By the offer's id, in the order they were made. */
  const peers = new Map();
  const trace = openingTrace?.stream;
  const observe = (event, fields) => trace?.write(event, fields);
  const tagOf = (id) => id.slice(0, 8);

  /**
   * The rows that say a page's offer arrived, for one whose page observes.
   *
   * @param {string} id - The offer's id, the link of its rows.
   * @returns {Peer["opening"]}
   */
  function beginOpening(id) {
    if (!trace || !isOpeningId(id)) return null;
    const peer = crypto.randomUUID();
    const fields = { row: "Signal", op: crypto.randomUUID(), resource: peer, peer };
    observe("opening-witness", { ...fields, link: id, phase: "signal-accept" });
    observe("opening-op", { ...fields, phase: "start", lane: "transport", statement: "signal", mark: "offer-received" });
    return { fields, isAnswered: false, hasChannel: false };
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
   * The answer of a peer with what is known now, or nothing before its description.
   *
   * @param {string} id
   * @param {Peer} record
   */
  function publish(id, record) {
    if (!record.description) return;
    const { signal } = fitSignal({ offerId: id, description: record.description, candidates: record.candidates }, rankOf);
    record.answer = signal;
    onAnswer(id, signal);
  }

  /** How many candidates the answer has no room for, once all are gathered. */
  function reportLeftOut(id, record) {
    const { leftOut } = fitSignal({ offerId: id, description: record.description, candidates: record.candidates }, rankOf);
    if (leftOut.length === 0) return;
    const [other = 0, host = 0, predicted = 0] = leftOut;
    logger?.info(`[webrtc] Session ${tagOf(id)}: candidates left out predicted=${predicted} host=${host} other=${other}`);
  }

  /**
   * Before one more peer waits for a connection: at most `MAX_OPEN` do, and the oldest whose offer no server lists is
   * closed to make room. A server lists at most as many, so one of them is not listed once the bound is reached,
   * unless two server processes list their own.
   */
  function makeRoom() {
    const open = [...peers].filter(([, record]) => record.pc && !record.isConnected);
    if (open.length < MAX_OPEN) return;
    const gone = open.find(([, record]) => !record.isOffered);
    if (!gone) return;
    logger?.info(`[webrtc] Session ${tagOf(gone[0])}: closed without a connection, its offer is gone (open=${open.length})`);
    closePeer(gone[0]);
  }

  /**
   * Make the peer connection of an offer and give the library its description; it answers by
   * `onLocalDescription`.
   *
   * @param {Offer} offer
   * @returns {Peer}
   */
  function makePeer(offer) {
    const { id, role, description } = offer;
    const tag = tagOf(id);
    makeRoom();
    /** @type {Peer} */
    const record = {
      pc: null, role, isOffered: true, isConnected: false, taken: new Set(), description: null, candidates: [],
      answer: null, names: new Set(), refused: 0, refusedCandidates: 0, opening: null
    };
    peers.set(id, record);
    logger?.info(`[webrtc] Session ${tag}: received offer`);
    // node-datachannel can throw SYNCHRONOUSLY here (e.g. "Failed to gather
    // local ICE candidates" when the pinned UDP port cannot be bound). A
    // single bad offer must never crash the whole proxy — that would drop
    // every other viewer and the tunnel. Contain it: fail this offer only.
    try {
      const pc = new rtc.PeerConnection(`proxy-${id}`, pcConfig);
      record.pc = pc;
      listen(id, record, pc);
      if (offer.openingTrace === true) record.opening = beginOpening(id);
      pc.setRemoteDescription(description.sdp, description.type);
      // `onLocalDescription` fires automatically with the SDP answer.
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger?.warn(`[webrtc] Session ${tag}: failed to handle offer: ${message}`);
      endPeer(id, record);
    }
    return record;
  }

  /**
   * Wire the callbacks of a new peer connection.
   *
   * @param {string} id
   * @param {Peer} record
   * @param {import("node-datachannel").PeerConnection} pc
   */
  function listen(id, record, pc) {
    const tag = tagOf(id);
    /** Whether the connection this was registered on is still this record's. */
    const isCurrent = () => peers.get(id) === record && record.pc === pc;

    // Every candidate goes into the answer.
    //
    // All candidates — both private (RFC 1918) and public (srflx) — are written
    // as they are gathered. The browser will attempt all paths in parallel and use
    // whichever connects first. Private candidates trigger Chrome's Private
    // Network Access (PNA) permission dialog once; after the user allows it
    // the connection proceeds via the local LAN path.
    pc.onLocalCandidate((candidate, mid) => {
      const kind = candidateAddrKind(candidate);
      // Log the full candidate (addr:port typ …) with its address kind so we
      // can confirm WebRTC is pinned to the mapped UDP port, see whether a
      // global IPv6 path is offered, and diagnose which routes are available.
      logger?.info(
        `[webrtc] Session ${tag}: sending ${kind} candidate: ${candidate.replace(/^a=/, "")}`
      );
      if (!isCurrent()) return;
      record.candidates.push({ candidate, sdpMid: mid });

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
              `[webrtc] Session ${tag}: symmetric NAT (delta=${nat.portDelta}) — injecting ${predicted.length} predicted srflx candidates: ${predicted.map((p) => p.port).join(",")}`
            );
            record.candidates.push(...predicted.map((p) => ({ candidate: p.candidate, sdpMid: mid })));
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger?.warn(`[webrtc] Session ${tag}: port-prediction inject failed: ${message}`);
      }
      publish(id, record);
    });

    let isGathered = false;
    pc.onGatheringStateChange((state) => {
      logger?.info(`[webrtc] Session ${tag}: gathering → ${state}`);
      if (state !== "complete" || isGathered || !isCurrent()) return;
      isGathered = true;
      reportLeftOut(id, record);
    });

    pc.onLocalDescription((sdp, type) => {
      logger?.info(`[webrtc] Session ${tag}: sending ${type}`);
      if (type !== "answer" || !isCurrent()) return;
      record.description = { type, sdp };
      const { opening } = record;
      const isFirstAnswer = opening && !opening.isAnswered;
      if (isFirstAnswer) {
        opening.isAnswered = true;
        observe("opening-witness", { ...opening.fields, link: id, phase: "signal-answer" });
      }
      publish(id, record);
      if (isFirstAnswer) observe("opening-op", { ...opening.fields, phase: "end", outcome: "success", mark: "local-installed" });
    });

    pc.onStateChange((state) => {
      logger?.[state === "failed" ? "warn" : "info"](`[webrtc] Session ${tag}: state → ${state}`);
      // On connect, log which candidate pair actually won — this is the single
      // most useful line for "did the open-port/WebRTC path work, and over
      // which route (LAN / public srflx v4 / v6)".
      if (state === "connected") {
        record.isConnected = true;
        try {
          const pair = pc.getSelectedCandidatePair();
          if (pair) {
            const fmt = (c) => `${c.type} ${c.address}:${c.port}/${c.transportType}`;
            logger?.info(
              `[webrtc] Session ${tag}: selected pair local=[${fmt(pair.local)}] remote=[${fmt(pair.remote)}]`
            );
          }
        } catch {
          // Diagnostics only — never let a logging call affect the connection.
        }
      }
      // "disconnected" is a transient state — ICE may recover on its own.
      // Only tear down on terminal states: "failed" and "closed".
      if ((state === "failed" || state === "closed") && isCurrent()) closePeer(id);
    });

    // Granular ICE-level transitions (checking → connected/failed) — finer than
    // the peer state above; pinpoints where a failing connection stalls.
    pc.onIceStateChange((state) => {
      logger?.[state === "failed" ? "warn" : "info"](`[webrtc] Session ${tag}: ICE → ${state}`);
    });

    // Browser creates the data channel — we receive it here.
    pc.onDataChannel((channel) => {
      if (!isCurrent()) {
        channel.close();
        return;
      }
      const name = channel.getLabel();
      const isName = (record.role === "control" ? CONTROL_CHANNELS : MEDIA_CHANNELS).includes(name);
      if (!isName || record.names.has(name)) {
        // The first one of a connection is named; the others are counted, so a flood writes two lines.
        if (record.refused === 0) {
          logger?.warn(`[webrtc] Session ${tag}: channel refused name=${logText(name)} reason=${isName ? "open" : "name"}`);
        }
        record.refused += 1;
        channel.close();
        return;
      }
      record.names.add(name);
      logger?.info(`[webrtc] Session ${tag}: ${record.role} channel "${name}" opened`);
      const { opening } = record;
      if (opening?.isAnswered && !opening.hasChannel) {
        // This is the native callback that accepted one channel, not the
        // browser's assertion that both of its application channels opened.
        opening.hasChannel = true;
        observe("opening-op", { ...opening.fields, phase: "milestone", mark: `${record.role}-open` });
      }
      onDataChannel(id, channel, () => { record.names.delete(name); });
    });
  }

  /**
   * An offer a server lists (`ServerStores.js`).
   *
   * @param {Offer} offer
   * @returns {Answer | null} The answer as it is now.
   */
  function takeOffer(offer) {
    const known = peers.get(offer.id);
    const record = known ?? makePeer(offer);
    record.isOffered = true;
    const { pc } = record;
    if (!pc) return record.answer;
    for (const { candidate, sdpMid } of offer.candidates) {
      const key = JSON.stringify([candidate, sdpMid]);
      if (record.taken.has(key)) continue;
      record.taken.add(key);
      try {
        pc.addRemoteCandidate(candidate, sdpMid);
      } catch (error) {
        // The first one of a peer is named; the others are counted, so a flood writes two lines.
        if (record.refusedCandidates === 0) {
          const message = error instanceof Error ? error.message : String(error);
          logger?.warn(`[webrtc] Session ${tagOf(offer.id)}: failed to add candidate: ${message}`);
        }
        record.refusedCandidates += 1;
      }
    }
    return record.answer;
  }

  /**
   * No server lists this offer any more. A live peer goes on: the page takes its offer back as soon as it is
   * connected. The record goes when the peer ends, or now if it has ended.
   *
   * @param {string} offerId
   * @returns {void}
   */
  function offerGone(offerId) {
    const record = peers.get(offerId);
    if (!record) return;
    record.isOffered = false;
    if (!record.pc) peers.delete(offerId);
  }

  /**
   * End the connection of a peer. Its record, with the answer, stays while a server lists the offer.
   *
   * @param {string} id
   * @param {Peer} record
   */
  function endPeer(id, record) {
    const { pc, refused, refusedCandidates, opening } = record;
    record.pc = null;
    if (!record.isOffered) peers.delete(id);
    if (!pc) return;
    if (opening && !opening.isAnswered) {
      observe("opening-op", { ...opening.fields, phase: "discard", outcome: "cancelled", reason: "stale-result" });
    }
    try { pc.close(); } catch { /* ignore */ }
    if (refused > 1) logger?.warn(`[webrtc] Session ${tagOf(id)}: channels refused more=${refused - 1}`);
    if (refusedCandidates > 1) logger?.warn(`[webrtc] Session ${tagOf(id)}: candidates refused more=${refusedCandidates - 1}`);
    logger?.info(`[webrtc] Session ${tagOf(id)}: peer ${id} closed`);
  }

  /**
   * Close the peer connection of one offer. Called automatically when the connection enters a terminal state.
   *
   * @param {string} peerId
   * @returns {void}
   */
  function closePeer(peerId) {
    const record = peers.get(peerId);
    if (record) endPeer(peerId, record);
  }

  /**
   * Close all peer connections and stop the shared UDP mux listener.
   *
   * @returns {void}
   */
  function dispose() {
    for (const id of [...peers.keys()]) {
      closePeer(id);
    }
    peers.clear();
    if (udpMuxListener) {
      try { udpMuxListener.stop(); } catch { /* ignore */ }
      udpMuxListener = null;
    }
  }

  /**
   * What the transport itself is doing for one connection.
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
    * @param {string} peerId
    * @returns {{ bytesSent: number, bytesReceived: number, rtt: number, pair: string, remote: { address: string, port: number } | null, state: string, iceState: string } | null}
    */
  function getTransportSnapshot(peerId) {
    const pc = peers.get(peerId)?.pc;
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

  return { takeOffer, offerGone, closeSession: closePeer, dispose, getTransportSnapshot };
}
