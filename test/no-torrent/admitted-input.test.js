import test from "node:test";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { createHash } from "node:crypto";
import { admitInput, writeAdmittedInput } from "../../services/encode/AdmittedInput.js";
import { matroskaInput } from "../../services/encode/MatroskaInput.js";
import { PacketIndex } from "../../services/media/container/PacketIndex.js";
import { PacketRecords } from "../../services/media/container/PacketRecords.js";
import { SegmentInputs } from "../../services/media/SegmentInputs.js";
import { asView, streamOf, viewed } from "./helpers/packet-views.js";
import { unionInclusive } from "../../utils/byte-ranges.js";
import { numbersFrom, upTo } from "./helpers/mp4-samples.js";
import { assertProportional } from "./helpers/packet-growth.js";
import { countedPackets, indexOf, RATE, SOUND_TABLES, SOUND_TRACK } from "./helpers/packet-tables.js";
import { matroskaIdOf } from "./support/codec-lookup.js";
import { uncountedReserve } from "./helpers/admitted-input.js";
import { lengthOf, RANGE_COST } from "./helpers/joined-ranges.js";
import { holds } from "./helpers/closed-piece.js";

const packet = { pts: 2, dts: 1.9, duration: 0.1, keyframe: true, ranges: [[4, 5]] };
const source = { sourceKey: "source", fileIndex: 0, timeShiftSeconds: 1,
  input: { ranges: [[0, 1], [4, 5]], tracks: [{ track: { type: "video", trackNumber: 1, codecId: "vp8", width: 64, height: 64 }, packets: asView([packet]) }] } };

test("admitted source ends use the same movie clock as admitted packets", async () => {
  const candidate = viewed(structuredClone(source));
  candidate.input.tracks[0].sourceEndSeconds = 2.1;
  const admitted = await admitInput({ matroskaIdOf, sources: [candidate], reserve: () => () => {},
    readRanges: async () => [Buffer.from("ab"), Buffer.from("cd")] });
  assert.equal(admitted.tracks[0].sourceEndSeconds, 1.1);
  assert.equal(admitted.tracks[0].packets.at(0).pts, 1);
  admitted.release();
});

test("appended final input declares its proven source end to the existing run", async () => {
  const final = viewed(structuredClone(source));
  final.input.tracks[0].packets[0].pts = 3;
  final.input.tracks[0].sourceEndSeconds = 3.1;
  let released = 0;
  const prepare = candidate => admitInput({ matroskaIdOf, sources: [candidate], reserve: () => () => released++,
    readRanges: async () => [Buffer.from("ab"), Buffer.from("cd")] });
  const first = await prepare(source);
  let next = await prepare(final);
  assert.equal(first.tracks[0].sourceEndSeconds, undefined);
  await writeAdmittedInput(first, new Writable({ write(_chunk, _encoding, done) { done(); } }), {
    next: () => { const result = next; next = null; return result; }
  });
  assert.equal(first.tracks[0].sourceEndSeconds, 2.1);
  assert.equal(released, 2);
});

test("a wait for the next input is said as a wait, the writing of an input is not", async () => {
  // Field 2026-10-12: a soundtrack copy fed one segment at a time read 0.43x
  // with 0.014 s of processor per second of film; the waits for its next
  // segment were counted as its work (torrent-tv/meta#178).
  const prepare = () => admitInput({ matroskaIdOf, sources: [viewed(structuredClone(source))], reserve: () => () => {},
    readRanges: async () => [Buffer.from("ab"), Buffer.from("cd")] });
  const events = [];
  let given = 0;
  await writeAdmittedInput(await prepare(), new Writable({ write(_chunk, _encoding, done) { events.push("write"); done(); } }), {
    next: async () => {
      events.push("asked");
      await new Promise(resolve => setImmediate(resolve));
      return given++ < 1 ? prepare() : null;
    },
    waiting: waits => events.push(waits ? "waits" : "has")
  });
  const between = events.filter(event => event !== "write");
  assert.deepEqual(between, ["waits", "asked", "has", "waits", "asked", "has"], "every ask for the next input is bracketed");
  const firstWait = events.indexOf("waits"), firstHas = events.indexOf("has");
  assert.ok(events.slice(firstWait, firstHas).every(event => event !== "write"), "nothing is written while waiting");
  assert.ok(events.indexOf("write") < firstWait, "the first input is written before the wait for the next");
});

test("the first admitted bytes are reported after they are written to the encoder", async () => {
  const input = await admitInput({ matroskaIdOf, sources: [viewed(structuredClone(source))], reserve: () => () => {},
    readRanges: async () => [Buffer.from("ab"), Buffer.from("cd")] });
  const events = [];
  await writeAdmittedInput(input, new Writable({ write(chunk, _encoding, done) { events.push(["write", chunk.length]); done(); } }), {
    onFirstInputBytes: bytes => events.push(["first-input", bytes])
  });
  assert.equal(events.filter(([event]) => event === "first-input").length, 1);
  const firstWrite = events.findIndex(([event]) => event === "write");
  const firstInput = events.findIndex(([event]) => event === "first-input");
  assert.ok(firstWrite >= 0 && firstInput > firstWrite);
  assert.equal(events[firstInput][1], events[firstWrite][1]);
});

test("PCM that is converted reserves its source bytes before reading and preserves the source", async () => {
  const original = Buffer.from([0x80, 0, 0x7f]);
  const candidate = { sourceKey: "source", fileIndex: 0, input: { ranges: [[0, 2]], tracks: [{
    track: { type: "audio", trackNumber: 1, codecId: "pcm_s8", samplingFrequency: 48000, channels: 1, bitDepth: 8 },
    packets: asView([{ pts: 0, duration: 3 / 48000, keyframe: true, ranges: [[0, 2]] }])
  }] } };
  let reserved = 0, read = false, released = false;
  const admitted = await admitInput({ matroskaIdOf, sources: [candidate], reserve: bytes => {
    assert.equal(read, false);
    reserved = bytes;
    return () => { released = true; };
  }, readRanges: async () => { read = true; return [original]; } });
  assert.equal(reserved, 3 + RANGE_COST);
  assert.equal(admitted.bytes, 3);
  const chunks = await Array.fromAsync(streamOf(admitted));
  assert.ok(chunks.some(chunk => chunk.equals(Buffer.from([0, 0x80, 0xff]))));
  assert.deepEqual(original, Buffer.from([0x80, 0, 0x7f]));
  admitted.release();
  assert.equal(released, true);
});

test("the packets of PCM are asked for once their ranges are held, and its memory before that", async () => {
  // A view whose packets are counted as they are given; the bytes of them all are stated without giving one.
  let built = 0, reserved = 0, available = null;
  const packet = () => { built++; return { pts: 0, duration: 3 / 48000, keyframe: true, ranges: [[0, 2]] }; };
  const packets = { length: 1, at: place => (place === 0 ? packet() : undefined), *[Symbol.iterator]() { yield packet(); },
    bytesOf: () => 3 };
  const acquire = () => admitInput({ matroskaIdOf, reserve: bytes => { reserved = bytes; return () => {}; }, readRanges: async () => available,
    sources: [{ sourceKey: "source", fileIndex: 0, input: { ranges: [[0, 2]], tracks: [{
      track: { type: "audio", trackNumber: 1, codecId: "pcm_s8", samplingFrequency: 48000, channels: 1, bitDepth: 8 }, packets
    }] } }] });
  assert.equal((await acquire()).kind, "needs-bytes");
  assert.deepEqual([reserved, built], [3 + RANGE_COST, 0]);
  available = [Buffer.from([0x80, 0, 0x7f])];
  const admitted = await acquire();
  assert.equal(admitted.tracks[0].packets.length, 1);
  admitted.release();
});

