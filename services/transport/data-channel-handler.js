/**
 * @file WebRTC data channel request handler (proxy side).
 *
 * When a browser opens a data channel to this proxy, this handler wires up
 * message handlers that carry HTTP over it: each request triggers a call of the
 * Fastify server (`loopback-forward.js`), and the response is streamed back.
 *
 * ## Wire protocol
 *
 * A text message is an event of the message contract, in the form and with the
 * data of `contract/asyncapi.json`, or one of the kinds below that still have
 * a form of their own. Every text goes through `read` (contract/envelope.js)
 * before anything uses it; what it refuses is one `[contract] dropped` line.
 * The types here are without their prefix `courses.webauth.`.
 *
 * Browser → Proxy
 * ```
 * http.request          its body follows as frames when `bodyBytes` is not 0
 * http.cancel           ends the request its `causationid` names
 * link.ping
 * link.report           which probes the page has seen, and what it received
 * link.tunnel-unseen
 * link.sample           one transfer the page has measured
 * viewer.sync           a message of the store the page writes, or about it
 * viewing.sync          what the page asks about the proxy's store for it
 * material.sync         what the page asks about a store of a file
 * ```
 * The sender of the first valid event is the viewer of the peer connection.
 *
 * Proxy → Browser
 * ```
 * http.response         `causationid` is the request's id; its body follows as frames
 * http.cancel           an answer that broke off after its status, with the reason
 * link.echo             `causationid` is the ping's id
 * link.probe
 * viewer.sync           what the proxy asks about the page's store
 * viewing.sync          a message of the store the proxy writes for the viewer
 * material.sync         a message of a store of a file; one above 262 144 bytes goes as frames
 * ```
 *
 * The `material.sync` events of one channel go one after another, in the order
 * they were made, and each message of them, a whole event or a frame, waits
 * until the channel's queue is empty. Nothing of another type waits for them.
 *
 * Bodies are sent as BINARY data-channel messages (not JSON) in both
 * directions, to avoid the ~33% base64 overhead and the JSON encode/decode
 * cost. Each binary frame is laid out as:
 * ```
 * byte 0          flags     (bit 0: the last of its id; bit 1: an event's bytes)
 * byte 1          idLen     (length of the id in bytes)
 * bytes 2..2+N    the id of the `http.request`, or of the event (ASCII)
 * bytes 2+N..     payload   (raw body bytes, empty on the proxy's done frame;
 *                            or the next bytes of the event's text in UTF-8)
 * ```
 * A long `material.sync` event goes the same way, with bit 1 set: the bytes of
 * the frames of its id, joined, are its text. Only the proxy sends such frames.
 * Everything else is text, so either side tells the two apart by the message
 * type (string vs ArrayBuffer).
 */

/** @import { DataChannel } from 'node-datachannel' */

import { ACTUAL_TRACE_HEADER, createDropLog, FRAME_EVENT, FRAME_LAST, MAX_MESSAGE_BYTES, OPENING_GENERATION_HEADER, read, readActualContext, readOpeningGeneration,
  isOpeningId, sourceOf, write } from "../../contract/envelope.js";
import { PROBLEM_CONTENT_TYPE, problem } from "../../contract/problem.js";
import { deliveryOutcome, observeDelivery } from "../../utils/delivery-observation.js";
import { deliveryTraffic, nativeDelivery } from "./delivery-observation.js";
import { escapeLogLine } from "../../utils/logger.js";
import { createReadParts, createThreadTime } from "../../utils/thread-time.js";
import { PARTIAL_REQUEST_TTL_MS } from "./body-room.js";
import { createDeliveryProbe, PROBE_INTERVAL_MS } from "./delivery-probe.js";
import { forwardToLoopback, isTraceCheckpointAddress, isValidRequestPath } from "./loopback-forward.js";

/** What the problem of a body that has no room says beyond its `detail`; no figure of the proxy. */
const NO_MEMORY = { type: "no-capacity", reason: "memory", figures: null };

/**
 * The most body bytes of one message: a read of the local connection gives at
 * most this (libuv's stream read), so the messages the page gets keep their
 * size whichever way the answer came (65 382 bytes, measured 2026-09-12).
 */
const LONGEST_BODY_MESSAGE_BYTES = 64 * 1024;

/**
 * The most characters of a viewer's id in a line: the length at which
 * `message-contract` cuts the type and path of a dropped message
 * (`contract/envelope.js`, which does not export it).
 */
const LOGGED_VIEWER_ID_CHARACTERS = 64;

/** A viewer's id as a line holds it: cut first, then escaped so that the line stays one line. */
function viewerInLine(viewerId) {
  return escapeLogLine(viewerId.slice(0, LOGGED_VIEWER_ID_CHARACTERS));
}

/**
 * Configuration for the data channel handler.
 *
 * @typedef {Object} DataChannelHandlerOptions
 * @property {number} proxyPort
 *   Local port the proxy's Fastify HTTP server is listening on. Incoming
 *   requests are forwarded to `http://127.0.0.1:{proxyPort}`, except those
 *   `callInProcess` answers.
 * @property {((options: object) => Promise<any>) | null} [callInProcess]
 *   The web server's in-process call, which answers a `GET` under `/transcode/`.
 * @property {string} proxyId
 *   This proxy's id, the sender of every event it writes.
 * @property {Pick<import("./body-room.js").BodyRoom, "expect">} bodyRoom
 *   Says whether a body is taken. Required: without it a body is not judged.
 * @property {import("../../utils/logger.js").ProxyLogger} [logger]
 *   Optional level-aware log sink.
 * @property {ReturnType<typeof createThreadTime>} [threadTime]
 *   Readings of this thread, for the parts of the `[net-debug] sent` line.
 * @property {{ maybeCapture: (trigger: {
 *   peerId: string, tag: string, captureId: string, label: string,
 *   remote: { address: string, port: number } | null,
 *   queuedBytes: number, stuckForMs: number
 * }) => boolean, cancelCapture?: (captureId: string) => Promise<boolean> }} [witness]
 *   The packet witness (services/transport/packet-witness.js). When {@link wedgeIsCertain}
 *   says delivery has stopped, the watcher hands it the transport snapshot's
 *   remote endpoint: the ring's history is kept and a tail capture records what
 *   the wire actually does. Optional; absent means no captures are taken.
 */

/**
 * A request received over the data channel: the `data` of its `http.request`,
 * and the event's id, which names it in its frames, its answer and the log.
 *
 * @typedef {Object} DataChannelRequest
 * @property {string}  requestId
 * @property {string}  method    - HTTP method (GET, POST, …).
 * @property {string}  path      - Request path (e.g. "/api/sources").
 * @property {string}  query     - Raw query string without the leading "?".
 * @property {Record<string, string>} headers - Headers of the page; those about a connection or the framing are not passed on.
 * @property {number}  bodyBytes - Length of the body that follows as frames, 0 for none.
 */

/**
 * The object returned by {@link createDataChannelHandler}.
 *
 * @typedef {Object} DataChannelHandler
 * @property {(peerId: string, channel: DataChannel, onEnded?: () => void) => void} handleChannel
 *   Wire message handlers onto a freshly opened data channel.
 * @property {(requestId: string) => boolean} isRequestOpen
 *   Whether a request has arrived and has neither been answered whole, nor
 *   cancelled, nor lost its channel. One whose body is arriving is open.
 */

/**
 * How long a wedge must hold before the packet witness is asked for evidence.
 *
 * Derived per connection rather than chosen, because a chosen number is what
 * cost the two field captures their onset: the previous rule waited a flat 30 s
 * and the recording therefore began half a minute after the interesting part.
 *
 * Three quantities, all measured on this connection:
 *
 *   the queue's own drain time — `queuedBytes / bytesPerSecond`, how long a
 *   healthy channel would need to clear what is sitting in it, at the best rate
 *   this very connection has been seen to move bytes at;
 *
 *   the longest this connection has EVER paused while healthy — an ordinary
 *   retransmission timeout stops the accepted-byte counter dead for as long as
 *   it lasts, because a full send buffer accepts nothing, and a link with loss
 *   does that routinely. The longest such pause already observed here is what
 *   the link's own behaviour says a legitimate pause looks like;
 *
 *   the interval at which we offer bytes at all — the delivery probe hands
 *   every channel a message every {@linkcode PROBE_INTERVAL_MS}, so in health
 *   the accepted-byte counter cannot stand still for longer than that.
 *
 * A wedge is certain once ALL of them have passed with the counter unmoved.
 * Without a rate there is nothing to divide by, and the function says so
 * instead of guessing.
 *
 * @param {{ queuedBytes: number, bytesPerSecond: number, flatForMs: number, longestHealthyFlatMs?: number }} state
 * @returns {{ certain: boolean, needMs: number | null }}
 */
export function wedgeIsCertain({ queuedBytes, bytesPerSecond, flatForMs, longestHealthyFlatMs = 0 }) {
  if (!(bytesPerSecond > 0)) {
    return { certain: false, needMs: null };
  }
  const drainMs = (Math.max(queuedBytes, 0) / bytesPerSecond) * 1000;
  const needMs = Math.max(drainMs, longestHealthyFlatMs, PROBE_INTERVAL_MS);
  return { certain: flatForMs >= needMs, needMs };
}

