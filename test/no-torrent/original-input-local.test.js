import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import ffmpegBin from "ffmpeg-static";
import { admitOriginalInput } from "../../services/encode/OriginalInput.js";
import { OriginalInputStore } from "../../services/encode/OriginalInputStore.js";
import { openCompletedInputFile } from "../../services/torrent/worker/completed-input-file.js";
import { buildOriginalCommand } from "../../services/encode/source-command.js";
import { handleEncodeInputGet } from "../../routes/encode-input/get.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { judgePiece, leadingSecondsOf } from "../../services/encode/piece-completeness.js";
import { presentationSegment } from "../../services/encode/segment-formats/presentation-segment.js";

// Generated ordinary media and a loopback HTTP server only; no torrent imports.
for (const [bFrames, startIndex, videoIndex = 0, sourceStart = 0, codec = "libx264", rate = "25", cut = 2, final = false, transcodeAudio = false] of [[2, 0], [2, 1], [0, 1], [2, 1, 1], [2, 1, 0, 10], [4, 0, 0, 0, "libx265", "24000/1001", 10.01], [4, 1, 0, 0, "libx265", "24000/1001", 10.01], [4, 1, 0, 0, "libx265", "24000/1001", 10.01, true], [0, 0, 0, 0, "aac", "25", 10.01], [0, 1, 0, 0, "aac", "25", 10.01], [0, 1, 0, 10, "aac", "25", 10.01], [0, 1, 0, 0, "aac", "25", 10.01, false, true]]) test(`original ${codec} track ${videoIndex} preserves interval ${startIndex} with ${bFrames} B-pictures and source start ${sourceStart}, final=${final}, transcodeAudio=${transcodeAudio}`, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ttv95-original-input-"));
  const audioOnly = codec === "aac";
  let input, server;
  try {
    const file = path.join(directory, "input.mkv");
    const generated = spawnSync(ffmpegBin, ["-v", "error", "-f", "lavfi", "-i", audioOnly ? "sine=sample_rate=48000" : `testsrc2=size=64x64:rate=${rate}`,
      ...(videoIndex ? ["-f", "lavfi", "-i", "testsrc2=size=32x32:rate=25", "-map", "0:v", "-map", "1:v"] : []),
      "-t", String(cut * 2 + (final ? 0 : 0.2)), ...(audioOnly ? ["-c:a", codec] : ["-c:v", codec, "-bf", String(bFrames), "-g", String(Math.round(Number(rate.split("/")[0]) / Number(rate.split("/")[1] ?? 1) * cut))]),
      ...(codec === "libx265" ? ["-x265-params", "pools=1:frame-threads=1:scenecut=0:open-gop=1:log-level=error"] : []),
      "-output_ts_offset", String(sourceStart), file], { encoding: "utf8", windowsHide: true });
    assert.equal(generated.status, 0, generated.stderr);
    const bytes = await fs.readFile(file);
    const sources = [{ sourceKey: "generated", fileIndex: 0, timeShiftSeconds: sourceStart,
      input: { original: true, demuxer: "matroska", from: sourceStart + startIndex * cut, fileLength: bytes.length, ranges: [[0, bytes.length - 1]],
        commonRanges: [[0, Math.min(2047, bytes.length - 1)]],
        selections: [{ track: { type: audioOnly ? "audio" : "video", reorderDepth: bFrames }, index: videoIndex }] } }];
    const fromDisk = codec === "libx265" && final;
    const store = new OriginalInputStore();
    const storage = store.acquire(fromDisk ? [] : sources, bytes.length,
      { readRanges: async (_source, ranges) => ranges.map(([start, end]) => Buffer.from(bytes.subarray(start, end + 1))) });
    const files = fromDisk ? new Map([[0, await openCompletedInputFile({ path: file, length: bytes.length }, () => {})]]) : new Map();
    input = await admitOriginalInput({ sources, storage, files });
    input.runTag = "zero";
    server = http.createServer((req, res) => {
      req.params = { token: "1", fileIndex: "0" }; req.raw = req;
      const reply = { raw: res, hijack() { return this; }, code(status) { res.statusCode = status; return this; },
        header(name, value) { res.setHeader(name, value); return this; },
        send(body) { if (body?.pipe) body.pipe(res); else res.end(Buffer.isBuffer(body) ? body : body ? JSON.stringify(body) : undefined); return this; } };
      handleEncodeInputGet(req, reply, { inputOf: () => input });
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const command = buildOriginalCommand({ admittedInput: input, inputToken: 1,
      baseUrl: `http://127.0.0.1:${server.address().port}`, startIndex,
      timeline: { published: [0, cut, cut * 2], cutGrid: "keyframe", sourceStartOf: () => startIndex * cut },
      keyframes: { times: [0, cut, cut * 2].map(time => time + sourceStart) }, audioOnly, audioSeparate: true,
      transcodeAudio, transcodeVideo: false, output: {}, videoEncoder: {},
      segmentFormat: fmp4Format, segmentDurationSec: cut });
    const child = spawn(ffmpegBin, command.args, { cwd: directory, stdio: ["ignore", "ignore", "pipe", "ignore"], windowsHide: true });
    let diagnostics = "";
    child.stderr.on("data", chunk => diagnostics += chunk);
    const timeout = setTimeout(() => child.kill(), 30000);
    const code = await new Promise((resolve, reject) => { child.once("error", reject); child.once("close", resolve); });
    clearTimeout(timeout);
    assert.equal(code, 0, diagnostics);
    assert.equal(diagnostics.trim(), "");
    const raw = await fs.readFile(path.join(directory, `making-zero-${String(startIndex).padStart(5, "0")}.mp4`));
    const followingName = path.join(directory, `making-zero-${String(startIndex + 1).padStart(5, "0")}.mp4`);
    const following = await fs.readFile(followingName).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    // A run reading from a keyframe has no group before it: the first piece's
    // leading pictures, which it cannot make, are removed.
    const partitioned = audioOnly ? raw : presentationSegment(raw, following, { from: startIndex * cut, to: (startIndex + 1) * cut },
      { firstOfRun: startIndex > 0 });
    const coverage = fmp4Format.readMediaRanges(partitioned);
    // The next keyframe's leading pictures end the piece before its cut.
    const lead = !audioOnly && following ? leadingSecondsOf(fmp4Format.readMediaRanges(following)) : 0;
    coverage.nextLeadingSeconds = lead;
    if (!audioOnly) assert.deepEqual(fmp4Format.initVideoSize(fmp4Format.extractInit(raw)), { width: videoIndex ? 32 : 64, height: videoIndex ? 32 : 64 });
    const judged = judgePiece(fmp4Format, coverage, undefined, { from: startIndex * cut, to: (startIndex + 1) * cut, requiredKinds: [audioOnly ? "soun" : "vide"] });
    assert.equal(judged.whole, true, JSON.stringify({ judged, coverage }, (_key, value) => typeof value === "bigint" ? String(value) : value));
    if (!audioOnly) assert.equal(coverage.tracks[0].ranges[0].start, BigInt(Math.round(startIndex * cut * Number(coverage.tracks[0].timescale))));
    if (codec === "libx265") {
      const interval = { from: startIndex * cut, to: (startIndex + 1) * cut, requiredKinds: ["vide"] };
      if (!final) {
        assert.ok(lead > 0, "the next keyframe of the generated open GOP has leading pictures");
        const { nextLeadingSeconds: _span, ...unstated } = coverage;
        assert.equal(judgePiece(fmp4Format, unstated, undefined, interval).whole, false,
          "without the next keyframe's span the piece reads short of its cut");
      } else {
        assert.equal(following, null, "the final interval needs no following file");
      }
      const restored = path.join(directory, "restored.mp4");
      await fs.writeFile(restored, partitioned);
      const until = interval.to - lead - 0.001;
      const hashes = (source) => {
        const decoded = spawnSync(ffmpegBin, ["-v", "error", "-xerror", "-copyts", "-i", source, "-an",
          "-vf", `trim=start=${interval.from}:end=${until}`, "-fps_mode", "passthrough", "-enc_time_base", "1:1000000", "-f", "framemd5", "-"],
          { encoding: "utf8", windowsHide: true });
        assert.equal(decoded.status, 0, decoded.stderr);
        assert.equal(decoded.stderr.trim(), "");
        return decoded.stdout.split(/\r?\n/).filter(line => line && !line.startsWith("#")).map(line => line.split(",").at(-1).trim());
      };
      const expected = hashes(file);
      assert.ok(expected.length > 200, `the interval holds its pictures: ${expected.length}`);
      assert.deepEqual(hashes(restored), expected, "every picture of the piece decodes as the original does, from its keyframe on");
    }
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await input?.release();
    const absolute = path.resolve(directory), temporary = path.resolve(os.tmpdir());
    assert.ok(absolute.startsWith(`${temporary}${path.sep}`) && path.basename(absolute).startsWith("ttv95-original-input-"));
    await fs.rm(absolute, { recursive: true, force: true });
  }
});
