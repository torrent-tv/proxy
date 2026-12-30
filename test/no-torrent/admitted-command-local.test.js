import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ffmpegBin from "ffmpeg-static";
import { ContainerFactory } from "../../services/media/container/ContainerFactory.js";
import { SegmentInputs } from "../../services/media/SegmentInputs.js";
import { admitInput, writeAdmittedInput } from "../../services/encode/AdmittedInput.js";
import { Writable } from "node:stream";
import { buildAdmittedCommand } from "../../services/encode/admitted-command.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { softwareDescriptor } from "../../services/encode/hwaccel.js";
import { judgePiece } from "../../services/encode/piece-completeness.js";
import { presentationSegment } from "../../services/encode/segment-formats/presentation-segment.js";
import { walkBoxes } from "../../services/encode/segment-formats/mp4-boxes.js";
import { countedPackets } from "./helpers/packet-tables.js";
import { matroskaIdOf } from "./support/codec-lookup.js";

// Only synthetic lavfi input and stdin are used; no torrent or HTTP boundary.
for (const [codec, origin, delay = 0] of [["aac", 0], ["ac3", 850.016], ["aac", 0, 1024 / 48000]]) {
test(`audio-only ${codec} cuts at ${origin}s with ${delay}s delay cover each declared interval within one AAC frame`, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ttv-audio-cut-"));
  try {
    const file = path.join(directory, codec === "ac3" ? "source.mkv" : "source.mp4");
    const made = spawnSync(ffmpegBin, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
      "sine=sample_rate=48000", "-t", "3", "-c:a", codec, file], { windowsHide: true, encoding: "utf8" });
    assert.equal(made.status, 0, made.stderr);
    const bytes = await fs.readFile(file);
    const container = await ContainerFactory.create({ fileSize: bytes.length, readRange: async (a, b) => bytes.subarray(a, b + 1) });
    const tracks = await container.readTracks();
    const index = await container.readPacketIndex();
    const input = new SegmentInputs({ tracks, index }).forInterval({ from: 0, to: 3, mode: "copy" });
    assert.equal(input.kind, "result");
    const admitted = await admitInput({ matroskaIdOf, sources: [{ sourceKey: "local", fileIndex: 0, input, timeShiftSeconds: -origin - delay }], reserve: () => () => {},
      readRanges: async (_source, ranges) => ranges.map(([a, b]) => Buffer.from(bytes.subarray(a, b + 1))) });
    const chunks = [];
    await writeAdmittedInput(admitted, new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done(); } }));
    const grid = [0, 1.5, 3].map(time => time + origin + (codec === "ac3" ? 0.001 : 0));
    const command = buildAdmittedCommand({ admittedInput: admitted, timeline: { published: grid }, output: {},
      segmentFormat: fmp4Format, transcodeVideo: false, transcodeAudio: codec === "ac3", audioOnly: true,
      audioSeparate: false, startIndex: 0, endIndex: 1, videoEncoder: softwareDescriptor(), segmentDurationSec: 1.5 });
    const encoded = spawnSync(ffmpegBin, command.args, { cwd: directory, windowsHide: true, input: Buffer.concat(chunks),
      encoding: "utf8", stdio: ["pipe", "pipe", "pipe", "pipe"] });
    assert.equal(encoded.status, 0, encoded.stderr);
    const names = (await fs.readdir(directory)).filter(name => name.startsWith("making-")).sort();
    assert.equal(names.length, 2);
    for (let i = 0; i < names.length; i++) {
      const ranges = fmp4Format.readMediaRanges(await fs.readFile(path.join(directory, names[i])));
      const judged = judgePiece(fmp4Format, ranges, undefined, { from: grid[i], to: grid[i + 1], requiredKinds: ["soun"] });
      assert.equal(judged.whole, true, JSON.stringify({ judged, ranges }, (_key, value) => typeof value === "bigint" ? String(value) : value));
    }
    admitted.release();
  } finally {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith("ttv-audio-cut-"));
    await fs.rm(directory, { recursive: true, force: true });
  }
});
}

