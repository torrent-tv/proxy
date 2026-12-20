/**
 * @file Fakes for the dial-queue measurement checks (torrent-tv/meta#498, AC-1).
 *
 * Nothing here makes a client, a socket or a torrent: the fake torrent copies
 * the parts of WebTorrent 2.8.5 `lib/torrent.js` that the measurement wraps
 * (`addPeer` 1036-1073, `_addPeer` 1076-1120, `_registerPeer` 1183-1214,
 * `removePeer` 1220-1236, `_drain` 2090-2113 with the close handler of its dial
 * 2122-2150, `_validAddr` 2160-2171, `_isIPv4` 2178-2181) and
 * `addr-to-ip-port` 2.0.0 `index.js` (the address pattern), and the fake peer copies
 * `lib/peer.js` (`retries` 59, `onConnect` 72-75, the handshake reset 231, `destroy` 277-305,
 * the outgoing factories 378-393). The module under test is loaded without a static import so a
 * missing file fails the checks one by one instead of failing the whole file.
 */

import { recordingLogger } from "./logger.js";
import { EventEmitter } from "node:events";

const loaded = await import("../../../services/torrent/dial-queue.js").catch((error) => {
  if (error?.code === "ERR_MODULE_NOT_FOUND") return {};
  throw error;
});

/** The exports of `services/torrent/dial-queue.js`, each a no-op returning undefined until the module exists. */
export const measureDialQueue = (...args) => loaded.measureDialQueue?.(...args);
export const noteVerifiedForDialQueue = (...args) => loaded.noteVerifiedForDialQueue?.(...args);
export const reportDialQueue = (...args) => loaded.reportDialQueue?.(...args);
export const describeQueueDials = (...args) => loaded.describeQueueDials?.(...args);
export const measureQueuedEntryHeap = (...args) => loaded.measureQueuedEntryHeap?.(...args);
export const limitReAddRounds = (...args) => loaded.limitReAddRounds?.(...args);
export const describeQueueReAdds = (...args) => loaded.describeQueueReAdds?.(...args);

/** `lib/torrent.js:93`. */
const RECONNECT_WAIT = [1_000, 5_000, 15_000];

/** `lib/torrent.js:2178-2181`. */
const IPV4 = /^((?:[0-9]|[1-9][0-9]|1[0-9][0-9]|2[0-4][0-9]|25[0-5])[.]){3}(?:[0-9]|[1-9][0-9]|1[0-9][0-9]|2[0-4][0-9]|25[0-5])$/;

/** `addr-to-ip-port` `index.js`: host and port of an `ip:port` string; throws on any other string. */
const ADDR_RE = /^\[?([^\]]+)]?:(\d+)$/;
function addrToIPPort(addr) {
  const m = ADDR_RE.exec(addr);
  if (!m) throw new Error(`invalid addr: ${addr}`);
  return [m[1], Number(m[2])];
}

/** A clock the check moves by hand. */
export function fakeClock(start = 0) {
  let time = start;
  return {
    now: () => time,
    set(value) {
      time = value;
    },
    advance(ms) {
      time += ms;
    }
  };
}

/** The 8 first characters of `INFO_HASH` are what the lines print. */
export const INFO_HASH = "0123456789abcdef0123456789abcdef01234567";
export const HASH8 = "01234567";

/** A connection: a socket stand-in that only records `destroy`. */
class FakeConn extends EventEmitter {
  destroy() {
    this.closed = true;
  }
}

/**
 * A peer class with `lib/peer.js` behaviour for outgoing peers. Every
 * factory call is recorded in `made`, so a check can see who made a peer, for
 * which swarm, with what.
 */