test("packet addresses are checked against demuxed payload before encoder admission", async () => {
  const candidate = viewed(structuredClone(source));
  candidate.input.tracks[0].packets[0].expectedHash = createHash("sha256").update("cd").digest("hex");
  let releases = 0;
  const acquire = buffers => admitInput({ matroskaIdOf, sources: [candidate], reserve: () => () => releases++, readRanges: async () => buffers });
  const valid = await acquire([Buffer.from("ab"), Buffer.from("cd")]);
  assert.equal(valid.kind, "result");
  valid.release();
  const mismatch = await acquire([Buffer.from("ab"), Buffer.from("dc")]);
  assert.equal(mismatch.kind, "terminal");
  assert.equal(mismatch.reason, "packet-address-does-not-match-payload");
  assert.equal(releases, 2);
});

test("input identity includes packet timing and decoder declarations with identical bytes", async () => {
  const acquire = async candidate => admitInput({ matroskaIdOf, sources: [candidate], reserve: () => () => {},
    readRanges: async () => [Buffer.from("ab"), Buffer.from("cd")] });
  const first = await acquire(source);
  const same = await acquire(viewed(structuredClone(source)));
  const differentTime = viewed(structuredClone(source));
  differentTime.input.tracks[0].packets[0].pts += 0.01;
  const timed = await acquire(differentTime);
  const differentConfiguration = viewed(structuredClone(source));
  differentConfiguration.input.tracks[0].track.width = 128;
  const configured = await acquire(differentConfiguration);
  assert.equal(first.fingerprint, same.fingerprint);
  assert.notEqual(first.fingerprint, timed.fingerprint);
  assert.notEqual(first.fingerprint, configured.fingerprint);
  for (const input of [first, same, timed, configured]) input.release();
});

test("different payload bit addresses cannot reuse the same admitted input identity", async () => {
  const candidate = viewed(structuredClone(source));
  const shifted = viewed(structuredClone(source));
  Object.assign(candidate.input.tracks[0].packets[0], { bitOffset: 0, bitLength: 8 });
  Object.assign(shifted.input.tracks[0].packets[0], { bitOffset: 8, bitLength: 8 });
  const acquire = input => admitInput({ matroskaIdOf, sources: [input], reserve: () => () => {},
    readRanges: async () => [Buffer.from("ab"), Buffer.from("cd")] });
  const first = await acquire(candidate), second = await acquire(shifted);
  assert.notEqual(first.fingerprint, second.fingerprint);
  first.release(); second.release();
});

test("complete input reserves memory before reading and keeps immutable owned bytes until released", async () => {
  const order = [];
  const input = await admitInput({ matroskaIdOf, sources: [source], reserve: bytes => {
    order.push(["reserve", bytes]); return () => order.push(["release"]);
  }, readRanges: async () => { order.push(["read"]); return [Buffer.from("ab"), Buffer.from("cd")]; } });
  assert.equal(input.kind, "result");
  assert.deepEqual(order, [["reserve", 4 + 2 * RANGE_COST], ["read"]]);
  assert.equal(input.tracks[0].packets.at(0).pts, 1);
  assert.ok(Math.abs(input.tracks[0].packets.at(0).dts - 0.9) < 1e-12);
  assert.equal(packet.pts, 2);
  assert.equal(input.readPacket(input.tracks[0], input.tracks[0].packets.at(0)).toString(), "cd");
  const chunks = [];
  for await (const chunk of streamOf(input)) chunks.push(chunk);
  assert.ok(Buffer.concat(chunks).includes(Buffer.from("cd")));
  input.release(); input.release();
  assert.deepEqual(order.at(-1), ["release"]);
  assert.equal(order.filter(item => item[0] === "release").length, 1);
  assert.throws(() => input.readPacket(input.tracks[0], input.tracks[0].packets.at(0)), /released/);
});

test("missing memory or bytes cannot produce encoder input and reservations are returned", async () => {
  let reads = 0, releases = 0;
  const readRanges = async () => { reads++; return null; };
  assert.equal((await admitInput({ matroskaIdOf, sources: [source], reserve: () => null, readRanges })).kind, "needs-memory");
  assert.equal(reads, 0);
  assert.equal((await admitInput({ matroskaIdOf, sources: [source], reserve: () => () => releases++, readRanges })).kind, "needs-bytes");
  assert.equal(releases, 1);
  await assert.rejects(admitInput({ matroskaIdOf, sources: [source], reserve: () => () => releases++, readRanges: async () => [] }), /incomplete ranges/);
  assert.equal(releases, 2);
});

test("a failed encoder write returns the complete input reservation", async () => {
  let releases = 0;
  const input = await admitInput({ matroskaIdOf, sources: [source], reserve: () => () => releases++, readRanges: async () => [Buffer.from("ab"), Buffer.from("cd")] });
  const stdin = new Writable({ write(_chunk, _encoding, callback) { callback(new Error("Encoder closed stdin")); } });
  stdin.on("error", () => {});
  await assert.rejects(writeAdmittedInput(input, stdin), /Encoder closed stdin/);
  assert.equal(releases, 1);
});

test("fragmented packet streaming borrows each admitted buffer without joining payloads", async () => {
  const candidate = viewed(structuredClone(source));
  candidate.input.tracks[0].packets[0].ranges = [[0, 1], [4, 5]];
  const buffers = [Buffer.from("ab"), Buffer.from("cd")];
  const input = await admitInput({ matroskaIdOf, sources: [candidate], reserve: () => () => {}, readRanges: async () => buffers });
  const chunks = [];
  for await (const chunk of streamOf(input)) chunks.push(chunk);
  for (const buffer of buffers) assert.ok(chunks.some(chunk => chunk.buffer === buffer.buffer &&
    chunk.byteOffset === buffer.byteOffset && chunk.length === buffer.length));
  input.release();
});

test("admitted packet writes batch small Matroska chunks", async () => {
  const packetCount = 1000, packetBytes = 128;
  const payload = Buffer.alloc(packetCount * packetBytes);
  for (let index = 0; index < packetCount; index++) payload.fill(index % 251, index * packetBytes, (index + 1) * packetBytes);
  const candidate = { sourceKey: "source", fileIndex: 0, input: {
    ranges: [[0, payload.length - 1]],
    tracks: [{ track: { type: "video", trackNumber: 1, codecId: "vp8", width: 64, height: 64 },
      packets: asView(Array.from({ length: packetCount }, (_, index) => ({ pts: index, duration: 1, keyframe: true,
        ranges: [[index * packetBytes, (index + 1) * packetBytes - 1]] }))) }]
  } };
  const input = await admitInput({ matroskaIdOf, sources: [candidate], reserve: () => () => {}, readRanges: async () => [payload] });
  let writes = 0, writtenBytes = 0;
  const output = [];
  const stdin = new Writable({ highWaterMark: 1024 * 1024, write(chunk, _encoding, done) {
    writes++;
    writtenBytes += chunk.length;
    output.push(Buffer.from(chunk));
    done();
  } });
  await writeAdmittedInput(input, stdin);
  assert.ok(writes <= 3, `expected at most three writes, received ${writes}`);
  assert.ok(writtenBytes > payload.length);
  const joined = Buffer.concat(output);
  let previous = -1;
  for (let index = 0; index < packetCount; index++) {
    const packet = payload.subarray(index * packetBytes, (index + 1) * packetBytes);
    const found = joined.indexOf(packet, previous + 1);
    assert.ok(found > previous, `packet ${index} was missing or out of order`);
    previous = found;
  }
});

test("a packet input of another file with the same ranges is another input (torrent-tv/meta#178)", async () => {
  const acquire = candidate => admitInput({ matroskaIdOf, sources: [candidate], reserve: () => () => {},
    readRanges: async () => [Buffer.from("ab"), Buffer.from("cd")] });
  const otherFile = viewed(structuredClone(source));
  otherFile.fileIndex = 1;
  const otherSource = viewed(structuredClone(source));
  otherSource.sourceKey = "another";
  const first = await acquire(source), filed = await acquire(otherFile), sourced = await acquire(otherSource);
  assert.notEqual(first.fingerprint, filed.fingerprint);
  assert.notEqual(first.fingerprint, sourced.fingerprint);
  for (const input of [first, filed, sourced]) input.release();
});

