/**
 * @file The complete packet index gives a picture the rate nothing earlier stated: its frame count over its span
 * (torrent-tv/meta#520, OpenSpec change `picture-rate-from-timing`, AC-14).
 *
 * `readPlaybackDeclarations` reads the complete index when the file states no duration, and now also when the first
 * usable video track states no rate after `media-info`. The orchestrator is a fake that records what it is asked;
 * the index is a real `PacketIndex` of byte addresses that nothing reads.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { PacketIndex } from "../../services/media/container/PacketIndex.js";
import { readPlaybackDeclarations } from "../../services/media/read-playback-declarations.js";
import { AudioTrack } from "../../services/media/tracks/AudioTrack.js";
import { VideoTrack } from "../../services/media/tracks/VideoTrack.js";

const FRAMES = 48;
const FRAME_SECONDS = 1 / 24;
const PARAMS = { sourceKey: "abcdef0123456789", fileIndex: 2 };
const NO_RATE_REASON = "the picture states no rate in its headers or first frames";
const NO_DURATION_REASON = "the file states no duration";

/** An index of `count` picture frames of `duration` seconds each, in display order, from `start`. */
function pictureIndex({ count = FRAMES, duration = FRAME_SECONDS, start = 0, soundtrack = 0 } = {}) {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video", codecId: "mpeg2video" });
  for (let at = 0; at < count; at += 1) {
    index.append(1, { pts: start + at * duration, duration, keyframe: at === 0, ranges: [[at * 10, at * 10 + 9]] });
  }
  index.complete(1);
  if (soundtrack > 0) {
    index.declareTrack(2, { type: "audio", codecId: "ac3" });
    for (let at = 0; at < soundtrack; at += 1) index.append(2, { pts: at * 0.032, duration: 0.032, keyframe: true, ranges: [[1000 + at * 10, 1009 + at * 10]] });
    index.complete(2);
  }
  return index;
}

const pictureTrack = (fps = null, extra = {}) => {
  const track = new VideoTrack({ trackNumber: 1, declaredIndex: 0, codecId: "V_MPEG2", width: 720, height: 480, fps, ...extra });
  if (fps !== null) track.fpsSource = "container header";
  return track;
};
const soundTrack = () => new AudioTrack({ trackNumber: 2, declaredIndex: 0, codecId: "A_AC3" });

/**
 * A fake orchestrator: the tracks, the media info before the complete index is read and after it, and that index.
 *
 * @returns {{ asked: string[], orchestrator: { inspect: Function } }}
 */
function fakeOrchestrator({ tracks, before = { durationSeconds: 2 }, after = before, index = pictureIndex() }) {
  const asked = [];
  let indexRead = false;
  return {
    asked,
    orchestrator: {
      async inspect(_params, statement) {
        asked.push(statement);
        if (statement === "tracks") return { kind: "result", value: tracks };
        if (statement === "media-info") return { kind: "result", value: { format: "matroska", ...(indexRead ? after : before) } };
        if (statement === "packets") {
          indexRead = true;
          return { kind: "result", value: index };
        }
        throw new Error(`unexpected statement ${statement}`);
      }
    }
  };
}

/** `readPlaybackDeclarations` over a fake, with a recording log. */
async function declaredBy(setup) {
  const { asked, orchestrator } = fakeOrchestrator(setup);
  const lines = [];
  const result = await readPlaybackDeclarations(orchestrator, PARAMS, { info: (line) => lines.push(String(line)) });
  return { result, asked, lines };
}

const pictureOf = (result) => result.value.tracks.find((track) => track.type === "video");
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `rate ${actual}, wanted ${expected}`);

test("a picture with no rate and a stated duration reads the complete index once, logs why, and takes its frame count over its span", { todo: "AC-14" }, async () => {
  const { result, asked, lines } = await declaredBy({ tracks: [pictureTrack(), soundTrack()] });
  assert.equal(result.kind, "result");
  assert.equal(asked.filter((statement) => statement === "packets").length, 1, "the complete index is read once");
  assert.equal(lines.filter((line) => /reads the complete packet index: /.test(line)).length, 1);
  const video = pictureOf(result);
  near(video.fps, FRAMES / (FRAMES * FRAME_SECONDS));
  assert.equal(video.fpsSource, "frame count");
});