function makePeerClass(made) {
  class Peer extends EventEmitter {
    constructor(id, type) {
      super();
      this.id = id;
      this.type = type;
      this.addr = null;
      this.conn = null;
      this.swarm = null;
      this.source = null;
      this.connected = false;
      this.destroyed = false;
      this.destroyCalls = [];
      this.retries = 0; // `lib/peer.js:59`
    }

    /** `lib/peer.js:231`: the only reset of `retries` after the constructor, on a received handshake. */
    onHandshake() {
      if (this.destroyed) return;
      this.retries = 0;
    }

    onConnect() {
      if (this.destroyed) return;
      this.connected = true;
      this.emit("connect");
    }

    destroy(err) {
      this.destroyCalls.push([...arguments]);
      // A hook of the check: what the peer's swarm sees at the moment the original `destroy` starts.
      this.swarm?.whenPeerDestroyStarts?.(this, err);
      if (this.destroyed) return;
      this.destroyed = true;
      if (this.connected) this.emit("disconnect", err);
      this.connected = false;
      const swarm = this.swarm;
      const conn = this.conn;
      this.swarm = null;
      this.conn = null;
      if (conn) conn.destroy();
      if (swarm) swarm.removePeer(this.id);
      // A socket emits `close` after `destroy()` has returned, so the peer has left `_peers` when the close handler of
      // `_drain` runs (`lib/torrent.js:1230-1231`, `lib/peer.js:304`).
      if (conn) conn.emit("close");
    }
  }
  const outgoing = (type) => (addr, swarm, throttleGroups, source = null) => {
    const peer = new Peer(addr, type);
    peer.addr = addr;
    peer.swarm = swarm;
    peer.throttleGroups = throttleGroups;
    peer.source = source;
    made.push({ type, addr, swarm, throttleGroups, source, peer: new WeakRef(peer) });
    return peer;
  };
  Peer.createUTPOutgoingPeer = outgoing("utpOutgoing");
  Peer.createTCPOutgoingPeer = outgoing("tcpOutgoing");
  return Peer;
}

/**
 * A torrent with the members the measurement reads and wraps. `_drain` returns
 * the peer it dialled (WebTorrent returns nothing) so a check can tell that a
 * wrapper returns the original's result unchanged.
 *
 * `holdDrain` stands for every reason `_drain` returns early (paused, over the
 * connection limit); `blocked` lists the hosts `client.blocked.contains` says yes to
 * (`lib/torrent.js:1058`); `_numConns` is the connected count, moved by the peers'
 * `connect` and `disconnect` events as `_registerPeer` does, or by hand.
 */
export function fakeTorrent({ infoHash = INFO_HASH, maxConns = 55, utp = true, blocked = [], torrentPort = 0 } = {}) {
  const made = [];
  const Peer = makePeerClass(made);
  const torrent = {
    infoHash,
    destroyed: false,
    paused: false,
    holdDrain: false,
    client: {
      maxConns,
      utp,
      torrentPort,
      blocked: blocked.length > 0 ? { contains: (host) => blocked.includes(host) } : null,
      throttleGroups: { name: "throttle groups of the client" }
    },
    _numConns: 0,
    _peersLength: 0,
    _peers: new Map(),
    _queue: [],
    Peer,
    made,
    drainCalls: 0,
    drainArgs: [],
    registerCalls: [],
    /** The re-add timers of the close handler, run by hand with `fireReAdds` (no real timer). */
    reAddTimers: [],
    /** Every `_addPeer` call the close handler made, in order: its address, type and result. */
    reAdds: [],

    // `lib/torrent.js:1036-1073`: the invalid-address and blocklist branches return false before `_addPeer`
    // (the `invalidPeer`, `blockedPeer` and `peer` events are not copied: the fake is no emitter).
    addPeer(peer, source) {
      if (this.destroyed) throw new Error("torrent is destroyed");
      let host;
      if (typeof peer === "string") {
        try {
          host = addrToIPPort(peer)[0];
        } catch {
          return false;
        }
      }
      if (this.client.blocked && host && this.client.blocked.contains(host)) return false;
      const type = this.client.utp && this._isIPv4(host) ? "utp" : "tcp";
      return !!this._addPeer(peer, type, source);
    },

    // `lib/torrent.js:2178-2181`
    _isIPv4(addr) {
      return IPV4.test(addr);
    },

    // `lib/torrent.js:2160-2171`
    _validAddr(addr) {
      let parts;
      try {
        parts = addrToIPPort(addr);
      } catch {
        return false;
      }
      const [host, port] = parts;
      return port > 0 && port < 65535 && !(host === "127.0.0.1" && port === this.client.torrentPort);
    },

    _addPeer(peer, type, source) {
      if (this.destroyed) return null;
      if (typeof peer === "string" && !this._validAddr(peer)) return null;
      if (this._peers.has(peer)) return null;
      if (this.paused) return null;
      const newPeer = type === "utp"
        ? Peer.createUTPOutgoingPeer(peer, this, this.client.throttleGroups, source)
        : Peer.createTCPOutgoingPeer(peer, this, this.client.throttleGroups, source);
      this._registerPeer(newPeer);
      this._queue.push(newPeer);
      this._drain();
      return newPeer;
    },

    _registerPeer(newPeer) {
      torrent.registerCalls.push({ self: this, peer: newPeer });
      if (newPeer.connected) {
        this._numConns += 1;
      } else {
        newPeer.once("connect", () => {
          if (this.destroyed) return;
          this._numConns += 1;
        });
      }
      newPeer.once("disconnect", () => {
        this._numConns -= 1;
      });
      this._peers.set(newPeer.id, newPeer);
      this._peersLength += 1;
    },

    removePeer(peer) {
      const id = peer?.id || peer;
      if (peer && !peer.id) peer = this._peers?.get(id);
      if (!peer) return undefined;
      peer.destroy();
      if (this.destroyed) return undefined;
      this._peers.delete(id);
      this._peersLength -= 1;
      this._drain();
      return id;
    },

    _drain(...args) {
      this.drainCalls += 1;
      this.drainArgs.push(args);
      if (this.destroyed || this.paused || this.holdDrain || this._numConns >= this.client.maxConns) return undefined;
      const peer = this._queue.shift();
      if (!peer) return undefined;
      const conn = (peer.conn = new FakeConn());
      // `lib/torrent.js:2122-2150`, copied: when the connection closes, attempt reconnect after a wait. The
      // `connect` and `error` listeners and the connect timeout of `_drain` are not copied: a check moves
      // them by hand (`peer.onConnect()`, `peer.destroy(err)`).
      conn.on("close", () => {
        if (this.destroyed) return;
        if (peer.retries >= RECONNECT_WAIT.length) {
          if (this.client.utp) {
            const newPeer = this._addPeer(peer.addr, "tcp", peer.source);
            this.reAdds.push({ addr: peer.addr, type: "tcp", result: newPeer });
            if (newPeer) newPeer.retries = 0;
          }
          return;
        }
        const ms = RECONNECT_WAIT[peer.retries];
        this.reAddTimers.push({
          ms,
          addr: peer.addr,
          run: () => {
            if (this.destroyed) return;
            const host = addrToIPPort(peer.addr)[0];
            const type = this.client.utp && this._isIPv4(host) ? "utp" : "tcp";
            const newPeer = this._addPeer(peer.addr, type, peer.source);
            this.reAdds.push({ addr: peer.addr, type, result: newPeer });
            if (newPeer) newPeer.retries = peer.retries + 1;
          }
        });
      });
      return peer;
    }
  };
  return torrent;
}

