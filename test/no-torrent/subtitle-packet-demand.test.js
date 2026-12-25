import test from "node:test";
import assert from "node:assert/strict";
import { SubtitleOrchestrator } from "../../services/media/SubtitleOrchestrator.js";
import { PacketIndex } from "../../services/media/container/PacketIndex.js";
import { MatroskaContainer } from "../../services/media/container/MatroskaContainer.js";
import { BytesUnavailable } from "../../services/media/container/unavailable.js";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { logger } from "../../utils/logger.js";
import { TextSubtitleTrack } from "../../services/media/tracks/TextSubtitleTrack.js";
import { assertGrowsInProportion } from "./helpers/delivery-growth.js";
import { filmWithSubtitles } from "./support/subtitle-prerequisite.js";

test("subtitle indexing shares the source's serialized packet reader and publishes only its cue outcome", async () => {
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
  const subtitles = new SubtitleOrchestrator(containers);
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

test("missing subtitle seed bytes are retried without retaining the failed initialization", async () => {
  const track = { type: "subtitle", trackNumber: 3, declaredIndex: 0, codecId: "S_TEXT/UTF8", isTextBased: () => true };
  const index = new PacketIndex();
  index.declareTrack(3, { type: "subtitle" });
  index.append(3, { pts: 1, duration: 1, ranges: [[10, 12]] });
  index.complete(3);
  let attempts = 0;
  const published = [];
  const subtitles = new SubtitleOrchestrator({ containerFor: async () => ({
    readTracks: async () => [track], readPacketIndex: async () => index, cueTextOf: MatroskaContainer.cueTextOf
  }) }, { held: async () => {
    if (++attempts === 1) throw new BytesUnavailable(20, 22, 0);
    return { cues: [{ seq: 10 }] };
  }, publish: entry => published.push(entry) });
  const params = { sourceKey: "source", fileIndex: 0, subtitleTrackIndex: 0, fileSize: 30,
    packetInterval: { from: 0, to: 2, trackIds: [3] }, readRange: async () => Buffer.from("One") };
  assert.equal((await subtitles.inspectPackets(params)).kind, "needs-ranges");
  assert.equal(subtitles.hasPacketCues("source", 0, 0), false);
  assert.equal((await subtitles.inspectPackets(params)).kind, "result");
  assert.equal(attempts, 2);
  assert.equal(published[0].cues[0].seq, 11);
});

test("a later subtitle interval corrects an earlier open-ended cue and advances delivery", async () => {
  const track = { type: "subtitle", trackNumber: 3, declaredIndex: 0, codecId: "S_TEXT/UTF8", isTextBased: () => true };
  const index = new PacketIndex();
  index.declareTrack(3, { type: "subtitle" });
  index.append(3, { pts: 1, duration: 0, ranges: [[10, 12]] });
  index.append(3, { pts: 3, duration: 1, ranges: [[20, 22]] });
  index.complete(3);
  const pushed = [];
  const container = { readTracks: async () => [track], readPacketIndex: async () => index,
    cueTextOf: MatroskaContainer.cueTextOf };
  const subtitles = new SubtitleOrchestrator({ containerFor: async () => container }, { publish: event => pushed.push(event) });
  const params = { sourceKey: "source", fileIndex: 0, subtitleTrackIndex: 0, fileSize: 30,
    readRange: async from => Buffer.from(from === 10 ? "One" : "Two") };
  await subtitles.inspectPackets({ ...params, packetInterval: { from: 0, to: 2, trackIds: [3] } });
  const old = pushed[0].cues[0];
  await subtitles.inspectPackets({ ...params, packetInterval: { from: 2, to: 4, trackIds: [3] } });
  assert.deepEqual(pushed[1].withdrawn, [old.seq]);
  const correction = pushed[1].cues.find(cue => cue.text === "One");
  assert.equal(correction.endSeconds, 3);
  assert.ok(correction.seq > old.seq);
  const held = await subtitles.getCues({}, 0, "source", 3);
  assert.deepEqual(held.cues.map(cue => cue.startSeconds), [1, 3]);
});

test("forgetting a source during packet reading cannot restore its subtitle state", async () => {
  const track = { type: "subtitle", trackNumber: 3, declaredIndex: 0, codecId: "S_TEXT/UTF8", isTextBased: () => true };
  const index = new PacketIndex();
  index.declareTrack(3, { type: "subtitle" });
  index.append(3, { pts: 1, duration: 1, ranges: [[10, 12]] });
  index.complete(3);
  const container = { readTracks: async () => [track], readPacketIndex: async () => index,
    cueTextOf: MatroskaContainer.cueTextOf };
  const subtitles = new SubtitleOrchestrator({ containerFor: async () => container, forget() {} });
  const result = await subtitles.inspectPackets({ sourceKey: "source", fileIndex: 0,
    subtitleTrackIndex: 0, fileSize: 30, packetInterval: { from: 0, to: 2, trackIds: [3] },
    readRange: async () => { subtitles.forget("source", 0); return Buffer.from("One"); } });
  assert.equal(result.reason, "request-obsolete");
  assert.equal(subtitles.hasPacketCues("source", 0, 0), false);
});

test("subtitle packet reading declares missing payload and publishes complete text only once", async () => {
  const track = { type: "subtitle", trackNumber: 3, declaredIndex: 0, codecId: "S_TEXT/UTF8", isTextBased: () => true };
  const index = new PacketIndex();
  index.declareTrack(3, { type: "subtitle" });
  index.append(3, { pts: 1, duration: 1, ranges: [[10, 12]] });
  index.append(3, { pts: 2, duration: 1, ranges: [[20, 22]] });
  index.complete(3);
  const container = { readTracks: async () => [track], readPacketIndex: async () => index,
    cueTextOf: MatroskaContainer.cueTextOf };
  const pushed = [];
  const subtitles = new SubtitleOrchestrator({ containerFor: async () => container }, { publish: entry => pushed.push(entry) });
  let available = false;
  const params = { sourceKey: "source", fileIndex: 0, subtitleTrackIndex: 0, fileSize: 30,
    packetInterval: { from: 0, to: 4, trackIds: [3] }, readRange: async (from, to) => {
      assert.ok((from === 10 || from === 20) && to === from + 2);
      return from === 10 || available ? Buffer.from(from === 10 ? "One" : "Two") : null;
    } };
  const missing = await subtitles.inspectPackets(params);
  assert.equal(missing.kind, "needs-ranges");
  assert.deepEqual(missing.ranges, [[20, 22]]);
  assert.equal(pushed.length, 0);
  assert.equal(await subtitles.getCues({}, 0, "source", 3), null);
  available = true;
  assert.equal((await subtitles.inspectPackets(params)).kind, "result");
  assert.equal(pushed.length, 1);
  assert.deepEqual(pushed[0].cues.map(cue => [cue.seq, cue.text]), [[1, "One"], [2, "Two"]]);
  assert.equal((await subtitles.inspectPackets(params)).kind, "result");
  assert.equal(pushed.length, 1);
  assert.equal((await subtitles.getCues({}, 0, "source", 3)).cues.length, 2);
});

test("cues read while the viewer's position moved on are kept and published", async () => {
  const track = { type: "subtitle", trackNumber: 3, declaredIndex: 0, codecId: "S_TEXT/UTF8", isTextBased: () => true };
  const index = new PacketIndex();
  index.declareTrack(3, { type: "subtitle" });
  index.append(3, { pts: 1, duration: 1, ranges: [[10, 12]] });
  index.complete(3);
  const pushed = [];
  const subtitles = new SubtitleOrchestrator({ containerFor: async () => ({ readTracks: async () => [track],
    readPacketIndex: async () => index, cueTextOf: MatroskaContainer.cueTextOf }) }, { publish: entry => pushed.push(entry) });
  let current = true;
  const result = await subtitles.inspectPackets({ sourceKey: "source", fileIndex: 0, subtitleTrackIndex: 0, fileSize: 30,
    packetInterval: { from: 0, to: 4, trackIds: [3] }, isCurrent: () => current,
    readRange: async () => { current = false; return Buffer.from("One"); } });
  assert.equal(result.reason, "request-obsolete");
  assert.deepEqual(pushed.map(entry => entry.cues.map(cue => cue.text)), [["One"]]);
  assert.deepEqual((await subtitles.getCues({}, 0, "source", 3)).cues.map(cue => cue.text), ["One"]);
});

test("the time of a cue read is that of its packets, without the look-up of the cues held before it", async t => {
  let now = 1_000;
  const lines = [];
  t.mock.method(performance, "now", () => now);
  t.mock.method(logger, "info", message => { lines.push(String(message)); });
  const film = filmWithSubtitles({ tracks: { 1: [[1, 0, 9]] }, advance: ms => { now += ms; } });
  film.subtitles.cues = { held: async () => { now += 4_000; return null; } };
  await film.readCues(1, { from: 0, to: 8, msPerPacket: 250 });
  assert.deepEqual(lines.filter(line => line.startsWith("subtitle cues read ")), ["subtitle cues read 0:1: packets=1 bytes=10 in 250ms"]);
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

const SUBRIP = { type: "subtitle", trackNumber: 3, declaredIndex: 0, codecId: "S_TEXT/UTF8", isTextBased: () => true };

/** A track whose packet read answers with `state.packets`; a packet's text stands at the address of its bytes. */
function packetFilm() {
  const state = { packets: [], texts: new Map(), published: [] };
  const container = { readTracks: async () => [SUBRIP], cueTextOf: MatroskaContainer.cueTextOf,
    readPacketIndex: async () => ({ inputFor: () => ({ kind: "result", packets: state.packets }) }) };
  const subtitles = new SubtitleOrchestrator({ containerFor: async () => container },
    { publish: entry => state.published.push(entry) });
  const params = { sourceKey: "source", fileIndex: 0, subtitleTrackIndex: 0, fileSize: 1e9,
    packetInterval: { from: 0, to: 1, trackIds: [3] },
    readRange: async from => Buffer.from(state.texts.get(from) ?? "a") };
  return { state, subtitles, read: () => subtitles.inspectPackets(params) };
}

/**
 * The cues each read publishes and holds, by the rule of `2a9c2e02`: a held packet is found for every withdrawn cue by a
 * scan of all the held ones.
 */
function scanningReads(reads, textOf) {
  const held = new Map();
  let cursor = 0;
  const published = [];
  for (const packets of reads) {
    const pending = packets.map(packet => ({ packet, identity: JSON.stringify([packet.ranges, packet.pts, packet.duration]) }))
      .filter(({ identity }) => !held.has(identity));
    const ordered = () => [...held.values()].sort((first, second) => first.startSeconds - second.startSeconds);
    const previous = new Map(TextSubtitleTrack.finalizeCues(ordered(), SUBRIP.codecId).map(cue => [cue.seq, cue]));
    for (const { packet, identity } of pending) {
      held.set(identity, { startSeconds: packet.pts, endSeconds: packet.duration > 0 ? packet.pts + packet.duration : null,
        text: textOf(packet), seq: ++cursor });
    }
    const withdrawn = [];
    for (const cue of TextSubtitleTrack.finalizeCues(ordered(), SUBRIP.codecId)) {
      const old = previous.get(cue.seq);
      if (old && old.endSeconds !== cue.endSeconds) {
        withdrawn.push(cue.seq);
        const raw = [...held.values()].find(packet => packet.seq === cue.seq);
        raw.seq = ++cursor;
      }
    }
    const cues = TextSubtitleTrack.finalizeCues(ordered(), SUBRIP.codecId).filter(cue => !previous.has(cue.seq));
    if (cues.length) published.push({ withdrawn, cues, cursor });
  }
  return { published, held: [...held.values()].sort((first, second) => first.startSeconds - second.startSeconds) };
}

/** Whole numbers below a limit, the same sequence in every run. */
function numbers() {
  let value = 1;
  return limit => {
    value = (value * 48271) % 2147483647;
    return value % limit;
  };
}

test("generated reads withdraw and renumber the same cues as a scan of the held packets does", async t => {
  t.mock.method(logger, "info", () => {});
  let withdrawnInAll = 0;
  const below = numbers();
  for (let run = 0; run < 200; run++) {
    const { state, subtitles, read } = packetFilm();
    // Few distinct times, so that cues share a start; some have no stated length, some no text.
    const film = Array.from({ length: 1 + below(30) }, (_, index) => {
      const text = below(8) === 0 ? "  " : `line ${index}`;
      state.texts.set(index * 100, text);
      return { ranges: [[index * 100, index * 100 + text.length - 1]], pts: below(20),
        duration: below(3) === 0 ? 1 + below(4) : 0 };
    });
    const reads = Array.from({ length: 1 + below(5) }, () => film.filter(() => below(3) === 0));
    for (const packets of reads) {
      state.packets = packets;
      assert.equal((await read()).kind, "result");
    }
    const expected = scanningReads(reads, packet => state.texts.get(packet.ranges[0][0]));
    assert.deepEqual(state.published.map(({ withdrawn, cues, cursor }) => ({ withdrawn, cues, cursor })), expected.published,
      `run ${run}`);
    assert.deepEqual((await subtitles.getCues({}, 0, "source", 3)).cues, expected.held, `run ${run}: held`);
    withdrawnInAll += expected.published.reduce((sum, entry) => sum + entry.withdrawn.length, 0);
  }
  assert.ok(withdrawnInAll > 200, `the generated reads withdraw cues: ${withdrawnInAll}`);
});

test("a read that gives an end to every held cue takes time in proportion to the cues", async t => {
  t.mock.method(logger, "info", () => {});
  await assertGrowsInProportion(1000, async size => {
    const cueAt = seconds => ({ ranges: [[seconds * 10, seconds * 10]], pts: seconds, duration: 0 });
    const held = Array.from({ length: size }, (_, index) => cueAt(index * 2));
    const between = Array.from({ length: size }, (_, index) => cueAt(index * 2 + 1));
    return async () => {
      const { state, read } = packetFilm();
      state.packets = held;
      await read();
      state.packets = between;
      return async () => {
        await read();
        assert.equal(state.published.at(-1).withdrawn.length, size);
      };
    };
  });
});
