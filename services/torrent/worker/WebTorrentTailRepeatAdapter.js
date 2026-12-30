/**
 * @file The boundary for private WebTorrent 2.8.5 state and wire queues.
 * Keep library-private assumptions here and check them when the pinned
 * WebTorrent (with its `lib/webconn.js`), torrent-piece, bittorrent-protocol (4.1.21), ut_metadata (4.0.3) or
 * ut_pex (4.0.4) version changes.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import parseTorrent from "parse-torrent";
import { concat } from "uint8-util";

import { readStated } from "../../../utils/bencoded-values.js";
import { unionInclusive } from "../../../utils/byte-ranges.js";
import { packageFolder } from "../../../utils/package-folder.js";
import { statedPiecesDisagreement } from "../../../utils/stated-pieces.js";
import { Statement } from "../../../utils/own-words.js";
import { pieceStart } from "../demand/pieces.js";
import { pieceStoreOf } from "../piece-store-of.js";
import { refusalOf } from "./public-fetch.js";

// torrent-piece 3.0.2, index.js: BLOCK_LENGTH.
export const BLOCK_BYTES = 1 << 14;

/** The longest message libtorrent takes: OpenSpec change `stated-messages`, design.md, "The longest message". */
const LONGEST_MESSAGE_BYTES = 1 << 20;
/** The extensions WebTorrent gives a connection, by the names a peer numbers them with. */
const EXTENSIONS = ["ut_metadata", "ut_pex", "lt_donthave"];

/** @returns {Function} The class `Wire` WebTorrent makes its connections of. */
export function wireClass() {
  const folder = packageFolder(["webtorrent", "bittorrent-protocol"], import.meta.url);
  return createRequire(import.meta.url)(path.join(folder, "index.js")).default;
}

/**
 * Keep of a peer's extended handshake what is read after it was handled. An incoming connection can read it before it
 * is given its extensions, so their numbers are kept by name too.
 *
 * @param {object} wire
 */
function keepWhatIsRead(wire) {
  const reqq = wire.peerExtendedHandshake?.reqq;
  wire.peerExtendedHandshake = typeof reqq === "number" ? { reqq } : {};
  const numbers = wire.peerExtendedMapping;
  const names = [...Object.keys(wire._ext), ...EXTENSIONS].filter((name) => Object.hasOwn(numbers, name));
  wire.peerExtendedMapping = Object.fromEntries(names.map((name) => [name, numbers[name]]));
}

/**
 * Check the length a peer states for a message before its bytes are kept, keep the bytes of a message that is on its
 * way in one piece of memory, and keep of an extended handshake only what is read later. For every connection made of
 * the class, so to be called before the client is made: an incoming connection reads messages before WebTorrent has
 * found its torrent.
 *
 * @param {Function} Wire - The class of `bittorrent-protocol`.
 * @param {(stated: { wire: object, length: number, longest: number }) => void} onRefused - Once for a connection that
 *   is closed for the length of a message.
 * @param {(unread: { wire: object, reason: string }) => void} [onUnread] - Once for a connection that got an extended
 *   handshake that cannot be processed. What was read of it before that place stays.
 * @throws {Error} When the class has not the functions this replaces.
 */
export function boundMessages(Wire, onRefused, onUnread = () => {}) {
  for (const name of ["_write", "_onMessageLength", "_onExtended"]) {
    if (typeof Wire.prototype[name] !== "function") throw new Error(`bittorrent-protocol: no function Wire.${name}`);
  }
  const { _write: write, _onMessageLength: readLength, _onExtended: readExtended } = Wire.prototype;
  const refused = new WeakSet();
  const unread = new WeakSet();
  /** @type {WeakMap<object, { bytes: Uint8Array, used: number }>} What has come of the awaited message, as it came. */
  const waiting = new WeakMap();

  Wire.prototype._onMessageLength = function (buffer) {
    const length = Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength).readUInt32BE(0);
    // A web seed is a wire of this process, which makes its messages of the bytes it fetched.
    if (length <= LONGEST_MESSAGE_BYTES || this.type === "webSeed") return readLength.call(this, buffer);
    refused.add(this);
    // The loop of `_write` ends here: more is awaited than can come.
    this._parse(Number.POSITIVE_INFINITY, this._onMessageLength);
    this._buffer = [];
    this._bufferSize = 0;
    onRefused({ wire: this, length, longest: LONGEST_MESSAGE_BYTES });
    this.destroy();
  };

  // A part that does not complete the awaited message is held as it came: the library decrypts it with the rest, and
  // it would join every part to all before it.
  Wire.prototype._write = function (data, cb) {
    // The callback is called: without it the stream never finishes.
    if (refused.has(this)) return cb(null);
    if (this._parser !== this._onMessage) return write.call(this, data, cb);
    const awaited = this._parserSize - this._bufferSize;
    const held = waiting.get(this) ?? { bytes: new Uint8Array(0), used: 0 };
    const used = held.used + data.length;
    const complete = used >= awaited;
    if (complete && held.used === 0) return write.call(this, data, cb);
    if (used > held.bytes.length) {
      const bytes = new Uint8Array(Math.max(used, Math.min(2 * held.bytes.length, awaited)));
      bytes.set(held.bytes.subarray(0, held.used));
      held.bytes = bytes;
    }
    held.bytes.set(data, held.used);
    held.used = used;
    if (complete) {
      waiting.delete(this);
      return write.call(this, held.bytes.subarray(0, used), cb);
    }
    waiting.set(this, held);
    cb(null);
  };

  Wire.prototype._onExtended = function (number, bytes) {
    try {
      return readExtended.call(this, number, bytes);
    } catch (error) {
      // An error that leaves the class leaves the write open: the wire would neither read on nor close.
      if (number !== 0) throw error;
      if (unread.has(this)) return;
      unread.add(this);
      onUnread({ wire: this, reason: error.message });
    } finally {
      if (number === 0) keepWhatIsRead(this);
    }
  };
}