test("an admitted packets input names the hold of the reservation it was made under", async () => {
  const release = Object.assign(() => {}, { hold: "hold:3" });
  const admitted = await admitInput({ matroskaIdOf, sources: [viewed(structuredClone(source))], reserve: () => release,
    readRanges: async () => [Buffer.from("ab"), Buffer.from("cd")] });
  assert.equal(admitted.hold, "hold:3");
  admitted.release();
});

// ---------------------------------------------------------------------------------------------------------------
// Packet by packet (torrent-tv/meta#588, OpenSpec change `packet-by-packet-input`)
// ---------------------------------------------------------------------------------------------------------------

const PICTURE_TRACK = { type: "video", trackNumber: 1, codecId: "vp8", width: 64, height: 64 };
const OPUS_TRACK = { type: "audio", trackNumber: 2, codecId: "opus", samplingFrequency: 48000, channels: 2 };

/**
 * A film of a picture and a sound whose packets say in their bytes which they are: `<v12>`, `<a3>`. `tracks` are lists of
 * packets without ranges, or with the ranges of an earlier packet (`bytesOf`); a byte of no packet follows every third.
 */
function filmOf(...tracks) {
  const pieces = [];
  let at = 0;
  const placed = tracks.map((packets, track) => {
    const ranges = [];
    for (const [position, { bytesOf }] of packets.entries()) {
      if (bytesOf !== undefined) { ranges.push(ranges[bytesOf]); continue; }
      const text = `<${"va"[track]}${position}>`;
      ranges.push([[at, at + text.length - 1]]);
      pieces.push(position % 3 ? text : `${text}.`);
      at += pieces.at(-1).length;
    }
    return packets.map(({ bytesOf: _bytesOf, ...packet }, position) => ({ duration: 0.02, keyframe: true, ...packet, ranges: ranges[position] }));
  });
  return { bytes: Buffer.from(pieces.join("")), tracks: placed };
}

const rangesOfPackets = packets => unionInclusive(packets.flatMap(({ ranges }) => ranges));

/** One input over the packets from the first to before the last place given for each track. */
const inputOver = (film, places) => ({ sourceKey: "source", fileIndex: 0, input: {
  ranges: rangesOfPackets(film.tracks.flatMap((packets, track) => packets.slice(...places[track]))),
  tracks: film.tracks.map((packets, track) => ({ track: [PICTURE_TRACK, OPUS_TRACK][track], packets: asView(packets.slice(...places[track])) })) } });

const admittedOver = (bytes, candidate) => admitInput({ matroskaIdOf, sources: [candidate], reserve: () => () => {},
  readRanges: async (_source, ranges) => ranges.map(([start, end]) => bytes.subarray(start, end + 1)) });

/** What the encoder is given for inputs that follow one another. */
async function writtenFor(bytes, candidates) {
  const chunks = [], waiting = candidates.slice(1);
  await writeAdmittedInput(await admittedOver(bytes, candidates[0]),
    new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done(); } }),
    { next: async () => waiting.length ? admittedOver(bytes, waiting.shift()) : null });
  return Buffer.concat(chunks);
}

/** The packets written, in their order, by the names in their bytes. */
const namesIn = written => written.toString("latin1").match(/<[va]\d+>/g) ?? [];
const writtenNames = async (film, ...stretches) => namesIn(await writtenFor(film.bytes, stretches.map(places => inputOver(film, places))));

test("an input is admitted in one pass over its packets, and written with one packet of each track ahead", async () => {
  const count = 50;
  const film = filmOf(upTo(count).map(at => ({ pts: at * 0.04 })), upTo(count).map(at => ({ pts: at * 0.03 })));
  const candidate = inputOver(film, [[0, count], [0, count]]);
  const counted = candidate.input.tracks.map(input => countedPackets(input.packets));
  candidate.input.tracks.forEach((input, track) => { input.packets = counted[track].view; });
  const admitted = await admittedOver(film.bytes, candidate);
  assert.deepEqual(counted.map(({ asked }) => asked), Array(2).fill({ made: count, listed: 0 }), "asked for by the admission");
  const written = [0, 0];
  for await (const chunk of streamOf(admitted)) {
    const [, name] = /^<([va])\d+>$/.exec(chunk.toString("latin1")) ?? [];
    if (!name) continue;
    written["va".indexOf(name)]++;
    counted.forEach(({ asked: { made } }, track) => assert.ok(made - count <= written[track] + 1,
      `${made - count} packets of track ${track} asked for when ${written[track]} were written`));
  }
  assert.deepEqual(written, [count, count]);
  assert.deepEqual(counted.map(({ asked }) => asked), Array(2).fill({ made: 2 * count, listed: 0 }), "asked for once more by the writer");
  admitted.release();
});

const PCM_TRACK = { type: "audio", trackNumber: 3, samplingFrequency: 48000, channels: 1 };
const pcmSource = (codecId, bitDepth, ranges) => ({ sourceKey: "source", fileIndex: 0, input: { ranges, tracks: [{
  track: { ...PCM_TRACK, codecId, bitDepth }, packets: asView([{ pts: 0, duration: 1 / 48000, keyframe: true, ranges }]) }] } });

test("a packet of converted PCM that ends inside a sample is refused before anything is written, and its memory given back", async () => {
  let reserved = 0, released = 0;
  await assert.rejects(admitInput({ matroskaIdOf, sources: [pcmSource("pcm_u16le", 16, [[0, 2]])],
    reserve: bytes => { reserved = bytes; return () => released++; }, readRanges: async () => [Buffer.from([1, 2, 3])] }), /ends inside a sample/);
  assert.deepEqual([reserved, released], [3 + RANGE_COST, 1]);
});

test("a sample of converted PCM that lies in two ranges is converted whole", async () => {
  const input = await admitInput({ matroskaIdOf, sources: [pcmSource("pcm_u16le", 16, [[0, 2], [5, 5]])], reserve: () => () => {},
    readRanges: async () => [Buffer.from([1, 2, 3]), Buffer.from([4])] });
  const written = Buffer.concat(await Array.fromAsync(streamOf(input)));
  assert.ok(written.includes(Buffer.from([1, 0x82, 3, 0x84])), written.toString("hex"));
  input.release();
});

for (const [what, tracks, whole, ...stretches] of [
  ["of one track", [upTo(12).map(at => ({ pts: at * 0.04 }))], [[0, 12]], [[0, 8]], [[5, 12]]],
  ["of one track, one packet in common", [upTo(12).map(at => ({ pts: at * 0.04 }))], [[0, 12]], [[0, 8]], [[7, 12]]],
  ["of one track, the later one inside the earlier", [upTo(12).map(at => ({ pts: at * 0.04 }))], [[0, 12]], [[0, 12]], [[5, 9]]],
  // Decoded 0 3 1 2, 4 7 5 6, ...
  ["whose presentation times go back", [upTo(16).map(at => ({ pts: (at - at % 4 + [0, 3, 1, 2][at % 4]) * 0.04, dts: at * 0.04 }))],
    [[0, 16]], [[0, 10]], [[4, 16]]],
  // The sound is given up to the cut of the picture at 0.32 s and from a packet before it.
  ["of a picture and a sound", [upTo(16).map(at => ({ pts: at * 0.04 })), upTo(32).map(at => ({ pts: at * 0.02 }))],
    [[0, 16], [0, 32]], [[0, 8], [0, 16]], [[4, 16], [14, 32]]]
]) test(`two inputs that overlap are written as one input of both intervals: ${what}`, async () => {
  const film = filmOf(...tracks);
  assert.deepEqual(await writtenFor(film.bytes, stretches.map(places => inputOver(film, places))),
    await writtenFor(film.bytes, [inputOver(film, whole)]));
});

