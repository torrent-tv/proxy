import test from "node:test";
import assert from "node:assert/strict";
import { RANGE_COST } from "./helpers/joined-ranges.js";
import { PacketIndex } from "../../services/media/container/PacketIndex.js";
import { SegmentInputs } from "../../services/media/SegmentInputs.js";

test("download zones and encode admission use identical packet ranges", () => {
  const index = new PacketIndex();
  const tracks = [{ type: "video", trackNumber: 1 }, { type: "audio", trackNumber: 2 }];
  index.declareTrack(1, { type: "video" });
  index.declareTrack(2, { type: "audio", prerollSeconds: 1 });
  for (let pts = 0; pts < 4; pts++) {
    index.append(1, { pts, duration: 1, keyframe: pts % 2 === 0, ranges: [[100 + pts * 20, 109 + pts * 20]] });
    index.append(2, { pts, duration: 1, ranges: [[500 + pts * 20, 509 + pts * 20]] });
  }
  index.complete(1); index.complete(2);
  const inputs = new SegmentInputs({ index, tracks });
  const interval = { from: 2, to: 3, priority: 100, deadlineAt: 1234 };
  const admission = inputs.forInterval(interval);
  const download = inputs.downloadZones([interval]);
  assert.equal(download.kind, "result");
  assert.deepEqual(download.zones.map(zone => [zone.byteStart, zone.byteEnd]), admission.ranges);
  assert.ok(download.zones.every(zone => zone.priority === 100 && zone.deadlineAt === 1234));
});

test("a missing index does not return partial input from other tracks", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video" });
  index.append(1, { pts: 0, duration: 1, keyframe: true, ranges: [[0, 9]] });
  const inputs = new SegmentInputs({ index, tracks: [{ type: "video", trackNumber: 1 }] });
  assert.equal(inputs.downloadZones([{ from: 0, to: 1 }]).kind, "needs-index");
});

test("planning an interval builds none of its packets, and a reader of its input is given them", () => {
  let built = 0;
  const packet = { pts: 0, duration: 1, keyframe: true, ranges: [[0, 9]] };
  const packets = { length: 1, at: () => { built++; return packet; }, *[Symbol.iterator]() { built++; yield packet; } };
  const index = { inputFor: () => ({ kind: "result", ranges: [[0, 9]], packetCount: 1, packets }) };
  const picture = { type: "video", trackNumber: 1 };
  const inputs = new SegmentInputs({ index, tracks: [picture] });
  assert.deepEqual(inputs.downloadZones([{ from: 0, to: 1 }]).zones.map(zone => [zone.byteStart, zone.byteEnd]), [[0, 9]]);
  const { ranges, tracks } = inputs.forInterval({ from: 0, to: 1 });
  assert.equal(built, 0);
  assert.deepEqual([ranges, tracks[0].track, tracks[0].packetCount, [...tracks[0].packets]], [[[0, 9]], picture, 1, [packet]]);
});

test("each track of a planned input states the mode it was asked in", () => {
  const index = { inputFor: () => ({ kind: "result", ranges: [[0, 9]], packetCount: 1, packets: [] }) };
  const tracks = [{ type: "video", trackNumber: 1 }, { type: "audio", trackNumber: 2 }];
  const inputs = new SegmentInputs({ index, tracks });
  const modes = interval => inputs.forInterval({ from: 0, to: 1, ...interval }).tracks.map(track => track.mode);
  assert.deepEqual(modes({ mode: "copy" }), ["copy", "copy"]);
  assert.deepEqual(modes({}), ["transcode", "transcode"]);
  assert.deepEqual(modes({ mode: track => (track.type === "video" ? "copy" : "transcode") }), ["copy", "transcode"]);
});

test("the index is asked for each track in the mode that track was planned in", () => {
  const asked = [];
  const index = { inputFor: request => { asked.push(request.mode); return { kind: "result", ranges: [[0, 1]] }; } };
  const inputs = new SegmentInputs({ index, tracks: [{ type: "video", trackNumber: 1 }, { type: "audio", trackNumber: 2 }] });
  inputs.forInterval({ from: 0, to: 1, mode: track => (track.type === "video" ? "copy" : "transcode") });
  assert.deepEqual(asked, ["copy", "transcode"]);
});

test("a picture and a sound a range's cost apart are one range of an input, and one byte further apart two", () => {
  const near = 100 + RANGE_COST, far = near + 1;
  for (const [soundAt, expected] of [[near, [[0, near + 49]]], [far, [[0, 99], [far, far + 49]]]]) {
    const index = new PacketIndex();
    index.declareTrack(1, { type: "video" });
    index.declareTrack(2, { type: "audio" });
    index.append(1, { pts: 0, duration: 1, keyframe: true, ranges: [[0, 99]] });
    index.append(2, { pts: 0, duration: 1, keyframe: true, ranges: [[soundAt, soundAt + 49]] });
    index.complete(1); index.complete(2);
    const inputs = new SegmentInputs({ index, tracks: [{ type: "video", trackNumber: 1 }, { type: "audio", trackNumber: 2 }] });
    assert.deepEqual(inputs.forInterval({ from: 0, to: 1 }).ranges, expected, `sound at ${soundAt}`);
    assert.deepEqual(inputs.downloadZones([{ from: 0, to: 1 }]).zones.map(zone => [zone.byteStart, zone.byteEnd]), expected,
      `zones with sound at ${soundAt}`);
  }
});