/**
 * Skip the piece numbers of a peer that name no piece of the torrent, in `have`, `suggest`, `allowed fast` and the
 * part of a bitfield longer than the torrent's. While the number of pieces is not known, only a number below 0 is
 * skipped; what was kept and names no piece is let go when it becomes known. To be called before any peer is added.
 *
 * @param {object} torrent
 * @param {(skipped: { wire: object, infoHash: string, message: string, number: number, pieces: number }) => void}
 *   onSkipped - Once for a connection. `number` of a bitfield is its length in bytes.
 */
export function boundPieceNumbers(torrent, onSkipped) {
  const reported = new WeakSet();
  const count = () => torrent.pieces?.length ?? 0;
  const report = (wire, message, number) => {
    if (reported.has(wire)) return;
    reported.add(wire);
    onSkipped({ wire, infoHash: torrent.infoHash, message, number, pieces: count() });
  };
  /** Let go of what a connection kept while the numbers could not be compared, or before it was given here. */
  const letGo = (wire) => {
    const pieces = count();
    if (!pieces || !wire.peerAllowedFastSet || !wire.peerPieces) return;
    const past = wire.peerAllowedFastSet.filter((index) => index < 0 || index >= pieces);
    if (past.length > 0) {
      wire.peerAllowedFastSet = wire.peerAllowedFastSet.filter((index) => !past.includes(index));
      report(wire, "an earlier message", past[0]);
    }
    const bytes = Math.ceil(pieces / 8);
    const held = wire.peerPieces;
    if (held.buffer.length <= bytes) return;
    const beyond = held.buffer.subarray(bytes);
    const at = beyond.findIndex((byte) => byte !== 0);
    // BEP 3: the high bit of a byte is its lowest piece number.
    if (at !== -1) report(wire, "an earlier message", 8 * (bytes + at) + Math.clz32(beyond[at]) - 24);
    // A copy: `slice` of a `Buffer` is a view, which would hold the long memory.
    wire.peerPieces = new held.constructor(new Uint8Array(held.buffer.subarray(0, bytes)));
  };

  onEachWire(torrent, (wire) => {
    for (const [name, message] of [["_onHave", "have"], ["_onSuggest", "suggest"], ["_onAllowedFast", "allowed fast"]]) {
      const read = wire[name];
      if (typeof read !== "function") continue;
      wire[name] = function (index) {
        const pieces = count();
        if (index < 0 || (pieces && index >= pieces)) return report(this, message, index);
        return read.call(this, index);
      };
    }
    const readBitfield = wire._onBitField;
    if (typeof readBitfield === "function") {
      wire._onBitField = function (buffer) {
        const pieces = count();
        const bytes = Math.ceil(pieces / 8);
        if (!pieces || buffer.length <= bytes) return readBitfield.call(this, buffer);
        report(this, "bitfield", buffer.length);
        // A copy: a view would hold the whole message.
        return readBitfield.call(this, new Uint8Array(buffer.subarray(0, bytes)));
      };
    }
    letGo(wire);
  });
  torrent.on("metadata", () => {
    for (const wire of torrent.wires) letGo(wire);
  });
}

/** OpenSpec change `peer-extension-messages`, design.md, "The number of addresses" and "What is kept". */
const PEX_ADDRESSES = 100;

/** The lists of a `ut_pex` message with at most `PEX_ADDRESSES` added and dropped, IPv4 first. */
function cutAddressLists(message) {
  const lists = {};
  const stated = {};
  for (const name of ["added", "dropped"]) {
    let room = PEX_ADDRESSES;
    stated[name] = 0;
    for (const [key, size] of [[name, 6], [`${name}6`, 18]]) {
      const value = message[key];
      // BEP 11 states byte strings; the library would take memory for a length that another value states.
      if (!ArrayBuffer.isView(value)) continue;
      const addresses = Math.floor(value.length / size);
      stated[name] += addresses;
      lists[key] = addresses > room ? value.subarray(0, room * size) : value;
      room -= Math.min(addresses, room);
    }
  }
  // Without its flags the library drops the message, so their absence is kept.
  for (const key of ["added.f", "added6.f"]) {
    const flags = message[key];
    if (flags !== undefined) lists[key] = ArrayBuffer.isView(flags) ? flags : new Uint8Array(0);
  }
  return { lists, stated };
}

/**
 * Bound the addresses `ut_pex` takes from a message and keeps for a connection. To be called before any peer is added.
 *
 * @param {object} torrent
 * @param {(cut: { wire: object, infoHash: string, limit: number, added: number, dropped: number }) => void} onCut -
 *   Once for a connection, with the most that are taken of each and the numbers of addresses the message states.
 */
export function boundPexAddresses(torrent, onCut) {
  // The copy of `bencode` that `ut_pex` reads with.
  const folder = packageFolder(["webtorrent", "ut_pex", "bencode"], import.meta.url);
  const bencode = createRequire(import.meta.url)(path.join(folder, "index.js")).default;
  onEachWire(torrent, (wire) => {
    const exchange = wire.ut_pex;
    if (typeof exchange?.onMessage !== "function") return;
    const read = exchange.onMessage;
    let reported = false;
    exchange.onMessage = function (message) {
      let decoded;
      try {
        decoded = bencode.decode(message);
      } catch {
        // silent-ok: the library cannot decode it either, and drops it.
      }
      if (!decoded || typeof decoded !== "object" || Array.isArray(decoded) || ArrayBuffer.isView(decoded)) {
        return read.call(this, message);
      }
      const { lists, stated } = cutAddressLists(decoded);
      read.call(this, bencode.encode(lists));
      for (const kept of [this._remoteAddedPeers, this._remoteDroppedPeers]) {
        for (const address of Object.keys(kept).slice(0, -PEX_ADDRESSES)) delete kept[address];
      }
      if (reported || (stated.added <= PEX_ADDRESSES && stated.dropped <= PEX_ADDRESSES)) return;
      reported = true;
      onCut({ wire, infoHash: torrent.infoHash, limit: PEX_ADDRESSES, ...stated });
    };
  });
}

/**
 * Take no memory for the size a peer states for a description: hold the pieces of a connection as they come and put
 * them together when all have. A piece counts only in its whole length. Once the torrent has its description no
 * connection is asked for it, and nothing is held. To be called after `askForDescriptionOnce` and
 * `dropMalformedMetadata`, whose wrappers this stands on, and before any peer is added.
 *
 * @param {object} torrent
 */