for (const [kind, tableOf] of Object.entries(SOUND_TABLES)) {
  test(`two overlapping inputs that an index gives are written as one input of both intervals: ${kind}`, async () => {
    const inputs = new SegmentInputs({ index: indexOf(tableOf(400).table), tracks: [SOUND_TRACK] });
    const bytes = Buffer.from(upTo(2000).map(at => at % 251));
    const over = (from, to) => ({ sourceKey: "source", fileIndex: 0, input: inputs.forInterval({ from: from / RATE, to: to / RATE, mode: "copy" }) });
    const whole = await writtenFor(bytes, [over(0, 400)]);
    assert.deepEqual(await writtenFor(bytes, [over(0, 250), over(200, 400)]), whole);
    assert.deepEqual(await writtenFor(bytes, [over(0, 150), over(150, 300), over(290, 400)]), whole);
  });
}

test("inputs that do not overlap are written whole", async () => {
  const film = filmOf(upTo(9).map(at => ({ pts: at * 0.04 })));
  assert.deepEqual(await writtenNames(film, [[0, 3]], [[3, 6]], [[6, 9]]), upTo(9).map(at => `<v${at}>`));
});

test("a packet of the same bytes at another time and one of the same time at other bytes are written", async () => {
  // The later input states the bytes of packet 0 at 0.08 s, and other bytes at the time of packet 1.
  const film = filmOf([{ pts: 0 }, { pts: 0.04 }, { pts: 0.08, bytesOf: 0 }, { pts: 0.04 }, { pts: 0.12 }]);
  assert.deepEqual(await writtenNames(film, [[0, 2]], [[2, 5]]), ["<v0>", "<v1>", "<v0>", "<v3>", "<v4>"]);
});

test("a later input that begins before the earlier one is written but for the packets of the earlier", async () => {
  const film = filmOf([{ pts: 0.08 }, { pts: 0.04 }, { pts: 0.12 }, { pts: 0.16 }, { pts: 0.2 }]);
  assert.deepEqual(await writtenNames(film, [[1, 3]], [[0, 5]]), ["<v1>", "<v2>", "<v0>", "<v3>", "<v4>"]);
});

test("only the packets of the input just before are passed over", async () => {
  const film = filmOf(upTo(9).map(at => ({ pts: at * 0.04 })));
  assert.deepEqual(await writtenNames(film, [[0, 4]], [[4, 6]], [[2, 9]]), [0, 1, 2, 3, 4, 5, 2, 3, 6, 7, 8].map(at => `<v${at}>`));
});

test("two copied pictures that meet at a sync record beside pictures of its time are written once each, in decode order", async () => {
  // Pictures 2 and 5 are shown at the time of the sync record after them, 6 at that of the one before it.
  const pictures = [[0, true], [0.5], [1], [1, true], [1.5], [2], [1], [2, true], [2.5]];
  const film = filmOf(pictures.map(([pts, keyframe = false], at) => ({ pts, dts: at * 0.3 - 1, keyframe })));
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video" });
  for (const packet of film.tracks[0]) index.append(1, packet);
  index.complete(1);
  const inputs = new SegmentInputs({ index, tracks: [PICTURE_TRACK] });
  const pieces = [[0, 1], [1, 2], [2, 3]].map(([from, to]) => {
    const input = inputs.forInterval({ from, to, mode: "copy", endsWithSource: to === 3 });
    assert.equal(input.kind, "result", input.message);
    return { sourceKey: "source", fileIndex: 0, input };
  });
  assert.deepEqual(namesIn(await writtenFor(film.bytes, pieces)), pictures.map((_, at) => `<v${at}>`));
});

/**
 * The order that inputs following one another are written in, by a look at every packet of the input before: the packets of
 * each input merged by decode time, without those whose time and ranges the input before has.
 */
function expectedNames(film, stretches) {
  const names = [], identity = ({ pts, ranges }) => JSON.stringify([pts, ranges]);
  let before = film.tracks.map(() => new Set());
  for (const places of stretches) {
    const tracks = film.tracks.map((packets, track) => packets.slice(...places[track]));
    const next = tracks.map(() => 0);
    for (;;) {
      let chosen = -1;
      const timeOf = track => tracks[track][next[track]].dts ?? tracks[track][next[track]].pts;
      for (const track of tracks.keys()) if (next[track] < tracks[track].length && (chosen < 0 || timeOf(track) < timeOf(chosen))) chosen = track;
      if (chosen < 0) break;
      const packet = tracks[chosen][next[chosen]++];
      if (!before[chosen].has(identity(packet))) names.push(film.bytes.toString("latin1", packet.ranges[0][0], packet.ranges[0][1] + 1));
    }
    before = tracks.map(packets => new Set(packets.map(identity)));
  }
  return names;
}

test("generated inputs that follow one another are written as a look at every packet of the input before says", async () => {
  const met = { overlap: 0, apart: 0, back: 0 };
  for (let seed = 1; seed <= 400; seed++) {
    const within = numbersFrom(seed);
    const track = (count, step, decoded) => {
      const packets = [], known = new Set();
      for (const at of upTo(count)) {
        // Times recur and go back; now and then the bytes are those of a packet before.
        const pts = at ? (at * step + within(0, 3) * step * within(0, 1)) / 1000 : 0;
        const packet = { pts, ...(decoded ? { dts: (at * step) / 1000 } : {}), keyframe: within(0, 3) > 0 };
        const bytesOf = at && within(0, 5) === 0 ? within(0, at - 1) : at;
        if (bytesOf !== at && packets[bytesOf].bytesOf === undefined && !known.has(`${pts} ${bytesOf}`)) packet.bytesOf = bytesOf;
        known.add(`${pts} ${packet.bytesOf ?? at}`);
        packets.push(packet);
      }
      return packets;
    };
    const film = filmOf(track(within(2, 30), 40, within(0, 1) === 1), ...(within(0, 2) ? [track(within(2, 40), 20, false)] : []));
    let places = film.tracks.map(packets => [0, within(1, packets.length)]);
    const stretches = [places];
    for (let more = within(1, 3); more > 0; more--) {
      places = film.tracks.map(({ length }, at) => {
        const [first, end] = places[at], from = Math.min(length - 1, within(0, 3) ? within(first, end) : within(0, length - 1));
        if (from < first) met.back++; else if (from < end) met.overlap++; else met.apart++;
        return [from, within(from + 1, length)];
      });
      stretches.push(places);
    }
    assert.deepEqual(await writtenNames(film, ...stretches), expectedNames(film, stretches), `film ${seed}: ${JSON.stringify(stretches)}`);
  }
  assert.ok(Object.values(met).every(count => count > 50), JSON.stringify(met));
});

test("other work runs between the parts of an admission of 192 000 packets", async () => {
  const count = 4 * RATE;
  const inputs = new SegmentInputs({ index: indexOf(SOUND_TABLES["runs of an MP4"](count).table), tracks: [SOUND_TRACK] });
  const input = inputs.forInterval({ from: 0, to: 4, mode: "copy" });
  const source = Buffer.alloc(count);
  let turns = 0, running = true;
  const turn = () => { if (running) { turns++; setImmediate(turn); } };
  setImmediate(turn);
  const admitted = await admitInput({ matroskaIdOf, sources: [{ sourceKey: "source", fileIndex: 0, input }], reserve: () => () => {},
    readRanges: async () => [source] }).finally(() => { running = false; });
  assert.equal(admitted.kind, "result");
  assert.ok(turns > 2, `${turns} turns of the event loop during the admission`);
  admitted.release();
});