test("transcoded audio fills a codec-frame gap at the published interval start", () => {
  const command = buildAdmittedCommand({
    admittedInput: { originSeconds: 11.776, fingerprint: "a".repeat(64),
      tracks: [{ track: { type: "audio", samplingFrequency: 48000 } }] },
    timeline: { published: [12, 16] }, output: {}, segmentFormat: fmp4Format,
    transcodeVideo: false, transcodeAudio: true, audioOnly: true, audioSeparate: false,
    startIndex: 0, endIndex: 0, videoEncoder: softwareDescriptor(), segmentDurationSec: 4
  });
  const filter = command.args[command.args.indexOf("-af") + 1];
  assert.equal(filter, "atrim=start=0.224:end=4.224,aresample=async=1:first_pts=10752");
});

// The field film's sound: WMA Pro, 48000 Hz, the 18 bytes of its WAVEFORMATEX extra data (decode_flags 0x00e0), 2048 samples a frame.
const WMA_PRO_PRIVATE = Buffer.from("180003000000000000000000" + "0000e0000000", "hex").toString("base64");
assert.equal(Buffer.from(WMA_PRO_PRIVATE, "base64").length, 18);
const WMA_PRO = { type: "audio", codecId: "wmapro", samplingFrequency: 48000, codecPrivateB64: WMA_PRO_PRIVATE };
const AAC = { type: "audio", codecId: "aac", samplingFrequency: 48000 };
const FIELD_ORIGIN = 3131.754;
const FIELD_TODAY = "atrim=start=0.246:end=4.246,aresample=async=1:first_pts=11808";

const commandOf = ({ track, firstPts = FIELD_ORIGIN, packets = [{ pts: firstPts }], ...options }) => buildAdmittedCommand({
  admittedInput: { originSeconds: FIELD_ORIGIN, fingerprint: "a".repeat(64), tracks: [{ track, packets }] },
  timeline: { published: [3132, 3136] }, output: {}, segmentFormat: fmp4Format,
  transcodeVideo: false, transcodeAudio: true, audioOnly: true, audioSeparate: false,
  startIndex: 0, endIndex: 0, videoEncoder: softwareDescriptor(), segmentDurationSec: 4, ...options
}).args;
const argValue = (args, name) => args[args.indexOf(name) + 1];
const withoutFilter = args => args.filter((_arg, index) => index !== args.indexOf("-af") && index !== args.indexOf("-af") + 1);

test("a transcoded WMA Pro run labels its decoded sound by its sample count after the decoder's start delay: run #783 of the field",
  () => {
    const args = commandOf({ track: WMA_PRO });
    assert.equal(argValue(args, "-af"),
      "asetpts='max(PTS,0/TB+(N+4096)/SR/TB)',atrim=start=0.246:end=4.246,aresample=async=1:first_pts=11808");
    assert.equal(argValue(args, "-to"), "4.246");
    assert.equal(argValue(args, "-segment_time"), "4");
  });

test("a muxed transcoded WMA Pro run whose sound starts 0.1 s after the origin writes that start into the labels", () => {
  const args = commandOf({ track: WMA_PRO, firstPts: FIELD_ORIGIN + 0.1, audioOnly: false });
  assert.ok(argValue(args, "-af").startsWith("asetpts='max(PTS,0.1/TB+(N+4096)/SR/TB)',atrim="), argValue(args, "-af"));
  assert.ok(argValue(args, "-af").endsWith(FIELD_TODAY), "the rest of the filter is today's");
  assert.ok(args.includes("-map") && args.includes("0:v:0"), "a muxed run");
});

test("the delay in the labels is the track's: another sample rate or other decode flags change it", () => {
  const flags = Buffer.from(WMA_PRO_PRIVATE, "base64");
  flags.writeUInt16LE(0x06, 14);
  const cases = [["22050 Hz", { ...WMA_PRO, samplingFrequency: 22050 }, 2048],
    ["decode_flags 0x06", { ...WMA_PRO, codecPrivateB64: flags.toString("base64") }, 1024]];
  for (const [name, track, delay] of cases) {
    const filter = argValue(commandOf({ track }), "-af");
    assert.ok(filter.startsWith(`asetpts='max(PTS,0/TB+(N+${delay})/SR/TB)',atrim=`), `${name}: ${filter}`);
  }
});

test("an AAC track, another codec and a WMA Pro track of no first audio packet keep the command they had", () => {
  for (const [name, track, packets] of [["aac", AAC, undefined], ["wmav2", { ...AAC, codecId: "wmav2" }, undefined],
    ["wmapro with no packet", WMA_PRO, []], ["wmapro with a packet of no time", WMA_PRO, [{}]],
    ["wmapro whose time is not finite", WMA_PRO, [{ pts: Number.NaN }]]]) {
    assert.equal(argValue(commandOf({ track, ...(packets ? { packets } : {}) }), "-af"), FIELD_TODAY, name);
  }
});

