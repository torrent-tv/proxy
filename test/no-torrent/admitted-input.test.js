import test from "node:test";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { createHash } from "node:crypto";
import { admitInput, writeAdmittedInput } from "../../services/encode/AdmittedInput.js";
import { matroskaIdOf } from "./support/codec-lookup.js";

const packet = { pts: 2, dts: 1.9, duration: 0.1, keyframe: true, ranges: [[4, 5]] };
const source = { sourceKey: "source", fileIndex: 0, timeShiftSeconds: 1,
  input: { ranges: [[0, 1], [4, 5]], tracks: [{ track: { type: "video", trackNumber: 1, codecId: "vp8", width: 64, height: 64 }, packets: [packet] }] } };

test("admitted source ends use the same movie clock as admitted packets", async () => {
  const candidate = structuredClone(source);
  candidate.input.tracks[0].sourceEndSeconds = 2.1;
  const admitted = await admitInput({ matroskaIdOf, sources: [candidate], reserve: () => () => {},
    readRanges: async () => [Buffer.from("ab"), Buffer.from("cd")] });
  assert.equal(admitted.tracks[0].sourceEndSeconds, 1.1);
  assert.equal(admitted.tracks[0].packets[0].pts, 1);
  admitted.release();
});

test("appended final input declares its proven source end to the existing run", async () => {
  const final = structuredClone(source);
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
  const prepare = () => admitInput({ matroskaIdOf, sources: [structuredClone(source)], reserve: () => () => {},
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
  const input = await admitInput({ matroskaIdOf, sources: [structuredClone(source)], reserve: () => () => {},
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

test("PCM conversion reserves its owned bytes before reading and preserves the source", async () => {
  const original = Buffer.from([0x80, 0, 0x7f]);
  const candidate = { sourceKey: "source", fileIndex: 0, input: { ranges: [[0, 2]], tracks: [{
    track: { type: "audio", trackNumber: 1, codecId: "pcm_s8", samplingFrequency: 48000, channels: 1, bitDepth: 8 },
    packetBytes: 3, packets: [{ pts: 0, duration: 3 / 48000, keyframe: true, ranges: [[0, 2]] }]
  }] } };
  let reserved = 0, read = false, released = false;
  const admitted = await admitInput({ matroskaIdOf, sources: [candidate], reserve: bytes => {
    assert.equal(read, false);
    reserved = bytes;
    return () => { released = true; };
  }, readRanges: async () => { read = true; return [original]; } });
  assert.equal(reserved, 6);
  assert.equal(admitted.bytes, 6);
  const chunks = await Array.fromAsync(admitted.stream());
  assert.ok(chunks.some(chunk => chunk.equals(Buffer.from([0, 0x80, 0xff]))));
  assert.deepEqual(original, Buffer.from([0x80, 0, 0x7f]));
  admitted.release();
  assert.equal(released, true);
});

test("the packets of PCM are asked for once their ranges are held, and its memory before that", async () => {
  let built = 0, reserved = 0, available = null;
  const acquire = () => admitInput({ matroskaIdOf, reserve: bytes => { reserved = bytes; return () => {}; }, readRanges: async () => available,
    sources: [{ sourceKey: "source", fileIndex: 0, input: { ranges: [[0, 2]], tracks: [{
      track: { type: "audio", trackNumber: 1, codecId: "pcm_s8", samplingFrequency: 48000, channels: 1, bitDepth: 8 }, packetBytes: 3,
      get packets() { built++; return [{ pts: 0, duration: 3 / 48000, keyframe: true, ranges: [[0, 2]] }]; }
    }] } }] });
  assert.equal((await acquire()).kind, "needs-bytes");
  assert.deepEqual([reserved, built], [6, 0]);
  available = [Buffer.from([0x80, 0, 0x7f])];
  const admitted = await acquire();
  assert.equal(admitted.tracks[0].packets.length, 1);
  admitted.release();
});

test("packet addresses are checked against demuxed payload before encoder admission", async () => {
  const candidate = structuredClone(source);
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
  const same = await acquire(structuredClone(source));
  const differentTime = structuredClone(source);
  differentTime.input.tracks[0].packets[0].pts += 0.01;
  const timed = await acquire(differentTime);
  const differentConfiguration = structuredClone(source);
  differentConfiguration.input.tracks[0].track.width = 128;
  const configured = await acquire(differentConfiguration);
  assert.equal(first.fingerprint, same.fingerprint);
  assert.notEqual(first.fingerprint, timed.fingerprint);
  assert.notEqual(first.fingerprint, configured.fingerprint);
  for (const input of [first, same, timed, configured]) input.release();
});

test("different payload bit addresses cannot reuse the same admitted input identity", async () => {
  const candidate = structuredClone(source);
  const shifted = structuredClone(source);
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
  assert.deepEqual(order, [["reserve", 4], ["read"]]);
  assert.equal(input.tracks[0].packets[0].pts, 1);
  assert.ok(Math.abs(input.tracks[0].packets[0].dts - 0.9) < 1e-12);
  assert.equal(packet.pts, 2);
  assert.equal(input.readPacket(input.tracks[0], input.tracks[0].packets[0]).toString(), "cd");
  const chunks = [];
  for await (const chunk of input.stream()) chunks.push(chunk);
  assert.ok(Buffer.concat(chunks).includes(Buffer.from("cd")));
  input.release(); input.release();
  assert.deepEqual(order.at(-1), ["release"]);
  assert.equal(order.filter(item => item[0] === "release").length, 1);
  assert.throws(() => input.readPacket(input.tracks[0], input.tracks[0].packets[0]), /released/);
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
  const candidate = structuredClone(source);
  candidate.input.tracks[0].packets[0].ranges = [[0, 1], [4, 5]];
  const buffers = [Buffer.from("ab"), Buffer.from("cd")];
  const input = await admitInput({ matroskaIdOf, sources: [candidate], reserve: () => () => {}, readRanges: async () => buffers });
  const chunks = [];
  for await (const chunk of input.stream()) chunks.push(chunk);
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
      packets: Array.from({ length: packetCount }, (_, index) => ({ pts: index, duration: 1, keyframe: true,
        ranges: [[index * packetBytes, (index + 1) * packetBytes - 1]] })) }]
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
  const otherFile = structuredClone(source);
  otherFile.fileIndex = 1;
  const otherSource = structuredClone(source);
  otherSource.sourceKey = "another";
  const first = await acquire(source), filed = await acquire(otherFile), sourced = await acquire(otherSource);
  assert.notEqual(first.fingerprint, filed.fingerprint);
  assert.notEqual(first.fingerprint, sourced.fingerprint);
  for (const input of [first, filed, sourced]) input.release();
});

test("an admitted packets input names the hold of the reservation it was made under", async () => {
  const release = Object.assign(() => {}, { hold: "hold:3" });
  const admitted = await admitInput({ matroskaIdOf, sources: [structuredClone(source)], reserve: () => release,
    readRanges: async () => [Buffer.from("ab"), Buffer.from("cd")] });
  assert.equal(admitted.hold, "hold:3");
  admitted.release();
});