/**
 * Watch one channel's send queue and, when it stops draining, say WHY.
 *
 * A channel that is open, keeps accepting requests and delivers nothing was
 * seen in the field 2026-08-06: the queue grew from 214 049 to 239 731 bytes in
 * fourteen seconds and never fell, while every layer above reported success —
 * the route answered in 15 ms, the handler sent 378 bytes, the channel was
 * open. The viewer sat in front of a spinner for eleven minutes.
 *
 * `bufferedAmount` alone cannot say why: it only proves the bytes are still
 * OURS. The transport counters can, and this is the table the snapshot is read
 * against — written down in advance so the answer is a reading, not an opinion:
 *
 *   bytesSent rising, queue rising    → packets leave, nothing acknowledges
 *                                       them: the return path is broken.
 *   bytesSent flat, queue rising      → SCTP is not transmitting: the peer's
 *                                       receive window is shut or congestion
 *                                       control has collapsed.
 *   bytesReceived rising either way   → the peer is alive and its packets do
 *                                       reach us; the failure is one-way.
 *   both flat                         → nothing crosses at all.
 *
 * Sampled every second; reported only once the queue has failed to fall for
 * {@link SEND_QUEUE_STUCK_MS}, then every second while it lasts, so the trend
 * of every counter is in the log rather than one snapshot of it.
 *
 * @param {string} peerId
 * @param {string} tag
 * @param {string} label
 * @param {DataChannel} channel
 * @returns {() => void} Stops the watch.
 */