/** `count` packets of one byte, a byte apart from one another. */
function apartInput(count) {
  const ranges = upTo(count).map(at => [at * 2, at * 2]), bytes = Buffer.alloc(count * 2);
  return { buffers: ranges.map(([start]) => bytes.subarray(start, start + 1)), candidate: { sourceKey: "source", fileIndex: 0, input: { ranges, tracks: [{
    track: SOUND_TRACK, packets: asView(ranges.map((range, at) => ({ pts: at / RATE, duration: 1 / RATE, keyframe: true, ranges: [range] }))) }] } } };
}

test("the time to admit packets that lie apart grows in proportion to their ranges", { timeout: 120_000 }, async () => {
  await assertProportional(1000, { build: apartInput, work: async ({ candidate, buffers }) => {
    const admitted = await admitInput({ matroskaIdOf, sources: [candidate], reserve: () => () => {}, readRanges: async () => buffers });
    admitted.release();
  } });
});

test("a packet of which a byte lies outside the ranges held is refused, and the memory given back", async () => {
  // Ranges 10-19 and 30-39: before, between, after them, over an end of one, over both.
  for (const range of [[0, 5], [22, 25], [45, 46], [9, 12], [18, 20], [29, 31], [38, 41], [15, 35]]) {
    let released = 0;
    await assert.rejects(admitInput({ matroskaIdOf, reserve: () => () => released++, readRanges: async () => [Buffer.alloc(10), Buffer.alloc(10)],
      sources: [{ sourceKey: "source", fileIndex: 0, input: { ranges: [[10, 19], [30, 39]],
        tracks: [{ track: PICTURE_TRACK, packets: asView([{ pts: 0, duration: 1, keyframe: true, ranges: [range] }]) }] } }] }), /outside its admitted ranges/, String(range));
    assert.equal(released, 1);
  }
});

test("an input of tracks without packets is refused, and its memory given back", async () => {
  let released = 0;
  await assert.rejects(admitInput({ matroskaIdOf, reserve: () => () => released++, readRanges: async () => [Buffer.alloc(2)],
    sources: [{ sourceKey: "source", fileIndex: 0, input: { ranges: [[0, 1]], tracks: [{ track: PICTURE_TRACK, packets: asView([]) }] } }] }), /contains no packets/);
  assert.equal(released, 1);
});

/** A picture shown out of decode order and a sound, `count` packets each, with every fact the fingerprint names. */
function statedFilm(count) {
  return filmOf(upTo(count).map(at => ({ pts: 2 + (at - at % 4 + [0, 3, 1, 2][at % 4]) * 0.04, dts: 1.9 + at * 0.04, duration: 0.04, keyframe: at % 8 === 0,
    ...(at % 5 === 0 ? { bitOffset: 8, bitLength: 16 } : {}) })),
  upTo(count).map(at => ({ pts: 2.01 + at * 0.02, ...(at % 7 === 0 ? { discardPaddingSeconds: 0.005 } : {}) })));
}
const statedInput = (film, places = film.tracks.map(({ length }) => [0, length])) => ({ ...inputOver(film, places), timeShiftSeconds: 1.25 });

// Written down from the code of 6a467223. The text that states the packets of 2000 pictures is longer than 64 KiB.
for (const [count, fingerprint, bytes] of [
  [3, "63fbdf1bf904f91121a2ff43d1c3f413c6ac0ebf485981f7e30db1a5524bd0b9", "ef5070b45ef150c368f98930e8649562143807426499d45b6ff94c3c8fb25750"],
  [2000, "bded0429ce2b15cfc6c82da6209d77281c6a49e1ac60fd5a8d3de2d40dea0ff8", "5d8e0163b50822cb8a0c1b67ab82550912970cd4e3be9b6aeb75395dc2e0f1c7"]
]) test(`the fingerprint and the written bytes of an input of ${count} pictures are those they were`, async () => {
  const film = statedFilm(count), admitted = await admittedOver(film.bytes, statedInput(film));
  assert.equal(admitted.fingerprint, fingerprint);
  admitted.release();
  const half = Math.ceil(count / 2);
  const written = await writtenFor(film.bytes, [statedInput(film, [[0, half + 1], [0, count]]), statedInput(film, [[half - 1, count], [count - 1, count]])]);
  assert.equal(createHash("sha256").update(written).digest("hex"), bytes);
});

test("the origin and the ends of a shifted input are on the clock of the encoder", async () => {
  const film = filmOf([{ pts: 3.5 }, { pts: 3 }, { pts: 4 }], [{ pts: 2.75 }, { pts: 3.75 }]);
  const candidate = { ...inputOver(film, [[0, 3], [0, 2]]), timeShiftSeconds: 2.5 };
  candidate.input.tracks[1].sourceEndSeconds = 4.5;
  const admitted = await admittedOver(film.bytes, candidate);
  assert.equal(admitted.originSeconds, 0.25);
  assert.deepEqual(admitted.tracks.map(({ sourceEndSeconds }) => sourceEndSeconds), [undefined, 2]);
  assert.deepEqual(admitted.tracks.map(({ packets }) => [...packets].map(({ pts }) => pts)), [[1, 0.5, 1.5], [0.25, 1.25]]);
  admitted.release();
});

test("the last packet of a long input at another address than its hash states ends the admission with its track and ranges", async () => {
  const film = statedFilm(2000), candidate = statedInput(film), last = candidate.input.tracks[1].packets.at(-1);
  const hashOf = ([[start, end]]) => createHash("sha256").update(film.bytes.subarray(start, end + 1)).digest("hex");
  for (const { packets } of candidate.input.tracks) for (const packet of packets) packet.expectedHash = hashOf(packet.ranges);
  const valid = await admittedOver(film.bytes, candidate);
  assert.equal(valid.kind, "result");
  valid.release();
  last.expectedHash = hashOf(candidate.input.tracks[1].packets[0].ranges);
  let released = 0;
  assert.deepEqual(await admitInput({ matroskaIdOf, sources: [candidate], reserve: () => () => released++,
    readRanges: async (_source, ranges) => ranges.map(([start, end]) => film.bytes.subarray(start, end + 1)) }),
  { kind: "terminal", reason: "packet-address-does-not-match-payload", trackId: OPUS_TRACK.trackNumber, ranges: last.ranges });
  assert.equal(released, 1);
});

/** Packet `at` of one byte of a picture. */
const pictureAt = at => ({ pts: at, duration: 1, keyframe: true, ranges: [[at, at]] });

/** The ranges of the packets that `matroskaInput` reads of `later`, given `earlier` as what was written before it. */
async function rangesWritten(earlier, later) {
  const read = [];
  await Array.fromAsync(matroskaInput({ matroskaIdOf, tracks: [{ track: PICTURE_TRACK, packets: later }], written: [earlier], includeHeader: false,
    readPacket: (_input, packet) => {
      read.push(packet.ranges);
      return Buffer.alloc(packet.ranges.reduce((sum, [start, end]) => sum + end - start + 1, 0));
    } }));
  return read;
}

test("the earlier input is looked through from its end, and after that only in step with the later one", async () => {
  const packets = upTo(200).map(pictureAt);
  for (const [what, from, passed, most] of [["three packets in common", 97, 3, 6], ["none in common", 100, 0, 200]]) {
    const { view, asked } = countedPackets(packets.slice(0, 100));
    const read = await rangesWritten(view, packets.slice(from));
    assert.equal(read.length, 200 - from - passed, what);
    assert.ok(asked.made <= most, `${what}: ${asked.made} packets of the earlier input asked for`);
  }
});

for (const [what, earlier, later] of [
  ["a last packet that the earlier input ends with", [pictureAt(0), pictureAt(1)], [pictureAt(1)]],
  ["a packet that the earlier input does not hold", [pictureAt(0), pictureAt(1)], [pictureAt(2)]]
]) test(`the thread is given back where nothing is written: ${what}`, async () => {
  let turns = 0, running = true;
  const turn = () => { if (running) { turns++; setImmediate(turn); } };
  // A packet that is written is read at once here, so only the look through the earlier input can give the thread back.
  setImmediate(turn);
  await rangesWritten(earlier, later);
  running = false;
  assert.ok(turns > 0, `${turns} turns of the event loop`);
});

