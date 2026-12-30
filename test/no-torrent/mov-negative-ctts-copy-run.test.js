/**
 * @file A QuickTime film whose `ctts` is version 0 with negative composition
 * offsets goes through the proxy's MP4 reader and Matroska writer into the copy
 * run's ffmpeg command (torrent-tv/meta#504, OpenSpec change
 * `signed-composition-offsets`, AC-2).
 *
 * The `.mov` is synthetic (ffmpeg-static, lavfi `testsrc2`, B-frames) and its
 * `ctts` version byte is set to 0 by walking the boxes: the bytes of every
 * offset stay as the muxer wrote them, so they are the signed offsets a
 * QuickTime muxer stores in version 0. No torrent, client or network: the file
 * is a temporary file of this test.
 *
 * `FFMPEG_BIN` and `FFPROBE_BIN` replace ffmpeg-static and the bundled ffprobe
 * (for example with the add-on's ffmpeg).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import ffmpegStatic from "ffmpeg-static";
import ffprobe from "@ffprobe-installer/ffprobe";
import { ContainerFactory } from "../../services/media/container/ContainerFactory.js";
import { SegmentInputs } from "../../services/media/SegmentInputs.js";
import { admitInput, writeAdmittedInput } from "../../services/encode/AdmittedInput.js";
import { buildAdmittedCommand } from "../../services/encode/admitted-command.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { judgeNeighbors, judgePiece } from "../../services/encode/piece-completeness.js";
import { softwareDescriptor } from "../../services/encode/hwaccel.js";
import { matroskaIdOf } from "./support/codec-lookup.js";

const FFMPEG = process.env.FFMPEG_BIN || ffmpegStatic;
const FFPROBE = process.env.FFPROBE_BIN || ffprobe.path;
/** The cuts of the run: two segments of 1 s each of a 3 s film (25 fps, a keyframe every 25 frames); the film goes on past the last cut, as a film does. */
const GRID = [0, 1, 2];
const SEGMENT_SECONDS = 1;
const RUN_LIMIT_MS = 60_000;
const CONTAINERS_OF_BOXES = new Set(["moov", "trak", "mdia", "minf", "stbl"]);

/** The `ctts` boxes of a movie, found by walking `moov > trak > mdia > minf > stbl`. */
function cttsBoxes(bytes, start = 0, end = bytes.length, found = []) {
  for (let at = start; at + 8 <= end;) {
    const size = bytes.readUInt32BE(at);
    const type = bytes.toString("latin1", at + 4, at + 8);
    if (size < 8 || at + size > end) break;
    if (CONTAINERS_OF_BOXES.has(type)) cttsBoxes(bytes, at + 8, at + size, found);
    if (type === "ctts") found.push({ at: at + 8, entries: bytes.readUInt32BE(at + 12) });
    at += size;
  }
  return found;
}

/** The offsets of the single `ctts` box and the version byte it carries. */
function composition(bytes) {
  const boxes = cttsBoxes(bytes);
  assert.equal(boxes.length, 1, "the synthetic movie has one `ctts` box");
  const [{ at, entries }] = boxes;
  const offsets = [];
  for (let entry = 0; entry < entries; entry++) offsets.push(bytes.readInt32BE(at + 8 + entry * 8 + 4));
  return { at, version: bytes[at], offsets };
}

function run(binary, args, options = {}) {
  const result = spawnSync(binary, args, { windowsHide: true, encoding: "utf8", timeout: RUN_LIMIT_MS, ...options });
  assert.equal(result.error, undefined, `${binary} did not run: ${result.error?.message}`);
  return result;
}

/** A 3 s film with B-frames whose `ctts` has negative offsets, set to `version`. */
async function movieOf(directory, version) {
  const file = path.join(directory, `source-v${version}.mov`);
  const made = run(FFMPEG, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=64x64:rate=25",
    "-t", "3", "-c:v", "libx264", "-bf", "2", "-g", "25", "-f", "mov", "-movflags", "+negative_cts_offsets", file]);
  assert.equal(made.status, 0, made.stderr);
  const bytes = await fs.readFile(file);
  const { at, offsets } = composition(bytes);
  assert.ok(offsets.some((offset) => offset < 0), `the movie holds negative offsets: ${offsets}`);
  bytes[at] = version;
  await fs.writeFile(file, bytes);
  assert.equal(composition(bytes).version, version);
  return { file, bytes };
}