function makeSendQueueWatcher({ logger, getTransportSnapshot, witness, usrsctpState, onConnectionGone, observeTransport }) {
  // Every channel of one connection reads the SAME transport counters — the
  // snapshot describes the peer connection, not the channel — so the heartbeat
  // belongs to the connection and is printed once for it. Printed per channel
  // it produced two byte-for-byte identical lines (measured 2026-08-14:
  // `sent=5153491` under both "proxy" and "proxy-control"), which read as two
  // independent readings agreeing and made the second channel invisible: the
  // one thing that IS per channel, its queue depth, was the only real
  // difference and it was buried in a line that looked like a duplicate.
  //
  // peerId → the channels currently open on that connection, and when it was
  // last reported. Channels are keyed by the channel OBJECT, not by its label:
  // a label is whatever the peer chose and two channels can carry the same one
  // (or none, where `getLabel` is missing and both fall back to "?"), and a
  // Map keyed on that would let one channel evict the other and then, on
  // closing, delete the survivor's entry. `captureStarted` rides on the same
  // record: both channels of one wedged connection must ask the witness once,
  // not once per channel.
  /** @type {Map<string, { channels: Map<DataChannel, string>, at: number, previous: object | null, unknown: number, captureStarted: boolean, captureId: string | null, captureChannel: DataChannel | null, captureSequence: number }>} */
  const connections = new Map();

  /**
   * What each channel of a connection is holding, right now.
   *
   * @param {Map<DataChannel, string>} channels
   * @returns {string} `label:NB` per channel, in the order they opened.
   */
  const queueDepths = (channels) => {
    const parts = [];
    for (const [openChannel, channelLabel] of channels) {
      let depth = -1;
      try {
        depth = typeof openChannel.bufferedAmount === "function" ? openChannel.bufferedAmount() : 0;
      } catch {
        depth = -1;
      }
      parts.push(`${escapeLogLine(channelLabel)}:${depth}B`);
    }
    return parts.join(" ");
  };

  /**
   * What this connection is getting away, for whoever else needs it.
   *
   * The delivery probe judges a late probe against the queue ahead of it, and
   * the queue's drain time needs a rate. It is measured here already, once a
   * second, so it is read from here rather than measured twice.
   *
   * @param {string} peerId
   * @returns {{ bytesPerSecond: number, rttMs: number } | null}
   */
  const readDelivery = (peerId) => {
    const connection = connections.get(peerId);
    if (!connection) {
      return null;
    }
    return {
      bytesPerSecond: connection.bytesPerSecond,
      rttMs: Number(connection.previous?.rtt) || 0
    };
  };

  /**
   * Update the browser-side channel byte counter for a connection.
   *
   * The transport's `bytesReceived` advances on SACKs (140 B/s on a wedged
   * association) even though every data channel is flat — so it gives a false
   * "peer still sending" through every other tick (field 2026-09-06: 6 h 50 min
   * wedge, `flowing`/`association-stopped` alternating every 500 ms). Channel
   * counters are in the same `link.report` and are flat on a wedge.
   *
   * @param {string} peerId
   * @param {object} report - The `report` of a `link.report`.
   * @returns {void}
   */
  const noteBrowserReport = (peerId, report) => {
    const connection = connections.get(peerId);
    if (!connection) return;
    let total = 0;
    let hasBytes = false;
    for (const { bytes } of Object.values(report.channels)) {
      if (bytes !== null) {
        total += bytes;
        hasBytes = true;
      }
    }
    if (hasBytes) {
      connection.browserChannelBytes = total;
    }
  };

  /**
   * @param {string} peerId
   * @param {string} tag
   * @param {string} label
   * @param {DataChannel} channel
   * @returns {() => void} Stops the watch.
   */
   const watchSendQueue = (peerId, tag, label, channel) => {
    const logLabel = escapeLogLine(label);
    let lowestSinceDrain = Number.POSITIVE_INFINITY;
    let stuckSince = 0;
    let previous = null;
    // The peer's byte count when this queue stopped falling. What separates a
    // wedge from an ordinary dead connection is that the far end keeps sending
    // throughout — measured across the whole wedge window rather than sampled
    // in a one-second slice, because the browser polls every 1.5 s and plenty
    // of individual seconds are legitimately empty.
    let receivedWhenStuck = -1;
    // Per CHANNEL, not per connection: `proxy-control` and `proxy-fast` hold an
    // empty queue in health and tick every second, so a flag shared with them
    // would be cleared a second after the wedged channel set it and the line
    // would print for every second of a 54-minute episode.
    let wedgeSaid = false;
    let lastStuckLogAt = 0;
    let connection = connections.get(peerId);
    if (!connection) {
      connection = {
        channels: new Map(),
        at: 0,
        previous: null,
        unknown: 0,
        captureStarted: false,
        captureId: null,
        captureChannel: null,
        captureSequence: 0,
        // The accepted-byte counter and when it last moved, plus the rate it
        // was moving at. `wedgeIsCertain` divides the queue by that rate.
        rateAt: 0,
        sentAt: 0,
        sentBytes: 0,
        bytesPerSecond: 0,
        longestHealthyFlatMs: 0,
        // Browser-side channel bytes (sum of report.channels[].bytes). Transport's
        // bytesReceived advances on SACKs (140 B/s on a wedge) and gives a false
        // "peer still sending" every other tick — channel bytes are flat on a wedge.
        browserChannelBytes: 0,
        browserChannelBytesAtStuck: -1
      };
      connections.set(peerId, connection);
    }
    connection.channels.set(channel, label);
    /** @type {ReturnType<typeof setInterval> | null} */
    let timer = null;
    let stopped = false;
    // Record the wire for as long as this channel is open. Held here rather
    // than beside `onClosed`, because `onClosed` does not always come — a peer
    // connection can die without it — and the watch below already ends itself
    // when the transport stops answering. A hold that outlives its channel
    // would leave tcpdump writing on an idle proxy for the life of the process.
    witness?.holdRing?.();
    /**
     * End this channel's watch and let go of its entry.
     *
     * @returns {void}
     */
    const stop = (because = "the transport stopped answering") => {
      if (stopped) {
        return;
      }
      stopped = true;
      witness?.releaseRing?.();
      if (connection.captureChannel === channel) {
        if (connection.captureId) {
          void witness?.cancelCapture?.(connection.captureId);
        }
        connection.captureStarted = false;
        connection.captureId = null;
        connection.captureChannel = null;
      }
      if (timer) {
        clearInterval(timer);
      }
      connection.channels.delete(channel);
      // Only if the map still holds THIS record: a late stop, after the same
      // peer id has been reused and a new record made for it, must not evict
      // the live one.
      if (connection.channels.size === 0 && connections.get(peerId) === connection) {
        connections.delete(peerId);
        // Every channel of this connection is down, so the person on it is
        // gone. This is the SECOND way that becomes known, and it exists
        // because the first does not always come: a peer connection can die
        // without `onClosed`, which is why this watch was written in the first
        // place.
        onConnectionGone?.(peerId, because);
      }
    };
    // Independent of the queue: the transport's own counters, sampled for as
    // long as the channel is open. The queue was the wrong thing to watch —
    // field 2026-08-06, a 9.26 MB segment was accepted by the transport with
    // `maxBuffered=0 bufferedAtEnd=0`, reported as sent at 274 Mbit/s, and
    // never arrived; everything the proxy sent from that moment on was lost the
    // same way while requests kept coming the other direction. With nothing
    // queued this watcher never woke, so the one question that matters — did
    // those bytes leave the machine — has no answer in the log. It does now.
    // A connection the transport no longer knows about is gone, whatever the
    // channel says. `onClosed` is the ordinary way this watch ends, and it does
    // not always come — a peer connection can die without it, leaving the timer
    // and this channel's entry behind for the life of the process.
    //
    // The count is kept on the CONNECTION: exactly one channel enters the
    // heartbeat branch per interval, so a per-channel count would advance only
    // on that channel's turn and the teardown would take three heartbeats per
    // channel rather than three in total.
    timer = setInterval(() => {
      const sampledAt = Date.now();
      // Whichever channel's timer arrives first past the interval reports for
      // the whole connection; the others find the timestamp already moved and
      // skip. So the line appears once however many channels are open.
      if (sampledAt - connection.at >= TRANSPORT_HEARTBEAT_MS) {
        connection.at = sampledAt;
        const snapshot = getTransportSnapshot?.(peerId) ?? null;
        connection.unknown = snapshot ? 0 : connection.unknown + 1;
        if (connection.unknown >= TRANSPORT_UNKNOWN_HEARTBEATS) {
          // THE SECOND DETECTOR, and it is the one that has to work: `onClosed`
          // does not always come — a peer connection can die without it — and
          // presence is the connection and nothing else, so nothing else will
          // ever say these people have gone. Until now this ended the watch and
          // left them registered for the life of the process, holding the
          // outputs they were watching.
          // Named for what it is: the watcher is handed this, it does not
          // hold the registry. Written as a bare `connectionGone` it was a
          // reference to a function of the FACTORY, which is not in scope here,
          // so the one detector that has to work threw a `ReferenceError`
          // inside its own timer instead of releasing the viewer.
          onConnectionGone?.(peerId, "the transport stopped answering");
          stop();
          return;
        }
        if (snapshot) {
          observeTransport?.(peerId, snapshot);
          const sent = connection.previous ? snapshot.bytesSent - connection.previous.bytesSent : null;
          const received = connection.previous
            ? snapshot.bytesReceived - connection.previous.bytesReceived
            : null;
          connection.previous = snapshot;
          logger?.info(
            `[dc-transport] ${tag} sent=${snapshot.bytesSent}` +
            `${sent === null ? "" : ` (+${sent})`} received=${snapshot.bytesReceived}` +
            `${received === null ? "" : ` (+${received})`} queued[${queueDepths(connection.channels)}] ` +
            `rtt=${snapshot.rtt}ms pc=${snapshot.state} ice=${snapshot.iceState} pair=${escapeLogLine(snapshot.pair)}`
          );
        }
      }
      // The rate this connection accepts bytes at, and how long that counter
      // has stood still — both measured every second, whatever the queue is
      // doing, because the rate has to come from the HEALTHY stretch that
      // precedes a wedge. One channel updates it for the whole connection.
      if (sampledAt - connection.rateAt >= SEND_QUEUE_SAMPLE_MS) {
        connection.rateAt = sampledAt;
        const snapshot = getTransportSnapshot?.(peerId) ?? null;
        const sentNow = Number(snapshot?.bytesSent);
        if (Number.isFinite(sentNow) && sentNow >= 0) {
          if (connection.sentAt === 0 || sentNow < connection.sentBytes) {
            // First reading, or the counter went backwards — a fresh peer
            // connection reusing this peer id. Either way the old baseline
            // describes a transport that no longer exists, so start over
            // rather than measure a pause against it for ever.
            connection.sentBytes = sentNow;
            connection.sentAt = sampledAt;
          } else if (sentNow > connection.sentBytes) {
            const seconds = (sampledAt - connection.sentAt) / 1000;
            if (seconds > 0) {
              // The BEST rate this connection has shown, not the latest one.
              // The latest is usually the quietest: with the browser's buffer
              // full nothing is requested for tens of seconds and the only
              // traffic is the probe, a few hundred bytes a second. Dividing a
              // queue by that gives hours, and the wedge would never be called.
              const rate = (sentNow - connection.sentBytes) / seconds;
              if (rate > connection.bytesPerSecond) {
                connection.bytesPerSecond = rate;
              }
            }
            // How long the counter stood still before this advance. While the
            // queue is draining that pause was legitimate, so it is the link's
            // own answer to "how long may a healthy pause be".
            const pausedMs = sampledAt - connection.sentAt;
            if (stuckSince === 0 && pausedMs > connection.longestHealthyFlatMs) {
              connection.longestHealthyFlatMs = pausedMs;
            }
            connection.sentBytes = sentNow;
            connection.sentAt = sampledAt;
          }
        }
      }
      let queued = 0;
      try {
        queued = typeof channel.bufferedAmount === "function" ? channel.bufferedAmount() : 0;
      } catch {
        return;
      }
      if (queued === 0 || queued < lowestSinceDrain) {
        lowestSinceDrain = queued;
        stuckSince = 0;
        previous = null;
        receivedWhenStuck = -1;
        connection.browserChannelBytesAtStuck = -1;
        wedgeSaid = false;
        // The queue moved, so whatever was called a wedge has cleared. Let a
        // later one be recorded too: one mistaken call must not spend the
        // connection's only capture.
        if (connection.captureChannel === channel) {
          if (connection.captureId) {
            void witness?.cancelCapture?.(connection.captureId);
          }
          connection.captureStarted = false;
          connection.captureId = null;
          connection.captureChannel = null;
        }
        return;
      }
      const now = Date.now();
      if (stuckSince === 0) {
        stuckSince = now;
        return;
      }
      const snapshot = getTransportSnapshot?.(peerId) ?? null;
      if (!snapshot) {
        if (now - stuckSince >= SEND_QUEUE_STUCK_MS && now - lastStuckLogAt >= 30_000) {
          lastStuckLogAt = now;
          logger?.warn(`[dc] Session ${tag} "${logLabel}": send queue stuck at ${queued}B for ` +
            `${Math.round((now - stuckSince) / 1000)}s — no transport to ask`);
        }
        return;
      }
      const sentDelta = previous ? snapshot.bytesSent - previous.bytesSent : null;
      const recvDelta = previous ? snapshot.bytesReceived - previous.bytesReceived : null;
      previous = snapshot;
      if (receivedWhenStuck < 0) {
        receivedWhenStuck = snapshot.bytesReceived;
      }
      if (connection.browserChannelBytesAtStuck < 0) {
        connection.browserChannelBytesAtStuck = connection.browserChannelBytes;
      }
      // The periodic line waits for {@link SEND_QUEUE_STUCK_MS}, because a
      // queue that has merely not fallen for a second is ordinary and a line a
      // second for it is noise. The WEDGE below does not wait for it: its own
      // condition already says how long this queue may legitimately take, and
      // on a fast link that is under a second. Holding the evidence back for a
      // fixed five seconds would repeat, in miniature, the mistake that left
      // both field captures without an onset in them.
      // Rate-limit to 30 s — field 2026-09-06 printed 49 295 lines (31 % of log)
      // for one 6 h 50 min wedge, one line per second per channel.
      if (now - stuckSince >= SEND_QUEUE_STUCK_MS && now - lastStuckLogAt >= 30_000) {
        lastStuckLogAt = now;
        logger?.warn(
          `[dc] Session ${tag} "${logLabel}": send queue stuck at ${queued}B for ` +
            `${Math.round((now - stuckSince) / 1000)}s — transport ` +
            `sent=${snapshot.bytesSent}${sentDelta === null ? "" : ` (+${sentDelta})`} ` +
            `received=${snapshot.bytesReceived}${recvDelta === null ? "" : ` (+${recvDelta})`} ` +
            `rtt=${snapshot.rtt}ms pc=${snapshot.state} ice=${snapshot.iceState} pair=${escapeLogLine(snapshot.pair)}`
        );
      }
      // Roadmap item 11: ask for the packet-level truth the moment the wedge is
      // CERTAIN, not after a chosen delay. The three facts below are not
      // ambiguous together — the queue has not fallen, the accepted-byte
      // counter has not moved for longer than the queue's own drain time at
      // this link's own speed, and the peer is still sending. The previous
      // rule's flat 30 s is what left both field captures with no onset in
      // them. One attempt per connection — the witness applies its own
      // single-flight and cooldown rules after that.
      const flatForMs = connection.sentAt === 0 ? 0 : now - connection.sentAt;
      const verdict = wedgeIsCertain({
        queuedBytes: queued,
        bytesPerSecond: connection.bytesPerSecond,
        flatForMs,
        longestHealthyFlatMs: connection.longestHealthyFlatMs
      });
      const hasBrowserBytes = Number.isFinite(connection.browserChannelBytes) && connection.browserChannelBytesAtStuck >= 0;
      const peerStillSending = hasBrowserBytes
        ? connection.browserChannelBytes > connection.browserChannelBytesAtStuck
        : snapshot.bytesReceived > receivedWhenStuck;
      if (verdict.certain && peerStillSending && !wedgeSaid) {
        wedgeSaid = true;
        logger?.warn(
          `[dc] Session ${tag} "${logLabel}": delivery has stopped — ${queued}B queued, ` +
          `accepted-byte counter unmoved for ${Math.round(flatForMs / 1000)}s against the ` +
          `${(verdict.needMs / 1000).toFixed(1)}s this queue needs at the ` +
          `${(connection.bytesPerSecond / 1024).toFixed(0)} KB/s last measured here, ` +
          "and the peer is still sending"
        );
      }
      if (
        witness &&
        !connection.captureStarted &&
        verdict.certain &&
        peerStillSending
      ) {
        connection.captureStarted = true;
        const captureId = `${peerId}:send-queue:${++connection.captureSequence}`;
        connection.captureId = captureId;
        connection.captureChannel = channel;
        const started = witness.maybeCapture({
          peerId,
          tag,
          captureId,
          label,
          remote: snapshot.remote ?? null,
          queuedBytes: queued,
          stuckForMs: now - stuckSince
        });
        if (!started) {
          connection.captureStarted = false;
          connection.captureId = null;
          connection.captureChannel = null;
        }
      }
      if (usrsctpState && verdict.certain && peerStillSending) {
        // Its own single-flight and cooldown, independent of the witness's —
        // one gdb attach per wedge is enough, and a refusal here (already
        // read, cooling down) costs nothing to retry on the next tick.
        usrsctpState.maybeRead(
          `send queue stuck ${queued}B, accepted-byte counter unmoved ${Math.round(flatForMs / 1000)}s`
        );
      }
    }, SEND_QUEUE_SAMPLE_MS);

    if (typeof timer.unref === "function") {
      timer.unref();
    }
    return stop;
  };

  return { watchSendQueue, readDelivery, noteBrowserReport };
}

/**
 * Create a handler for incoming WebRTC data channels.
 *
 * @param {DataChannelHandlerOptions} options
 * @returns {DataChannelHandler}
 */
import { performance } from "node:perf_hooks";