for (const [what, before, after] of [
  ["one range more", [[0, 3]], [[0, 3], [6, 7]]],
  ["another first byte", [[0, 3]], [[1, 3]]],
  ["another last byte", [[0, 3]], [[0, 4]]],
  ["one of two ranges another", [[0, 1], [4, 5]], [[0, 1], [4, 6]]]
]) test(`a packet of the same time whose bytes differ by ${what} is written`, async () => {
  const packetOf = ranges => ({ pts: 0, duration: 1, keyframe: true, ranges });
  assert.deepEqual(await rangesWritten([packetOf(before)], [packetOf(after)]), [after]);
});

// ---------------------------------------------------------------------------------------------------------------
// Packets that share bytes, and packets of many samples
// ---------------------------------------------------------------------------------------------------------------

/** A view over single records of `count` pictures, `at` giving the first and last byte of each. */
function recordedPictures(count, at) {
  const records = new PacketRecords();
  for (let place = 0; place < count; place++) {
    records.push({ pts: place * 0.04, duration: 0.04, keyframe: true, ranges: [at(place)] });
  }
  return records.excerpt(0, count - 1);
}

/** What is asked of memory for one picture input whose memory has `room` free bytes, and whether a byte was read. */
async function askedFor(ranges, packets, room = Number.POSITIVE_INFINITY) {
  let asked = null, read = false;
  const result = await admitInput({ matroskaIdOf, sources: [{ sourceKey: "source", fileIndex: 0, input: { ranges, tracks: [
    { track: PICTURE_TRACK, packets }] } }],
  reserve: bytes => { asked = bytes; return bytes <= room ? () => {} : null; },
  readRanges: async (_source, wanted) => { read = true; return wanted.map(([start, end]) => Buffer.alloc(end - start + 1, 1)); } });
  result.release?.();
  return { asked, read, result };
}

test("packets that share bytes are reserved for each in full", async () => {
  const { asked, result } = await askedFor([[0, 999]], recordedPictures(4, () => [0, 999]));
  assert.deepEqual([asked, result.kind], [4000 + RANGE_COST, "result"]);
});

test("packets that share bytes wait for memory when one byte less than their sum is free, and nothing is read",
  async () => {
    const { asked, read, result } = await askedFor([[0, 999]], recordedPictures(4, () => [0, 999]), 3999 + RANGE_COST);
    assert.deepEqual([asked, read, result.kind, result.bytes], [4000 + RANGE_COST, false, "needs-memory", 4000 + RANGE_COST]);
  });

test("packets that share nothing are reserved as the ranges read, a codec header counted once", async () => {
  const packets = recordedPictures(2, place => [100 + place * 1000, 1099 + place * 1000]);
  assert.equal((await askedFor([[0, 9], [100, 2099]], packets)).asked, 2010 + 2 * RANGE_COST);
});

test("packets that share bytes are counted as their sum where it is more than the ranges with a codec header",
  async () => {
    assert.equal((await askedFor([[0, 9], [100, 1099]], recordedPictures(4, () => [100, 1099]))).asked, 4000 + 2 * RANGE_COST);
  });

test("the bytes of 192 000 packets are summed by blocks of the record table, with other work between them",
  { timeout: 60_000 }, async () => {
    const count = 192_000, view = recordedPictures(count, () => [0, 0]);
    let turns = 0, running = true;
    const tick = () => { turns++; if (running) setImmediate(tick); };
    const sums = [];
    const packets = { length: count, at: place => view.at(place), [Symbol.iterator]: () => view[Symbol.iterator](),
      bytesOf(first, last) { sums.push({ first, last, turns }); return view.bytesOf(first, last); } };
    setImmediate(tick);
    let asked = null;
    try {
      await admitInput({ matroskaIdOf, sources: [{ sourceKey: "source", fileIndex: 0, input: { ranges: [[0, 0]],
        tracks: [{ track: PICTURE_TRACK, packets }] } }],
      reserve: bytes => { asked = bytes; return null; }, readRanges: async () => [] });
    } finally { running = false; }
    assert.equal(asked, count + RANGE_COST);
    // A block of the record table holds 65536 / 56 records.
    assert.ok(sums.every(({ first, last }) => last - first + 1 <= 1170), "more packets at once than a block holds");
    let next = 0;
    for (const { first, last } of sums) {
      assert.equal(first, next);
      next = last + 1;
    }
    assert.equal(next, count);
    assert.ok(sums.at(-1).turns > sums[0].turns, "no other work ran between the parts of the sum");
  });

test("two tracks that each hold less than a step and together more give the thread back between them", async () => {
  const sums = [];
  let turns = 0, running = true;
  const tick = () => { turns++; if (running) setImmediate(tick); };
  const counted = () => {
    const view = recordedPictures(700, () => [0, 0]);
    return { length: 700, at: place => view.at(place), [Symbol.iterator]: () => view[Symbol.iterator](),
      bytesOf(first, last) { sums.push(turns); return view.bytesOf(first, last); } };
  };
  setImmediate(tick);
  try {
    await admitInput({ matroskaIdOf, sources: [{ sourceKey: "source", fileIndex: 0, input: { ranges: [[0, 0]],
      tracks: [{ track: PICTURE_TRACK, packets: counted() }, { track: OPUS_TRACK, packets: counted() }] } }],
    reserve: () => null, readRanges: async () => [] });
  } finally { running = false; }
  assert.equal(sums.length, 2);
  assert.ok(sums[1] > sums[0], "1400 packets were summed with no other work between them");
});

test("the shared bytes of every track of every source of an input are counted", async () => {
  const sharing = sourceKey => ({ sourceKey, fileIndex: 0, input: { ranges: [[0, 999]],
    tracks: [PICTURE_TRACK, OPUS_TRACK].map(track => ({ track, packets: recordedPictures(4, () => [0, 999]) })) } });
  let asked = null;
  await admitInput({ matroskaIdOf, sources: [sharing("first"), sharing("second")],
    reserve: bytes => { asked = bytes; return null; }, readRanges: async () => [] });
  assert.equal(asked, 16000 + 2 * RANGE_COST);
});

/** The sample of `width` bytes at each place converted as Matroska states it: big-endian floats swapped, signs flipped. */
function converted(bytes, width, { swap = false, flip = null }) {
  const output = Buffer.from(bytes);
  for (let at = 0; at < bytes.length; at += width) {
    if (swap) for (let within = 0; within < width; within++) output[at + within] = bytes[at + width - 1 - within];
    if (flip !== null) output[at + flip] ^= 0x80;
  }
  return output;
}

