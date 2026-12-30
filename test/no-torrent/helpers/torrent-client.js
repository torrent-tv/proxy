/**
 * @file The pool's `getTorrent` over a stand-in client, for the checks of who is answered with which torrent.
 *
 * `TorrentPool` cannot be built here: its constructor creates a WebTorrent client. As in tracker-announce-log.test.js,
 * the process that loads this file loads the pool's source with its private names made ordinary ones, and `getTorrent` is
 * called on a plain object. The client and the torrent are stand-ins that copy the few lines of WebTorrent 2.8.5 named
 * beside them; they hold no socket, no peer and no store. No torrent client, tracker or torrent is created. All they
 * wait for runs in microtasks, so one turn of the loop (`settle` of wait.js) ends everything that can end.
 */

import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import parseTorrent from "parse-torrent";

import { logger } from "../../../utils/logger.js";

registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!url.endsWith("/services/torrent/torrent-pool.js")) return loaded;
    return { ...loaded, source: String(loaded.source).replace(/#(?=[A-Za-z_])/g, "private_") };
  }
});
const { TorrentPool } = await import("../../../services/torrent/torrent-pool.js");

export class TorrentStandIn extends EventEmitter {
  destroyed = false;
  ready = false;
  metadata = null;
  files = [];
  wires = [];
  announce = [];
  /** Every metadata this torrent was given to build itself from. */
  builtFrom = [];

  /** @param {ClientStandIn} client @param {string | Buffer} from - What it was added from. @param {object} options */
  constructor(client, from, options) {
    super();
    this.client = client;
    this.from = from;
    this.options = options;
  }

  // `lib/torrent.js:269-296`: the infohash is known only after `add` has returned.
  async _onTorrentId() {
    await this.client.parsing;
    const parsed = await parseTorrent(this.from);
    this.infoHash = parsed.infoHash;
    if (this.destroyed) return;
    Object.assign(this, parsed);
    this.emit("_infoHash");
    this.client.emit("added", this);
    if (this.client.listening) this._onListening();
    else this.client.once("listening", () => this._onListening());
  }

  // `lib/torrent.js:367-379`: a parsed file is its own metadata; a link waits for a peer to give it.
  _onListening() {
    if (this.destroyed) return;
    if (this.info) this._onMetadata(this);
  }

  // `lib/torrent.js:555-576`; the store is verified before `ready`, at the end of `_onStore`.
  async _onMetadata(metadata) {
    if (this.metadata || this.destroyed) return;
    this.builtFrom.push(metadata);
    let parsed = metadata;
    if (!metadata?.infoHash) {
      try {
        parsed = await parseTorrent(metadata);
      } catch (error) {
        this._destroy(error);
        return;
      }
    }
    this.metadata = parsed.info;
    this.files = parsed.files;
    this.emit("metadata");
    if (!this.client.verifying) this.becomeReady();
  }

  becomeReady() {
    this.ready = true;
    this.emit("ready");
  }

  // `lib/torrent.js:947-951`
  destroy(options, done) {
    this._destroy(null, options, done);
  }

  // `lib/torrent.js:953-1025`: the error goes to the client only when nobody listens on the torrent.
  _destroy(error, options, done) {
    if (this.destroyed) return;
    this.destroyed = true;
    this.client.torrents = this.client.torrents.filter((torrent) => torrent !== this);
    if (error) (this.listenerCount("error") === 0 ? this.client : this).emit("error", error);
    this.emit("close");
    this.files = [];
    (typeof options === "function" ? options : done)?.();
  }
}

export class ClientStandIn extends EventEmitter {
  torrents = [];
  /** Every torrent added, in order. */
  added = [];
  /** While false, an added file does not become ready; {@link listen} lets it. */
  listening = true;
  /** While true, a torrent with metadata does not become ready by itself. */
  verifying = false;
  /** A promise that holds every added torrent before it is parsed. */
  parsing = null;

  /** @param {((torrent: TorrentStandIn) => void) | null} [prepare] - Gives an added torrent its methods. */
  constructor(prepare = null) {
    super();
    this.prepare = prepare;
  }

  // `index.js:257-296`
  add(torrentId, options, ontorrent) {
    const torrent = new TorrentStandIn(this, torrentId, options);
    this.prepare?.(torrent);
    this.torrents.push(torrent);
    this.added.push(torrent);
    torrent.once("_infoHash", () => {
      const first = this.torrents.find((other) => other !== torrent && other.infoHash === torrent.infoHash);
      if (!first) return;
      torrent._destroy(new Error(`Cannot add duplicate torrent ${torrent.infoHash}`));
      ontorrent(first);
    });
    torrent.once("ready", () => ontorrent(torrent));
    torrent._onTorrentId();
    return torrent;
  }

  listen() {
    this.listening = true;
    this.emit("listening");
  }

  // `index.js:468-503`: an error that ends the client closes each torrent without one, then is given to the client.
  _destroy(error) {
    for (const torrent of this.torrents) torrent.destroy();
    this.emit("error", error);
  }
}

/** The pool's methods on a plain object over a client stand-in, and the lines it logs. */
export function poolOver(t, client) {
  const lines = [];
  for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, (line) => { lines.push(line); });
  const pool = Object.assign(Object.create(TorrentPool.prototype), {
    client,
    torrents: new Map(),
    private_pending: new Map(),
    private_idleTimers: new Map(),
    private_lastAccess: new Map(),
    private_stallSince: new Map(),
    private_stallReportedAt: new Map(),
    private_lastAnnounceByTorrent: new WeakMap(),
    private_swarmTimingByTorrent: new WeakMap(),
    private_waitTraceByTorrent: new WeakMap(),
    private_waitTraceHooks: new WeakSet(),
    private_wasWanted: new WeakSet(),
    private_wholeSources: new Set(),
    private_storeExtras: {},
    private_pieceStore: class {}
  });
  t.after(() => { for (const timer of pool.private_idleTimers.values()) clearTimeout(timer); });
  return { pool, lines };
}