/**
 * Build one frame, of a body or of an event: `[flags(1)][idLen(1)][id][payload]`.
 *
 * One allocation and one copy. The previous version made two of each — a copy
 * of the chunk into a `Buffer`, then a `concat` that copied it again into the
 * frame — which measured 75.9 ms per 13 MB segment on the field host against
 * 40.0 ms this way, and allocated ~600 extra buffers over a segment's 208
 * chunks. One copy is the floor: chunks arrive from a web stream that allocates
 * them itself, so there is no buffer of ours to read them into.
 *
 * @param {Buffer} idBytes - The id of the request or of the event, already encoded.
 * @param {Uint8Array | null} bytes - Payload, or nothing for the done frame.
 * @param {boolean} done
 * @param {boolean} [isEvent] - Whether the bytes are those of an event.
 * @returns {Buffer}
 */
export function encodeFrame(idBytes, bytes, done, isEvent = false) {
  const payloadLength = bytes?.length ?? 0;
  const frame = Buffer.allocUnsafe(2 + idBytes.length + payloadLength);
  frame[0] = (done ? FRAME_LAST : 0) | (isEvent ? FRAME_EVENT : 0);
  frame[1] = idBytes.length;
  idBytes.copy(frame, 2);
  if (payloadLength > 0) {
    frame.set(bytes, 2 + idBytes.length);
  }
  return frame;
}

/**
 * Reshapes a body into messages of `sizeBytes` each, handing every finished one
 * to `sendOne`. A size of zero passes each piece it is given through untouched;
 * the caller gives it at most {@link LONGEST_BODY_MESSAGE_BYTES} at a time, and
 * the field's reads of a connection came as 10 657 210 bytes over 163 messages,
 * so 65 382 each, measured 2026-09-12.
 *
 * Only the SIZE changes: the same bytes reach the far end in the same order,
 * over the same channel. That is what makes a comparison between two sizes a
 * comparison of one thing, and it is why the wedge's dependence on the size can
 * be measured at all — the wedge of 2026-09-12 arrived in the middle of one
 * message, with 63 % of a segment on the wire and then nothing.
 *
 * @param {(bytes: Uint8Array) => void} sendOne - Given each finished message.
 * @param {number}                      sizeBytes - 0 to leave reads as they are.
 * @returns {{ push: (bytes: Uint8Array) => number, flush: () => number }}
 *   Both answer how many messages they sent, so a caller counting messages
 *   counts messages rather than body reads.
 */
export function bodySender(sendOne, sizeBytes) {
  if (!(sizeBytes > 0)) {
    return {
      push(bytes) {
        sendOne(bytes);
        return 1;
      },
      flush() {
        return 0;
      }
    };
  }
  /** @type {Uint8Array[]} */
  let held = [];
  let heldBytes = 0;
  const release = () => {
    const message = held.length === 1 ? held[0] : Buffer.concat(held);
    held = [];
    heldBytes = 0;
    sendOne(message);
  };
  return {
    push(bytes) {
      let sent = 0;
      let offset = 0;
      while (offset < bytes.length) {
        const take = Math.min(sizeBytes - heldBytes, bytes.length - offset);
        held.push(bytes.subarray(offset, offset + take));
        heldBytes += take;
        offset += take;
        if (heldBytes === sizeBytes) {
          release();
          sent += 1;
        }
      }
      return sent;
    },
    flush() {
      if (heldBytes === 0) return 0;
      release();
      return 1;
    }
  };
}

