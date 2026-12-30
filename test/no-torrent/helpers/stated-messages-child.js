/**
 * @file One case of stated-messages.test.js, run in a process of its own: `node <this> <case> [arguments]`. The real
 * `bittorrent-protocol` reads bytes written to it; nothing stands at its other end. No torrent client, socket, DHT or
 * tracker is made, and nothing is connected.
 */

import { createHash } from "node:crypto";
import { writeSync } from "node:fs";
import bencode from "bencode";
import Wire from "bittorrent-protocol";
import ltDontHave from "lt_donthave";
import utMetadata from "ut_metadata";
import utPex from "ut_pex";

import * as internals from "../../../services/torrent/worker/WebTorrentTailRepeatAdapter.js";
import { forGeneratedTexts } from "./linear-text.js";

const KIB = 1024;
const MIB = KIB * KIB;
const INFO_HASH = "11".repeat(20);
const PEER_ID = "22".repeat(20);

const say = (answer) => writeSync(1, `${JSON.stringify(answer)}\n`);
const turn = () => new Promise((resolve) => { setImmediate(resolve); });
const digest = (bytes) => `${bytes.length} ${createHash("sha1").update(bytes).digest("hex")}`;

const library = Object.fromEntries(["_write", "_onMessageLength", "_onExtended"].map((name) => [name, Wire.prototype[name]]));
const reports = [];
/** Covers the class as the proxy does. Without the function the wires stay as the library made them. */
function cover() {
  internals.boundMessages?.(Wire, ({ wire, ...stated }) => reports.push({ type: wire.type, ...stated }));
  return Object.entries(library).every(([name, own]) => Wire.prototype[name] !== own);
}

const uint32 = (...numbers) => {
  const bytes = Buffer.alloc(4 * numbers.length);
  numbers.forEach((number, index) => { bytes.writeUInt32BE(number, 4 * index); });
  return bytes;
};
/** A message: its length, its kind and what follows. */
const message = (kind, ...parts) => {
  const body = Buffer.concat([Buffer.from([kind]), ...parts]);
  return Buffer.concat([uint32(body.length), body]);
};
const KEEP_ALIVE = uint32(0);
const extendedHandshake = (fields) => message(20, Buffer.from([0]), bencode.encode({ m: { ut_metadata: 3 }, ...fields }));
/** The handshake of a peer with the fast extension (BEP 6) and extended messages (BEP 10). */
const HANDSHAKE = Buffer.concat([
  Buffer.from("\x13BitTorrent protocol"), Buffer.from([0, 0, 0, 0, 0, 0x10, 0, 0x04]),
  Buffer.from(INFO_HASH, "hex"), Buffer.from(PEER_ID, "hex")
]);

const EVENTS = [
  "handshake", "keep-alive", "choke", "unchoke", "interested", "uninterested", "have", "bitfield", "request", "piece",
  "cancel", "port", "suggest", "have-all", "have-none", "reject", "allowed-fast", "extended", "unknownmessage", "finish",
  "close"
];
const wordsOf = (value) => {
  if (ArrayBuffer.isView(value)) return digest(value);
  if (value?.buffer && ArrayBuffer.isView(value.buffer)) return digest(value.buffer);
  if (typeof value === "function") return "function";
  if (value instanceof Error) return value.message;
  return value && typeof value === "object"
    ? Object.fromEntries(Object.entries(value).map(([key, held]) => [key, wordsOf(held)])) : value;
};

/** A wire that answers the handshake, asks for a block and lets its peer ask; `log` has all it says and sends. */
function open(type = "tcpIncoming") {
  const wire = new Wire(type);
  const log = [];
  for (const event of EVENTS) wire.on(event, (...args) => log.push([event, ...args.map(wordsOf)]));
  wire.on("handshake", () => {
    wire.handshake(INFO_HASH, "33".repeat(20), { fast: true });
    wire.unchoke();
  });
  wire.on("unchoke", () => wire.request(1, 0, 16 * KIB, (error, bytes) => log.push(["answer", wordsOf(error ?? bytes)])));
  wire.on("data", (bytes) => log.push(["sent", digest(bytes)]));
  return { wire, log };
}

