/**
 * @file One case of peer-extension-messages.test.js, run in a process of its own: `node <this> <case> [arguments]`. The
 * real `bittorrent-protocol` reads bytes written to it and the real `ut_pex` reads a message; nothing stands at their
 * other end, and a stand-in stands for the torrent. No torrent client, socket, DHT or tracker is made, and nothing is
 * connected.
 */

import { EventEmitter } from "node:events";
import { writeSync } from "node:fs";
import bencode from "bencode";
import Wire from "bittorrent-protocol";
import ltDontHave from "lt_donthave";
import utMetadata from "ut_metadata";
import utPex from "ut_pex";

import * as internals from "../../../services/torrent/worker/WebTorrentTailRepeatAdapter.js";

const INFO_HASH = "11".repeat(20);
const PEER_ID = "22".repeat(20);

const say = (answer) => writeSync(1, `${JSON.stringify(answer)}\n`);
const turn = () => new Promise((resolve) => { setImmediate(resolve); });
const turns = async () => {
  for (let index = 0; index < 5; index += 1) await turn();
};

/** What is thrown out of a write. Kept, so that the case goes on and says what the wire did afterwards. */
const thrown = [];
process.on("uncaughtException", (error) => { thrown.push(error.message); });

const libraryExtended = Wire.prototype._onExtended;
const reports = [];
/** Covers the class as the proxy does. */
function cover() {
  internals.boundMessages?.(Wire, () => {}, (report) => { reports.push(report); });
}

const uint32 = (number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(number);
  return bytes;
};
/** A message: its length, its kind and what follows. */
const message = (kind, ...parts) => {
  const body = Buffer.concat([Buffer.from([kind]), ...parts]);
  return Buffer.concat([uint32(body.length), body]);
};
/** An extended handshake of these bytes, written as they are so that the order of its names is kept. */
const handshake = (text) => message(20, Buffer.from([0]), Buffer.from(text));
/** The handshake of a peer with the fast extension (BEP 6) and extended messages (BEP 10). */
const HANDSHAKE = Buffer.concat([
  Buffer.from("\x13BitTorrent protocol"), Buffer.from([0, 0, 0, 0, 0, 0x10, 0, 0x04]),
  Buffer.from(INFO_HASH, "hex"), Buffer.from(PEER_ID, "hex")
]);

const EVENTS = ["handshake", "unchoke", "interested", "finish", "close"];
/** A wire that answers the handshake and has the extensions WebTorrent gives, and `extra`; `log` has its events. */
function open(...extra) {
  const wire = new Wire("tcpIncoming");
  const log = [];
  const sent = [];
  for (const event of EVENTS) wire.on(event, () => { log.push(event); });
  wire.on("data", (bytes) => { sent.push(Buffer.from(bytes).toString("latin1")); });
  wire.on("handshake", () => { wire.handshake(INFO_HASH, "33".repeat(20), { fast: true }); });
  for (const Extension of [utMetadata(), utPex(), ltDontHave(), ...extra]) wire.use(Extension);
  return { wire, log, sent };
}

/** The reason the library's own function gives for this handshake. */
function reasonOf(text) {
  const { wire } = open();
  try {
    libraryExtended.call(wire, 0, Buffer.from(text));
  } catch (error) {
    return error.message;
  }
  throw new Error(`the library processes ${text}`);
}

class Fourth {
  onExtendedHandshake() { throw new Error("an extension"); }
}
Fourth.prototype.name = "fourth";

/** A number of `m` that states a `toString` of its own cannot be made a text. */
const UNREAD = "d1:md1:ad8:toString1:aeee";
/** What cannot be processed, by the place that cannot: the name of the case, the bytes and what the wire is given. */
const BAD = {
  number: { text: UNREAD },
  list: { text: "d1:md1:ald8:toString1:aeeee" },
  extension: { text: "d1:md6:fourthi8eee", extra: [Fourth], reason: "an extension" },
  listener: { text: "d1:mdee", listener: true, reason: "a listener" }
};