export function createDataChannelHandler({
  proxyPort,
  proxyId,
  logger,
  bodyRoom,
  threadTime = createThreadTime(),
  getTransportSnapshot,
  witness,
  // Reads usrsctp's own association state (services/transport/usrsctp-state.js) the
  // moment a wedge is declared, from either detector below. Optional: a host
  // without gdb simply never gets a reading, same as the witness without
  // tcpdump.
  usrsctpState,
  // Presence, both directions. A viewer is present because their connection
  // is, and gone because it went — which is a fact about the PERSON and reaches
  // every output they were watching at once. Before this, nothing anywhere
  // released a viewer when their connection closed: the only exits were the
  // browser's own `release` and a silence long enough to be called an absence.
  onViewerPresent = () => {},
  onViewerGone = () => {},
  // A viewer's page asked the server whether it lists this proxy and was told
  // it does not. A hint, never a fact: it carries no field this layer reads and
  // is handed on with the connection's log tag alone, to whoever owns the tunnel, which
  // checks it by pinging the server.
  onTunnelUnseen = () => {},
  // An event of a viewer's store or of the proxy's store for them, with the
  // connection the stores send on: one object per channel. Then the end of it.
  onStoreEvent = () => {},
  onStoreClosed = () => {},
  // The page has cancelled a request. Told for every one, also when the answer
  // has been sent whole: what was noted for it is somebody else's.
  onRequestCancelled = () => {},
  // What a transfer has carried, as the viewer's page measured it.
  onLinkSample = () => {},
  // End a whole peer connection: a store on it was refused.
  closeConnection = () => {},
  // The web server's in-process call, which answers a `GET` under `/transcode/`
  // without a connection (`loopback-forward.js`). Without it every request
  // uses one.
  callInProcess = null,
  openingTrace,
  // The size of one data-channel message carrying body bytes. Zero keeps the
  // parts the send loop hands over, at most 64 KiB; the field's reads of a
  // connection came as 65 382 bytes — 10 657 210 over 163 chunks, measured
  // 2026-09-12. It is settable because
  // that day's wedge arrived in the MIDDLE of one message (63 % of a segment
  // on the wire, then nothing), and whether the fault depends on the size is
  // the one branch no capture has been able to close.
  sendChunkBytes = 0
}) {
  const source = sourceOf("proxies", proxyId);
  /**
   * What each peer connection's incoming messages are judged by, one for all
   * its channels: who sends on it, any viewer until its first valid event says
   * which, and the bounded log of what was dropped; by channel, the
   * connections made for the stores; and `endings`, which holds, for each of
   * its open channels, what ends the requests of that channel.
   *
   * @type {Map<string, { sender: string, drops: ReturnType<typeof createDropLog>, stores: Map<DataChannel, object>,
   *   endings: Set<() => void> }>}
   */
  const peers = new Map();

  /**
   * The viewer on each connection, by the connection's peer id. One
   * connection has one sender.
   *
   * ONE PERSON MAY BE ON TWO CONNECTIONS AT ONCE: the page raises a second
   * connection before it lets go of the first when the first stops delivering,
   * and it may then keep the first and close the second, or the reverse. So a
   * viewer is gone only when no connection carries them.
   *
   * @type {Map<string, string>}
   */
  const viewersOnConnection = new Map();
  /**
   * The connections a viewer is still named on, oldest first.
   *
   * @param {string} consumerId
   * @returns {string[]}
   */
  function connectionsCarrying(consumerId) {
    return [...viewersOnConnection].filter(([, viewer]) => viewer === consumerId).map(([peerId]) => peerId);
  }

  /**
   * This connection has gone, and with it everyone it was the last to carry.
   *
   * Said once per connection: a second call after the entry is removed must not
   * announce departures a second time, and the two detectors below — the close
   * event and the transport's own counters — can both fire for one death.
   *
   * @param {string} peerId
   * @param {string} because
   * @returns {void}
   */
  function connectionGone(peerId, because) {
    deliveryProbe.forget(peerId);
    const peer = peers.get(peerId);
    // No close event may ever come for its channels, and a request that waits
    // for one of them to drain would keep the memory promised to its body.
    for (const endChannel of peer?.endings ?? []) endChannel();
    for (const channel of [...(peer?.stores.keys() ?? [])]) endStores(peer, channel);
    peer?.drops.close();
    peers.delete(peerId);
    const consumerId = viewersOnConnection.get(peerId);
    if (!viewersOnConnection.delete(peerId)) {
      return;
    }
    const still = connectionsCarrying(consumerId);
    const logViewer = viewerInLine(consumerId);
    if (still.length > 0) {
      logger?.info(
        `[dc] Session ${peerId.slice(0, 8)}: viewer ${logViewer} stays — still on ` +
          `${still.map((id) => id.slice(0, 8)).join(", ")} (${because})`
      );
      return;
    }
    logger?.info(`[dc] Session ${peerId.slice(0, 8)}: viewer ${logViewer} left — ${because}`);
    try {
      onViewerGone(consumerId, because);
    } catch {
      // A viewer failing to be let go must not break the closing of the connection.
    }
  }

  /**
   * Record who is on a connection, at their first valid event there.
   *
   * It is what lets a closed connection say that a PERSON has gone rather than
   * that one output lost a request. The name is the page's, not the
   * connection's: it is made once per page and stays when the page connects
   * again under a running player. A name made here would make one person two the
   * first time that happened, each with their own position.
   *
   * @param {string} peerId
   * @param {string} viewerId
   * @returns {void}
   */
  function noteViewer(peerId, viewerId) {
    if (viewersOnConnection.has(peerId)) {
      return;
    }
    viewersOnConnection.set(peerId, viewerId);
    logger?.info(`[dc] Session ${peerId.slice(0, 8)}: viewer ${viewerInLine(viewerId)} is on this connection`);
    onViewerPresent(viewerId);
  }

  /**
   * The `material.sync` events of one channel: sent one after another in the order they were made, each message of
   * them, a whole event or a frame, when the channel's queue is empty. A change must not overtake the whole store it
   * changes, and at most one message of them lies in the library's queue in front of an answer of another type.
   *
   * @param {DataChannel} channel
   * @returns {{ add: (subject: string, event: { id: string, text: string }) => void,
   *   inTurn: (subject: string, answer: () => void, most: number, isAnew?: boolean) => void,
   *   forget: (subject: string) => void, end: () => void }}
   */
  function materialQueueOn(channel) {
    /**
     * What waits for its turn: an event of which nothing is sent yet, or a question of the page, whose answer is made
     * when its turn comes.
     *
     * @type {Array<{ subject: string, id?: string, text?: string, answer?: () => void }>}
     */
    const waiting = [];
    /** Where the answer to the question that has its turn is put; null outside one. @type {object[] | null} */
    let made = null;
    const ending = new AbortController();
    let isSending = false;
    let givenUp = 0;

    /** The channel can be sent nothing more: nothing is sent again, the page asks for what it lacks. */
    const end = () => {
      givenUp += waiting.splice(0).length;
      ending.abort();
    };

    /** @returns {boolean} Whether the channel took it; when not, it is closing and the queue ends. */
    const hand = (send) => {
      try {
        send();
        return true;
      } catch {
        end();
        return false;
      }
    };

    /** One event, begun when the channel's queue is empty, to its last frame. */
    async function sendOne({ id, text }) {
      const length = Buffer.byteLength(text);
      if (length <= MAX_MESSAGE_BYTES) {
        hand(() => channel.sendMessage(text));
        return;
      }
      const bytes = Buffer.from(text);
      const idBytes = Buffer.from(id, "ascii");
      const count = Math.ceil(length / EVENT_FRAME_BYTES);
      const startedAt = performance.now();
      let sent = 0;
      while (sent < count) {
        if (sent > 0) await waitForBufferDrain(channel, ending.signal);
        if (ending.signal.aborted) break;
        const at = sent * EVENT_FRAME_BYTES;
        const frame = encodeFrame(idBytes, bytes.subarray(at, at + EVENT_FRAME_BYTES), sent === count - 1, true);
        if (!hand(() => channel.sendMessageBinary(frame))) break;
        sent += 1;
      }
      logger?.info(`[sync] framed type=material.sync bytes=${length} frames=${sent} ` +
        `ms=${Math.round(performance.now() - startedAt)} queued=${waiting.length + givenUp}` +
        (sent < count ? " ended=closed" : ""));
    }

    /** The answer to a question, made now. What a question of a page throws ends that question, not the process. */
    function answerTo({ answer }) {
      made = [];
      try {
        answer();
      } catch (error) {
        logger?.warn(`[sync] left out type=material.sync fact=question reason=${error?.message ?? error}`);
      }
      const events = made;
      made = null;
      return events;
    }

    async function sendWaiting() {
      isSending = true;
      while (waiting.length > 0) {
        // Waited for before the turn is taken, so that nothing of a store left meanwhile is begun.
        await waitForBufferDrain(channel, ending.signal);
        if (ending.signal.aborted || waiting.length === 0) continue;
        const next = waiting.shift();
        for (const event of next.answer ? answerTo(next) : [next]) await sendOne(event);
      }
      isSending = false;
    }

    /** Takes out of the queue what has not been begun and is of this kind. */
    const drop = (isDropped) => {
      for (let at = waiting.length - 1; at >= 0; at -= 1) {
        if (isDropped(waiting[at])) waiting.splice(at, 1);
      }
    };

    /** Puts something at the end of the queue. */
    const enqueue = (one) => {
      waiting.push(one);
      if (!isSending) void sendWaiting();
    };

    return {
      add(subject, { id, text }) {
        if (ending.signal.aborted) return;
        if (made) made.push({ subject, id, text });
        else enqueue({ subject, id, text });
      },
      /**
       * A question of the page to a store. It waits for its turn; one of a store that has `most` waiting is dropped. One
       * that begins anew drops those of its store first: they are of a replica the page has closed.
       *
       * @param {string} subject - The id of the store.
       * @param {() => void} answer - Sends the answer, from the store as it is then.
       * @param {number} most - As many as a page that keeps to the library has open (`contract/replica.js`).
       * @param {boolean} [isAnew] - The first question of a replica (`contract/replica.js`).
       */
      inTurn(subject, answer, most, isAnew = false) {
        if (ending.signal.aborted) return;
        if (isAnew) drop(one => one.subject === subject && one.answer);
        if (waiting.filter(one => one.subject === subject && one.answer).length >= most) {
          logger?.info("[sync] left out type=material.sync fact=question reason=bound");
          return;
        }
        enqueue({ subject, answer });
      },
      /** Nothing of a store that is left is sent; an event already begun is sent to its last frame. */
      forget(subject) {
        drop(one => one.subject === subject);
      },
      end
    };
  }

  /**
   * The connection the stores send on over this channel, made at its first
   * event of a store.
   *
   * @param {string} peerId
   * @param {{ stores: Map<DataChannel, object> }} peer
   * @param {DataChannel} channel
   * @returns {{ send: (event: { type: string, subject: string, data: unknown[] }) => void,
   *   forget: (subject: string) => void, end: () => void, close: () => void }}
   */
  function storesOn(peerId, peer, channel) {
    let connection = peer.stores.get(channel);
    if (!connection) {
      const material = materialQueueOn(channel);
      connection = {
        send: ({ type, subject, data }) => {
          if (type === "material.sync") {
            material.add(subject, write("material.sync", source, data, { subject }));
            return;
          }
          sendEvent(channel, type === "viewer.sync"
            ? write("viewer.sync", source, data, { subject })
            : write("viewing.sync", source, data, { subject }));
        },
        inTurn: material.inTurn,
        forget: material.forget,
        end: material.end,
        close: () => closeConnection(peerId)
      };
      peer.stores.set(channel, connection);
    }
    return connection;
  }

  /** The stores can send nothing more over this channel. */
  function endStores(peer, channel) {
    const connection = peer.stores.get(channel);
    if (!peer.stores.delete(channel)) return;
    connection.end();
    onStoreClosed(connection);
  }

  /** Request id → its ASCII bytes; see {@link requestIdBytes}. */
  const requestIdCache = new Map();
  /** Channel-scoped requests cannot be cancelled by a different connection. */
  const activeRequests = new WeakMap();
  /** The ids of every request that is open, on any channel; see `isRequestOpen`. */
  const openRequests = new Set();

  // This consumes the watcher's existing association heartbeat; it starts
  // no timer and observes no unrelated connection or per-request native bytes.
  function observeTransport(peerId, snapshot) {
    const peer = peers.get(peerId);
    if (!peer?.tracedRequests) return;
    const association = peer.deliveryAssociation;
    for (const [direction, bytes] of [["up", snapshot.bytesReceived], ["down", snapshot.bytesSent]]) {
      if (!Number.isSafeInteger(bytes) || bytes < 0) continue;
      const counters = peer.deliveryCounters ??= new Map();
      const prior = counters.get(direction);
      const counter = prior ?? crypto.randomUUID();
      openingTrace.stream.write("delivery-counter", { layer: "native-aggregate", direction, bytes, association, counter,
        mark: prior ? "sample" : "first", traffic: "unassigned" });
      counters.set(direction, counter);
    }
  }

  // Transport delivery observations used to report link quality.
  const { watchSendQueue, readDelivery, noteBrowserReport } = makeSendQueueWatcher({
    logger,
    getTransportSnapshot,
    witness,
    usrsctpState,
    // The watcher is where a connection's death is noticed when no close event
    // arrives, so it is the second door presence leaves by. Given rather than
    // reached for: it is a module-level function and cannot see this closure.
    onConnectionGone: connectionGone,
    observeTransport: openingTrace ? observeTransport : undefined
  });
  // Numbered probes on every channel, and the browser's echo of what it saw.
  // The proxy's own counters cannot say whether bytes it handed to usrsctp were
  // ever put on the wire; the far end can, and it keeps answering throughout a
  // freeze. See services/transport/delivery-probe.js.
  //
  // Also the ONLY wedge signal that does not require a nonzero channel queue —
  // `wedgeIsCertain` above needs `queuedBytes > 0`, which small, infrequent
  // traffic never produces (confirmed 2026-08-28: the 2026-08-27 episode's
  // ring was never saved automatically for exactly this reason). So this is
  // wired to the same evidence-gathering as the queue watcher.
  const deliveryProbe = createDeliveryProbe({
    source,
    logger,
    readDelivery,
    getTransportSnapshot,
    witness,
    usrsctpState
  });

  /**
   * Wire up the `onMessage`, `onClosed`, and `onError` handlers for a channel.
   *
   * @param {string}      peerId
   * @param {DataChannel} channel
   * @param {() => void}  [onEnded] - Called once, when the channel has closed or its connection is gone.
   * @returns {void}
   */
  function handleChannel(peerId, channel, onEnded) {
    const tag = peerId.slice(0, 8);
    const label = typeof channel.getLabel === "function" ? channel.getLabel() : "?";
    logger?.info(`[dc] Session ${tag}: channel open`);
    const stopWatchdog = watchSendQueue(peerId, tag, label, channel);
    deliveryProbe.attach(peerId, tag, label, channel);
    let peer = peers.get(peerId);
    if (!peer) {
      peer = {
        sender: KIND,
        drops: createDropLog({ from: escapeLogLine(tag), warn: (line) => logger?.warn(line) }),
        stores: new Map(),
        endings: new Set()
      };
      peers.set(peerId, peer);
    }

    // Endpoint-local aliases are formed only when an accepted context opts in.
    let lane;
    let reportOptIn;
    const currentReportOptIn = () => {
      if (reportOptIn && (peers.get(peerId) !== peer || !peer.endings.has(endChannel) ||
          openingTrace.deliveryReplica.owner(reportOptIn.viewer, reportOptIn.seek) !== reportOptIn.store)) {
        reportOptIn = undefined;
      }
      return reportOptIn;
    };
    const aliases = () => ({ association: peer.deliveryAssociation ??= crypto.randomUUID(), lane: lane ??= crypto.randomUUID() });
    // Requests on THIS channel whose body is still arriving, by their id. Each
    // entry buffers frames until the done frame, then the request is run.
    /** @type {Map<string, { request: DataChannelRequest, chunks: Buffer[], receivedBytes: number,
     *   arrival: NonNullable<ReturnType<import("./body-room.js").BodyRoom["expect"]>>,
     *   timer: ReturnType<typeof setTimeout> }>} */
    const partials = new Map();
    const requests = new Map();
    activeRequests.set(channel, requests);

    /** Stop waiting for a body. Nothing is promised for one that is not whole, so there is nothing to give back. */
    const dropPartial = (requestId) => {
      clearTimeout(partials.get(requestId)?.timer);
      partials.delete(requestId);
    };

    const sendNoMemory = (requestId) =>
      sendProblem(channel, requestId, 409, "This proxy has no memory for this request now.", NO_MEMORY);

    /** End every request of this channel, its body here or not. A second call finds none. */
    const endRequests = () => {
      reportOptIn = undefined;
      for (const requestId of partials.keys()) {
        dropPartial(requestId);
        openRequests.delete(requestId);
      }
      for (const [requestId, controller] of requests) {
        openRequests.delete(requestId);
        controller.abort();
      }
      requests.clear();
    };
    let isEnded = false;
    /** The channel has closed, or its connection is gone and no close may come: once. */
    const endChannel = () => {
      endRequests();
      if (isEnded) return;
      isEnded = true;
      onEnded?.();
    };
    peer.endings.add(endChannel);

    /**
     * Answer a request 400 and name it in the log. The line has no request id, so
     * the logger counts the same refusal repeated.
     *
     * @param {DataChannelRequest} request
     * @param {string} detail
     * @param {string} [note] - Follows the reason in the line only.
     */
    const refuseRequest = ({ requestId, method, path, query }, detail, note = "") => {
      logger?.warn(`[dc] Session ${escapeLogLine(tag)}: ${escapeLogLine(method)} ` +
        `${escapeLogLine(query ? `${path}?${query}` : path)} → 400: ${detail}${note}`);
      sendProblem(channel, requestId, 400, detail);
    };

    /**
     * Run a request whose body, if it has one, is here.
     *
     * @param {DataChannelRequest} request
     * @param {Buffer[] | null} chunks - The body as its frames brought it.
     * @param {(() => void) | null} giveBack - Gives back what was promised for the body.
     */
    const run = (request, chunks, giveBack) => {
      openRequests.add(request.requestId);
      const traced = Boolean(request.delivery);
      if (traced) peer.tracedRequests = (peer.tracedRequests ?? 0) + 1;
      const processing = handleRequest(channel, request, chunks, giveBack);
      if (traced) void processing.then(() => { peer.tracedRequests--; }, () => { peer.tracedRequests--; });
      void processing.catch((error) => {
        logger?.warn(`[dc] Session ${tag}: request error: ${escapeLogLine(error?.message ?? error)}`);
      });
    };

    /**
     * Take an `http.request`. The path and the room for the body are checked
     * before it is waited for, so a request that is not taken never buffers one.
     *
     * @param {DataChannelRequest} request
     */
    const startRequest = (request) => {
      const { requestId, method, path, bodyBytes } = request;
      if (requests.has(requestId) || partials.has(requestId)) {
        // Not answered: an answer under this id would settle the first request.
        peer.drops.dropped({ type: "http.request", reason: "duplicate", path: "/id" });
        return;
      }
      if (!isValidRequestPath(path)) {
        refuseRequest(request, "Invalid request path.");
        return;
      }
      if (request.delivery) {
        const { consumer, seekId } = request.delivery.observation.scope;
        const store = openingTrace.deliveryReplica?.owner(consumer, seekId);
        reportOptIn = store ? { viewer: consumer, seek: seekId, store } : undefined;
      }
      request.delivery?.intake(request.wireBytes, bodyBytes === 0);
      if (bodyBytes === 0) {
        run(request, null, null);
        return;
      }
      const arrival = bodyRoom.expect(bodyBytes,
        `Session ${escapeLogLine(tag)}: ${escapeLogLine(method)} ${escapeLogLine(path)}`);
      if (!arrival) {
        sendNoMemory(requestId);
        return;
      }
      const timer = setTimeout(() => {
        const entry = partials.get(requestId);
        dropPartial(requestId);
        openRequests.delete(requestId);
        logger?.info(`[dc] Session ${tag}: dropped stale partial request ${escapeLogLine(requestId.slice(0, 8))} (${entry?.receivedBytes ?? 0}B)`);
        sendProblem(channel, requestId, 408, "Request body not received.");
      }, PARTIAL_REQUEST_TTL_MS);
      partials.set(requestId, { request, chunks: [], receivedBytes: 0, arrival, timer });
      openRequests.add(requestId);
    };

    /**
     * Handle a binary body frame of a request: a page sends no frame of an event.
     * Layout: [flags(1)][idLen(1)][requestId(ASCII)][payload].
     *
     * @param {Buffer} buf
     */
    const handleBodyFrame = (buf) => {
      if (buf.length < 2 || buf.length < 2 + buf[1] || (buf[0] & ~FRAME_LAST) !== 0) {
        peer.drops.dropped({ type: "", reason: "frame", path: "" });
        return;
      }
      const payloadAt = 2 + buf[1];
      const requestId = buf.toString("ascii", 2, payloadAt);
      const entry = partials.get(requestId);
      if (!entry) {
        return; // cancelled, already answered, or never asked
      }
      const payload = buf.subarray(payloadAt);
      if (payload.length > 0) {
        entry.chunks.push(Buffer.from(payload));
        entry.receivedBytes += payload.length;
      }
      const isLast = buf[0] === FRAME_LAST;
      entry.request.delivery?.receive(buf.length, isLast);
      const { bodyBytes } = entry.request;
      if (entry.receivedBytes > bodyBytes || (isLast && entry.receivedBytes < bodyBytes)) {
        dropPartial(requestId);
        openRequests.delete(requestId);
        refuseRequest(entry.request, "Request body size mismatch.", ` (${entry.receivedBytes}B of ${bodyBytes}B)`);
        return;
      }
      if (isLast) {
        dropPartial(requestId);
        const giveBack = entry.arrival.whole();
        if (giveBack) run(entry.request, entry.chunks, giveBack);
        else {
          openRequests.delete(requestId);
          sendNoMemory(requestId);
        }
      } else if (!entry.arrival.add(payload.length)) {
        dropPartial(requestId);
        openRequests.delete(requestId);
        sendNoMemory(requestId);
      }
    };

    channel.onMessage((raw) => {
      if (typeof raw !== "string") {
        handleBodyFrame(Buffer.isBuffer(raw) ? raw : Buffer.from(raw));
        return;
      }
      const message = read(raw, { source: peer.sender, types: INBOUND_TYPES });
      if (message.reason) {
        peer.drops.dropped(message);
        return;
      }

      const { type, id, causationid, data } = message.event;
      // This operation is not an ordinary media request. Inspect the original
      // header names before any code can normalize, strip or admit them.
      if (type === "http.request" && isTraceCheckpointAddress(data.path, data.query) &&
          (data.method !== "POST" || data.path !== "/api/trace-checkpoint" || data.query ||
            Object.keys(data.headers).some(key => {
              const name = key.toLowerCase();
              return name.startsWith("x-ttv-actual-") || name.startsWith("x-ttv-opening-") || name.startsWith("x-ttv-wait-");
            }))) {
        // Never answer a second request under an already active correlation id.
        if (requests.has(id) || partials.has(id)) peer.drops.dropped({ type: "http.request", reason: "duplicate", path: "/id" });
        else sendProblem(channel, id, 404, "Unavailable.", undefined, true);
        return;
      }
      peer.sender = message.event.source;
      const viewerId = decodeURIComponent(peer.sender.slice(KIND.length));
      noteViewer(peerId, viewerId);
      switch (type) {
        case "http.request": {
          let delivery;
          const headers = data.headers;
          const actualHeaders = [];
          let generation, generationCount = 0;
          for (const key of Object.keys(headers)) {
            const name = key.toLowerCase();
            if (name === ACTUAL_TRACE_HEADER) actualHeaders.push(key);
            else if (name === OPENING_GENERATION_HEADER) {
              generation = headers[key];
              generationCount++;
              delete headers[key];
            }
          }
          if (actualHeaders.length) {
            const context = actualHeaders.length === 1 ? readActualContext(headers[actualHeaders[0]]) : null;
            for (const key of actualHeaders) delete headers[key];
            // A page cannot subscribe to another connection's consumer by
            // putting its name in diagnostic metadata. Refusing evidence must
            // never refuse the underlying request.
            if (!context || viewersOnConnection.get(peerId) !== context.consumer) {
              logger?.info("[wait-trace-loss] reason=invalid-context");
            } else {
              headers[ACTUAL_TRACE_HEADER] = JSON.stringify(context);
              const statedGeneration = generationCount === 1 ? readOpeningGeneration(generation) : null;
              if (statedGeneration !== null) {
                headers[OPENING_GENERATION_HEADER] = generation;
                if (openingTrace?.deliveryForwarding && data.path !== "/api/client-logs" && isValidRequestPath(data.path)) {
                  const { association, lane } = aliases();
                  delivery = nativeDelivery(openingTrace, context, statedGeneration, id, association, lane, deliveryTraffic(data.method, data.path));
                }
              }
            }
          }
          startRequest({ requestId: id, ...data, ...(delivery ? { delivery, wireBytes: Buffer.byteLength(raw) } : {}) });
          return;
        }

        case "http.cancel":
          if (partials.has(causationid) || requests.has(causationid)) openRequests.delete(causationid);
          dropPartial(causationid);
          requests.get(causationid)?.abort();
          onRequestCancelled(viewerId, causationid);
          return;

        case "viewer.sync":
          if (currentReportOptIn() && reportOptIn.viewer === viewerId &&
              viewersOnConnection.get(peerId) === viewerId && isOpeningId(viewerId) && isOpeningId(id)) {
            // A packed replica can itself replace the seek or store. Check the
            // actual owner again at report intake, before making trace aliases.
            const opted = reportOptIn;
            openingTrace.deliveryReplica.set(message.event, () => currentReportOptIn() === opted &&
              observeDelivery(openingTrace, undefined, { ...aliases(), consumer: viewerId, wire: id, direction: "up", traffic: "report",
                sizeBytes: Buffer.byteLength(raw) }));
          }
          onStoreEvent(storesOn(peerId, peer, channel), message.event);
          return;
        case "viewing.sync":
        case "material.sync":
          onStoreEvent(storesOn(peerId, peer, channel), message.event);
          return;

        case "link.ping":
          sendEvent(channel, write("link.echo", source, {}, { causationid: id }));
          return;

        // The page says the server does not list this proxy. Nothing is kept
        // for it, per channel or per connection, and no field of it is read.
        case "link.tunnel-unseen":
          onTunnelUnseen(tag);
          return;

        case "link.sample":
          onLinkSample(viewerId, data);
          return;

        // The far end's answer to the numbered probes, plus what it can see of
        // its own receiving. It travels browser to proxy, the direction that
        // goes on working through a freeze, so it arrives when nothing else does.
        case "link.report": {
          const { report } = data;
          deliveryProbe.noteEcho(peerId, data);
          noteBrowserReport(peerId, report);
          const channels = Object.entries(report.channels)
            .map(([name, { messages, bytes }]) => `${name}=${messages ?? "?"}msg/${bytes ?? "?"}B`)
            .join(" ");
          logger?.info(
            `[dc-far] ${tag} visibility=${report.visibility} ` +
            `loopLag=${report.loopLagMs}ms handler=${report.handlerMaxMs}ms ` +
            `transportIn=${report.transportBytesReceived ?? "?"} ${channels} ` +
            `pending=${report.pending} at=${new Date().toISOString()}`
          );
        }
      }
    });

    channel.onClosed(() => {
      stopWatchdog("the connection closed");
      deliveryProbe.detach(peerId, channel);
      endStores(peer, channel);
      endChannel();
      peer.endings.delete(endChannel);
      logger?.info(`[dc] Session ${tag}: channel closed`);
      // One closed data channel does not mean the peer connection is gone:
      // media, control and probe channels can close independently. The shared
      // transport watcher calls `connectionGone` when its last channel closes.
    });

    channel.onError((err) => {
      logger?.warn(`[dc] Session ${tag}: channel error: ${escapeLogLine(err)}`);
    });
  }

  /**
   * Get a resource from the local proxy HTTP server and stream the response
   * back to the browser over the data channel.
   *
   * `forwardToLoopback` refuses paths outside the browser routes, and rewrites
   * the `Host` header to `127.0.0.1:{proxyPort}` so that Fastify routes the
   * request correctly regardless of what the browser sent. It leaves out the
   * headers about a connection or the framing of a body. What was promised
   * for the body is given back when the request ends, however it ends.
   *
   * @param {DataChannel}        channel
   * @param {DataChannelRequest} request
   * @param {Buffer[] | null}    chunks
   * @param {(() => void) | null} giveBack
   * @returns {Promise<void>}
   */
  async function handleRequest(channel, request, chunks, giveBack) {
    const requests = activeRequests.get(channel);
    const controller = new AbortController();
    requests.set(request.requestId, controller);
    try {
      // The frames are let go as they are joined, so the body is not held twice while the request runs.
      const body = chunks && Buffer.concat(chunks.splice(0));
      await forwardRequest(channel, request, body, controller.signal);
    } finally {
      if (requests.get(request.requestId) === controller) {
        requests.delete(request.requestId);
        openRequests.delete(request.requestId);
      }
      giveBack?.();
    }
  }

  async function forwardRequest(channel, request, body, signal) {
    const { requestId, method, path, query, headers: forwardedHeaders, delivery } = request;
    const backlog = () => {
      try { return channel.bufferedAmount?.(); } catch { return undefined; }
    };
    const sendBody = (bytes, done) => sendChunk(channel, requestId, bytes, done, delivery, backlog);
    const sendHeaders = (event, status) => delivery ? delivery.sendControl(event, status, backlog, () => channel.sendMessage(event.text)) :
      channel.sendMessage(event.text);
    const pendingSince = delivery?.now();
    delivery?.mark("producer-wait", "block", { startedAt: pendingSince, reason: "producer-pending" });

    const logPath = escapeLogLine(query ? `${path}?${query}` : path);
    const logRequest = `${escapeLogLine(method)} ${logPath}`;
    const logId = escapeLogLine(requestId);
    let isStatusSent = false;
    /** Answer with a status while none was sent, and afterwards say that the answer breaks off. */
    function reportFailure(error) {
      if (signal.aborted) return;
      const message = error?.message ?? String(error);
      logger?.warn(`[dc] ${logRequest} requestId=${logId} → error: ${escapeLogLine(message)}`);
      if (isStatusSent) {
        sendEvent(channel, write("http.cancel", source, { reason: message }, { causationid: requestId }));
      } else {
        // The error's message is in the line above and not in the answer.
        sendProblem(channel, requestId, 502, "The proxy's own server did not answer.");
      }
    }
    const bodyInfo = body ? ` body=${body.length} bytes` : "";
    logger?.info(`[dc] ${logRequest}${bodyInfo}`);

    let response;
    // [net-debug] TEMPORARY: time spent in the call of the web server (waiting for the
    // route to return a response — e.g. a request held until its HLS segment is
    // published) vs. the body transfer over the data channel.
    const fetchStartedAt = Date.now();
    const traceSessionResponse = method === "POST" && path === "/api/transcode-sessions";
    const fetchStartedAtMonotonic = traceSessionResponse ? performance.now() : null;
    if (traceSessionResponse) {
      logger?.info(`[forecast-http] stage=local-fetch-start requestId=${logId} ` +
        `atMs=${fetchStartedAtMonotonic.toFixed(3)}`);
    }
    /** Bytes the local connection had carried before this answer; null when not told. */
    let connBytes = null;
    try {
      response = await forwardToLoopback({
        port: proxyPort,
        requestId,
        method,
        path,
        query,
        headers: forwardedHeaders,
        body,
        signal,
        onConnection: (bytesBefore) => { connBytes = bytesBefore; },
        callInProcess,
        delivery,
        deliveryForwarding: openingTrace?.deliveryForwarding
      });
    } catch (fetchError) {
      if (delivery) {
        delivery.mark("producer-wait", "discard", { startedAt: pendingSince, endedAt: delivery.now(),
          ...deliveryOutcome(signal.aborted ? "cancelled" : "failed", signal.aborted ? "aborted" : "failed") });
        delivery.end(signal.aborted);
      }
      reportFailure(fetchError);
      return;
    }
    if (traceSessionResponse) {
      const headersAt = performance.now();
      logger?.info(`[forecast-http] stage=local-fetch-headers requestId=${logId} ` +
        `atMs=${headersAt.toFixed(3)} elapsedMs=${(headersAt - fetchStartedAtMonotonic).toFixed(3)} ` +
        `status=${response.status}`);
    }

    if (response.status !== 200 && response.status !== 206) {
      logger?.info(`[dc] ${logRequest} → ${response.status}`);
    }

    /** @type {Record<string, string>} */
    const responseHeaders = {};
    for (const [name, value] of response.headers.entries()) {
      responseHeaders[name] = value;
    }

    let reader;
    try {
      delivery?.mark("response-ready", "ready", { startedAt: pendingSince, endedAt: delivery.now(),
        ...(response.status >= 400 || response.status === 202 ? { reason: response.status === 503 || response.status === 202 ? "retryable-response" : "terminal-response" } : {}) });
      if (signal.aborted) return;
      // The response header and binary frames share a wire attempt, not a counter epoch.
      sendHeaders(write("http.response", source, { status: response.status, headers: responseHeaders }, { causationid: requestId }), response.status);
      isStatusSent = true;
      if (!response.body) {
        sendBody(null, true);
        return;
      }
      reader = response.body.getReader();
      delivery?.startBody();
      // [net-debug] TEMPORARY: measure transfer size/time and channel buffering.
      // fetchMs = time waiting for the route (incl. ffmpeg segment finalization).
      // ttfbMs  = time from body-read start to the first chunk with data.
      // sendMs  = total body read+send duration over the data channel.
      const fetchMs = Date.now() - fetchStartedAt;
      const sendStartedAt = Date.now();
      let firstByteMs = -1;
      let chunks = 0;
      let totalBytes = 0;
      let maxBuffered = 0;
      // Attribute the transfer to the step that actually consumes the time.
      // Without this split a slow transfer is indistinguishable between "the
      // source is slow", "the channel is slow" and "the event loop is blocked",
      // which is exactly the argument a field seek left unresolved.
      const reads = createReadParts();
      let drainTurns = 0;
      let sendMs2 = 0;
      let drainMs = 0;
      const body = bodySender(bytes => sendBody(bytes, false), sendChunkBytes);
      while (true) {
        if (signal.aborted) return;
        const beforeRead = threadTime.read();
        const readingSince = delivery?.now();
        const { done, value } = await reader.read();
        delivery?.read(value, done, readingSince);
        if (signal.aborted) return;
        reads.add(beforeRead, threadTime.read());
        if (done) {
          chunks += body.flush();
          sendBody(null, true);
          const elapsedMs = Date.now() - sendStartedAt;
          let bufferedNow = 0;
          try { bufferedNow = typeof channel.bufferedAmount === "function" ? channel.bufferedAmount() : 0; } catch { /* ignore */ }
          const mbps = elapsedMs > 0 ? (totalBytes * 8) / (elapsedMs * 1000) : 0;
          logger?.info(
            // The request's own id, so the page's line for the same answer can
            // be read beside this one without comparing two machines' clocks.
            `[net-debug] sent ${logPath} requestId=${logId} bytes=${totalBytes} fetchMs=${fetchMs} ` +
              `ttfbMs=${firstByteMs} sendMs=${elapsedMs} chunks=${chunks} ` +
              // The size of one message, so a reading can be attributed to the
              // size it was taken at rather than to the run it came from.
              `msgBytes=${sendChunkBytes > 0 ? sendChunkBytes : "asread"} ` +
              `maxBuffered=${maxBuffered} bufferedAtEnd=${bufferedNow} ` +
              // Where the time went: reading the body from the local route,
              // handing chunks to the channel, or waiting for its queue.
              `readMs=${reads.wallMs.toFixed(0)} chanMs=${sendMs2.toFixed(0)} drainMs=${drainMs.toFixed(0)} ` +
              `rate=${mbps.toFixed(1)}Mbps ` +
              `read=${reads.text()} drainTurns=${drainTurns} connBytes=${connBytes ?? "n/a"}`
          );
          break;
        }
        if (firstByteMs < 0) firstByteMs = Date.now() - sendStartedAt;
        totalBytes += value.length;
        for (let at = 0; at < value.length; at += LONGEST_BODY_MESSAGE_BYTES) {
          if (signal.aborted) return;
          try {
            const b = typeof channel.bufferedAmount === "function" ? channel.bufferedAmount() : 0;
            if (b > maxBuffered) maxBuffered = b;
          } catch { /* ignore */ }
          const sendStepAt = performance.now();
          chunks += body.push(value.subarray(at, at + LONGEST_BODY_MESSAGE_BYTES));
          sendMs2 += performance.now() - sendStepAt;
          // Backpressure: do not keep queuing chunks once the channel's outgoing
          // buffer is large — wait for it to drain. Prevents the SCTP send buffer
          // from ballooning, which stalls throughput.
          const drainStepAt = performance.now();
          const turnsBeforeDrain = threadTime.turns();
          await waitForBufferDrain(channel, signal, delivery);
          drainTurns += threadTime.turns() - turnsBeforeDrain;
          drainMs += performance.now() - drainStepAt;
        }
      }
    } catch (error) {
      reportFailure(error);
      // A failed send leaves the body unread. Release the producer
      // even when failure happened before acquiring the reader.
      if (!signal.aborted) {
        const body = reader ?? response.body;
        await body?.cancel?.().catch(() => {});
      }
    } finally {
      delivery?.end(signal.aborted);
      if (signal.aborted) await reader?.cancel().catch(() => {});
      reader?.releaseLock();
    }
  }

  /**
   * Answer a request that failed before the local server gave it a status.
   *
   * @param {DataChannel} channel
   * @param {string}      requestId
   * @param {number}      status
   * @param {string}      detail
   * @param {object}      [extensions] - Further members of the problem body.
   * @param {boolean} [noStore] - This diagnostic denial must not be cached.
   * @returns {void}
   */
  function sendProblem(channel, requestId, status, detail, extensions, noStore = false) {
    const body = problem(status, { detail, ...extensions });
    try {
      channel.sendMessage(write("http.response", source, { status, headers: { "content-type": PROBLEM_CONTENT_TYPE, ...(noStore ? { "cache-control": "no-store" } : {}) } }, { causationid: requestId }).text);
      sendChunk(channel, requestId, Buffer.from(JSON.stringify(body)), false);
      sendChunk(channel, requestId, null, true);
    } catch {
      // The channel closed first: there is nobody left to answer.
    }
  }

  /**
   * Send an event that is lost without harm when the channel closes first.
   *
   * @param {DataChannel} channel
   * @param {{ text: string }} event - From `write`.
   * @returns {void}
   */
  function sendEvent(channel, { text }) {
    try {
      channel.sendMessage(text);
    } catch {
      // Closed between the message that caused this event and the send.
    }
  }

  /**
   * The request id as bytes, prepared once per request rather than per chunk.
   *
   * A segment is a couple of hundred chunks, and each one was re-encoding the
   * same 32-character string. The map is bounded because request ids are
   * short-lived and unbounded in number — dropping the whole cache when it
   * grows costs one re-encode per live request and cannot leak.
   *
   * @param {string} requestId
   * @returns {Buffer}
   */
  function requestIdBytes(requestId) {
    let bytes = requestIdCache.get(requestId);
    if (!bytes) {
      if (requestIdCache.size > 64) {
        requestIdCache.clear();
      }
      bytes = Buffer.from(requestId, "ascii");
      requestIdCache.set(requestId, bytes);
    }
    return bytes;
  }

  /**
   * Send a response body frame as a BINARY data-channel message.
   * Layout: [flags(1)][idLen(1)][requestId(ASCII)][payload].
   *
   * @param {DataChannel}            channel
   * @param {string}                 requestId
   * @param {Uint8Array | null}      bytes - Body bytes, or null/empty for the done frame.
   * @param {boolean}                done
   * @returns {void}
   */
  function sendChunk(channel, requestId, bytes, done, delivery, backlog) {
    const frame = encodeFrame(requestIdBytes(requestId), bytes, done);
    // libdatachannel returns false both for queuing a frame and for rejecting
    // it after transport disconnection. Read queue and transport state
    // separately, and let the request report native exceptions.
    if (delivery) delivery.send(frame.length, backlog, () => channel.sendMessageBinary(frame), done);
    else channel.sendMessageBinary(frame);
  }

  /**
   * The send loops waiting on each channel for its library queue to empty. The
   * native channel has one low-water callback, so it is set once per channel
   * and wakes every loop waiting on it; each then reads the queue itself.
   *
   * @type {WeakMap<DataChannel, Set<() => void>>}
   */
  const drainWaiters = new WeakMap();

  /**
   * @param {DataChannel} channel
   * @returns {Set<() => void> | null} Null for a channel that cannot say when its queue empties.
   */
  function drainWaitersOf(channel) {
    let waiters = drainWaiters.get(channel);
    if (waiters) return waiters;
    if (typeof channel.onBufferedAmountLow !== "function" || typeof channel.setBufferedAmountLowThreshold !== "function") {
      return null;
    }
    waiters = new Set();
    drainWaiters.set(channel, waiters);
    channel.setBufferedAmountLowThreshold(0);
    channel.onBufferedAmountLow(() => {
      for (const wake of [...waiters]) wake();
    });
    return waiters;
  }

  /**
   * Resolve once the library holds nothing of this channel's that usrsctp has
   * not yet taken, or the request is cancelled.
   *
   * WHY EMPTY, AND NOT A HIGH-WATER MARK. libdatachannel keeps ONE queue for
   * every channel of a connection, first in first out (`SctpTransport::send`,
   * v0.24.2), and usrsctp's own send buffer sits after it. A control answer —
   * the forecast a held viewer waits for, a seek's acknowledgement — waits
   * behind everything handed over before it, on every channel. With the 8 MiB
   * mark this was, and with usrsctp's buffer sized by the 16 MiB message limit,
   * probes on all three channels stood 2.8-5.1 s behind on Home Assistant while
   * copied 1080p pieces of 11-12 MB crossed, and a viewer whose picture was
   * already buffered was started that much later (r46, torrent-tv/meta#178).
   * usrsctp's own buffer keeps the wire busy while this loop is away; whether
   * it is deep enough for the rate and this thread's pauses is read from the
   * `sent` line's rate and drain time alongside host loop-delay readings.
   *
   * Cancellation ends the wait at once; elapsed time alone never resumes
   * sending, so a wedged channel does not grow a queue (399 MB, field
   * 2026-09-06).
   *
   * @param {DataChannel} channel
   * @param {AbortSignal} signal
   * @returns {Promise<void>}
   */
  function waitForBufferDrain(channel, signal, delivery) {
    return new Promise((resolve) => {
      try {
        if (signal.aborted || typeof channel.bufferedAmount !== "function" || channel.bufferedAmount() <= 0) {
          resolve();
          return;
        }
        const waiters = drainWaitersOf(channel);
        const lowWater = delivery?.beginWait();
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          waiters?.delete(wake);
          signal.removeEventListener("abort", done);
          resolve();
        };
        const wake = () => {
          try {
            if (channel.bufferedAmount() <= 0) {
              if (!signal.aborted && !settled) lowWater?.();
              done();
            }
          } catch {
            done();
          }
        };
        signal.addEventListener("abort", done, { once: true });
        waiters?.add(wake);
        // The queue may have emptied between the first reading and the
        // registration, when no further low-water event would come.
        wake();
        if (signal.aborted) done();
      } catch {
        resolve();
      }
    });
  }

  return {
    handleChannel,
    isRequestOpen: (requestId) => openRequests.has(requestId)
  };
}