/** What the copy run of the proxy does with the movie: the packet index, the Matroska pipe, ffmpeg with the run's arguments. */
async function copyRun(directory, { bytes }) {
  const container = await ContainerFactory.create({ fileSize: bytes.length, readRange: async (a, b) => bytes.subarray(a, b + 1) });
  assert.equal(container.formatName, "mp4");
  const tracks = await container.readTracks();
  const index = await container.readPacketIndex();
  const input = new SegmentInputs({ tracks, index }).forInterval({ from: GRID[0], to: GRID.at(-1), mode: "copy" });
  assert.equal(input.kind, "result", JSON.stringify(input));
  const admitted = await admitInput({ matroskaIdOf, sources: [{ sourceKey: "local", fileIndex: 0, input }], reserve: () => () => {},
    readRanges: async (_source, ranges) => ranges.map(([a, b]) => Buffer.from(bytes.subarray(a, b + 1))) });
  try {
    const chunks = [];
    await writeAdmittedInput(admitted, new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done(); } }));
    const command = buildAdmittedCommand({ admittedInput: admitted, timeline: { published: GRID, cutGrid: "keyframe" }, output: {},
      segmentFormat: fmp4Format, transcodeVideo: false, transcodeAudio: false, audioOnly: false, audioSeparate: true,
      startIndex: 0, endIndex: GRID.length - 2, videoEncoder: softwareDescriptor(), segmentDurationSec: SEGMENT_SECONDS });
    assert.deepEqual(command.args.slice(command.args.indexOf("-map"), command.args.indexOf("-map") + 4), ["-map", "0:v:0", "-c:v", "copy"]);
    const encoded = run(FFMPEG, command.args, { cwd: directory, input: Buffer.concat(chunks), stdio: ["pipe", "pipe", "pipe", "pipe"] });
    return { encoded, packets: [...input.tracks[0].packets],
      segments: (await fs.readdir(directory)).filter((name) => name.startsWith("making-")).sort() };
  } finally {
    admitted.release();
  }
}

/** `pts_time` of every video packet of the movie, in file order, from ffprobe. */
function probedPresentationTimes(file) {
  const probed = run(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_packets", "-show_entries", "packet=pts_time",
    "-of", "json", file]);
  assert.equal(probed.status, 0, probed.stderr);
  return JSON.parse(probed.stdout).packets.map((packet) => Number(packet.pts_time));
}

async function inTemporaryDirectory(run_) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ttv-mov-ctts-"));
  try {
    await run_(directory);
  } finally {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith("ttv-mov-ctts-"));
    await fs.rm(directory, { recursive: true, force: true });
  }
}

for (const [version, marker] of [[1, {}], [0, {}]]) {
  // Version 1 passes before the change (it is the control of this harness); version 0 is the field failure.
  test(`the copy run of a QuickTime film with a version ${version} ctts exits 0 and lists every segment, each cut at its interval`, marker, async () => {
    await inTemporaryDirectory(async (directory) => {
      const { encoded, segments } = await copyRun(directory, await movieOf(directory, version));
      assert.equal(encoded.status, 0, encoded.stderr);
      assert.equal(encoded.stderr, "", "ffmpeg reported an error or a warning");
      assert.equal(segments.length, GRID.length - 1, JSON.stringify(segments));
      // The segment list of the run (pipe:3) names every segment ffmpeg made, in order.
      assert.deepEqual(String(encoded.output[3]).split("\n").filter(Boolean), segments);
      for (const [position, name] of segments.entries()) {
        const ranges = fmp4Format.readMediaRanges(await fs.readFile(path.join(directory, name)));
        const judged = judgePiece(fmp4Format, ranges, undefined, { from: GRID[position], to: GRID[position + 1], requiredKinds: ["vide"] });
        assert.equal(judged.whole, true, `segment ${position}: ${JSON.stringify(judged, (_key, value) => typeof value === "bigint" ? String(value) : value)}`);
      }
    });
  });

  test(`the packets of a QuickTime film with a version ${version} ctts have the pts ffprobe reads`, marker, async () => {
    await inTemporaryDirectory(async (directory) => {
      const movie = await movieOf(directory, version);
      const { packets } = await copyRun(directory, movie);
      const expected = probedPresentationTimes(movie.file);
      // The run's input holds the film's packets up to the last cut, in file order.
      assert.ok(packets.length >= GRID.at(-1) * 25, `${packets.length} packets`);
      assert.deepEqual(packets.map((packet) => Number(packet.pts.toFixed(6))), expected.slice(0, packets.length).map((time) => Number(time.toFixed(6))));
    });
  });
}