/** Writes `bytes` in parts of these sizes in turn, without waiting for one before the next. */
function write(wire, bytes, sizes) {
  for (let at = 0, part = 0; at < bytes.length; part += 1) {
    const end = Math.min(bytes.length, at + sizes[part % sizes.length]);
    // A copy, as every read of a socket is memory of its own; a wire keeps a bitfield in it and changes that.
    wire.write(new Uint8Array(bytes.subarray(at, end)));
    at = end;
  }
}

/** What a new wire says of `parts`, each written whole. */
async function readBy(parts, type) {
  const { wire, log } = open(type);
  for (const part of parts) write(wire, part, [part.length]);
  await turn();
  await turn();
  return log;
}

/** For each kind of message: its number, the event it gives, and the start of what follows the number. */
const KINDS = [
  [0, "choke"], [1, "unchoke"], [2, "interested"], [3, "uninterested"], [4, "have", uint32(7)], [5, "bitfield"],
  [6, "request", uint32(1, 0, 16 * KIB)], [7, "piece", uint32(1, 0)], [8, "cancel", uint32(1, 0, 16 * KIB)],
  [9, "port", Buffer.from([0x1a, 0xe1])], [13, "suggest", uint32(7)], [14, "have-all"], [15, "have-none"],
  [16, "reject", uint32(1, 0, 16 * KIB)], [17, "allowed-fast", uint32(7)],
  [20, "extended", Buffer.from([0]), bencode.encode({ v: "a client" })], [20, "extended", Buffer.from([1])], [99, "unknownmessage"]
];

/** The first bytes of the messages of a real client, in the order it sends them. */
const TALK = [
  extendedHandshake({ v: "a client", reqq: 250 }), message(5, Buffer.from([0xff, 0x80])), message(1), message(2), KEEP_ALIVE,
  message(4, uint32(9)), message(6, uint32(1, 0, 16 * KIB)), message(8, uint32(1, 0, 16 * KIB)), message(9, Buffer.from([0x1a, 0xe1])),
  message(7, uint32(1, 0), Buffer.alloc(40, 7)), message(20, Buffer.from([1]), Buffer.from("d8:msg_typei2e5:piecei0ee")), message(0)
];

/** Texts of these letters give the messages of a wire and the sizes of the parts they come in. */
const MESSAGES = {
  a: () => KEEP_ALIVE, b: () => message(1), c: () => message(0), d: () => message(4, uint32(3)),
  e: () => message(7, uint32(1, 0), Buffer.alloc(16 * KIB, 5)), f: () => message(7, uint32(2, 16 * KIB), Buffer.alloc(777, 6)),
  g: () => message(5, Buffer.alloc(3000, 0xaa)), h: () => extendedHandshake({ v: "x".repeat(300) }),
  i: () => message(20, Buffer.from([2]), Buffer.alloc(5000, 8)), j: () => message(99), k: () => message(14), l: () => message(2)
};
const SIZES = [1, 2, 3, 4, 5, 7, 68, 1448, 16 * KIB, 64 * KIB];

/** Counts the bytes that are copied while `work` runs. */
async function copiedIn(work) {
  const typed = Object.getPrototypeOf(Uint8Array.prototype);
  const { set, slice } = typed;
  const { concat, from } = Buffer;
  const { copy } = Buffer.prototype;
  let copied = 0;
  typed.set = function (source, offset) {
    copied += source.length;
    return set.call(this, source, offset);
  };
  typed.slice = function (...args) {
    const part = slice.apply(this, args);
    copied += part.length;
    return part;
  };
  Buffer.concat = (list, length) => {
    const whole = concat(list, length);
    copied += whole.length;
    return whole;
  };
  Buffer.from = (source, ...rest) => {
    if (ArrayBuffer.isView(source)) copied += source.length;
    return from(source, ...rest);
  };
  Buffer.prototype.copy = function (...args) {
    const bytes = copy.apply(this, args);
    copied += bytes;
    return bytes;
  };
  try {
    await work();
  } finally {
    Object.assign(typed, { set, slice });
    Object.assign(Buffer, { concat, from });
    Buffer.prototype.copy = copy;
  }
  return copied;
}

const memory = () => {
  globalThis.gc();
  const { heapUsed, arrayBuffers } = process.memoryUsage();
  return heapUsed + arrayBuffers;
};