/** The types a page may send. */
const INBOUND_TYPES = ["link.ping", "link.report", "link.tunnel-unseen", "link.sample", "http.request", "http.cancel", "viewer.sync", "viewing.sync",
  "material.sync"];

/** Bytes of an event in one frame. Chosen: the order of size of a body's frame today; `[sync] framed` measures it. */
const EVENT_FRAME_BYTES = 65_536;

/** What the sender of a page's event begins with; the viewer's id follows, escaped. */
const KIND = "/viewers/";

/** Pause sending body chunks once the channel buffer exceeds this many bytes. */
// How often the send queue is sampled, and how long it must fail to fall
// before the transport is asked what it is doing. Five seconds is far longer
// than any healthy burst drains in — measured, a 6-11 MB segment leaves in
// well under a second on the LAN — and short enough that a stuck channel is
// named while the viewer is still looking at it.
const SEND_QUEUE_SAMPLE_MS = 1_000;
// How often the transport's own counters are written to the log, whatever the
// send queue is doing. Frequent enough to place a loss within a few seconds,
// sparse enough that a two-hour film costs a few hundred lines.
const TRANSPORT_HEARTBEAT_MS = 5_000;

// How many heartbeats in a row may find no transport for this connection before
// the watch gives up. Several rather than one, so a momentary gap in the
// registry does not end a healthy watch.
const TRANSPORT_UNKNOWN_HEARTBEATS = 3;
const SEND_QUEUE_STUCK_MS = 5_000;
