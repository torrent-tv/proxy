import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ffmpegBin from "ffmpeg-static";
import { AviContainer } from "../../services/media/container/AviContainer.js";
import { ContainerFactory } from "../../services/media/container/ContainerFactory.js";
import { FfprobeContainer } from "../../services/media/container/FfprobeContainer.js";
import { SegmentInputs } from "../../services/media/SegmentInputs.js";
import { joinedByCost, RANGE_COST } from "./helpers/joined-ranges.js";

// Synthetic local files only; no torrent boundary is imported or constructed.
//
// torrent-tv/meta#588, OpenSpec change `joined-input-ranges`: in every container, the ranges of an input are those of
// the file's packets with the gaps no longer than a separate range costs filled, whatever the pieces of its torrent.

const FILMS = {
  MP4: { video: "libx264", audio: "aac", format: "mp4" },
  "fragmented MP4": { video: "libx264", audio: "aac", format: "mp4",
    options: ["-g", "5", "-movflags", "+frag_keyframe+empty_moov+default_base_moof"] },
  Matroska: { video: "libx264", audio: "aac", format: "matroska" },
  "MPEG-TS": { video: "libx264", audio: "aac", format: "mpegts" },
  "MPEG-PS": { video: "mpeg2video", audio: "mp2", format: "mpeg" },
  ASF: { video: "wmv2", audio: "wmav2", format: "asf" },
  // The index of these pictures is first read for an interval, not for the facts of the file.
  "MPEG-TS of MPEG-2 pictures": { video: "mpeg2video", audio: "mp2", format: "mpegts" },
  AVI: { video: "mpeg4", audio: "mp3", format: "avi" },
  "AVI without an index": { video: "mpeg4", audio: "mp3", format: "avi", edit: withoutAviIndex }
};

/** An AVI cut where its `idx1` chunk begins, the last one of the file. */
function withoutAviIndex(bytes) {
  const at = bytes.lastIndexOf("idx1", undefined, "latin1");
  assert.ok(at > 0, "the film has no index to cut");
  const cut = Buffer.from(bytes.subarray(0, at));
  cut.writeUInt32LE(cut.length - 8, 4);
  return cut;
}

async function generated(t, { video, audio, format, options = [], edit = bytes => bytes }) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "torrent-tv-joined-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "media.bin");
  const made = spawnSync(ffmpegBin, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=10",
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "2", "-c:v", video, "-c:a", audio,
    ...options, "-f", format, file], { windowsHide: true, encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  return edit(await fs.readFile(file));
}

/**
 * The inputs of a film's whole length: of each track its index holds alone, and of all of them together, read as a file
 * of a torrent with pieces of `piece` bytes, or of none.
 */
async function inputsOf(open, piece) {
  const container = await open(piece);
  const declared = (await container.readTracks()).filter(track => ["video", "audio"].includes(track.type));
  await container.readMediaInfo();
  const index = await container.readPacketIndex();
  const bounded = declared.map(track => {
    try { return { track, bounds: index.boundsOf(track.trackNumber) }; }
    // An AVI's index holds its soundtrack alone.
    catch (error) { if (/is not declared/.test(error.message)) return null; throw error; }
  }).filter(entry => entry?.bounds);
  assert.ok(bounded.length > 0, "the index holds no track");
  const from = Math.max(0, ...bounded.map(({ bounds }) => bounds.start));
  const to = Math.min(...bounded.map(({ bounds }) => bounds.end));
  const tracks = bounded.map(({ track }) => track);
  return [...tracks.map(track => [track]), tracks].map(asked => {
    const input = new SegmentInputs({ index, tracks: asked }).forInterval({ from, to });
    assert.equal(input.kind, "result", input.reason);
    return input;
  });
}

/** The ranges of every packet of a track of an input, as the file states them. */
const packetRangesOf = track => [...track.packets].flatMap(packet => packet.ranges);