export function holdDescriptionPieces(torrent) {
  /** @type {WeakMap<object, Map<number, Uint8Array>>} The pieces of each connection's `ut_metadata`, by number. */
  const pieces = new WeakMap();
  onEachWire(torrent, (wire) => {
    const exchange = wire.ut_metadata;
    if (typeof exchange?._requestPieces !== "function") return;
    const held = new Map();
    pieces.set(exchange, held);
    exchange._requestPieces = function () {
      // A handshake, `fetch` and a refused comparison all ask from here.
      if (torrent.metadata) this.cancel();
      if (!this._fetching) return;
      held.clear();
      this._bitfield.buffer.fill(0);
      for (let piece = 0; piece < this._numPieces; piece += 1) this._request(piece);
    };
    exchange._onData = function (piece, bytes) {
      if (!this._fetching) return;
      // BEP 9: each piece is 16 KiB but the last, which ends the description. `dropMalformedMetadata` drops the error.
      if (!(Number.isInteger(piece) && piece >= 0 && piece < this._numPieces &&
          bytes.length === Math.min(BLOCK_BYTES, this._metadataSize - piece * BLOCK_BYTES))) {
        throw new RangeError("a piece that is not in the description of the stated size");
      }
      // A copy: a view would hold the whole message.
      held.set(piece, new Uint8Array(bytes));
      this._bitfield.set(piece);
      this._checkDone();
    };
    exchange._checkDone = async function () {
      for (let piece = 0; piece < this._numPieces; piece += 1) {
        if (!this._bitfield.get(piece)) return;
      }
      const metadata = new Uint8Array(this._metadataSize);
      for (const [piece, bytes] of held) metadata.set(bytes, piece * BLOCK_BYTES);
      held.clear();
      this.metadata = metadata;
      if (await this.setMetadata(metadata)) return;
      if (this.metadata === metadata) this.metadata = undefined;
      this._failedMetadata();
    };
  });
  torrent.on("metadata", () => {
    for (const wire of torrent.wires) {
      const held = pieces.get(wire.ut_metadata);
      if (!held) continue;
      held.clear();
      wire.ut_metadata.cancel();
    }
  });
}

function pieceBuffer(piece) {
  const buffer = piece?._buffer;
  return Array.isArray(buffer) ? buffer : null;
}

export function hasBlockBuffer(piece) {
  return pieceBuffer(piece) !== null;
}

export function hasReceivedBlock(piece, index) {
  const length = Math.min(BLOCK_BYTES, piece.length - index * BLOCK_BYTES);
  return length > 0 && piece._buffer?.[index]?.length === length;
}

export function wireRequests(wire) {
  const queue = wire?.requests;
  return Array.isArray(queue) ? queue.values() : [];
}

export function wireRequestCount(wire, pieceIndex) {
  const queue = wire?.requests;
  if (!Array.isArray(queue)) return 0;
  if (pieceIndex === undefined) return queue.length;
  let count = 0;
  for (const request of queue) if (request?.piece === pieceIndex) count += 1;
  return count;
}

const timedWires = new WeakSet();

/**
 * Observe the entry appended by bittorrent-protocol's synchronous request.
 * Tail repeat reads askedAt to find how long the wire has held the block.
 */
export function installWireRequestTiming(wire, onQueued, now = Date.now) {
  if (typeof wire?.request !== "function" || timedWires.has(wire)) return false;
  const request = wire.request;
  wire.request = function (...args) {
    const queued = this.requests.length;
    const answer = request.apply(this, args);
    if (this.requests.length > queued) {
      const [index, offset, length] = args;
      const askedAt = now();
      this.requests[queued].askedAt = askedAt;
      const finish = onQueued(index, offset, length, askedAt);
      const pending = this.requests[queued];
      if (typeof finish === "function" && typeof pending.callback === "function") {
        const deliver = pending.callback;
        let observed = false;
        pending.callback = function (error, bytes) {
          if (observed) return deliver.apply(this, arguments);
          observed = true;
          const phase = error ? error.message === "request was cancelled" ? "cancelled" : "failed" : "arrived";
          const accepted = finish(phase, bytes?.length);
          return phase === "arrived" && accepted !== false && finish.deliver
            ? finish.deliver(deliver, this, arguments) : deliver.apply(this, arguments);
        };
      }
    }
    return answer;
  };
  timedWires.add(wire);
  return true;
}

/**
 * WebTorrent 2.8.5's _request calls store.put only after the assembled
 * piece matches its hash. Bind that exact continuation to the last arrival;
 * an arbitrary store put or WebTorrent's later bitfield event proves no hash.
 */
export function observeDownloadVerification(torrent, verified) {
  const incoming = new AsyncLocalStorage();
  const wrapped = new WeakSet();
  return {
    deliver(piece, attempt, callback, owner, args) {
      return incoming.run({ piece, attempt }, () => callback.apply(owner, args));
    },
    attach(store) {
      if (typeof store?.put !== "function" || wrapped.has(store)) return;
      const put = store.put;
      store.put = function (piece, bytes, ...args) {
        const delivery = incoming.getStore();
        if (store === torrent.store && delivery?.piece === piece && !delivery.observed) {
          delivery.observed = true;
          // Do not propagate the proof into code called from the write.
          return incoming.exit(() => {
            verified(piece, bytes?.byteLength, delivery.attempt);
            return put.call(this, piece, bytes, ...args);
          });
        }
        return put.call(this, piece, bytes, ...args);
      };
      wrapped.add(store);
    }
  };
}

export function selectionItems(torrent) {
  const items = torrent?._selections?._items;
  return Array.isArray(items) ? items : [];
}

/** Effective non-stream pieces, not the original selection or the scheduler's intent. */
export function observedSwarmSelections(torrent) {
  const items = torrent?._selections?._items;
  if (!Array.isArray(items)) return;
  const ranges = [];
  for (const item of items) {
    if (item?.isStreamSelection) continue;
    const { from, to, offset = 0 } = item ?? {};
    const first = from + offset;
    if (![from, to, offset, first].every(Number.isSafeInteger) || from < 0 || to < from || offset < 0) return;
    if (first <= to) ranges.push([first, to]);
  }
  return unionInclusive(ranges);
}

