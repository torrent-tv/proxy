import test from "node:test";
import assert from "node:assert/strict";
import { PacketIndex } from "../../services/media/container/PacketIndex.js";
import { MatroskaContainer } from "../../services/media/container/MatroskaContainer.js";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { logger } from "../../utils/logger.js";
import { assertGrowsInProportion } from "./helpers/delivery-growth.js";
import { cueReaders, walkOver } from "./support/cue-readers.js";
import { filmWithSubtitles } from "./support/subtitle-prerequisite.js";

test("subtitle indexing shares the source's serialized packet reader and states only its cue outcome (AC 4.1)", async () => {
  const track = { type: "subtitle", trackNumber: 3, declaredIndex: 0, codecId: "S_TEXT/UTF8", isTextBased: () => true };
  const index = new PacketIndex();
  index.declareTrack(3, { type: "subtitle" });
  index.append(3, { pts: 1, duration: 1, ranges: [[10, 12]] });
  index.complete(3);
  let release, entered, calls = 0, outcomes = 0;
  const blocked = new Promise(resolve => { release = resolve; });
  const entering = new Promise(resolve => { entered = resolve; });
  const containers = new ContainerOrchestrator();
  containers.cache.set("source:0", { readTracks: async () => [track], cueTextOf: MatroskaContainer.cueTextOf,
    readPacketIndex: async () => {
      if (++calls === 1) { entered(); await blocked; }
      return index;
    } });
  const params = { sourceKey: "source", fileIndex: 0, subtitleTrackIndex: 0, fileSize: 30,
    packetInterval: { from: 0, to: 2, trackIds: [3] }, readRange: async () => Buffer.from("One") };
  const original = containers.inspect(params, "packets");
  await entering;
  const { subtitles } = walkOver(containers);
  const cues = subtitles.inspectPackets({ ...params, onReadResult: (statement, result) => {
    assert.equal(statement, "subtitle-cues");
    assert.equal(result.kind, "result");
    outcomes++;
  } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  release();
  await original;
  assert.equal((await cues).kind, "result");
  assert.equal(calls, 2);
  assert.equal(outcomes, 1);
});

const SUBRIP = { type: "subtitle", trackNumber: 3, declaredIndex: 0, codecId: "S_TEXT/UTF8", isTextBased: () => true };

/** A film of these packets, each `[pts, duration, first, last]`, with its readers and what they handed on. */
async function filmOf(...packets) {
  const index = new PacketIndex();
  index.declareTrack(3, { type: "subtitle" });
  for (const [pts, duration, first, last] of packets) index.append(3, { pts, duration, ranges: [[first, last]] });
  index.complete(3);
  const scene = await cueReaders({ forget() {}, containerFor: async () => ({ readTracks: async () => [SUBRIP], readPacketIndex: async () => index,
    cueTextOf: MatroskaContainer.cueTextOf }) });
  return { ...scene, read: (from, to, over) => scene.subtitles.inspectPackets({ sourceKey: "source", fileIndex: 0, subtitleTrackIndex: 0, fileSize: 30,
    packetInterval: { from, to, trackIds: [3] }, readRange: async () => Buffer.from("One"), ...over }) };
}

test("a later subtitle interval gives an earlier open-ended line its end under the same number (AC 4.1)", async () => {
  const { handed, read } = await filmOf([1, 0, 10, 12], [3, 1, 20, 22]);
  const readRange = async (from) => Buffer.from(from === 10 ? "One" : "Two");
  await read(0, 2, { readRange });
  await read(2, 4, { readRange });
  assert.equal(handed.length, 2);
  assert.deepEqual(handed[1].lines, [[1, 1, 3, "One"], [2, 3, 4, "Two"]]);
  assert.deepEqual(handed.map(({ from }) => from), ["packets", "packets"]);
});

for (const isBack of [false, true]) {
  test(`forgetting a source during packet reading${isBack ? ", and adding it again," : ""} leaves none of its lines (AC 4.1)`, async () => {
    const { handed, read, forget, trackCues } = await filmOf([1, 1, 10, 12]);
    const result = await read(0, 2, { readRange: async () => {
      forget("source");
      if (isBack) trackCues.readingOf("source");
      return Buffer.from("One");
    } });
    assert.equal(result.reason, "request-obsolete");
    assert.deepEqual(handed, []);
    assert.equal((await read(0, 2)).kind, "result");
    assert.deepEqual(handed.map(({ lines }) => lines), [[[1, 1, 2, "One"]]], "the next read begins anew");
  });
}

test("a source forgotten while a read opens its file has none of that read's lines handed on (AC 4.1)", async (t) => {
  const { handed, lines, read, forget, subtitles } = await filmOf([1, 1, 10, 12]);
  const open = subtitles.containers.containerFor;
  t.mock.method(subtitles.containers, "containerFor").mock.mockImplementationOnce(async (params) => {
    forget("source");
    return open(params);
  });
  await read(0, 2);
  assert.deepEqual(handed, []);
  assert.equal(lines.filter((line) => line.endsWith("reason=source-forgotten")).length, 1);
});

test("after a source was forgotten while the tracks of its file were read, the next read begins anew (AC 4.1)", async (t) => {
  const { handed, read, forget } = await filmOf([1, 1, 10, 12]);
  // Asked of the track when the tracks have been read and before the packets are.
  t.mock.method(SUBRIP, "isTextBased", () => true).mock.mockImplementationOnce(() => {
    forget("source");
    return true;
  });
  await read(0, 2);
  assert.equal((await read(0, 2)).kind, "result");
  assert.deepEqual(handed.map((one) => one.lines), [[[1, 1, 2, "One"]]]);
});

test("subtitle packet reading declares missing payload and hands on complete text only, once (AC 4.1)", async () => {
  const { handed, read } = await filmOf([1, 1, 10, 12], [2, 1, 20, 22]);
  let available = false;
  const readRange = async (from, to) => {
    assert.ok((from === 10 || from === 20) && to === from + 2);
    return from === 10 || available ? Buffer.from(from === 10 ? "One" : "Two") : null;
  };
  const missing = await read(0, 4, { readRange });
  assert.equal(missing.kind, "needs-ranges");
  assert.deepEqual(missing.ranges, [[20, 22]]);
  assert.deepEqual(handed, []);
  available = true;
  assert.equal((await read(0, 4, { readRange })).kind, "result");
  assert.deepEqual(handed.map(({ lines }) => lines), [[[1, 1, 2, "One"], [2, 2, 3, "Two"]]]);
  assert.equal((await read(0, 4, { readRange })).kind, "result");
  assert.equal(handed.length, 1);
});

test("cues read while the viewer's position moved on are kept and handed on (AC 4.1)", async () => {
  const { handed, read } = await filmOf([1, 1, 10, 12]);
  let current = true;
  const result = await read(0, 4, { isCurrent: () => current, readRange: async () => { current = false; return Buffer.from("One"); } });
  assert.equal(result.reason, "request-obsolete");
  assert.deepEqual(handed.map(({ lines }) => lines), [[[1, 1, 2, "One"]]]);
});

test("a completed cue read that read a packet says its packets, bytes and milliseconds, one line per read", async t => {
  let now = 1_000;
  const lines = [];
  t.mock.method(performance, "now", () => now);
  t.mock.method(logger, "info", message => { lines.push(String(message)); });
  const film = filmWithSubtitles({ tracks: { 1: [[1, 0, 9], [3, 10, 29], [101, 40, 49]] }, advance: ms => { now += ms; } });
  const read = () => lines.filter(line => line.startsWith("subtitle cues read "));
  await film.readCues(1, { from: 0, to: 8, msPerPacket: 250 });
  assert.deepEqual(read(), ["subtitle cues read 0:1: packets=2 bytes=30 in 500ms"]);
  await film.readCues(1, { from: 0, to: 8, msPerPacket: 250 });
  await film.readCues(1, { from: 100, to: 108, msPerPacket: 250, missingFrom: 40 });
  assert.equal(read().length, 1, "a read whose packets were decoded, and one stopped by missing bytes, say nothing");
  await film.readCues(1, { from: 2, to: 108, msPerPacket: 0 });
  assert.deepEqual(read().slice(1), ["subtitle cues read 0:1: packets=1 bytes=10 in 0ms"],
    "only the packet that was not decoded is counted, and a read the clock did not see is said too");
});

/** A track whose packet read answers with `state.packets`; a packet's text stands at the address of its bytes. */
async function packetFilm() {
  const state = { packets: [], texts: new Map() };
  const { subtitles, handed } = await cueReaders({ containerFor: async () => ({ readTracks: async () => [SUBRIP], cueTextOf: MatroskaContainer.cueTextOf,
    readPacketIndex: async () => ({ inputFor: () => ({ kind: "result", packets: state.packets,
      eachPacket: () => state.packets[Symbol.iterator]() }) }) }) });
  const params = { sourceKey: "source", fileIndex: 0, subtitleTrackIndex: 0, fileSize: 1e9,
    packetInterval: { from: 0, to: 1, trackIds: [3] },
    readRange: async from => Buffer.from(state.texts.get(from) ?? `text ${from}`) };
  return { state, handed, read: () => subtitles.inspectPackets(params) };
}

test("a cue read asks for its packets one at a time, up to the first whose bytes are not held", async t => {
  t.mock.method(logger, "info", () => {});
  const packet = at => ({ pts: at, duration: 1, ranges: [[at * 10, at * 10]] });
  let given = 0, listed = 0;
  const input = { kind: "result", get packets() { listed++; return Array.from({ length: 1000 }, (_, at) => packet(at)); },
    *eachPacket() { for (let at = 0; at < 1000; at++) { given++; yield packet(at); } } };
  const { subtitles } = await cueReaders({ containerFor: async () => ({ readTracks: async () => [SUBRIP],
    cueTextOf: MatroskaContainer.cueTextOf, readPacketIndex: async () => ({ inputFor: () => input }) }) });
  const { kind, ranges } = await subtitles.inspectPackets({ sourceKey: "source", fileIndex: 0, subtitleTrackIndex: 0, fileSize: 1e9,
    packetInterval: { from: 0, to: 1000, trackIds: [3] }, readRange: async from => from < 30 ? Buffer.from("a") : null });
  assert.deepEqual([kind, ranges], ["needs-ranges", [[30, 30]]]);
  assert.deepEqual([given, listed], [4, 0]);
});

test("a read that gives an end to every held cue takes time in proportion to the cues (AC 4.1)", async t => {
  t.mock.method(logger, "info", () => {});
  await assertGrowsInProportion(1000, async size => {
    const cueAt = seconds => ({ ranges: [[seconds * 10, seconds * 10]], pts: seconds, duration: 0 });
    const held = Array.from({ length: size }, (_, index) => cueAt(index * 2));
    const between = Array.from({ length: size }, (_, index) => cueAt(index * 2 + 1));
    return async () => {
      const { state, handed, read } = await packetFilm();
      state.packets = held;
      await read();
      state.packets = between;
      return async () => {
        await read();
        const { lines } = handed.at(-1);
        assert.equal(lines.length, 2 * size);
        assert.ok(lines.slice(0, size).every(([, start, end]) => end === start + 1));
      };
    };
  });
});