test("the log line of the complete index names the source and the file as the plan line does", { todo: "AC-14" }, async () => {
  const { lines } = await declaredBy({ tracks: [pictureTrack()] });
  assert.equal(lines.length, 1);
  assert.match(lines[0], new RegExp(`^plan abcdef01:\\S+ reads the complete packet index: ${NO_RATE_REASON}$`));
});

test("the log line of the complete index names the file by its index in the torrent, as the plan line does", { todo: "AC-14" }, async () => {
  const { lines } = await declaredBy({ tracks: [pictureTrack()] });
  assert.equal(PARAMS.fileIndex, 2);
  assert.match(lines[0], /^plan abcdef01:2 reads the complete packet index: /);
});

test("with no log given, a picture with no rate still reads the index and takes its frame count", { todo: "AC-14" }, async () => {
  const { orchestrator } = fakeOrchestrator({ tracks: [pictureTrack()] });
  const result = await readPlaybackDeclarations(orchestrator, PARAMS);
  assert.equal(result.kind, "result");
  near(pictureOf(result).fps, 24);
});

test("the picture's rate is its frames over the span from its first frame's start to its last frame's end", { todo: "AC-14" }, async () => {
  // 10 frames of 0.1 s from 5 s: the span is 1 s, whatever the offset.
  const { result } = await declaredBy({ tracks: [pictureTrack()], index: pictureIndex({ count: 10, duration: 0.1, start: 5 }) });
  near(pictureOf(result).fps, 10);
});

test("a soundtrack in the index does not count as picture frames", { todo: "AC-14" }, async () => {
  const { result } = await declaredBy({ tracks: [pictureTrack(), soundTrack()], index: pictureIndex({ soundtrack: 200 }) });
  near(pictureOf(result).fps, 24);
});

test("a picture with a rate and a stated duration never asks for the packets", async () => {
  const { result, asked, lines } = await declaredBy({ tracks: [pictureTrack(25), soundTrack()] });
  assert.equal(result.kind, "result");
  assert.deepEqual(asked, ["tracks", "media-info"]);
  assert.deepEqual(lines, []);
  assert.equal(pictureOf(result).fps, 25);
});

test("a picture with a rate and no stated duration reads the index for the duration, logs that, and keeps its rate and source", { todo: "AC-14" }, async () => {
  const { result, asked, lines } = await declaredBy({ tracks: [pictureTrack(25)], before: { durationSeconds: null }, after: { durationSeconds: 2 } });
  assert.equal(result.kind, "result");
  assert.equal(asked.filter((statement) => statement === "packets").length, 1);
  assert.equal(result.value.media.durationSeconds, 2);
  assert.equal(lines.length, 1);
  assert.match(lines[0], new RegExp(`^plan abcdef01:\\S+ reads the complete packet index: ${NO_DURATION_REASON}$`));
  assert.equal(pictureOf(result).fps, 25);
  assert.equal(pictureOf(result).fpsSource, "container header");
});

test("a picture with no rate in a file with no stated duration is served by one read of the index", { todo: "AC-14" }, async () => {
  const { result, asked, lines } = await declaredBy({ tracks: [pictureTrack()], before: { durationSeconds: null }, after: { durationSeconds: 2 } });
  assert.equal(result.kind, "result");
  assert.equal(asked.filter((statement) => statement === "packets").length, 1, "one read serves both");
  assert.equal(lines.filter((line) => /complete packet index/.test(line)).length, 1);
  near(pictureOf(result).fps, 24);
  assert.equal(pictureOf(result).fpsSource, "frame count");
});