/** Packet data and clock from the independent probe, in decode order. */
function probePackets(file) {
  const probed = run(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_packets", "-show_data_hash", "sha256",
    "-show_entries", "packet=pts,flags,data_hash", "-of", "json", file]);
  assert.equal(probed.status, 0, probed.stderr);
  return JSON.parse(probed.stdout).packets;
}

/** A synthetic movie with one presentation tick past the sync on both sides of that decode boundary. */
async function reorderedMovie(directory) {
  const file = path.join(directory, "reordered.mov");
  const made = run(FFMPEG, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=64x64:rate=25",
    "-t", "3", "-c:v", "libx264", "-bf", "1", "-x264-params", "b-adapt=0:scenecut=0", "-g", "25",
    "-video_track_timescale", "1000000", "-f", "mov", "-movflags", "+negative_cts_offsets", file]);
  assert.equal(made.status, 0, made.stderr);
  const original = probePackets(file);
  const cuts = original.flatMap((packet, position) => packet.flags.includes("K") ? [position] : []);
  assert.deepEqual(cuts, [0, 25, 50]);
  assert.deepEqual(cuts.map(position => original[position].pts), [0, 1000000, 2000000]);
  const bytes = await fs.readFile(file);
  const [{ at, entries }] = cttsBoxes(bytes);
  assert.equal(bytes[at], 1);
  const targetPts = 1000001;
  const changedPositions = [cuts[1] - 1, cuts[1] + 1];
  const changed = [];
  let position = 0;
  for (let entry = 0; entry < entries; entry++) {
    const count = bytes.readUInt32BE(at + 8 + entry * 8);
    if (changedPositions.includes(position)) {
      assert.equal(count, 1, "the altered timestamp belongs to only one packet");
      const address = at + 8 + entry * 8 + 4;
      bytes.writeInt32BE(bytes.readInt32BE(address) + targetPts - original[position].pts, address);
      changed.push(position);
    }
    position += count;
  }
  assert.deepEqual(changed, changedPositions);
  await fs.writeFile(file, bytes);
  const packets = probePackets(file);
  assert.deepEqual(packets.map(packet => packet.data_hash), original.map(packet => packet.data_hash), "only packet timestamps changed");
  assert.deepEqual(changedPositions.map(index => packets[index].pts), [targetPts, targetPts]);
  assert.equal(packets[cuts[1]].pts, 1000000);
  assert.notEqual(packets[changed[0]].data_hash, packets[changed[1]].data_hash, "the equal timestamps identify two distinct pictures");
  return { bytes, packets, cuts };
}

