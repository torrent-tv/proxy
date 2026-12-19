/**
 * @file An MPEG-TS H.264 or HEVC stream whose SPS states no timing is indexed, and its picture's rate is its frame
 * count over its span (torrent-tv/meta#520, OpenSpec change `picture-rate-from-timing`, AC-14).
 *
 * The streams are built byte by byte (`helpers/mpeg-ts-file.js`, `helpers/nal-streams.js`): a PAT, a PMT and one PES
 * packet per access unit, each stamped 3600 ticks of the 90 kHz clock after the one before (25 frames a second). The
 * elementary index closes each access unit with the decode step to the next one; the last has no next, so it takes the
 * step before it. No ffmpeg, no torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { MpegTsContainer } from "../../services/media/container/MpegTsContainer.js";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { playbackDeclarations } from "../../services/media/playback-declarations.js";
import { readPlaybackDeclarations } from "../../services/media/read-playback-declarations.js";
import { h264AccessUnits, hevcAccessUnits } from "./helpers/nal-streams.js";
import { STREAM_TYPE, VIDEO_PID, tables, videoPes } from "./helpers/mpeg-ts-file.js";

const ACCESS_UNITS = 50;
const STEP_TICKS = 3600;
const FIRST_TICKS = 135_000;
const CLOCK = 90_000;

/**
 * The bytes of a transport stream with these access units, each in one PES packet stamped `STEP_TICKS` after the last;
 * the stamp of the access unit at `unstamped`, if given, is left out. `stepTicks` is the distance between two stamps.
 */
function transportStream(streamType, units, { unstamped = null, stepTicks = STEP_TICKS } = {}) {
  const packets = [...tables(streamType)];
  let counter = 0;
  units.forEach((unit, at) => {
    const ticks = FIRST_TICKS + at * stepTicks;
    const pes = videoPes(unit, at === unstamped ? { pts: null } : { pts: ticks, dts: ticks }, counter);
    counter += pes.length;
    packets.push(...pes);
  });
  return Buffer.concat(packets);
}

const readerOf = (bytes) => ({ fileSize: bytes.length, readRange: async (start, end) => bytes.subarray(start, end + 1) });

/** What `readPlaybackDeclarations` gives for a file, read through the real orchestrator. */
async function declared(bytes) {
  const params = { sourceKey: "stream", fileIndex: 0, fileSize: bytes.length, label: "film.ts", readRange: readerOf(bytes).readRange };
  const result = await readPlaybackDeclarations(new ContainerOrchestrator(), params, { info() {} });
  assert.equal(result.kind, "result", JSON.stringify(result));
  return result.value;
}

const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-6, `${message ?? "value"}: ${actual}, wanted ${expected}`);

/** The rate each codec's SPS of the helper states when it states its timing. */
const CODECS = [
  ["H.264", STREAM_TYPE.h264, h264AccessUnits, "AVC access unit has neither a PES timestamp", 25],
  ["HEVC", STREAM_TYPE.hevc, hevcAccessUnits, "HEVC access unit has neither a PES timestamp", 10]
];

for (const [name, streamType, accessUnits, refusal, declaredFps] of CODECS) {
  test(`${name}: an SPS that states its timing closes the last access unit with it, as before`, async () => {
    const bytes = transportStream(streamType, accessUnits({ count: ACCESS_UNITS, timing: true }));
    const container = new MpegTsContainer(readerOf(bytes));
    const [video] = await container.readTracks();
    const index = await container.readPacketIndex();
    const bounds = index.boundsOf(VIDEO_PID);
    assert.ok(bounds, "the index holds the picture");
    near(bounds.start, FIRST_TICKS / CLOCK, "the first frame's time");
    assert.ok(video.fps > 0, "the SPS states a rate");
  });

  test(`${name}: an SPS that states its timing names a codec header as the source of the rate`, { todo: "AC-10" }, async () => {
    const bytes = transportStream(streamType, accessUnits({ count: ACCESS_UNITS, timing: true }));
    const container = new MpegTsContainer(readerOf(bytes));
    const [video] = await container.readTracks();
    await container.readPacketIndex();
    assert.equal(video.fpsSource, "codec header");
  });

  test(`${name}: an SPS with no timing is indexed, the last access unit lasting the decode step before it`,
    { todo: "AC-14" }, async () => {
      const bytes = transportStream(streamType, accessUnits({ count: ACCESS_UNITS, timing: false }));
      const container = new MpegTsContainer(readerOf(bytes));
      const index = await container.readPacketIndex();
      const bounds = index.boundsOf(VIDEO_PID);
      near(bounds.end - bounds.start, (ACCESS_UNITS * STEP_TICKS) / CLOCK, "the span of the 50 frames");
    });

  test(`${name}: an SPS with no timing and 50 access units 3600 ticks apart is planned at 25 fps from its frame count`,
    { todo: "AC-14" }, async () => {
      const bytes = transportStream(streamType, accessUnits({ count: ACCESS_UNITS, timing: false }));
      const value = await declared(bytes);
      const video = value.tracks.find((track) => track.type === "video");
      near(video.fps, 25, "the track's rate");
      assert.equal(video.fpsSource, "frame count");
      near(playbackDeclarations({ ...value, fileBytes: bytes.length }).fps, 25, "the plan's rate");
    });

  test(`${name}: an SPS with no timing states no rate and names no source of one`, { todo: "AC-10" }, async () => {
    const bytes = transportStream(streamType, accessUnits({ count: ACCESS_UNITS, timing: false }));
    const container = new MpegTsContainer(readerOf(bytes));
    const [video] = await container.readTracks();
    await container.readPacketIndex();
    assert.equal(video.fps, null);
    assert.equal(video.fpsSource, null);
  });

  test(`${name}: an SPS that states its timing closes the last access unit with that rate, not with the decode step before it`, async () => {
    // The stamps are 7200 ticks (0.08 s) apart; the SPS states ${declaredFps} frames a second.
    const bytes = transportStream(streamType, accessUnits({ count: ACCESS_UNITS, timing: true }), { stepTicks: 2 * STEP_TICKS });
    const container = new MpegTsContainer(readerOf(bytes));
    const [video] = await container.readTracks();
    const index = await container.readPacketIndex();
    near(video.fps, declaredFps, "the SPS's rate");
    const bounds = index.boundsOf(VIDEO_PID);
    near(bounds.end - bounds.start, ((ACCESS_UNITS - 1) * 2 * STEP_TICKS) / CLOCK + 1 / declaredFps, "the span of the 50 frames");
  });

  test(`${name}: a single access unit with no timing has no step to close it with, and the index is refused`, async () => {
    const bytes = transportStream(streamType, accessUnits({ count: 1, timing: false }));
    await assert.rejects(new MpegTsContainer(readerOf(bytes)).readPacketIndex(), Error);
  });

  test(`${name}: an access unit with neither a PES time stamp nor timing still refuses the index`, async () => {
    const bytes = transportStream(streamType, accessUnits({ count: 6, timing: false }), { unstamped: 3 });
    await assert.rejects(new MpegTsContainer(readerOf(bytes)).readPacketIndex(), new RegExp(refusal));
  });
}
