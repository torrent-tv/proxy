/**
 * @file The source preparation's reads (torrent-tv/meta#280, design.md §6.5
 * A): the `inspect` port and the native map publication, with fake ports.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { PreparationReads } from "../../services/server/PreparationReads.js";
import { SubtitleOrchestrator } from "../../services/media/SubtitleOrchestrator.js";
import { PacketIndex } from "../../services/media/container/PacketIndex.js";
import { preparationInterval } from "../../services/viewer/SourcePreparation.js";

const viewer = (id, fileIndex, outputs = 0, position = 0) =>
  ({ id, source: { selectedFileIndex: fileIndex }, outputs: new Set(Array.from({ length: outputs }, (_, i) => i)), positionSeconds: () => position });

function setup({ params = {}, accepts = () => true, viewers = [], answers = {}, nativeZones = ["zone"],
  tracks = [{ type: "video", trackNumber: 1 }], intervalOf = null } = {}) {
  const calls = { params: null, maps: [], native: [], record: [], inspected: [], result: [], bytes: [], planned: 0, interval: [], nativeIn: [] };
  const preparation = {
    accepts: work => accepts(work),
    demandFor: () => ({ demand: "d" }),
    bytesChanged: (sourceKey, fileIndex) => calls.bytes.push([sourceKey, fileIndex]),
    result: (work, result) => calls.result.push(result),
    urgentReadyFor: () => true
  };
  const container = { readTracks: async () => tracks };
  const reads = new PreparationReads({
    paramsFor: async () => (params === null ? null : (calls.params = { label: "film.mkv", ...params })),
    containers: {
      inspect: async (given, statement) => {
        calls.inspected.push(statement);
        return answers[statement] ?? { kind: "result", value: statement === "media-info" ? { startTimeSeconds: 1, durationSeconds: 100 } : "answer" };
      },
      containerFor: async () => container
    },
    subtitles: { inspectFile: async () => ({ kind: "result", value: "file" }), inspectPackets: async () => ({ kind: "result", value: "cues" }) },
    fileLengthOf: () => 5000,
    viewersOf: () => viewers,
    segmentSeconds: 6,
    preparationInterval: intervalOf ?? ((role, from, seconds) => { calls.interval.push([role, from, seconds]); return { from, to: from + seconds }; }),
    segmentInputs: () => ({ forInterval: interval => ({ kind: "result", ranges: [[interval.from, interval.to]] }) }),
    nativeMaps: {
      packets: async input => { calls.nativeIn.push(["packets", input]); return nativeZones; },
      original: async input => { calls.nativeIn.push(["original", input]); return nativeZones; }
    },
    maps: { metadata: async entry => { calls.maps.push(entry); }, native: async entry => { calls.native.push(entry); } },
    record: (...args) => { calls.record.push(args); return true; },
    planEncodersSoon: () => { calls.planned += 1; }
  });
  return { calls, reads, preparation };
}

const work = (extra = {}) => ({ sourceKey: "src", fileIndex: 0, requestId: "req1", statement: "subtitle-file", role: "subtitle-file", selected: true, ...extra });

test("a work the source has no params for needs the source", async () => {
  const { reads, preparation } = setup({ params: null });
  assert.deepEqual(await reads.inspect(work(), preparation), { kind: "needs-source" });
});

test("a subtitle file is answered by the subtitles", async () => {
  const { reads, preparation } = setup();
  assert.deepEqual(await reads.inspect(work(), preparation), { kind: "result", value: "file" });
});

test("a read of a subtitle file is recorded, published under its statement, and plans the encoders", async () => {
  const { calls, reads, preparation } = setup();
  const one = work();
  await reads.inspect(one, preparation);
  const result = { kind: "result", value: "x" };
  await calls.params.onReadResult("subtitle-file", result, { storage: "s", memory: "m" });
  assert.deepEqual(calls.record, [[calls.params, "subtitle-file", result, "s", "m"]]);
  assert.deepEqual(calls.maps, [{ sourceKey: "src", fileIndex: 0, statement: "subtitle-file:req1", result,
    scope: "preparation", demand: "d" }]);
  assert.deepEqual(calls.result, [result]);
  assert.equal(calls.planned, 1);
});

test("the params say a work is current only while the preparation accepts it", async () => {
  let accepted = true;
  const { calls, reads, preparation } = setup({ accepts: () => accepted });
  await reads.inspect(work(), preparation);
  assert.equal(calls.params.isCurrent(), true);
  accepted = false;
  assert.equal(calls.params.isCurrent(), false);
  await calls.params.onReadResult("subtitle-file", { kind: "result", value: 1 }, {});
  assert.deepEqual([calls.record, calls.maps, calls.result], [[], [], []]);
});

test("a source-ranges result of a selected work states the input ranges and says the bytes changed", async () => {
  const { calls, reads, preparation } = setup({ answers: { "source-navigation": { kind: "result", value: false } } });
  const one = work({ statement: "packets", role: "source-first" });
  await reads.inspect(one, preparation);
  const result = { kind: "result", value: { ranges: [[0, 9]] } };
  await calls.params.onReadResult("source-ranges", result, {});
  assert.deepEqual(one.inputRanges, [[0, 9]]);
  assert.equal(calls.maps[0].statement, "packets:req1:input");
  assert.deepEqual(calls.maps[0].result, { kind: "needs-ranges", ranges: [[0, 9]], requestId: "packets:req1:input" });
  assert.deepEqual(calls.bytes, [["src", 0]]);
  assert.equal(calls.maps.at(-1).statement, "packets:req1");
});

test("a navigation that is not a result is the answer", async () => {
  const { calls, reads, preparation } = setup({ answers: { "source-navigation": { kind: "pending" } } });
  const answer = await reads.inspect(work({ statement: "packets", role: "source-first" }), preparation);
  assert.deepEqual(answer, { kind: "pending" });
  assert.deepEqual(calls.inspected, ["source-navigation"]);
});

test("a packet read asks the media info and sets the interval from the least advanced viewer", async () => {
  const viewers = [viewer("a", 0, 0, 30), viewer("b", 0, 0, 12), viewer("c", 1, 0, 1)];
  const { calls, reads, preparation } = setup({ viewers, answers: { "source-navigation": { kind: "result", value: false } } });
  const answer = await reads.inspect(work({ statement: "packets", role: "source-first" }), preparation);
  assert.deepEqual(answer, { kind: "result", value: "answer" });
  assert.deepEqual(calls.inspected, ["source-navigation", "media-info", "packets"]);
  assert.deepEqual(calls.interval, [["source-first", 13, 6]]);
});

test("a packet read made for one viewer sets the interval from that viewer's place", async () => {
  const viewers = [viewer("a", 0, 0, 30), viewer("b", 0, 0, 12)];
  const { calls, reads, preparation } = setup({ viewers, answers: { "source-navigation": { kind: "result", value: false } } });
  await reads.inspect(work({ statement: "packets", role: "source-first", ownerId: "a" }), preparation);
  assert.deepEqual(calls.interval, [["source-first", 31, 6]]);
});

test("a work with no native input publishes nothing", async () => {
  const { calls, reads, preparation } = setup();
  assert.equal(await reads.publishNative(work(), preparation), undefined);
  assert.deepEqual(calls.native, []);
});

test("an original container is converted for the viewers on this file that have no output yet", async () => {
  const { calls, reads, preparation } = setup({ viewers: [viewer("a", 0, 0), viewer("b", 0, 1), viewer("c", 1, 0)] });
  await reads.publishNative(work({ nativeInput: { container: { name: "c" }, durationSeconds: 100 } }), preparation);
  const [kind, input] = calls.nativeIn[0];
  assert.equal(kind, "original");
  assert.deepEqual(input.viewers.map(entry => entry.id), ["a"]);
  assert.equal(input.allowanceSeconds, 6);
  assert.equal(input.durationSeconds, 100);
  assert.equal(input.urgentReadyFor(null), true);
  assert.deepEqual(calls.native, [{ sourceKey: "src", fileIndex: 0, zones: ["zone"] }]);
});

test("an index input is converted by packets", async () => {
  const { calls, reads, preparation } = setup();
  await reads.publishNative(work({ nativeInput: { index: {}, tracks: [] } }), preparation);
  assert.equal(calls.nativeIn[0][0], "packets");
});

test("a work withdrawn while the zones were computed publishes nothing", async () => {
  let accepted = true;
  const { calls, reads, preparation } = setup({ accepts: () => accepted });
  const one = work({ nativeInput: { index: {}, tracks: [] } });
  const pending = reads.publishNative(one, preparation);
  accepted = false;
  await pending;
  assert.deepEqual(calls.native, []);
});

/** A packet read of the subtitle a viewer at 0 s chose, answered with `index`: the stretch read is 1 to 7 s on the file's clock. */
async function subtitlePacketRead(index, accepts) {
  const { calls, reads, preparation } = setup({ accepts, viewers: [viewer("a", 0)], intervalOf: preparationInterval,
    tracks: [{ type: "subtitle", trackNumber: 5, declaredIndex: 2, isTextBased: () => true }] });
  // Two segments of 3 s from 0 s, on the viewer's clock.
  const one = work({ statement: "packets", role: "subtitle-embedded", selected: undefined, ownerId: "a", ownerFileIndex: 0, trackIndex: 2,
    window: preparationInterval("subtitle-embedded", 0, 3) });
  await reads.inspect(one, preparation);
  return { calls, one, answer: () => calls.params.onReadResult("packets", { kind: "result", value: index }, {}) };
}