for (const [codecId, bitDepth, form] of [["pcm_f32be", 32, { swap: true }], ["pcm_u24le", 24, { flip: 2 }], ["pcm_s8", 8, { flip: 0 }]]) {
  const width = bitDepth / 8;
  test(`one ${codecId} packet of many samples is converted in parts of at most 64 KiB`, { timeout: 60_000 }, async () => {
    const length = Math.floor(2 ** 20 / width) * width + width;
    const bytes = Buffer.alloc(length);
    for (let at = 0; at < length; at++) bytes[at] = (at * 31 + (at >> 8)) & 255;
    // Two ranges, the first ending inside a sample where a sample has more than one byte.
    const cut = 100_001;
    const source = Buffer.concat([bytes.subarray(0, cut), Buffer.alloc(3), bytes.subarray(cut)]);
    const ranges = [[0, cut - 1], [cut + 3, length + 2]];
    const input = await admittedOver(source, pcmSource(codecId, bitDepth, ranges));
    const parts = [];
    for await (const part of streamOf(input)) parts.push(part);
    assert.ok(parts.every(part => part.length <= 65536), `a part of ${Math.max(...parts.map(part => part.length))} bytes`);
    const written = [];
    await writeAdmittedInput(input, new Writable({ write(chunk, _encoding, done) {
      written.push(Buffer.from(chunk));
      setImmediate(done);
    } }));
    assert.ok(Buffer.concat(written).includes(converted(bytes, width, form)), "the bytes of a conversion sample by sample");
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Copied pictures: the records of their evidence
// ---------------------------------------------------------------------------------------------------------------

/** What is asked of memory for one input of `packets` of one track, planned in `mode`. */
async function reservedFor(track, mode, packets) {
  let asked = null;
  const result = await admitInput({ matroskaIdOf, sources: [{ sourceKey: "source", fileIndex: 0, input: { ranges: [[0, 2]], tracks: [
    { track, mode, packets: asView(packets) }] } }], reserve: bytes => { asked = bytes; return () => {}; },
  readRanges: async () => [Buffer.from("abc")] });
  result.release?.();
  return asked;
}

test("an input of copied pictures asks for 17 bytes a picture beside its own", async () => {
  const packets = upTo(3).map(at => ({ pts: at * 0.04, duration: 0.04, keyframe: true, ranges: [[at, at]] }));
  assert.deepEqual([await reservedFor(PICTURE_TRACK, "copy", packets), await reservedFor(PICTURE_TRACK, "transcode", packets),
    await reservedFor(OPUS_TRACK, "copy", packets)], [3 + 51 + RANGE_COST, 3 + RANGE_COST, 3 + RANGE_COST]);
});

/** The options of a piece between 1 s and 2 s whose run begins at 0.95 s. */
const PIECE = { from: 1, to: 2, origin: 0.95, index: 1, address: "output", run: "run", hasNextCut: true };

/** An admitted copied picture track of `packets`, whose first picture is shown before the cut, over `bytes`. */
const admittedCopy = (bytes, ranges, packets) => admitInput({ matroskaIdOf, sources: [{ sourceKey: "source", fileIndex: 0, input: {
  ranges, tracks: [{ track: PICTURE_TRACK, mode: "copy", packets: asView(packets) }] } }], reserve: uncountedReserve,
readRanges: async (_source, wanted) => wanted.map(([start, end]) => bytes.subarray(start, end + 1)) });

/**
 * A clock that moves by one at each reading, in place of `performance.now`: the turns of `utils/take-turns.js` then find the
 * work as long as the others' turn at every step, so none is skipped, whatever the machine does.
 */
function countedClock(t) {
  let at = 0;
  t.mock.method(performance, "now", () => ++at);
}

test("copied pictures are hashed as they are written: none is made ahead, and other work runs between two writes",
  { timeout: 60_000 }, async t => {
    const { copiedPictureEvidence } = await import("../../services/encode/copied-picture-evidence.js");
    const count = 2000, length = 65_536;
    const { view, asked } = countedPackets(upTo(count).map(at => ({ pts: 0.96 + at * 0.04, duration: 0.04, keyframe: at === 0,
      ranges: [[0, length - 1]] })));
    const admitted = await admittedCopy(Buffer.alloc(length, 5), [[0, length - 1]], view);
    const admittedMade = asked.made;
    const evidence = copiedPictureEvidence(admitted, PIECE);
    assert.equal(asked.made, admittedMade, "attaching the evidence made a packet");
    countedClock(t);
    let turns = 0, running = true;
    const tick = () => { turns++; if (running) setImmediate(tick); };
    const writes = [];
    setImmediate(tick);
    try {
      await writeAdmittedInput(admitted, new Writable({ write(_chunk, _encoding, done) {
        writes.push({ made: asked.made - admittedMade, turns });
        done();
      } }));
    } finally { running = false; }
    assert.ok(writes[0].made <= 2, `${writes[0].made} pictures taken before the first write`);
    assert.ok(writes[1].turns > writes[0].turns, "no other work ran between two writes");
    assert.equal(evidence.whole, true);
  });

test("a copied picture of 1 MiB is hashed and written in parts of at most 64 KiB, with the bytes of one without evidence",
  async () => {
    const { copiedPictureEvidence } = await import("../../services/encode/copied-picture-evidence.js");
    const bytes = Buffer.alloc(2 ** 20);
    for (let at = 0; at < bytes.length; at++) bytes[at] = (at * 13 + (at >> 7)) & 255;
    const packets = [{ pts: 0.96, duration: 0.04, keyframe: true, ranges: [[0, bytes.length - 1]] }];
    const written = async attach => {
      const admitted = await admittedCopy(bytes, [[0, bytes.length - 1]], packets);
      const evidence = attach ? copiedPictureEvidence(admitted, PIECE) : null;
      const parts = await Array.fromAsync(streamOf(admitted));
      admitted.release();
      return { parts, evidence };
    };
    const plain = await written(false), proved = await written(true);
    assert.ok(proved.parts.every(part => part.length <= 65536), "a part longer than 64 KiB");
    assert.deepEqual(Buffer.concat(proved.parts), Buffer.concat(plain.parts));
    assert.equal(holds(proved.evidence, [{ bytes }]), true);
  });

test("an input of two copied pictures asks for the records of both", async () => {
  const packets = upTo(3).map(at => ({ pts: at * 0.04, duration: 0.04, keyframe: true, ranges: [[at, at]] }));
  const copied = sourceKey => ({ sourceKey, fileIndex: 0, input: { ranges: [[0, 2]],
    tracks: [{ track: PICTURE_TRACK, mode: "copy", packets: asView(packets) }] } });
  let asked = null;
  await admitInput({ matroskaIdOf, sources: [copied("first"), copied("second")],
    reserve: bytes => { asked = bytes; return null; }, readRanges: async () => [] });
  assert.equal(asked, 2 * (3 + 3 * 17 + RANGE_COST));
});

test("a proof is taken where an earlier picture, not the last one, is shown past the next cut", async () => {
  const { copiedPictureEvidence } = await import("../../services/encode/copied-picture-evidence.js");
  // The first is shown until 2.1 s and the last until 1.34 s; both begin before the cut at 2 s.
  const admitted = await admittedCopy(Buffer.from("abc"), [[0, 2]], [{ pts: 1.2, duration: 0.9, keyframe: true, ranges: [[0, 0]] },
    { pts: 1.3, duration: 0.04, keyframe: false, ranges: [[1, 1]] }]);
  assert.notEqual(copiedPictureEvidence(admitted, PIECE), null);
});

test("the records of an input with sound are of its pictures, on the clock the input is written on", async () => {
  const { copiedPictureEvidence } = await import("../../services/encode/copied-picture-evidence.js");
  const admitted = await admitInput({ matroskaIdOf, sources: [{ sourceKey: "source", fileIndex: 0, input: { ranges: [[0, 3]], tracks: [
    { track: PICTURE_TRACK, mode: "copy", packets: asView([{ pts: 0.96, duration: 0.04, keyframe: true, ranges: [[0, 0]] },
      { pts: 1.04, duration: 0.04, keyframe: false, ranges: [[1, 1]] }]) },
    { track: OPUS_TRACK, mode: "copy", packets: asView([{ pts: 0.98, duration: 0.02, keyframe: true, ranges: [[2, 2]] },
      { pts: 1, duration: 0.02, keyframe: true, ranges: [[3, 3]] }]) }] } }], reserve: uncountedReserve,
  readRanges: async () => [Buffer.from("abcd")] });
  const evidence = copiedPictureEvidence(admitted, PIECE);
  // No options: the input's own origin, 0.96 s, is the zero of its clock.
  await Array.fromAsync(admitted.stream());
  assert.equal(evidence.whole, true);
  assert.deepEqual([evidence.at(0).stamp, evidence.at(1).stamp], [0, 80_000]);
  assert.equal(holds(evidence, [{ bytes: Buffer.from("a") }, { bytes: Buffer.from("b") }]), true);
});

/** `count` pictures of 128 bytes each, admitted. */
function manySmallPackets() {
  const count = 8192, length = 128;
  const packets = upTo(count).map(at => ({ pts: at * 0.04, duration: 0.04, keyframe: true, ranges: [[at * length, (at + 1) * length - 1]] }));
  return admittedOver(Buffer.alloc(count * length, 7), { sourceKey: "source", fileIndex: 0, input: {
    ranges: [[0, count * length - 1]], tracks: [{ track: PICTURE_TRACK, packets: asView(packets) }] } });
}

for (const [what, admit] of [
  ["many small packets", manySmallPackets],
  ["one PCM packet converted in many parts", () => admittedOver(Buffer.alloc(2 ** 20, 3), pcmSource("pcm_f32be", 32, [[0, 2 ** 20 - 1]]))],
  ["copied pictures with their evidence", async () => {
    const { copiedPictureEvidence } = await import("../../services/encode/copied-picture-evidence.js");
    const length = 65_536;
    const admitted = await admittedCopy(Buffer.alloc(length, 5), [[0, length - 1]], upTo(32).map(at => ({ pts: 0.96 + at * 0.04,
      duration: 0.04, keyframe: at === 0, ranges: [[0, length - 1]] })));
    copiedPictureEvidence(admitted, PIECE);
    return admitted;
  }]
]) for (const [answer, answered] of [["a synchronous callback", done => done()], ["process.nextTick", done => process.nextTick(done)]]) {
  test(`other work runs between any two writes to a stdin that answers by ${answer}: ${what}`,
    { timeout: 60_000 }, async t => {
      const admitted = await admit();
      countedClock(t);
      let turns = 0, running = true;
      const tick = () => { turns++; if (running) setImmediate(tick); };
      const turnsAtWrite = [];
      setImmediate(tick);
      try {
        await writeAdmittedInput(admitted, new Writable({ write(_chunk, _encoding, done) {
          turnsAtWrite.push(turns);
          answered(done);
        } }));
      } finally { running = false; }
      // Each input is 1 MiB or more, and a write holds at most 64 KiB.
      assert.ok(turnsAtWrite.length >= 16, `${turnsAtWrite.length} writes`);
      const without = turnsAtWrite.slice(1).filter((at, before) => at === turnsAtWrite[before]).length;
      assert.equal(without, 0, `${without} of ${turnsAtWrite.length - 1} writes followed the one before with no turn of other work`);
    });
}

test("other work runs between the last write of an input and the end of the encoder's input", async t => {
  const admitted = await manySmallPackets();
  countedClock(t);
  let turns = 0, running = true, atLastWrite, atEnd;
  const tick = () => { turns++; if (running) setImmediate(tick); };
  setImmediate(tick);
  try {
    await writeAdmittedInput(admitted, new Writable({
      write(_chunk, _encoding, done) { atLastWrite = turns; done(); },
      final(done) { atEnd = turns; done(); }
    }));
  } finally { running = false; }
  assert.ok(atEnd > atLastWrite, `${atLastWrite} turns at the last write, ${atEnd} at the end`);
});

test("a write is followed by no turn while the writing has run shorter than the other work took", async t => {
  const admitted = await manySmallPackets();
  // The clock moves by one at each reading and by four in each turn of the other work.
  let clock = 0, turns = 0, running = true;
  t.mock.method(performance, "now", () => ++clock);
  const tick = () => { turns++; clock += 4; if (running) setImmediate(tick); };
  const turnsAtWrite = [];
  setImmediate(tick);
  try {
    await writeAdmittedInput(admitted, new Writable({ write(_chunk, _encoding, done) { turnsAtWrite.push(turns); done(); } }));
  } finally { running = false; }
  const without = turnsAtWrite.slice(1).filter((at, before) => at === turnsAtWrite[before]).length;
  assert.ok(without > 0, "every write was followed by a turn");
  assert.ok(turnsAtWrite.at(-1) - turnsAtWrite[0] >= 2, "the thread was not offered back again");
});

// torrent-tv/meta#588, OpenSpec change `joined-input-ranges`: each range of an input is reserved as what it costs on top of
// its bytes, and a gap is read only where it is no longer than that.

/** An AC-3 soundtrack alone, `count` packets of `size` bytes with `gap` bytes of another track between each two. */
function soundAmong(count, size, gap) {
  const index = new PacketIndex();
  index.declareTrack(SOUND_TRACK.trackNumber, { type: "audio", codecId: SOUND_TRACK.codecId });
  for (let number = 0; number < count; number++) {
    const start = 100 + number * (size + gap);
    index.append(SOUND_TRACK.trackNumber, { pts: number, duration: 1, keyframe: true, ranges: [[start, start + size - 1]] });
  }
  index.complete(SOUND_TRACK.trackNumber);
  return new SegmentInputs({ index, tracks: [SOUND_TRACK] }).forInterval({ from: 0, to: count });
}

/** What admitting an input of one source asks of memory and of the file, and what the encoder is given. */
async function admissionOf(file, input) {
  const asked = { reserved: [], read: [] };
  const admitted = await admitInput({ matroskaIdOf, sources: [{ sourceKey: "film", fileIndex: 0, input }],
    reserve: bytes => { asked.reserved.push(bytes); return uncountedReserve(); },
    readRanges: async (_source, ranges) => { asked.read.push(ranges); return ranges.map(([start, end]) => file.subarray(start, end + 1)); } });
  assert.equal(admitted.kind, "result");
  const written = [];
  await writeAdmittedInput(admitted, new Writable({ write(chunk, _encoding, done) { written.push(Buffer.from(chunk)); done(); } }));
  return { ...asked, written: Buffer.concat(written) };
}

test("a soundtrack alone in a film of 80 Mbit/s is not read with the picture, and each of its ranges is reserved",
  async () => {
    // AC-3 at 640 kbit/s: 2560 bytes each 32 ms, and 320 000 bytes of picture between two such packets. 4 s are 125.
    const count = 125, size = 2_560, input = soundAmong(count, size, 320_000);
    const file = Buffer.alloc(100 + count * (size + 320_000));
    const { reserved, read } = await admissionOf(file, input);
    assert.deepEqual(read, [input.tracks[0].packetRanges]);
    assert.equal(read[0].length, count);
    assert.equal(lengthOf(read[0]), count * size);
    assert.deepEqual(reserved, [count * (size + RANGE_COST)]);
  });

test("a soundtrack between short pictures is reserved and read as one stretch, and the encoder is given its packets alone",
  async () => {
    // Twenty packets of 10 bytes, 90 bytes of another track between each two.
    const file = Buffer.from(upTo(2_010).map(byte => byte % 251));
    const input = soundAmong(20, 10, 90);
    const joined = await admissionOf(file, input);
    assert.deepEqual(joined.read, [[[100, 2_009]]], "bytes 100 to 2009 are one stretch of 1910 bytes");
    assert.deepEqual(joined.reserved, [1_910 + RANGE_COST]);
    // The same packets with a range for each, as the file states them.
    const apart = await admissionOf(file, { ...input, ranges: upTo(20).map(number => [100 + number * 100, 109 + number * 100]) });
    assert.deepEqual(apart.reserved, [200 + 20 * RANGE_COST]);
    assert.ok(joined.written.equals(apart.written), "the encoder is given other bytes");
  });

test("the ranges of every source of an input are reserved", async () => {
  const sourceOf = (sourceKey, track) => ({ sourceKey, fileIndex: 0, input: { ranges: [[0, 9], [1_000, 1_009], [2_000, 2_009]],
    tracks: [{ track, packets: recordedPictures(3, place => [place * 1_000, place * 1_000 + 9]) }] } });
  let asked = null;
  await admitInput({ matroskaIdOf, sources: [sourceOf("picture", PICTURE_TRACK), sourceOf("sound", OPUS_TRACK)],
    reserve: bytes => { asked = bytes; return null; }, readRanges: async () => [] });
  assert.equal(asked, 60 + 6 * RANGE_COST);
});