/** That the ranges are ascending, further apart than a range costs, and hold every range of `within`. */
function assertApartAndHolding(ranges, within, what) {
  for (let at = 1; at < ranges.length; at++) {
    const gap = ranges[at][0] - ranges[at - 1][1] - 1;
    assert.ok(gap > RANGE_COST, `${what}: ranges ${at - 1} and ${at} are ${gap} bytes apart`);
  }
  for (const [start, end] of within) {
    assert.ok(ranges.some(([first, last]) => first <= start && end <= last), `${what}: bytes ${start}..${end} are left out`);
  }
}

/**
 * The inputs of one film read with no pieces and with the pieces given: the ranges of each are its packets' own, with the
 * gaps no longer than a range costs filled; a track may state its codec's bytes too.
 */
async function assertJoined(inputsAt, pieces = [undefined, 16 * 1024 * 1024]) {
  let first = null;
  for (const piece of pieces) {
    const inputs = await inputsAt(piece);
    for (const [at, input] of inputs.entries()) {
      const what = `input ${at} of pieces of ${piece} bytes`;
      for (const [number, track] of input.tracks.entries()) {
        const stated = packetRangesOf(track);
        assert.deepEqual(track.packetRanges, joinedByCost(stated), `${what}, the packets of track ${number}`);
        assertApartAndHolding(track.ranges, track.packetRanges, `${what}, track ${number}`);
      }
      assert.deepEqual(input.ranges, joinedByCost(input.tracks.flatMap(track => track.ranges)), what);
    }
    first ??= inputs;
    assert.deepEqual(inputs.map(input => input.ranges), first.map(input => input.ranges), `the pieces of ${piece} bytes change the ranges`);
  }
  assert.ok(first.some(input => input.tracks.some(track => track.packetRanges.some(([start, end]) =>
    !packetRangesOf(track).some(([from, to]) => from === start && to === end)))), "the film has no gap to fill");
}

for (const [name, film] of Object.entries(FILMS)) {
  test(`an input of an ${name} film reads the gaps no longer than a range costs`, async t => {
    const bytes = await generated(t, film);
    await assertJoined(piece => inputsOf(async portionBytes => ContainerFactory.create({ fileSize: bytes.length, portionBytes,
      readRange: async (start, end) => bytes.subarray(start, end + 1) }), piece));
  });
}

test("an AC-3 interval of an indexed AVI reads the gaps no longer than a range costs", async t => {
  const bytes = await generated(t, { video: "mpeg4", audio: "ac3", format: "avi" });
  await assertJoined(async piece => {
    const container = new AviContainer({ fileSize: bytes.length, portionBytes: piece,
      readRange: async (start, end) => bytes.subarray(start, end + 1) });
    const track = (await container.readTracks()).find(one => one.type === "audio");
    const interval = { from: 0.5, to: 1.5, trackIds: [track.trackNumber] };
    const input = new SegmentInputs({ index: await container.readPacketIndex(interval), tracks: [track] }).forInterval(interval);
    assert.equal(input.kind, "result", input.reason);
    return [input];
  });
});

test("an input of a film read by ffprobe reads the gaps no longer than a range costs", async () => {
  // Two soundtracks whose packets of 100 bytes lie in turn, 300 bytes apart within a track, then 40 000 bytes further on.
  const records = [];
  for (let number = 0; number < 40; number++) {
    records.push({ kind: "packet", stream_index: String(number % 2), pos: String((number < 20 ? 0 : 40_000) + number * 200),
      size: "100", pts_time: String(number >> 1), dts_time: String(number >> 1), duration_time: "1", flags: "K_",
      data_hash: `SHA256:${"0".repeat(64)}` });
  }
  const streams = [0, 1].map(index => ({ kind: "stream", index: String(index), codec_type: "audio", codec_name: "aac" }));
  await assertJoined(piece => inputsOf(async portionBytes => new FfprobeContainer({ fileSize: 100_000, portionBytes,
    readRange: async (start, end) => Buffer.alloc(end - start + 1),
    probe: async (statement, onRecord) => {
      if (statement === "streams") return { kind: "result", value: [...streams, { kind: "format", format_name: "other" }] };
      for (const record of [{ kind: "scan-start" }, ...records, { kind: "scan-end" }]) onRecord(record);
      return { kind: "result", value: [] };
    } }), piece));
});