/** What a wire keeps of the extended handshakes of its peer. */
const keptBy = (wire) => ({ handshake: wire.peerExtendedHandshake, mapping: wire.peerExtendedMapping });
const handshakeOf = (fields) => message(20, Buffer.from([0]), bencode.encode(fields));
/** `count` names nobody reads, others for each `round`. */
const unread = (count, round) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`x${round}_${index}`, 1]));
/** The extensions as WebTorrent gives them to a connection. */
function extend(wire, metadata) {
  for (const Extension of [utMetadata(metadata), utPex(), ltDontHave()]) wire.use(Extension);
  return wire;
}

const CASES = {
  /** How many names are kept after each of many handshakes and which at the end, each handshake with 1000 names of its own in `m` and beside it. */
  async handshakes(count) {
    cover();
    const { wire, log } = open();
    extend(wire);
    wire.write(HANDSHAKE);
    const kept = [];
    for (let round = 0; round < Number(count); round += 1) {
      const m = { ut_metadata: 3, ut_pex: 1, lt_donthave: 7, ...unread(1000, round) };
      wire.write(handshakeOf({ ...unread(1000, round), m, reqq: 250, v: "a client" }));
      await turn();
      kept.push(Object.values(keptBy(wire)).map((names) => Object.keys(names).length));
    }
    const given = log.filter(([event]) => event === "extended").map(([, , handshake]) => Object.keys(handshake).length);
    const { handshake, mapping } = keptBy(wire);
    say({ kept, given, handshake: Object.entries(handshake).slice(0, 5), mapping: Object.entries(mapping).slice(0, 5) });
  },

  /** What is kept after each of these handshakes on one connection, which has an extension of another name too. */
  async changes(...handshakes) {
    cover();
    const { wire } = open();
    extend(wire);
    class Fourth {}
    Fourth.prototype.name = "fourth";
    wire.use(Fourth);
    wire.write(HANDSHAKE);
    const kept = [];
    for (const fields of handshakes) {
      wire.write(message(20, Buffer.from([0]), Buffer.from(fields)));
      await turn();
      kept.push(structuredClone(keptBy(wire)));
    }
    say({ kept });
  },

  /** A handshake that comes before the extensions, then a request for the description. */
  async early() {
    const metadata = bencode.encode({ name: "Film" });
    const answers = async () => {
      const { wire, log } = open();
      wire.write(Buffer.concat([HANDSHAKE, handshakeOf({ m: { ut_metadata: 3, other: 9 } })]));
      await turn();
      wire.use(utMetadata(metadata));
      // The description is compared with no infohash, and is taken after a turn.
      await turn();
      const start = log.length;
      wire.write(message(20, Buffer.from([1]), Buffer.from("d8:msg_typei0e5:piecei0ee")));
      await turn();
      return { sent: log.slice(start).filter(([event]) => event === "sent"), mapping: wire.peerExtendedMapping };
    };
    const before = await answers();
    cover();
    say({ before, now: await answers() });
  },

  /** What is asked of a peer that states a description, repeats its handshake and withdraws the extension. */
  async asked() {
    const talk = [
      { m: { ut_metadata: 3 }, metadata_size: 40_000, ...unread(5, 0) }, { m: { ut_metadata: 4, ut_pex: 2 }, metadata_size: 40_000 },
      { m: { ut_metadata: 0 } }, { v: "no names" }, { m: { ut_metadata: 5 }, metadata_size: 20_000, reqq: 1 }
    ];
    const logOf = async () => {
      const { wire, log } = open();
      extend(wire);
      wire.ut_metadata.fetch();
      wire.write(HANDSHAKE);
      for (const fields of talk) wire.write(handshakeOf(fields));
      wire.write(message(1));
      await turn();
      return log;
    };
    const before = await logOf();
    const replaced = cover();
    const now = await logOf();
    say({ replaced, same: JSON.stringify(now) === JSON.stringify(before), asked: now.filter(([event]) => event === "sent").length });
  },

  /** A listener that throws on a handshake. */
  async throwing() {
    cover();
    const { wire } = open();
    wire.on("extended", () => { throw new Error("a listener"); });
    let threw;
    try {
      wire._onExtended(0, bencode.encode({ m: { ut_pex: 1, ...unread(9, 0) }, ...unread(9, 0) }));
    } catch (error) {
      threw = error.message;
    }
    say({ threw, ...keptBy(wire) });
  },

  /** Each kind of message as long as `length`, whole; `same` when the library alone says the same of it. */
  async whole(length) {
    const parts = KINDS.map(([kind, event, ...start]) => {
      const body = Buffer.alloc(Number(length) - 1);
      Buffer.concat([Buffer.alloc(0), ...start]).copy(body);
      return { kind, event, bytes: message(kind, body) };
    });
    const before = [];
    for (const { bytes } of parts) before.push(JSON.stringify(await readBy([HANDSHAKE, message(1), bytes, message(99)])));
    cover();
    const read = [];
    for (const { kind, event, bytes } of parts) {
      const log = await readBy([HANDSHAKE, message(1), bytes, message(99)]);
      // After the handshake and the first `unchoke`; the message behind it is read too.
      const events = log.map(([said]) => said).filter((said) => said !== "sent").slice(2);
      const given = events.includes(event) && events.at(-1) === "unknownmessage";
      read.push({ kind, given, same: JSON.stringify(log) === before[read.length] });
    }
    say({ read, reports: reports.length });
  },

  /** Each kind of message that states `length`: only its first bytes are written, in one part with the handshake. */
  async stated(...lengths) {
    cover();
    const read = [];
    for (const length of lengths.map(Number)) {
      for (const [kind] of KINDS) {
        const log = await readBy([Buffer.concat([HANDSHAKE, uint32(length), Buffer.from([kind]), message(1), message(99)]), message(99)]);
        const events = log.map(([event]) => event).filter((event) => event !== "sent");
        read.push({ kind, events: events.join(" "), report: reports.splice(0) });
      }
    }
    say({ read });
  },

  /** What stays of 16 MiB that come in one part with the length of a refused message. */
  async rest() {
    cover();
    const { wire } = open();
    // In a part of its own: the library keeps views of the bytes of the handshake.
    wire.write(HANDSHAKE);
    await turn();
    const before = memory();
    wire.write(Buffer.concat([uint32(MIB + 1), Buffer.alloc(16 * MIB, 1)]));
    await turn();
    memory();
    await turn();
    say({ kept: memory() - before });
  },

  /** What 32 connections hold when one byte of a message of 1 MiB has come to each. */
  async first() {
    cover();
    const wires = Array.from({ length: 32 }, () => open().wire);
    for (const wire of wires) {
      wire.write(HANDSHAKE);
      wire.write(uint32(MIB));
    }
    await turn();
    const before = memory();
    for (const wire of wires) wire.write(new Uint8Array([99]));
    await turn();
    say({ kept: memory() - before });
  },

  /** The memory behind a message of `length` bytes that came in parts of `size`, as a listener is given it. */
  async behind(length, size) {
    cover();
    const { wire } = open();
    let taken;
    wire.on("unknownmessage", (bytes) => { taken = bytes.buffer.byteLength; });
    wire.write(HANDSHAKE);
    wire.write(uint32(Number(length)));
    write(wire, Buffer.alloc(Number(length), 99), [Number(size)]);
    await turn();
    say({ taken });
  },

  /** What stays of 16 MiB that were on their way when a message was refused. */
  async after() {
    cover();
    const { wire, log } = open();
    const before = memory();
    wire.write(Buffer.concat([HANDSHAKE, uint32(MIB + 1)]));
    for (let part = 0; part < 256; part += 1) wire.write(Buffer.alloc(64 * KIB, 1));
    await turn();
    await turn();
    // What the first collection let go is counted as free after a turn.
    memory();
    await turn();
    say({ kept: memory() - before, events: log.map(([event]) => event).filter((event) => event !== "sent").join(" ") });
  },

  /** A piece longer than any of a peer, from a web seed: the library makes those messages itself. */
  async webSeed() {
    const replaced = cover();
    const { wire, log } = open("webSeed");
    const block = Buffer.alloc(3 * MIB, 9);
    wire.write(HANDSHAKE);
    write(wire, message(7, uint32(1, 0), block), [2 * MIB]);
    await turn();
    await turn();
    say({ replaced, pieces: log.filter(([event]) => event === "piece"), expected: [["piece", 1, 0, digest(block)]], reports: reports.length });
  },

  /**
   * One message of `length` bytes in parts of `size`: the bytes copied for it and the memory held before its last part,
   * both for each byte of it.
   */
  async copied(length, size) {
    cover();
    const { wire, log } = open();
    const bytes = message(99, Buffer.alloc(Number(length) - 1, 3));
    const part = Number(size);
    const last = part * (Math.ceil(bytes.length / part) - 1);
    wire.write(HANDSHAKE);
    await turn();
    const before = memory();
    let copied = await copiedIn(async () => {
      for (let at = 0; at < last; at += part) {
        wire.write(new Uint8Array(bytes.subarray(at, at + part)));
        // So that the queue of the stream holds few of them.
        if ((at / part) % 100 === 0) await turn();
      }
      await turn();
    });
    const held = memory() - before;
    copied += await copiedIn(async () => {
      wire.write(new Uint8Array(bytes.subarray(last)));
      await turn();
    });
    say({ copied: copied / bytes.length, held: held / bytes.length, last: log.at(-1), expected: ["unknownmessage", digest(bytes.subarray(4))] });
  },

  /** A talk cut in two at every byte, and generated talks in parts of every size: what the wire and the library alone say. */
  async kept() {
    const talk = Buffer.concat([HANDSHAKE, ...TALK]);
    const talks = [{ name: "each byte", bytes: talk, sizes: [1] }];
    for (let at = 1; at < talk.length; at += 1) talks.push({ name: `cut at ${at}`, bytes: talk, sizes: [at, talk.length] });
    let texts = 0;
    forGeneratedTexts(5883, Object.keys(MESSAGES), (text) => {
      texts += 1;
      if (texts > 600) return;
      const bytes = Buffer.concat([HANDSHAKE, ...[...text].map((letter) => MESSAGES[letter]())]);
      // Every second text in parts of one size, the others in parts of all sizes, in another order each time.
      const sizes = texts % 2 === 0 ? [SIZES[(texts / 2) % SIZES.length]]
        : SIZES.map((_, index) => SIZES[(index * 7 + texts) % SIZES.length]);
      talks.push({ name: `${text} in ${sizes}`, bytes, sizes: sizes.map((size) => Math.max(size, Math.ceil(bytes.length / 2000))) });
    });
    const logs = async () => {
      const all = [];
      for (const { bytes, sizes } of talks) {
        const { wire, log } = open();
        write(wire, bytes, sizes);
        await turn();
        all.push(JSON.stringify(log));
      }
      return all;
    };
    const before = await logs();
    const replaced = cover();
    const now = await logs();
    const differences = talks.filter((_, index) => before[index] !== now[index]).map(({ name }) => name);
    say({ replaced, talks: talks.length, differences: differences.slice(0, 5), differ: differences.length, reports });
  },

  /**
   * What a wire says of a talk encrypted with RC4, in parts of every size. The keys are given to both ends: the state
   * after the exchange of keys, which reads no message.
   */
  async encrypted() {
    const replaced = cover();
    const bytes = Buffer.concat([HANDSHAKE, ...TALK, ...Object.values(MESSAGES).map((made) => made())]);
    const { wire: plain, log: expected } = open();
    write(plain, bytes, [bytes.length]);
    await turn();
    const withKeys = async (wire) => {
      await wire.setEncrypt("ab".repeat(96), INFO_HASH);
      return Object.assign(wire, { _encryptionMethod: 2, _cryptoHandshakeDone: true });
    };
    const said = (log) => JSON.stringify(log.filter(([event]) => event !== "sent"));
    const differences = [];
    for (const size of SIZES) {
      const sent = [];
      const sender = await withKeys(new Wire("tcpOutgoing"));
      sender.on("data", (part) => sent.push(part));
      sender._push(bytes);
      await turn();
      const { wire, log } = open();
      await withKeys(wire);
      const encrypted = Buffer.concat(sent);
      write(wire, encrypted, [Math.max(size, Math.ceil(bytes.length / 5000))]);
      await turn();
      if (encrypted.equals(bytes) || said(log) !== said(expected)) differences.push(size);
    }
    say({ replaced, compared: SIZES.length, differences, reports });
  }
};

const [name, ...args] = process.argv.slice(2);
await CASES[name](...args);
process.exit(0);
