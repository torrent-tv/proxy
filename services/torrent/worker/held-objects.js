/**
 * @file What the torrent thread holds beyond the bytes it accounts for: live
 * and destroyed torrents, and the uTP sockets and connections behind them.
 *
 * These are the objects the heap snapshot of 2026-10-04 found holding the
 * growth: 957 uTP sockets whose close never completed, 2101 of their 128 KB
 * read buffers, and through their listeners 595 torrents destroyed long
 * before. None of it was in any figure this proxy printed. Read on the same
 * line as the memory, so the count and the mass are the same instant.
 *
 * The peer census beside them counts the peers of every live torrent by
 * transport and by state, reading WebTorrent's own fields and calling none of
 * its methods, so the line shows which peers the thread keeps.
 */

import { createRequire } from "node:module";
import { connectionLimitOf, countDialsInProgress } from "../dials.js";

import { connectedPeerCount, countDescriptionHolders, dialQueue, pendingConnections, torrentPeers, utpConnectionHasEnded, utpConnectionIsConnected } from "./WebTorrentTailRepeatAdapter.js";

const require = createRequire(import.meta.url);

/**
 * The uTP module's own count of what it holds open, or null where the module is
 * not built or is a version that does not count.
 *
 * Required by name, which resolves to the same copy WebTorrent loads: the image
 * removes every nested copy and refuses to build if one survives.
 *
 * @returns {{ sockets: number, connections: number, closing: number } | null}
 */
export function readUtpOpenCount() {
  try {
    const utp = require("utp-native");
    return typeof utp?.openCount === "function" ? utp.openCount() : null;
  } catch {
    // silent-ok: no uTP on this host means TCP peers only, and nothing to count.
    return null;
  }
}

/**
 * How long WebTorrent 2.8.5 waits for a handshake (`lib/peer.js:10`), after which
 * a connection without a wire is overdue.
 */
const HANDSHAKE_TIMEOUT_MS = 25_000;

const TRANSPORTS = {
  utpOutgoing: 0,
  utpIncoming: 1,
  tcpOutgoing: 2,
  tcpIncoming: 3
};

/**
 * Counts the peers of the live torrents by transport and by state, summed over
 * the torrents. Reads fields only and calls no method of a WebTorrent object.
 *
 * A peer is counted in one state, tested in this order: destroyed, wire,
 * connection, else no connection. The age of a connection without a wire starts
 * at the first census that saw it so, kept in `firstSeen`, a `WeakMap` the
 * caller owns, so the census holds no peer alive.
 *
 * @param {object[]} torrents - Live torrents.
 * @param {number} nowMs - Clock reading.
 * @param {WeakMap<object, number>} firstSeen - Peer to the `nowMs` it was first seen without a wire.
 * @returns {string}
 */
export function describePeerCensus(torrents, nowMs, firstSeen) {
  const transport = [0, 0, 0, 0, 0];
  let peers = 0;
  let withWire = 0;
  let inWires = 0;
  let noWire = 0;
  let older = 0;
  let noConn = 0;
  let destroyed = 0;
  let numConns = 0;
  let queued = 0;
  let queuedDestroyed = 0;
  for (const torrent of torrents) {
    numConns += connectedPeerCount(torrent) ?? 0;
    for (const peer of torrentPeers(torrent)) {
      peers += 1;
      transport[TRANSPORTS[peer.type] ?? 4] += 1;
      if (peer.destroyed) {
        destroyed += 1;
      } else if (peer.wire) {
        withWire += 1;
        if (torrent.wires?.includes(peer.wire)) {
          inWires += 1;
        }
      } else if (peer.conn) {
        noWire += 1;
        if (!firstSeen.has(peer)) {
          firstSeen.set(peer, nowMs);
        }
        if (nowMs - firstSeen.get(peer) > HANDSHAKE_TIMEOUT_MS) {
          older += 1;
        }
      } else {
        noConn += 1;
      }
    }
    for (const peer of dialQueue(torrent) ?? []) {
      queued += 1;
      if (peer.destroyed) {
        queuedDestroyed += 1;
      }
    }
  }
  const [utpOut, utpIn, tcpOut, tcpIn, other] = transport;
  return (
    `peers ${peers} (utp-out ${utpOut}, utp-in ${utpIn}, tcp-out ${tcpOut}, tcp-in ${tcpIn}, other ${other}): ` +
    `with wire ${withWire} (${inWires} in wires), connection without wire ${noWire} (${older} older than 25s), ` +
    `no connection ${noConn}, destroyed still listed ${destroyed}; numConns ${numConns}; ` +
    `queue ${queued} (${queuedDestroyed} destroyed)`
  );
}

/**
 * One clause for the memory line.
 *
 * @param {object} held
 * @param {number} held.liveTorrents - Torrents the client has now.
 * @param {{ total: number, notCollected: number }} held.destroyed
 * @param {{ sockets: number, connections: number, closing: number } | null} held.utp
 * @param {string} [held.peers] - The peer census clause, appended last when present.
 * @param {string} [held.unownedUtp] - The unowned uTP clause, put straight after the `uTP ...` clause when present.
 * @returns {string}
 */
export function describeHeldObjects({ liveTorrents, destroyed, utp, peers, unownedUtp }) {
  const torrents =
    `torrents ${liveTorrents} live, ${destroyed.notCollected} destroyed and not collected ` +
    `(${destroyed.total} destroyed in all)`;
  const utpClause = utp
    ? `uTP ${utp.sockets} socket(s), ${utp.connections} connection(s), ${utp.closing} destroyed and still closing`
    : null;
  const line = [torrents, utpClause, unownedUtp].filter(Boolean).join("; ");
  return peers ? `${line}; ${peers}` : line;
}