const selectionCollectors = new WeakMap();

/** WebTorrent advances offsets and removes finished selections inside this call. */
export function observeSwarmSelectionCollection(torrent, observe) {
  if (!selectionCollectors.has(torrent) && !wrapTorrentMethod(torrent, "_gcSelections", collect => function (...args) {
    let finish;
    try { finish = selectionCollectors.get(this)?.(); }
    catch { /* An observer cannot delay or refuse the native collection. */ }
    try {
      return collect.apply(this, args);
    } finally {
      try { finish?.(); }
      catch { /* Preserve the library's return or throw. */ }
    }
  })) return;
  selectionCollectors.set(torrent, observe);
}

export function criticalPieceCount(torrent) {
  return Array.isArray(torrent?._critical)
    ? torrent._critical.reduce((count, flag) => (flag ? count + 1 : count), 0)
    : 0;
}

export function torrentOfFile(file) {
  return file?._torrent;
}

export function canMarkUnverified(torrent) {
  return typeof torrent._markUnverified === "function";
}

export function markUnverified(torrent, index) {
  torrent._markUnverified(index);
}

export function readPeerCounts(torrent) {
  const read = value => typeof value === "number" && Number.isFinite(value) ? value : null;
  let knownPeers = null;
  let queuedPeers = null;
  try {
    knownPeers = read(torrent?._peersLength);
    queuedPeers = read(torrent?._numQueued);
  } catch {
    // silent-ok: these getters can throw on a destroyed torrent.
  }
  return { knownPeers, queuedPeers };
}

export function torrentPeers(torrent) {
  return torrent?._peers?.values?.() ?? [];
}

export function hasPeer(torrent, address) {
  return torrent._peers?.has(address);
}

export function dialQueue(torrent) {
  return torrent?._queue;
}

export function observeDialQueuePush(torrent, onPush) {
  const queue = dialQueue(torrent);
  if (!Array.isArray(queue)) return;
  const push = queue.push;
  queue.push = function (...items) {
    onPush(items);
    return push.apply(this, items);
  };
}

export function removeQueuedPeer(torrent, peer) {
  const removed = peer && typeof peer === "object" ? peer : torrent._peers?.get(peer);
  const queue = dialQueue(torrent);
  if (!removed || !Array.isArray(queue)) return;
  const index = queue.indexOf(removed);
  if (index !== -1) queue.splice(index, 1);
}

export function connectedPeerCount(torrent) {
  return torrent?._numConns;
}

function wrapTorrentMethod(torrent, name, wrap) {
  const original = torrent?.[name];
  if (typeof original !== "function") return false;
  torrent[name] = wrap(original);
  return true;
}

export function wrapDrain(torrent, wrap) {
  return wrapTorrentMethod(torrent, "_drain", wrap);
}

export function wrapInternalAddPeer(torrent, wrap) {
  return wrapTorrentMethod(torrent, "_addPeer", wrap);
}

export function wrapStartDiscovery(torrent, wrap) {
  return wrapTorrentMethod(torrent, "_startDiscovery", original => wrap(original, () => torrent.discovery));
}

export function wrapOnStore(torrent, wrap) {
  return wrapTorrentMethod(torrent, "_onStore", wrap);
}

/**
 * Compare the metadata a torrent receives with its own piece hashes before
 * WebTorrent makes files, a store and pieces from it. Metadata that disagrees
 * ends the torrent with the reason, as metadata that cannot be read does. Bytes are
 * first read by `readStated`: what it refuses or cannot read ends the torrent with its error, unparsed.
 */
export function wrapOnMetadata(torrent) {
  return wrapTorrentMethod(torrent, "_onMetadata", (onMetadata) => async function (metadata) {
    if (this.metadata || this.destroyed) return;
    let parsed = metadata;
    if (!metadata?.infoHash) {
      if (ArrayBuffer.isView(metadata)) {
        try {
          readStated(Buffer.from(metadata.buffer, metadata.byteOffset, metadata.byteLength));
        } catch (error) {
          this._destroy(error);
          return;
        }
      }
      try {
        parsed = await parseTorrent(metadata);
      } catch {
        // silent-ok: the original parses it again and ends the torrent with this error.
        return onMetadata.call(this, metadata);
      }
      // Another copy may have been taken, or the torrent ended, while this one was parsed.
      if (this.metadata || this.destroyed) return;
    }
    const disagreement = statedPiecesDisagreement(parsed);
    if (disagreement) {
      this._destroy(new Statement(`The torrent ${disagreement}.`));
      return;
    }
    return onMetadata.call(this, parsed);
  });
}

/** @type {WeakMap<object, ((wire: object) => void)[]>} */
const wireListeners = new WeakMap();

/** One `wire` listener of the torrent for all the wrappers here: Node warns of a leak at the eleventh. */
function onEachWire(torrent, listener) {
  let listeners = wireListeners.get(torrent);
  if (!listeners) {
    wireListeners.set(torrent, listeners = []);
    torrent.on("wire", (wire) => {
      for (const each of listeners) each(wire);
    });
  }
  listeners.push(listener);
}

/**
 * Take a description from a peer only as it was compared with the infohash: the
 * wire takes no metadata from its peer until the comparison has ended. A wire is
 * asked again once in its life; after the last refusal it takes and asks for
 * nothing. To be called before any peer is added.
 */