/** The actual copied pieces of one interval or of a run fed successive admitted portions. */
async function copiedBoundaryRun(directory, movie, from, to, { successive = false } = {}) {
  await fs.mkdir(directory);
  const { bytes } = movie;
  const container = await ContainerFactory.create({ fileSize: bytes.length, readRange: async (a, b) => bytes.subarray(a, b + 1) });
  const tracks = await container.readTracks();
  const index = await container.readPacketIndex();
  const segmentInputs = new SegmentInputs({ tracks, index });
  const admit = async (start, end) => {
    const input = segmentInputs.forInterval({ from: GRID[start], to: GRID[end], mode: "copy" });
    assert.equal(input.kind, "result", input.message ?? input.reason);
    return admitInput({ matroskaIdOf, sources: [{ sourceKey: "synthetic", fileIndex: 0, input }], reserve: () => () => {},
      readRanges: async (_source, ranges) => ranges.map(([a, b]) => Buffer.from(bytes.subarray(a, b + 1))) });
  };
  const admitted = await admit(from, successive ? from + 1 : to);
  try {
    assert.equal(admitted.kind, "result");
    let nextAt = from + 1;
    const chunks = [];
    await writeAdmittedInput(admitted, new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done(); } }),
      successive ? { next: () => nextAt < to ? admit(nextAt, ++nextAt) : null } : {});
    const command = buildAdmittedCommand({ admittedInput: admitted, timeline: { published: GRID, cutGrid: "keyframe" }, output: {},
      segmentFormat: fmp4Format, transcodeVideo: false, transcodeAudio: false, audioOnly: false, audioSeparate: true,
      startIndex: from, endIndex: to - 1, videoEncoder: softwareDescriptor(), segmentDurationSec: SEGMENT_SECONDS });
    assert.deepEqual(command.args.slice(command.args.indexOf("-map"), command.args.indexOf("-map") + 4), ["-map", "0:v:0", "-c:v", "copy"]);
    const encoded = run(FFMPEG, command.args, { cwd: directory, input: Buffer.concat(chunks), stdio: ["pipe", "pipe", "pipe", "pipe"] });
    assert.equal(encoded.status, 0, encoded.stderr);
    const names = (await fs.readdir(directory)).filter(name => name.startsWith("making-")).sort();
    assert.equal(names.length, to - from);
    assert.deepEqual(String(encoded.output[3]).split("\n").filter(Boolean), names);
    const pieces = [];
    for (const [offset, name] of names.entries()) {
      const file = path.join(directory, name);
      const packets = probePackets(file);
      const expected = movie.packets.slice(movie.cuts[from + offset], movie.cuts[from + offset + 1]);
      assert.deepEqual(packets.map(packet => packet.data_hash), expected.map(packet => packet.data_hash),
        `piece ${from + offset} holds its exact decode-order pictures`);
      const ranges = fmp4Format.readMediaRanges(await fs.readFile(file));
      const judged = judgePiece(fmp4Format, ranges, undefined, { from: GRID[from + offset], to: GRID[from + offset + 1], requiredKinds: ["vide"] });
      assert.equal(judged.whole, true, `piece ${from + offset}: ${judged.reason}`);
      pieces.push(ranges);
    }
    return pieces;
  } finally {
    admitted.release();
  }
}

test("a copy beginning at the reordered sync muxes its own pictures, not the preceding equal timestamp", { timeout: RUN_LIMIT_MS }, async () => {
  await inTemporaryDirectory(async directory => {
    await copiedBoundaryRun(path.join(directory, "right"), await reorderedMovie(directory), 1, 2);
  });
});

test("adjacent independently copied muxed pieces contain the same identities as the combined run", { timeout: RUN_LIMIT_MS }, async () => {
  await inTemporaryDirectory(async directory => {
    const movie = await reorderedMovie(directory);
    const [left] = await copiedBoundaryRun(path.join(directory, "left"), movie, 0, 1);
    const [right] = await copiedBoundaryRun(path.join(directory, "right"), movie, 1, 2);
    assert.deepEqual(judgeNeighbors(left, right), { whole: true });
    const [combinedLeft, combinedRight] = await copiedBoundaryRun(path.join(directory, "combined"), movie, 0, 2);
    assert.deepEqual(judgeNeighbors(combinedLeft, combinedRight), { whole: true });
  });
});

test("successive admitted copy inputs mux both distinct pictures at an equal timestamp across eligible pieces", { timeout: RUN_LIMIT_MS }, async () => {
  await inTemporaryDirectory(async directory => {
    const movie = await reorderedMovie(directory);
    const [left, right] = await copiedBoundaryRun(path.join(directory, "successive"), movie, 0, 2, { successive: true });
    assert.deepEqual(judgeNeighbors(left, right), { whole: true });
  });
});