const CASES = {
  /** Each handshake that cannot be processed, between two messages; then the connection is ended. */
  async bad() {
    const reasons = Object.fromEntries(Object.entries(BAD).map(([name, { text, reason }]) => [name, reason ?? reasonOf(text)]));
    cover();
    const read = {};
    for (const [name, { text, extra = [], listener }] of Object.entries(BAD)) {
      const { wire, log } = open(...extra);
      if (listener) wire.on("extended", () => { throw new Error("a listener"); });
      wire.write(HANDSHAKE);
      wire.write(message(1));
      wire.write(handshake(text));
      wire.write(message(2));
      await turns();
      wire.end();
      await turns();
      read[name] = {
        thrown: thrown.splice(0), events: log.join(" "),
        reports: reports.splice(0).map((report) => ({ own: report.wire === wire, reason: report.reason }))
      };
    }
    say({ read, reasons });
  },

  /** Several handshakes that cannot be processed on one connection, and one on a second. */
  async many() {
    const reason = reasonOf(UNREAD);
    cover();
    const first = open();
    const second = open();
    for (const { wire } of [first, second]) wire.write(HANDSHAKE);
    for (const text of [UNREAD, BAD.list.text, UNREAD]) first.wire.write(handshake(text));
    second.wire.write(handshake(UNREAD));
    second.wire.write(handshake(UNREAD));
    await turns();
    say({
      thrown, reason,
      reports: reports.map((report) => ({ wire: report.wire === first.wire ? "first" : "second", reason: report.reason }))
    });
  },

  /** What is kept after a handshake that cannot be processed, by itself and after one that can. */
  async stays() {
    cover();
    const of = async (...texts) => {
      const { wire } = open();
      wire.write(HANDSHAKE);
      for (const text of texts) wire.write(handshake(text));
      await turns();
      return { handshake: wire.peerExtendedHandshake, mapping: wire.peerExtendedMapping };
    };
    const between = await of("d1:md11:ut_metadatai3e1:ad8:toString1:ae6:ut_pexi1ee4:reqqi250ee");
    const after = await of("d1:md6:ut_pexi1ee4:reqqi5ee", UNREAD);
    say({ thrown, between, after });
  },

  /** A handshake that can be processed, after one that cannot, on a connection that asks for a description. */
  async later() {
    cover();
    const { wire, sent } = open();
    wire.ut_metadata.fetch();
    wire.write(HANDSHAKE);
    wire.write(handshake(UNREAD));
    wire.write(handshake("d1:md11:ut_metadatai3ee13:metadata_sizei20000ee"));
    await turns();
    // A message of extension number 3 is a request for a piece of the description.
    const asked = sent.join("").match(/\x14\x03d8:msg_typei0e5:piecei\de/g) ?? [];
    say({ thrown, asked: asked.map((found) => found.slice(2)), mapping: wire.peerExtendedMapping });
  },

  /** A listener that fails at a message of an extension, not at a handshake. */
  async other() {
    cover();
    const { wire } = open();
    wire.on("extended", (name) => { if (name === "ut_metadata") throw new Error("of a listener"); });
    wire.write(HANDSHAKE);
    wire.write(handshake("d1:md11:ut_metadatai3eee"));
    // A request for a piece of the description, under the number this side gave the extension.
    wire.write(message(20, Buffer.from([wire.extendedMapping && Number(Object.keys(wire.extendedMapping)
      .find((number) => wire.extendedMapping[number] === "ut_metadata"))]), Buffer.from("d8:msg_typei0e5:piecei0ee")));
    await turns();
    say({ thrown, reports: reports.length });
  },

  /** A class covered with no function for such a handshake. */
  async unreported() {
    internals.boundMessages?.(Wire, () => {});
    const { wire, log } = open();
    wire.write(HANDSHAKE);
    wire.write(handshake(UNREAD));
    wire.write(message(2));
    await turns();
    say({ thrown, log });
  },

  /**
   * The wrappers of the adapter on stand-ins: in which order they act on a connection, how many listeners of `wire` they
   * make, whether one added later acts on later connections, and whether a torrent that is let go is collected.
   */
  async wrappers() {
    const none = () => {};
    /** A connection that notes which wrapper writes to it. */
    const connection = (order) => {
      const note = (name) => { if (!order.includes(name)) order.push(name); };
      const noting = (object, names) => new Proxy(object, {
        set(target, name, value) {
          if (names[name]) note(names[name]);
          target[name] = value;
          return true;
        }
      });
      const metadata = noting(Object.assign(new EventEmitter(), {
        setMetadata: none, _failedMetadata: none, _requestPieces: none, onExtendedHandshake: none, onMessage: none,
        _onData: none, _checkDone: none
      }), { setMetadata: "refuse", onExtendedHandshake: "once", onMessage: "drop", _onData: "hold" });
      const on = metadata.on;
      metadata.on = function (...args) { note("share"); return on.apply(this, args); };
      return noting({
        ut_metadata: metadata, ut_pex: noting({ onMessage: none }, { onMessage: "addresses" }),
        _onHave: none, _onSuggest: none, _onAllowedFast: none, _onBitField: none,
        peerAllowedFastSet: [], peerPieces: { buffer: new Uint8Array(0) }
      }, { _onBitField: "numbers" });
    };
    const wrap = [
      (torrent) => internals.refuseWrongDescriptions(torrent, none),
      (torrent) => internals.askForDescriptionOnce(torrent, none),
      (torrent) => internals.dropMalformedMetadata(torrent, none),
      (torrent) => internals.holdDescriptionPieces(torrent),
      (torrent) => internals.shareDescription(torrent),
      (torrent) => internals.boundPieceNumbers(torrent, none),
      (torrent) => internals.boundPexAddresses(torrent, none)
    ];
    let torrent = Object.assign(new EventEmitter(), { pieces: [], wires: [] });
    const collected = new WeakRef(torrent);
    for (const each of wrap) each(torrent);
    const all = [];
    torrent.emit("wire", connection(all));
    const listeners = torrent.listenerCount("wire");

    const later = Object.assign(new EventEmitter(), { pieces: [], wires: [] });
    const first = [];
    const second = [];
    wrap[0](later);
    later.emit("wire", connection(first));
    wrap[2](later);
    later.emit("wire", connection(second));

    torrent = null;
    await turns();
    globalThis.gc();
    await turns();
    say({ all, listeners, first, second, left: collected.deref() !== undefined });
  },

  /** One message of `ut_pex`: how many addresses come out and how many stay. */
  async pex(kind) {
    const torrent = Object.assign(new EventEmitter(), { infoHash: INFO_HASH });
    internals.boundPexAddresses?.(torrent, () => {});
    const Extension = utPex();
    const wire = Object.assign(new EventEmitter(), { destroy() {}, extended() {} });
    wire.ut_pex = new Extension(wire);
    const taken = { peer: 0, dropped: 0 };
    for (const event of Object.keys(taken)) wire.ut_pex.on(event, () => { taken[event] += 1; });
    torrent.emit("wire", wire);
    /** 149 000 IPv4 addresses with their flags are a message of 1 MiB. */
    const many = () => {
      const added = Buffer.alloc(6 * 149_000, 1);
      for (let index = 0; index < 149_000; index += 1) added.writeUInt32BE(0x0a000000 + index, 6 * index);
      return { added, "added.f": Buffer.alloc(149_000) };
    };
    const messages = {
      many,
      added: () => ({ added: { length: 60_000_000 }, "added.f": Buffer.alloc(0) }),
      dropped: () => ({ dropped: { length: 60_000_000 } })
    };
    const bytes = bencode.encode(messages[kind]());
    wire.ut_pex.onMessage(bytes);
    say({
      thrown, length: bytes.length, taken,
      kept: [wire.ut_pex._remoteAddedPeers, wire.ut_pex._remoteDroppedPeers].map((map) => Object.keys(map).length)
    });
  }
};

const [name, ...args] = process.argv.slice(2);
await CASES[name](...args);
process.exit(0);