export function refuseWrongDescriptions(torrent, onRefused) {
  onEachWire(torrent, (wire) => {
    const exchange = wire.ut_metadata;
    if (typeof exchange?.setMetadata !== "function") return;
    const compare = exchange.setMetadata;
    const askAgain = exchange._failedMetadata;
    let refusedBefore = false;
    // Reported after the library has asked again, so that it says what was done.
    let refusal = null;
    const report = () => {
      const told = refusal;
      refusal = null;
      if (told) onRefused(told);
    };
    exchange.setMetadata = async function (metadata) {
      // The torrent's own description, given to the wire, is not the peer's.
      if (!this._fetching || metadata !== this.metadata) return compare.call(this, metadata);
      this._fetching = false;
      if (await compare.call(this, metadata)) return true;
      // The torrent may have given the wire its description meanwhile.
      if (this._metadataComplete) return true;
      // Once for the life of the wire, and only when the library asks (`_failedMetadata`).
      const asksAgain = !refusedBefore && this._remainingRejects > this._numPieces;
      refusedBefore = true;
      if (asksAgain) this._fetching = true;
      else this.fetch = () => {}; // For good: `fetch()` would start it again.
      const real = createHash("sha1").update(metadata).digest("hex");
      refusal = { wire, stated: this._infoHash, real, asksAgain };
      if (typeof askAgain !== "function") report();
      return false;
    };
    if (typeof askAgain !== "function") return;
    exchange._failedMetadata = function () {
      try {
        askAgain.call(this);
      } catch {
        // silent-ok: the peer's handshake withdrew `ut_metadata`, so no request can be sent to
        // it. The refusal below says so, and nothing more is asked of this wire.
        this.cancel();
        this.fetch = () => {};
      }
      // Also when the torrent has its description by now and nothing was asked.
      if (refusal && !this._fetching) refusal.asksAgain = false;
      report();
    };
  });
}

/**
 * Drop a metadata message that `ut_metadata` cannot process, as it drops one it cannot
 * decode. An error there would leave the wire's write open: the wire would neither read
 * on nor close. Reported once for a wire. To be called before any peer is added.
 */
export function dropMalformedMetadata(torrent, onDropped) {
  onEachWire(torrent, (wire) => {
    const exchange = wire.ut_metadata;
    if (typeof exchange?.onMessage !== "function") return;
    const read = exchange.onMessage;
    let reported = false;
    exchange.onMessage = function (message) {
      try {
        read.call(this, message);
      } catch (error) {
        if (reported) return;
        reported = true;
        onDropped({ wire, stated: this._infoHash, reason: error.message });
      }
    };
  });
}

/**
 * Leave a description that is being asked for as it is when the peer repeats its
 * extended handshake: `ut_metadata` would empty it and ask for every piece again. BEP 10
 * lets a client ignore a repeated handshake or a part of it. To be called before any peer is added.
 */
export function askForDescriptionOnce(torrent, onRepeated) {
  onEachWire(torrent, (wire) => {
    const exchange = wire.ut_metadata;
    if (typeof exchange?.onExtendedHandshake !== "function") return;
    const start = exchange.onExtendedHandshake;
    let reported = false;
    exchange.onExtendedHandshake = function (handshake) {
      // Null before the first size; 0 once the library no longer answers a reject with a request.
      const asking = this._fetching && this._remainingRejects > 0;
      if (!asking) return start.call(this, handshake);
      if (reported) return;
      reported = true;
      onRepeated({ wire, stated: this._infoHash, pieces: this._numPieces });
    };
  });
}

/** Point a wire that holds the complete description at the torrent's own bytes. */
function referToDescription(torrent, wire) {
  const held = wire.ut_metadata;
  const description = torrent.infoBuffer;
  if (!held?._metadataComplete || !description || held.metadata === description) return;
  // Bytes that differ stay: a peer is answered with what it was answered with before.
  if (Buffer.compare(held.metadata, description) === 0) held.metadata = description;
}

/**
 * Keep one description of a torrent for all its peers. `ut_metadata` otherwise
 * makes a copy for each wire. To be called before any peer is added.
 */
export function shareDescription(torrent) {
  onEachWire(torrent, (wire) => {
    referToDescription(torrent, wire);
    wire.ut_metadata?.on("metadata", () => referToDescription(torrent, wire));
  });
  torrent.on("metadata", () => {
    for (const wire of torrent.wires) referToDescription(torrent, wire);
  });
}

/** The wires that hold a complete description, and how many of them hold a copy of their own. */
export function countDescriptionHolders(torrent) {
  let held = 0;
  let copies = 0;
  for (const wire of torrent.wires ?? []) {
    if (!wire.ut_metadata?._metadataComplete) continue;
    held += 1;
    if (wire.ut_metadata.metadata !== torrent.infoBuffer) copies += 1;
  }
  return { held, copies };
}

export function wrapVerifyPieces(torrent, wrap) {
  return wrapTorrentMethod(torrent, "_verifyPieces", wrap);
}

/**
 * Verify only the pieces the store holds. WebTorrent asks its store for every
 * piece, which blocked the thread for a large torrent (torrent-tv/meta#588). A
 * piece not listed needs nothing: it was just made unverified. A torrent with a
 * startup bitfield, or whose store cannot list, is verified as before.
 *
 * @param {object} torrent
 * @param {(counts: { pieces: number, held: number, good: number, checkMs: number }) => void} onVerified
 */
export function verifyHeldPieces(torrent, onVerified) {
  return wrapVerifyPieces(torrent, (original) => function (done, ...args) {
    const store = this._hasStartupBitfield ? null : pieceStoreOf(this);
    if (typeof store?.heldPieces !== "function") return original.call(this, done, ...args);
    const startedAt = performance.now();
    const held = store.heldPieces();
    return this._verifyPiecesUsingHash(held, (...result) => {
      if (!result[0]) {
        onVerified({
          pieces: this.pieces.length,
          held: held.length,
          good: held.filter((index) => this.bitfield.get(index)).length,
          checkMs: performance.now() - startedAt
        });
      }
      return done?.(...result);
    });
  });
}