test("a file with no video track and no stated duration reads the index for the duration alone", async () => {
  const index = new PacketIndex();
  index.declareTrack(2, { type: "audio", codecId: "ac3" });
  index.append(2, { pts: 0, duration: 1, keyframe: true, ranges: [[0, 9]] });
  index.complete(2);
  const { result, asked } = await declaredBy({ tracks: [soundTrack()], before: { durationSeconds: null }, after: { durationSeconds: 1 }, index });
  assert.equal(result.kind, "result");
  assert.equal(asked.filter((statement) => statement === "packets").length, 1);
});

test("a picture whose index holds no frame ends the plan media-picture-timing-unavailable", { todo: "AC-14" }, async () => {
  const empty = new PacketIndex();
  empty.declareTrack(1, { type: "video", codecId: "mpeg2video" });
  empty.complete(1);
  const { result } = await declaredBy({ tracks: [pictureTrack()], index: empty });
  assert.equal(result.kind, "terminal");
  assert.equal(result.reason, "media-picture-timing-unavailable");
  assert.match(result.message, /no timed picture frame/);
});

test("a picture whose frames span no time ends the plan media-picture-timing-unavailable", { todo: "AC-14" }, async () => {
  const { result } = await declaredBy({ tracks: [pictureTrack()], index: pictureIndex({ count: 1, duration: 0 }) });
  assert.equal(result.kind, "terminal");
  assert.equal(result.reason, "media-picture-timing-unavailable");
});

test("the rate goes to the first usable picture, not to a disabled one before it", { todo: "AC-14" }, async () => {
  const disabled = pictureTrack(null, { isEnabled: false });
  const usable = new VideoTrack({ trackNumber: 3, declaredIndex: 1, codecId: "V_MPEG2", width: 720, height: 480, fps: null });
  const index = pictureIndex();
  index.declareTrack(3, { type: "video", codecId: "mpeg2video" });
  for (let at = 0; at < 20; at += 1) index.append(3, { pts: at * 0.05, duration: 0.05, keyframe: at === 0, ranges: [[2000 + at * 10, 2009 + at * 10]] });
  index.complete(3);
  const { result } = await declaredBy({ tracks: [disabled, usable], index });
  assert.equal(result.kind, "result");
  assert.equal(disabled.fps, null);
  near(result.value.tracks.find((track) => track.trackNumber === 3).fps, 20);
});

for (const [why, picture, durationSeconds, options] of [
  ["the file states no duration", pictureTrack(25), null, {}],
  ["the picture states no rate", pictureTrack(), 2, { todo: "AC-14" }]
]) {
  test(`a read of the packets that does not give a result is returned as it is when ${why}`, options, async () => {
    const orchestrator = { async inspect(_params, statement) {
      if (statement === "tracks") return { kind: "result", value: [picture] };
      if (statement === "media-info") return { kind: "result", value: { durationSeconds } };
      return { kind: "needs-ranges", ranges: [[0, 9]] };
    } };
    const result = await readPlaybackDeclarations(orchestrator, PARAMS, { info() {} });
    assert.deepEqual(result, { kind: "needs-ranges", ranges: [[0, 9]] });
  });
}

test("a rate the packets' reading finds stays: the frame count does not overwrite it", { todo: "AC-14" }, async () => {
  // A reader that finds the picture's rate while it reads the index (an SPS in the stream) writes it on the track.
  const picture = pictureTrack();
  const asked = [];
  const orchestrator = { async inspect(_params, statement) {
    asked.push(statement);
    if (statement === "tracks") return { kind: "result", value: [picture] };
    if (statement === "media-info") return { kind: "result", value: { durationSeconds: 2 } };
    picture.fps = 25;
    picture.fpsSource = "codec header";
    return { kind: "result", value: pictureIndex() };
  } };
  const result = await readPlaybackDeclarations(orchestrator, PARAMS, { info() {} });
  assert.equal(result.kind, "result");
  assert.equal(pictureOf(result).fps, 25);
  assert.equal(pictureOf(result).fpsSource, "codec header");
});