/** A peer pushed to the queue by hand, outside `addPeer` and `_addPeer`, as a peer of the class of `torrent`. */
export function pushedPeer(torrent, addr, type = "utpOutgoing") {
  const make = type === "utpOutgoing" ? torrent.Peer.createUTPOutgoingPeer : torrent.Peer.createTCPOutgoingPeer;
  return make(addr, torrent, torrent.client.throttleGroups, "manual");
}

/** The `window` lines among `lines`. */
export function windowLines(lines) {
  return lines.filter((line) => line.includes(" window "));
}

/** The packed dial tokens of a window line, in the order they settled. */
export function tokensOf(line) {
  const at = line.indexOf("; dials ");
  return at === -1 ? [] : line.slice(at + "; dials ".length).split(" ");
}

/**
 * One token as numbers. `code` is lower-cased: the spec prose names the transport letters
 * `u` and `t`, its examples print `U` and `T`; only the exact-line check pins the printed case.
 */
export function parseToken(token) {
  const [age, since, before, code, dur] = token.split(".");
  const number = (text) => (text === "-" ? null : Number(text));
  return { age: number(age), since: number(since), before: Number(before), code: code.toLowerCase(), dur: Number(dur) };
}

/** Every token of every window line, parsed. */
export function allTokens(lines) {
  return windowLines(lines).flatMap(tokensOf).map(parseToken);
}

/** Lines that name `text`. */
export function linesWith(lines, text) {
  return lines.filter((line) => line.includes(text));
}

/**
 * Run the re-add timers the close handler has set so far, in the order they were set; a timer set while they run
 * waits for the next call. Returns how many ran.
 */
export function fireReAdds(torrent) {
  const due = torrent.reAddTimers.splice(0);
  for (const timer of due) timer.run();
  return due.length;
}

/** A fresh measured torrent with a hand-moved clock and a line list. */
export function measured({ install = true, torrentOptions, measureOptions } = {}) {
  const clock = fakeClock();
  const lines = [];
  const torrent = fakeTorrent(torrentOptions);
  torrent.clock = clock;
  const options = { logger: recordingLogger((line) => lines.push(line)), now: clock.now, ...measureOptions };
  if (install) measureDialQueue(torrent, options);
  return { torrent, clock, lines, options };
}

/** Take the head of the queue now. The taken peer is `torrent._peers.get(addr)`. */
export function dial(torrent) {
  return torrent._drain();
}

/** A fresh measured torrent that also limits its re-add rounds, as the pool installs it. */
export function limited(options) {
  const made = measured(options);
  limitReAddRounds(made.torrent);
  return made;
}