/** An index of the subtitle track: a packet at 2 s, one at 6 s and one past the stretch. */
function subtitleIndex(packets = [[2, 1_000], [6, 2_000], [9, 3_000]]) {
  const index = new PacketIndex();
  index.declareTrack(5, { type: "subtitle" });
  for (const [pts, start] of packets) index.append(5, { pts, duration: 1, ranges: [[start, start + 4]] });
  return index;
}

test("a packet read of a chosen subtitle keeps the count and the ranges of its stretch's packets, beside the ranges it publishes", async () => {
  const index = subtitleIndex();
  index.complete(5);
  const { calls, one, answer } = await subtitlePacketRead(index);
  await answer();
  assert.deepEqual([one.cuePackets?.count, one.cuePackets?.ranges], [2, [[1_000, 1_004], [2_000, 2_004]]]);
  assert.deepEqual(calls.maps[0].result.ranges, [[1_000, 1_004], [2_000, 2_004]]);
});

test("the packets of a chosen subtitle lie in their own bytes; the codec's header is only among the ranges published", async () => {
  const index = new PacketIndex();
  index.declareTrack(5, { type: "subtitle", codecRanges: [[0, 3]] });
  index.append(5, { pts: 2, duration: 1, ranges: [[1_000, 1_004]] });
  index.complete(5);
  const { calls, one, answer } = await subtitlePacketRead(index);
  await answer();
  assert.deepEqual(calls.maps[0].result.ranges, [[0, 3], [1_000, 1_004]]);
  assert.deepEqual(one.cuePackets.ranges, [[1_000, 1_004]]);
  const subtitles = new SubtitleOrchestrator({});
  assert.deepEqual(subtitles.cueWorkOf({ ...one, operationId: "operation", packets: one.cuePackets }, "action").ranges, [{ start: 1_000, end: 1_005 }]);
});

test("a packet read of a stretch with no cue keeps a count of no packets", async () => {
  const index = subtitleIndex([[9, 30]]);
  index.complete(5);
  const { one, answer } = await subtitlePacketRead(index);
  await answer();
  assert.deepEqual([one.cuePackets?.count, one.cuePackets?.ranges], [0, []]);
});

test("a stretch the index does not cover yet has no known packets", async () => {
  const { one, answer } = await subtitlePacketRead(subtitleIndex());
  await answer();
  assert.equal(one.cuePackets, null);
});