test("the first packet of a sound given one packet at a time makes the command that of a list makes", () => {
  // A copy cuts at times from its first packet, a transcoder of WMA Pro labels its sound from it.
  for (const options of [{ track: AAC, transcodeAudio: false, timeline: { published: [3132, 3136, 3140] }, endIndex: 1 }, { track: WMA_PRO }]) {
    const packets = [{ pts: FIELD_ORIGIN + 0.1 }, { pts: FIELD_ORIGIN + 0.2 }];
    const { view, asked } = countedPackets(packets);
    assert.deepEqual(commandOf({ ...options, packets: view }), commandOf({ ...options, packets }), options.track.codecId);
    assert.ok(asked.made <= 2 && asked.listed === 0, `${options.track.codecId}: ${JSON.stringify(asked)}`);
  }
});

test("a run that copies its audio has no audio filter, whatever its track", () => {
  for (const track of [AAC, WMA_PRO]) {
    const args = commandOf({ track, transcodeAudio: false });
    assert.equal(args.includes("-af"), false, track.codecId);
    assert.equal(argValue(args, "-c:a"), "copy", track.codecId);
  }
});

test("a WMA Pro run differs from the run of an AAC track in the audio filter only", () => {
  for (const options of [{}, { audioOnly: false }]) {
    const wma = commandOf({ track: WMA_PRO, ...options });
    const aac = commandOf({ track: AAC, ...options });
    assert.notEqual(argValue(wma, "-af"), argValue(aac, "-af"), JSON.stringify(options));
    assert.deepEqual(withoutFilter(wma), withoutFilter(aac), JSON.stringify(options));
  }
});

test("a source timestamp gap after the first timed frame keeps its length in the labels", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ttv-audio-labels-"));
  try {
    const file = path.join(directory, "source.mkv");
    const made = spawnSync(ffmpegBin, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=sample_rate=48000:duration=3",
      "-af", "asetpts=PTS+gte(PTS*TB\\,1)*0.5/TB", "-c:a", "pcm_s16le", file], { windowsHide: true, encoding: "utf8" });
    assert.equal(made.status, 0, made.stderr);
    const frameTimes = filter => {
      const run = spawnSync(ffmpegBin, ["-hide_banner", "-i", file, "-af", `${filter}ashowinfo`, "-f", "null", "-"],
        { windowsHide: true, encoding: "utf8" });
      assert.equal(run.status, 0, run.stderr);
      return [...run.stderr.matchAll(/pts_time:(-?[\d.]+)/g)].map(match => Number(match[1]));
    };
    const filter = argValue(commandOf({ track: WMA_PRO }), "-af");
    const labels = filter.slice(0, filter.indexOf(",atrim=") + 1);
    assert.ok(labels.startsWith("asetpts="), filter);
    const input = frameTimes("");
    const labelled = frameTimes(labels);
    assert.equal(labelled.length, input.length);
    const delay = 4096 / 48000;
    const tolerance = 0.002;
    const jump = input.findIndex(time => time >= 1.4);
    assert.ok(jump > 0 && input[jump - 1] < 1.1, JSON.stringify(input.slice(jump - 2, jump + 2)));
    for (let i = 0; i < jump; i++) assert.ok(Math.abs(labelled[i] - input[i] - delay) < tolerance, `frame ${i}: input ${input[i]}, label ${labelled[i]}`);
    assert.ok(Math.abs(labelled[jump] - input[jump]) < tolerance, `first frame after the jump: input ${input[jump]}, label ${labelled[jump]}`);
  } finally {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith("ttv-audio-labels-"));
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("transcoded audio publishes a complete interval after a source timestamp gap", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ttv-audio-gap-"));
  try {
    const file = path.join(directory, "source.mkv");
    const made = spawnSync(ffmpegBin, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
      "sine=sample_rate=48000:duration=5", "-af", "aselect=not(between(t\\,0.2\\,0.3))", "-c:a", "pcm_s16le", file],
    { windowsHide: true, encoding: "utf8" });
    assert.equal(made.status, 0, made.stderr);
    const bytes = await fs.readFile(file);
    const container = await ContainerFactory.create({ fileSize: bytes.length,
      readRange: async (start, end) => bytes.subarray(start, end + 1) });
    const tracks = await container.readTracks();
    tracks[0].seekPrerollSeconds = 0.5;
    const index = await container.readPacketIndex();
    const grid = [0.224, 4.224];
    const input = new SegmentInputs({ tracks, index }).forInterval({ from: grid[0], to: grid[1], mode: "transcode" });
    assert.equal(input.kind, "result");
    const admitted = await admitInput({ matroskaIdOf, sources: [{ sourceKey: "local", fileIndex: 0, input }], reserve: () => () => {},
      readRanges: async (_source, ranges) => ranges.map(([start, end]) => Buffer.from(bytes.subarray(start, end + 1))) });
    const chunks = [];
    await writeAdmittedInput(admitted, new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done(); } }));
    const command = buildAdmittedCommand({ admittedInput: admitted, timeline: { published: grid }, output: {},
      segmentFormat: fmp4Format, transcodeVideo: false, transcodeAudio: true, audioOnly: true, audioSeparate: false,
      startIndex: 0, endIndex: 0, videoEncoder: softwareDescriptor(), segmentDurationSec: 4 });
    const encoded = spawnSync(ffmpegBin, command.args, { cwd: directory, windowsHide: true, input: Buffer.concat(chunks),
      encoding: "utf8", stdio: ["pipe", "pipe", "pipe", "pipe"] });
    assert.equal(encoded.status, 0, encoded.stderr);
    const name = (await fs.readdir(directory)).find(candidate => candidate.startsWith("making-"));
    assert.ok(name);
    const ranges = fmp4Format.readMediaRanges(await fs.readFile(path.join(directory, name)));
    const judged = judgePiece(fmp4Format, ranges, undefined, { from: grid[0], to: grid[1], requiredKinds: ["soun"] });
    assert.equal(judged.whole, true, JSON.stringify({ judged, ranges }, (_key, value) => typeof value === "bigint" ? String(value) : value));
  } finally {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith("ttv-audio-gap-"));
    await fs.rm(directory, { recursive: true, force: true });
  }
});