/**
 * A clause beside the census's `numConns`: the dials in progress, summed over
 * the live torrents, and the one torrent closest to its connection limit
 * (torrent-tv/meta#477). The limit is each torrent's own, so the clause names
 * the busiest torrent's connected peers, dials and limit.
 *
 * @param {object[]} torrents - The client's live torrents.
 * @returns {string} `dialling N in all; busiest torrent connected C + dialling D of limit L`, or `dialling 0` with no torrent.
 */
export function describeDials(torrents) {
  let total = 0;
  let busiest = null;
  for (const torrent of torrents ?? []) {
    const dialling = countDialsInProgress(torrent);
    const connected = Number(connectedPeerCount(torrent)) || 0;
    total += dialling;
    if (!busiest || connected + dialling > busiest.connected + busiest.dialling) {
      busiest = { connected, dialling, limit: connectionLimitOf(torrent) };
    }
  }
  if (!busiest) return "dialling 0";
  return `dialling ${total} in all; busiest torrent connected ${busiest.connected} + dialling ${busiest.dialling} of limit ${busiest.limit}`;
}

/**
 * A clause saying whether the peers share their torrent's description
 * (torrent-tv/meta#588), summed over the live torrents.
 *
 * @param {object[]} torrents - The client's live torrents.
 * @returns {string}
 */
export function describeDescriptions(torrents) {
  let held = 0;
  let copies = 0;
  for (const torrent of torrents) {
    const count = countDescriptionHolders(torrent);
    held += count.held;
    copies += count.copies;
  }
  return `descriptions: held by ${held} wire(s), ${copies} with a copy of their own`;
}

/** Connections each wrapped uTP module has dialled and not yet closed, so a second wrap returns the first set. */
const dialledByModule = new WeakMap();

/**
 * Replace `utp.connect` with a wrapper that keeps every connection it returns
 * until that connection closes (torrent-tv/meta#488). WebTorrent 2.8.5 looks
 * `utp.connect` up at call time (`lib/torrent.js:2110`), so the wrapper must be
 * installed before the client dials. Wrapping the same module again changes
 * nothing and returns the same set.
 *
 * @param {{ connect: Function }} utp - The `utp-native` module.
 * @returns {Set<object>} Dialled connections not yet closed.
 */
export function trackDialledUtpConnections(utp) {
  const known = dialledByModule.get(utp);
  if (known) return known;
  const dialled = new Set();
  const connect = utp.connect;
  utp.connect = function trackedConnect(...args) {
    const conn = connect.apply(this, args);
    if (conn && typeof conn.once === "function") {
      dialled.add(conn);
      conn.once("close", () => dialled.delete(conn));
    }
    return conn;
  };
  dialledByModule.set(utp, dialled);
  return dialled;
}

/**
 * {@link trackDialledUtpConnections} on the module WebTorrent loads, or an
 * empty set where the module is not built.
 *
 * @returns {Set<object>}
 */
export function trackDialledUtp() {
  try {
    return trackDialledUtpConnections(require("utp-native"));
  } catch {
    // silent-ok: no uTP on this host means nothing is dialled over it.
    return new Set();
  }
}

/**
 * The uTP connections no peer owns, split by how they came and what state they
 * are in (torrent-tv/meta#488). A connection is live when not `destroyed`, and
 * unowned when live and not in `owned`. Reads the destroyed, connected and ended flags without calling a connection method.
 *
 * @param {object} held
 * @param {Iterable<object>} held.dialled - Connections this process dialled.
 * @param {Iterable<object>} held.accepted - Connections the uTP server accepted.
 * @param {{ has(conn: object): boolean }} held.owned - Connections a peer or the connection pool holds.
 * @param {{ has(conn: object): boolean }} held.dialledForDestroyed - Connections dialled for a peer destroyed while queued.
 * @returns {string}
 */
export function describeUnownedUtp({ dialled, accepted, owned, dialledForDestroyed }) {
  const tally = (conns, forDestroyedSet) => {
    const t = { total: 0, connected: 0, ended: 0, forDestroyed: 0 };
    for (const conn of conns) {
      if (conn.destroyed || owned.has(conn)) continue;
      t.total += 1;
      if (utpConnectionIsConnected(conn)) t.connected += 1;
      if (utpConnectionHasEnded(conn)) t.ended += 1;
      if (forDestroyedSet?.has(conn)) t.forDestroyed += 1;
    }
    return t;
  };
  const d = tally(dialled, dialledForDestroyed);
  const a = tally(accepted, null);
  return (
    `unowned ${d.total + a.total}: dialled ${d.total} (connected ${d.connected}, ended ${d.ended}, ` +
    `for a destroyed peer ${d.forDestroyed}), accepted ${a.total} (connected ${a.connected}, ended ${a.ended})`
  );
}

/**
 * Every connection a peer of a live torrent holds, and every accepted one the
 * connection pool still holds before handing it to a torrent. Field reads only.
 *
 * @param {object | null | undefined} client - The WebTorrent client.
 * @returns {Set<object>}
 */
export function collectOwnedConnections(client) {
  const owned = new Set();
  for (const torrent of client?.torrents ?? []) {
    for (const peer of torrentPeers(torrent)) {
      if (peer.conn) owned.add(peer.conn);
    }
  }
  for (const conn of pendingConnections(client)) owned.add(conn);
  return owned;
}