test("the index is requested whole, with no interval, whatever interval the plan asked for", async () => {
  const seen = [];
  const orchestrator = { async inspect(params, statement) {
    seen.push([statement, params.packetInterval]);
    if (statement === "tracks") return { kind: "result", value: [pictureTrack(25)] };
    if (statement === "media-info") return { kind: "result", value: { durationSeconds: seen.some(([name]) => name === "packets") ? 2 : null } };
    return { kind: "result", value: pictureIndex() };
  } };
  const result = await readPlaybackDeclarations(orchestrator, { ...PARAMS, packetInterval: { fromSeconds: 0, toSeconds: 10 } }, { info() {} });
  assert.equal(result.kind, "result");
  assert.deepEqual(seen.find(([statement]) => statement === "packets"), ["packets", undefined]);
});

for (const [name, notResult, expected] of [["the tracks", "tracks", ["tracks"]], ["the first media-info", "media-info", ["tracks", "media-info"]]]) {
  test(`${name} that are not a result are returned as they are, and nothing else is asked`, async () => {
    const asked = [];
    const orchestrator = { async inspect(_params, statement) {
      asked.push(statement);
      if (statement === notResult) return { kind: "needs-ranges", ranges: [[0, 9]] };
      return { kind: "result", value: [pictureTrack()] };
    } };
    const result = await readPlaybackDeclarations(orchestrator, PARAMS, { info() {} });
    assert.deepEqual(result, { kind: "needs-ranges", ranges: [[0, 9]] });
    assert.deepEqual(asked, expected);
  });
}

test("a media-info after the complete index that is not a result is returned as it is", { todo: "AC-14" }, async () => {
  let asks = 0;
  const orchestrator = { async inspect(_params, statement) {
    if (statement === "tracks") return { kind: "result", value: [pictureTrack()] };
    if (statement === "media-info") {
      asks += 1;
      return asks === 1 ? { kind: "result", value: { durationSeconds: 2 } } : { kind: "needs-ranges", ranges: [[0, 9]] };
    }
    return { kind: "result", value: pictureIndex() };
  } };
  const result = await readPlaybackDeclarations(orchestrator, PARAMS, { info() {} });
  assert.deepEqual(result, { kind: "needs-ranges", ranges: [[0, 9]] });
});

for (const [why, picture] of [["a picture with a rate", () => pictureTrack(25)], ["a picture with no rate", () => pictureTrack()]]) {
  test(`${why} in a file whose index still states no duration ends the plan media-duration-unavailable`, async () => {
    const { result } = await declaredBy({ tracks: [picture()], before: { durationSeconds: null }, after: { durationSeconds: null } });
    assert.equal(result.kind, "terminal");
    assert.equal(result.reason, "media-duration-unavailable");
  });
}

// ---------------------------------------------------------------------------
// PacketIndex.frameCountOf
// ---------------------------------------------------------------------------

test("PacketIndex.frameCountOf counts the packets of one track", { todo: "AC-14" }, () => {
  const index = pictureIndex({ count: 5, soundtrack: 9 });
  assert.equal(index.frameCountOf(1), 5);
  assert.equal(index.frameCountOf(2), 9);
});

test("PacketIndex.frameCountOf of a track with no packet is 0", { todo: "AC-14" }, () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video", codecId: "mpeg2video" });
  assert.equal(index.frameCountOf(1), 0);
});

test("PacketIndex.frameCountOf counts a packet appended after a first count", { todo: "AC-14" }, () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video", codecId: "mpeg2video" });
  index.append(1, { pts: 0, duration: 0.1, keyframe: true, ranges: [[0, 9]] });
  assert.equal(index.frameCountOf(1), 1);
  index.append(1, { pts: 0.1, duration: 0.1, keyframe: false, ranges: [[10, 19]] });
  assert.equal(index.frameCountOf(1), 2);
});

test("PacketIndex.frameCountOf counts a packet held back for memory, once the memory is there", { todo: "AC-14" }, () => {
  let granted = false;
  const index = new PacketIndex({ packetMemory: { reserve: () => granted, release() {} }, deferMemory: true });
  index.declareTrack(1, { type: "video", codecId: "mpeg2video" });
  index.append(1, { pts: 0, duration: 0.1, keyframe: true, ranges: [[0, 9]] });
  granted = true;
  assert.equal(index.frameCountOf(1), 1);
});