for (const transcode of [false, true]) {
  for (const preset of transcode ? ["ultrafast", "veryfast"] : ["ultrafast"]) {
  for (const startIndex of [0, 2]) {
    test(`admitted stdin produces the requested interval: transcode=${transcode}, preset=${preset}, segment=${startIndex}`, async () => {
      const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ttv-admitted-command-"));
      try {
        const file = path.join(directory, "source.mp4");
        const made = spawnSync(ffmpegBin, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=64x64:rate=10",
          "-f", "lavfi", "-i", "sine=sample_rate=48000", "-t", "3", "-c:v", "libx264", "-g", "5", "-keyint_min", "5", "-sc_threshold", "0",
          "-c:a", "aac", file], { windowsHide: true, encoding: "utf8" });
        assert.equal(made.status, 0, made.stderr);
        const bytes = await fs.readFile(file);
        const container = await ContainerFactory.create({ fileSize: bytes.length, readRange: async (a, b) => bytes.subarray(a, b + 1) });
        const tracks = await container.readTracks();
        const index = await container.readPacketIndex();
        const grid = [0, 0.5, 1, 1.5, 2, 2.5, 3];
        const input = new SegmentInputs({ tracks, index }).forInterval({ from: grid[startIndex], to: grid[startIndex + 1], mode: transcode ? "transcode" : "copy" });
        assert.equal(input.kind, "result", JSON.stringify(input));
        const admitted = await admitInput({ matroskaIdOf, sources: [{ sourceKey: "local", fileIndex: 0, input }], reserve: () => () => {},
          readRanges: async (_source, ranges) => ranges.map(([a, b]) => Buffer.from(bytes.subarray(a, b + 1))) });
        const chunks = [];
        const append = startIndex === 2;
        let next = null;
        if (append) {
          const following = new SegmentInputs({ tracks, index }).forInterval({ from: grid[startIndex + 1], to: grid[startIndex + 2], mode: transcode ? "transcode" : "copy" });
          assert.equal(following.kind, "result");
          next = await admitInput({ matroskaIdOf, sources: [{ sourceKey: "local", fileIndex: 0, input: following }], reserve: () => () => {},
            readRanges: async (_source, ranges) => ranges.map(([a, b]) => Buffer.from(bytes.subarray(a, b + 1))) });
        }
        const stdin = new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done(); } });
        await writeAdmittedInput(admitted, stdin, { next: () => { const current = next; next = null; return current; } });
        const command = buildAdmittedCommand({ admittedInput: admitted, timeline: { published: grid, cutGrid: "keyframe" },
          output: { encodeWidth: 64, encodeHeight: 64, outputFps: 10, softwarePreset: preset }, segmentFormat: fmp4Format,
          transcodeVideo: transcode, transcodeAudio: transcode, audioOnly: false, audioSeparate: false,
          startIndex, endIndex: startIndex + (append ? 1 : 0), videoEncoder: softwareDescriptor(), segmentDurationSec: 0.5 });
        assert.equal(command.args.includes("-ss"), false);
        assert.deepEqual(command.args.filter(argument => argument === "-i"), ["-i"]);
        const encoded = spawnSync(ffmpegBin, command.args, { cwd: directory, windowsHide: true, input: Buffer.concat(chunks),
          encoding: "utf8", stdio: ["pipe", "pipe", "pipe", "pipe"] });
        assert.equal(encoded.status, 0, encoded.stderr);
        assert.equal(encoded.stderr, "", "Encoding admitted packets reported an error.");
        const names = (await fs.readdir(directory)).filter(name => name.startsWith("making-"));
        assert.equal(names.length, append ? 2 : 1, JSON.stringify(names));
        const originals = await Promise.all(names.map(name => fs.readFile(path.join(directory, name))));
        if (!transcode) {
          const damaged = Buffer.from(originals[0]);
          let replaced = false;
          walkBoxes(damaged, (type, start) => {
            if (type === "trun" && !replaced) { damaged.writeInt32BE(0, start + 8); replaced = true; }
          });
          assert.equal(replaced, true);
          assert.throws(() => presentationSegment(damaged, null, { from: grid[startIndex], to: grid[startIndex + 1] }), /sample bytes are incomplete/);
        }
        for (const name of names) {
        const segmentIndex = fmp4Format.segmentIndexFromName(fmp4Format.servedNameOf(name));
        const position = names.indexOf(name);
        const segment = presentationSegment(originals[position], originals[position + 1],
          { from: grid[segmentIndex], to: grid[segmentIndex + 1] });
        await fs.writeFile(path.join(directory, name), segment);
        const ranges = fmp4Format.readMediaRanges(segment);
        assert.ok(ranges, "Produced segment declares its media intervals.");
        const through = fmp4Format.producedThroughSeconds(ranges);
        assert.ok(through >= 0.45, JSON.stringify(ranges, (_key, value) => typeof value === "bigint" ? String(value) : value));
        const judged = judgePiece(fmp4Format, ranges, undefined, { from: grid[segmentIndex], to: grid[segmentIndex + 1], requiredKinds: ["vide", "soun"] });
        assert.equal(judged.whole, true, JSON.stringify({ judged, ranges }, (_key, value) => typeof value === "bigint" ? String(value) : value));
        const decoded = spawnSync(ffmpegBin, ["-hide_banner", "-loglevel", "error", "-i", path.join(directory, name), "-f", "null", "pipe:1"],
          { windowsHide: true, encoding: "utf8" });
        assert.equal(decoded.status, 0, decoded.stderr);
        assert.equal(decoded.stderr, "", "Produced segment decodes independently.");
        }
        admitted.release();
      } finally {
        assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
        assert.ok(path.basename(directory).startsWith("ttv-admitted-command-"));
        await fs.rm(directory, { recursive: true, force: true });
      }
    });
  }
  }
}

test("the cuts of copied audio are counted from its first packet", () => {
  const command = buildAdmittedCommand({
    admittedInput: { originSeconds: 10, fingerprint: "a".repeat(64), tracks: [{ track: { type: "audio", samplingFrequency: 48000 },
      packets: countedPackets([{ pts: 10.25 }, { pts: 10.75 }]).view }] },
    timeline: { published: [10, 12, 14] }, output: {}, segmentFormat: fmp4Format,
    transcodeVideo: false, transcodeAudio: false, audioOnly: true, audioSeparate: false,
    startIndex: 0, endIndex: 1, videoEncoder: softwareDescriptor(), segmentDurationSec: 2
  });
  assert.deepEqual(command.cutTimes, [1.75]);
});