/** Keep work in the existing startup batches, not later verification/rescans. */
export function observeStartupVerification(torrent, begin) {
  const running = new AsyncLocalStorage();
  wrapVerifyPieces(torrent, original => function (done, ...args) {
    const startup = begin();
    if (!startup) return original.call(this, done, ...args);
    try {
      return running.run({ startup }, () => original.call(this, (...result) => {
        startup.end(result[0]);
        return done?.(...result);
      }, ...args));
    } catch (error) {
      startup.end(error);
      throw error;
    }
  });
  wrapTorrentMethod(torrent, "_verifyPiecesUsingHash", original => function (pieces, done, ...args) {
    const startup = running.getStore()?.startup;
    const batch = Array.isArray(pieces) ? startup?.batch(pieces.length) : null;
    if (!batch) return original.call(this, pieces, done, ...args);
    try {
      return running.run({ startup, batch }, () => original.call(this, pieces, (...result) => {
        batch.end(result[0]);
        // The bitfield callback may dispatch a fallback. It belongs to the
        // same startup, never to the sample batch that just settled.
        return running.run({ startup }, () => done?.(...result));
      }, ...args));
    } catch (error) {
      batch.end(error);
      throw error;
    }
  });
  wrapTorrentMethod(torrent, "_verifyPiece", original => function (index, done, ...args) {
    const batch = running.getStore()?.batch;
    if (!batch) return original.call(this, index, done, ...args);
    let checked = false;
    return original.call(this, index, (...result) => {
      if (!checked) {
        checked = true;
        batch.checked(result[0]);
      }
      return done?.(...result);
    }, ...args);
  });
}

/** @returns {URL | null} Null when the text is no http or https address. */
function webAddress(text) {
  // The library's own check (`addWebSeed`). `new URL` alone also takes other spellings, which the library refuses
  // with a warning that holds the whole text.
  return /^https?:\/\/.+/.test(text) && URL.canParse(text) ? new URL(text) : null;
}

/**
 * Tells once of each named address of a torrent that is left. No line holds the text of an address.
 *
 * @param {object} torrent
 * @param {(report: { kind: "refused" | "dropped", stated: string, origin: string | null, reason: string }) => void}
 *   onLeft
 */
function leftAddresses(torrent, onLeft) {
  const told = new Set();
  const tell = (kind, address, origin, reason) => {
    if (told.has(address)) return;
    told.add(address);
    onLeft({ kind, stated: torrent.infoHash, origin, reason });
  };
  return {
    notWeb: (address) => tell("refused", address, null, "not an http or https address"),
    dropped: (address, origin, reason) => tell("dropped", address, origin, reason),
    /** @returns {boolean} Whether the error is the refusal of an address, which is then told. */
    refused(address, origin, error) {
      const refusal = refusalOf(error);
      if (!refusal) return false;
      const led = refusal.origin === origin ? "" : `it leads to ${refusal.origin}, and `;
      tell("refused", address, origin, `${led}${refusal.message}`);
      return true;
    }
  };
}

// What WebTorrent names itself to a web server: `lib/torrent.js` and `lib/webconn.js`.
const USER_AGENT = `WebTorrent/${createRequire(import.meta.url)(
  path.join(packageFolder(["webtorrent"], import.meta.url), "version.cjs"))} (https://webtorrent.io)`;

/**
 * Ends the request once `read` has: that also closes what is left unread, the body of a redirect among it, whose
 * connection `fetch` otherwise holds until its signal is aborted.
 *
 * @template T
 * @param {AbortSignal} signal
 * @param {(signal: AbortSignal) => Promise<T>} read
 * @returns {Promise<T>}
 */
async function endedAfter(signal, read) {
  const done = new AbortController();
  try {
    return await read(AbortSignal.any([signal, done.signal]));
  } finally {
    done.abort();
  }
}

/**
 * The description one web server gives, through the checks of a `.torrent` file and the comparison with the infohash.
 *
 * @returns {Promise<string | null>} Why the answer is not used; null when it is, or is no longer wanted.
 */
async function takeDescription(torrent, url, { fetch, signal, body }) {
  const response = await fetch(url, { headers: { "user-agent": USER_AGENT }, signal });
  if (response.status !== 200) return `status ${response.status}`;
  // One buffer that at least doubles: no part is kept, so the memory follows the bytes whatever their parts. It is at
  // most twice as long as what `body` was told of.
  let buffer = Buffer.alloc(0);
  let length = 0;
  for await (const chunk of response.body ?? []) {
    if (!body.add(chunk.length)) return body.shortage;
    if (length + chunk.length > buffer.length) {
      const longer = Buffer.alloc(Math.max(2 * buffer.length, length + chunk.length));
      longer.set(buffer.subarray(0, length));
      buffer = longer;
    }
    buffer.set(chunk, length);
    length += chunk.length;
  }
  const bytes = buffer.subarray(0, length);
  let stated;
  try {
    stated = readStated(bytes);
  } catch (error) {
    return error.message;
  }
  if (!body.holds(stated, bytes.length)) return body.shortage;
  let parsed;
  try {
    parsed = await parseTorrent(bytes);
  } catch {
    return "not a torrent file";
  }
  if (parsed.infoHash !== torrent.infoHash) return `the description of another torrent, ${parsed.infoHash}`;
  if (!signal.aborted) torrent._onMetadata(parsed);
  return null;
}

async function describeFrom(torrent, address, { fetch, room, signal, left }) {
  const url = webAddress(address);
  if (!url) return left.notWeb(address);
  const body = room.open();
  try {
    const reason = await endedAfter(signal, (ends) => takeDescription(torrent, url, { fetch, signal: ends, body }));
    if (reason && !signal.aborted) left.dropped(address, url.origin, reason);
  } catch (error) {
    // The torrent has its description or has ended.
    if (signal.aborted || left.refused(address, url.origin, error)) return;
    // The code of the network error: the text of the error itself can hold the whole address.
    left.dropped(address, url.origin, error.cause?.code ?? error.cause?.message ?? "the request failed");
  } finally {
    body.end();
  }
}

// lib/webconn.js: SOCKET_TIMEOUT.
const PIECE_TIMEOUT_MS = 60_000;

/**
 * The parts of files that hold the bytes `first` to `last` of a torrent, asked for as `lib/webconn.js` asks for them.
 *
 * @returns {{ url: string, start: number, end: number, length: number }[]} `length`: the bytes the file has there.
 */
function rangesOf({ files, path: folder }, url, first, last) {
  if (files.length <= 1) return [{ url, start: first, end: last, length: last - first + 1 }];
  const held = files.filter((file) => file.offset <= last && file.offset + file.length > first);
  if (held.length === 0) throw new Error("Could not find file corresponding to web seed range request");
  return held.map((file) => {
    const start = Math.max(first - file.offset, 0);
    return {
      url: `${url}${url.endsWith("/") ? "" : "/"}${file.path.replace(folder, "")}`,
      start,
      // The library's own end, which for a file after the first can be past the file's.
      end: Math.min(file.offset + file.length - 1, last - file.offset),
      length: Math.max(Math.min(file.length, last - file.offset + 1) - start, 0)
    };
  });
}

