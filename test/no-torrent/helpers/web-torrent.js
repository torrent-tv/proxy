/**
 * @file A stand-in for a torrent that a link or a file gave web addresses, and for the network they lead to: names are
 * answered from a table, servers listen on 127.0.0.1, and each address a socket tries is recorded. The library's own
 * request for a description and `addWebSeed` are cut from its source and its own `WebConn` is used, so that a check judges what the proxy
 * replaces in them. No torrent client, DHT, tracker or swarm is made, and no name is asked on a network.
 */

import diagnosticsChannel from "node:diagnostics_channel";
import dns from "node:dns";
import { EventEmitter, once } from "node:events";
import { readFileSync } from "node:fs";
import { isIP, isIPv6 } from "node:net";
import path from "node:path";
import parseTorrent from "parse-torrent";
import WebConn from "webtorrent/lib/webconn.js";

import * as internals from "../../../services/torrent/worker/WebTorrentTailRepeatAdapter.js";
import { packageFolder } from "../../../utils/package-folder.js";

/** What a module exports; nothing when there is no such module. */
export async function exportsOf(file) {
  try {
    return await import(new URL(`../../../${file}`, import.meta.url));
  } catch (error) {
    if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
    return {};
  }
}

const { createPublicFetch } = await exportsOf("services/torrent/worker/public-fetch.js");
const { DescriptionRoom } = await exportsOf("services/torrent/worker/description-room.js");

/** The one address the checks call public: where their servers listen. */
export const PUBLIC = "127.0.0.1";
/** The same servers by an address that is another text, which the checks call not public. */
export const INNER = "::ffff:127.0.0.1";
export const GIB = 1024 ** 3;

/** A method of the installed library's `Torrent`, as it is written there. */
function libraryMethod(name) {
  const source = readFileSync(path.join(packageFolder(["webtorrent"], import.meta.url), "lib", "torrent.js"), "utf8");
  const start = source.indexOf(`\n  ${name} (`);
  const end = source.indexOf("\n  }\n", start);
  if (start === -1 || end === -1) throw new Error(`webtorrent: no function ${name}`);
  const parallel = (tasks) => { for (const task of tasks) task(() => {}); };
  const Peer = { createWebSeedPeer: (conn, id) => ({ conn, id }) };
  return new Function("fetch", "parseTorrent", "parallel", "USER_AGENT", "WebConn", "Peer",
    `return ({ ${source.slice(start, end + 4)} }).${name};`)(fetch, parseTorrent, parallel, "WebTorrent", WebConn, Peer);
}

/** What the checks need of WebTorrent's `Torrent`. */
class Torrent extends EventEmitter {
  destroyed = false;
  metadata = null;
  path = "";
  client = {};
  _peers = new Map();

  _debug() {}

  _registerPeer(peer) {
    this._peers.set(peer.id, peer);
  }

  _onMetadata(metadata) {
    this._xsRequestsController?.abort();
    this.metadata = metadata;
    this.emit("metadata", metadata);
  }

  _destroy(error) {
    this.destroyed = true;
    this._xsRequestsController?.abort();
    this.emit("ended", error);
  }
}
for (const name of ["_getMetadataFromServer", "addWebSeed"]) Torrent.prototype[name] = libraryMethod(name);

/**
 * @param {import("node:test").TestContext} t
 * @param {object} [options]
 * @param {Record<string, string[][]>} [options.names] - The addresses of each name, one list for each time it is asked;
 *   the last list stands for every later time.
 * @param {((address: string) => boolean) | null} [options.isPublic] - null: the proxy's own decision.
 * @param {() => number} [options.freeBytes]
 * @param {() => number} [options.heapBytes]
 * @param {(url: URL, options: object) => Promise<object>} [options.fetch] - Stands for the proxy's own.
 * @param {object} [options.facts] - Fields of the torrent.
 */
export function webTorrent(t, { names = {}, isPublic = (address) => address === PUBLIC, freeBytes = () => 64 * GIB,
  heapBytes = () => 4 * GIB, fetch: answer, facts = {} } = {}) {
  const asked = [];
  const attempts = [];
  const sockets = [];
  const left = [];
  const warnings = [];
  const reports = new EventEmitter();

  const answers = structuredClone(names);
  const lookup = (name, options, callback) => {
    // An address is its own answer: `server.listen` of the checks asks here too.
    const lists = isIP(name) ? [[name]] : answers[name];
    if (!lists) {
      callback(Object.assign(new Error(`getaddrinfo ENOTFOUND ${name}`), { code: "ENOTFOUND" }));
      return;
    }
    const list = (lists.length > 1 ? lists.shift() : lists[0])
      .map((address) => ({ address, family: isIPv6(address) ? 6 : 4 }));
    if (options.all) callback(null, list);
    else callback(null, list[0].address, list[0].family);
  };
  t.mock.method(dns, "lookup", lookup);

  const watch = ({ socket }) => {
    sockets.push(socket);
    socket.on("connectionAttempt", (address) => { attempts.push(address); });
  };
  diagnosticsChannel.subscribe("net.client.socket", watch);

  const torrent = Object.assign(new Torrent(), facts);
  const first = Promise.withResolvers();
  torrent.on("metadata", () => first.resolve("taken"));
  torrent.on("warning", ({ message }) => { warnings.push(message); first.resolve("warned"); });
  torrent.on("ended", () => first.resolve("ended"));
  internals.wrapOnMetadata(torrent);
  internals.boundWebAddresses?.(torrent, {
    fetch: answer ?? createPublicFetch({
      lookup,
      ...(isPublic ? { isPublic: (address) => { asked.push(address); return isPublic(address); } } : {})
    }),
    room: new DescriptionRoom({ freeBytes, heapBytes }),
    onLeft: (report) => { left.push(report); first.resolve(report.kind); reports.emit("left"); }
  });

  t.after(() => {
    diagnosticsChannel.unsubscribe("net.client.socket", watch);
    torrent._xsRequestsController?.abort();
    for (const { conn } of torrent._peers.values()) conn.destroy();
  });

  return {
    torrent,
    /** The addresses the decision was asked about, each once. */
    asked: () => [...new Set(asked)],
    /** The addresses a socket tried, in order. */
    attempts,
    /** The reports of addresses that were left. */
    left,
    /** The texts of the library's own warnings, which the pool logs. */
    warnings,
    /** Waits until `count` addresses were left. */
    async leaves(count) {
      while (left.length < count) await once(reports, "left");
    },
    /** The bytes read from every connection. */
    bytesRead: () => sockets.reduce((sum, socket) => sum + socket.bytesRead, 0),
    /** Asks every `xs` for the description. @returns {Promise<string>} The first thing that came of it. */
    describe() {
      torrent._getMetadataFromServer();
      return first.promise;
    },
    /** Asks a web seed for bytes of a piece, as the library's connection does. */
    seed(url) {
      torrent.addWebSeed(url);
      return (piece, offset, length) => new Promise((resolve) => {
        torrent._peers.get(url).conn.httpRequest(piece, offset, length, (error, data) => resolve({ error, data }));
      });
    }
  };
}