/** The bytes of one range, read no further than the first bytes past those asked for. */
async function readRange(fetch, { url, start, end, length }, signal) {
  const response = await fetch(url, {
    cache: "no-store",
    headers: { "Cache-Control": "no-store", "user-agent": USER_AGENT, range: `bytes=${start}-${end}` },
    signal
  });
  if (!response.ok) throw new Error(`Unexpected HTTP status code ${response.status}`);
  const bytes = new Uint8Array(length);
  let here = 0;
  for await (const chunk of response.body ?? []) {
    if (here + chunk.length > length) throw new Error(`The answer is longer than the ${length} bytes asked for`);
    bytes.set(chunk, here);
    here += chunk.length;
  }
  if (here < length) throw new Error(`The answer has ${here} of the ${length} bytes asked for`);
  return bytes;
}

/** Stands for `WebConn.httpRequest` of one web seed. */
function boundedPieceRequest(torrent, address, { fetch, left }) {
  return async (pieceIndex, offset, length, callback) => {
    let data;
    try {
      const first = pieceStart(pieceIndex, torrent.pieceLength) + offset;
      const ranges = rangesOf(torrent, address, first, first + length - 1);
      data = concat(await Promise.all(ranges.map((range) =>
        endedAfter(AbortSignal.timeout(PIECE_TIMEOUT_MS), (signal) => readRange(fetch, range, signal)))));
    } catch (error) {
      // A server that only fails is not told of.
      left.refused(address, webAddress(address).origin, error);
      return callback(error);
    }
    return callback(null, data);
  };
}

/**
 * Make the two requests WebTorrent sends to web servers through `fetch`, which connects only to public addresses, and
 * read no more of an answer than there is room for: a description of `xs` while `room` holds it, a range of a web seed
 * up to its length (OpenSpec change `web-addresses`, design.md, "Where the requests are replaced"). To be called
 * before the library has read the source of the torrent.
 *
 * @param {object} torrent
 * @param {object} ports
 * @param {(url: string | URL, options: object) => Promise<Response>} ports.fetch - Of `createPublicFetch`.
 * @param {import("./description-room.js").DescriptionRoom} ports.room
 * @param {Parameters<typeof leftAddresses>[1]} ports.onLeft - Once for each named address that is left.
 */
export function boundWebAddresses(torrent, { fetch, room, onLeft }) {
  const left = leftAddresses(torrent, onLeft);
  wrapTorrentMethod(torrent, "_getMetadataFromServer", () => function () {
    // The library's own: it aborts it once the torrent has its description or ends.
    this._xsRequestsController = new AbortController();
    const { signal } = this._xsRequestsController;
    for (const address of [this.xs].flat()) describeFrom(this, address, { fetch, room, signal, left });
  });
  wrapTorrentMethod(torrent, "addWebSeed", (addWebSeed) => function (address) {
    if (typeof address !== "string") return addWebSeed.call(this, address);
    // The library's own line for such an address holds its text.
    if (!webAddress(address)) return left.notWeb(address);
    addWebSeed.call(this, address);
    const connection = this._peers.get(address)?.conn;
    if (connection) connection.httpRequest = boundedPieceRequest(this, address, { fetch, left });
  });
}

export function createPeerRegistrationScratch() {
  return { _peers: new Map(), _queue: [], _peersLength: 0, _numConns: 0 };
}

export function registerQueuedPeer(torrent, scratch, peer) {
  torrent._registerPeer.call(scratch, peer);
  scratch._queue.push(peer);
}

export function pendingConnections(client) {
  return client?._connPool?._pendingConns ?? [];
}

export function acceptedUtpConnections(client) {
  return client?._connPool?.utpServer?.connections ?? [];
}

export function utpConnectionIsConnected(conn) {
  return conn._connected;
}

export function utpConnectionHasEnded(conn) {
  return conn._readableState?.ended;
}

function speedOf(wire) {
  try {
    const speed = wire?.downloadSpeed?.();
    return Number.isFinite(speed) ? speed : 0;
  } catch {
    return 0;
  }
}

function usableWires(torrent, pieceIndex) {
  const wires = Array.isArray(torrent?.wires) ? torrent.wires : [];
  return wires.filter((wire) => {
    // WebTorrent's _request uses reserveRemaining/chunkLengthRemaining for a
    // webseed, which requests the piece suffix rather than one bounded block.
    if (!wire || wire.type === "webSeed" || wire.destroyed || wire.peerChoking) return false;
    try {
      return wire.peerPieces?.get?.(pieceIndex) === true;
    } catch {
      return false;
    }
  }).sort((left, right) => speedOf(right) - speedOf(left));
}

function requestCoversBlock(request, pieceIndex, blockIndex, chunks) {
  if (request?.piece !== pieceIndex || !Number.isFinite(request.offset) || request.offset < 0) return false;
  const firstBlock = Math.floor(request.offset / BLOCK_BYTES);
  // A request without a length is an incompatible observation. Count it
  // conservatively through the piece's end rather than allowing extra copies.
  const lastBlock = Number.isFinite(request.length) && request.length > 0
    ? Math.min(chunks - 1, Math.ceil((request.offset + request.length) / BLOCK_BYTES) - 1)
    : chunks - 1;
  return blockIndex >= firstBlock && blockIndex <= lastBlock;
}

/**
 * Adapts a live WebTorrent Torrent to the small observation/action contract
 * needed by TailRepeat. It does not choose which piece or block to repeat.
 */
export class WebTorrentTailRepeatAdapter {
  #torrent;
  #disabled = false;

  /** @param {object} torrent A WebTorrent Torrent instance. */
  constructor(torrent) {
    this.#torrent = torrent;
  }

  /** Disable the exception after an incompatible private API is observed. */
  disable() {
    this.#disabled = true;
  }

  /**
   * Read missing blocks and their in-flight copy count/age.
   *
   * @param {number} pieceIndex
   * @param {number} maxMissing Upper bound supplied by the download policy; a
   *   larger tail is reported by its confirmed missing count without building a complete block list.
   * @returns {{ available: boolean, missingCount: number, blocks: Array<{ index: number, copies: number, firstAskedAt: number|null }> }}
   */
  observe(pieceIndex, maxMissing) {
    const torrent = this.#torrent;
    const piece = torrent?.pieces?.[pieceIndex];
    // Completed pieces are removed from Torrent.pieces; a piece with no
    // allocated block buffer has no request in flight, so neither is a tail.
    if (!piece) return { available: true, missingCount: 0, blocks: [] };
    const buffer = pieceBuffer(piece);
    if (!buffer) return { available: true, missingCount: 0, blocks: [] };
    if (this.#disabled || typeof piece.cancel !== "function" || typeof torrent?._request !== "function") {
      this.#disabled = true;
      return { available: false, missingCount: 0, blocks: [] };
    }

    const chunks = Number.isFinite(piece._chunks) ? piece._chunks : buffer.length;
    // torrent-piece's occupancy counter gives a lower bound. If even the
    // unoccupied slots exceed the tail limit, no length check can admit it.
    const emptyCount = chunks - (piece._buffered ?? chunks);
    if (emptyCount > maxMissing) {
      return { available: true, missingCount: emptyCount, blocks: [] };
    }

    let missingCount = 0;
    const blocks = [];
    for (let index = 0; index < chunks; index += 1) {
      if (hasReceivedBlock(piece, index)) continue;
      missingCount += 1;
      if (missingCount <= maxMissing) blocks.push({ index, copies: 0, firstAskedAt: null });
    }
    if (missingCount === 0 || missingCount > maxMissing) return { available: true, missingCount, blocks: [] };
    for (const wire of Array.isArray(torrent.wires) ? torrent.wires : []) {
      for (const request of wireRequests(wire)) {
        for (const block of blocks) {
          if (!requestCoversBlock(request, pieceIndex, block.index, chunks)) continue;
          block.copies += 1;
          const askedAt = Number.isFinite(request.askedAt) ? request.askedAt : Number.NEGATIVE_INFINITY;
          block.firstAskedAt = block.firstAskedAt === null ? askedAt : Math.min(block.firstAskedAt, askedAt);
        }
      }
    }
    return { available: true, missingCount, blocks };
  }

  /**
   * Try one repeat for an already-selected, already-aged missing block.
   * Returns a status instead of throwing so an incompatible private API cannot
   * stop ordinary downloading. Every refusal restores the reservation.
   *
   * @param {number} pieceIndex
   * @param {number} blockIndex
   * @returns {"placed"|"refused"|"unavailable"}
   */
  repeatBlock(pieceIndex, blockIndex) {
    const torrent = this.#torrent;
    const piece = torrent?.pieces?.[pieceIndex];
    const buffer = pieceBuffer(piece);
    if (this.#disabled || !piece || !buffer || buffer[blockIndex] || typeof piece.cancel !== "function" ||
        typeof piece.reserve !== "function" || typeof torrent?._request !== "function") {
      return "unavailable";
    }

    const candidates = usableWires(torrent, pieceIndex);
    const chunks = Number.isFinite(piece._chunks) ? piece._chunks : buffer.length;
    if (candidates.length === 0) return "refused";

    for (const wire of candidates) {
      if ((wire.requests ?? []).some((request) => requestCoversBlock(request, pieceIndex, blockIndex, chunks))) continue;

      try {
        piece.cancel(blockIndex);
      } catch {
        this.#disabled = true;
        return "unavailable";
      }

      let placed = false;
      try {
        // false prevents WebTorrent's hotswap from freeing a third reservation.
        placed = torrent._request(wire, pieceIndex, false) === true;
      } catch {
        // A thrown private call may have queued the request before failing.
        placed = (wire.requests ?? []).some((request) => request?.piece === pieceIndex &&
          Math.floor(request.offset / BLOCK_BYTES) === blockIndex);
        if (!placed) {
          try {
            if (piece.reserve() !== blockIndex) this.#disabled = true;
          } catch { this.#disabled = true; }
        }
        this.#disabled = true;
        return placed ? "placed" : "unavailable";
      }
      if (placed) return "placed";

      // _request refused before reserving. Claim the freed block back so the
      // normal picker cannot see an unaccounted reservation.
      try {
        if (piece.reserve() !== blockIndex) {
          this.#disabled = true;
          return "unavailable";
        }
      } catch {
        this.#disabled = true;
        return "unavailable";
      }
    }
    return "refused";
  }

  /** Subscribe to changes that can alter tail observations. */
  watch(onChange, onLateBlock = () => {}) {
    const torrent = this.#torrent;
    const watched = new Map();
    const poke = () => onChange();
    const forget = (wire) => {
      const listeners = watched.get(wire);
      if (!listeners) return;
      wire.removeListener?.("piece", listeners.onBlock);
      for (const event of ["unchoke", "have", "bitfield"]) wire.removeListener?.(event, listeners.onPeer);
      wire.removeListener?.("close", listeners.onClose);
      watched.delete(wire);
    };
    const watchWire = (wire) => {
      if (!wire || watched.has(wire) || typeof wire.on !== "function") return;
      const listeners = {
        onBlock: (index) => {
          if (Number.isInteger(index) && torrent.bitfield?.get?.(index)) onLateBlock();
          poke();
        },
        onPeer: poke,
        onClose: () => { forget(wire); poke(); }
      };
      watched.set(wire, listeners);
      wire.on("piece", listeners.onBlock);
      for (const event of ["unchoke", "have", "bitfield"]) wire.on(event, listeners.onPeer);
      wire.once?.("close", listeners.onClose);
      poke();
    };
    const onWire = watchWire;
    torrent.on?.("wire", onWire);
    torrent.on?.("verified", poke);
    for (const wire of Array.isArray(torrent.wires) ? torrent.wires : []) watchWire(wire);
    return () => {
      torrent.removeListener?.("wire", onWire);
      torrent.removeListener?.("verified", poke);
      for (const wire of [...watched.keys()]) forget(wire);
    };
  }
}
