/** Synthetic field-shaped MOV, actual packet-fed FFmpeg and closed-piece publication. No network. */
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import fs, { writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import ffmpegStatic from "ffmpeg-static";
import ffprobe from "@ffprobe-installer/ffprobe";
import { ContainerFactory } from "../../services/media/container/ContainerFactory.js";
import { SegmentInputs } from "../../services/media/SegmentInputs.js";
import { admitInput, writeAdmittedInput } from "../../services/encode/AdmittedInput.js";
import { buildAdmittedCommand } from "../../services/encode/admitted-command.js";
import { mpegtsFormat } from "../../services/encode/segment-formats/mpegts.js";
import { softwareDescriptor } from "../../services/encode/hwaccel.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { SourceFile } from "../../services/media/SourceFile.js";
import { KeyframeTable } from "../../services/media/container/KeyframeTable.js";
import { SegmentStore } from "../../services/storage/segment-store/SegmentStore.js";
import { packetPayload } from "../../services/encode/MatroskaInput.js";
import { cutShiftOf, judgePiece, judgeNeighbors, lacksOnlyItsLeadingPictures } from "../../services/encode/piece-completeness.js";
import { matroskaIdOf } from "./support/codec-lookup.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { box, u32 } from "./helpers/mp4-file.js";
import { asView } from "./helpers/packet-views.js";
import { movieFile } from "./helpers/mp4-movie.js";
import { settle, until } from "./helpers/wait.js";
import { fakeEncodeInputs, uncountedReserve } from "./helpers/admitted-input.js";
import { countedPackets } from "./helpers/packet-tables.js";
import { upTo } from "./helpers/mp4-samples.js";
import { fmp4Format, presentationSegment, proveCopyBoundary } from "./helpers/closed-piece.js";

const FFMPEG = process.env.FFMPEG_BIN || ffmpegStatic;
const FFPROBE = process.env.FFPROBE_BIN || ffprobe.path;
const CLOCK = 11988;
const CUTS = [0, 71600, 121200, 169200, 192000];
const GRID = CUTS.map(tick => tick / CLOCK);
const SYNC = [0, 179, 303, 423, 480];
const LIMIT = 60_000;
const KEY = "source-1:fmt=fmp4:grid=kf@0:video-only:v=0/copy";
// FFmpeg 6 on this development machine normally chooses the H.264
// nominal rate as the track clock; select the recorded field clock explicitly.
// The actual format reader, closure and muxer otherwise remain unchanged.
function formatOnClock(clock) {
  return { ...fmp4Format, explicitTimesMuxerArgs() {
    const args = fmp4Format.explicitTimesMuxerArgs();
    args[args.indexOf("-segment_format_options") + 1] += `:video_track_timescale=${clock}`;
    return args;
  } };
}
const fieldFormat = formatOnClock(1000000);
const nativeFormat = formatOnClock(CLOCK);
const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl"]);

function run(program, args, options = {}) {
  const result = spawnSync(program, args, { timeout: LIMIT, windowsHide: true, encoding: "utf8", ...options });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr);
  return result;
}

function probe(file) {
  const result = run(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_packets", "-show_streams", "-show_data_hash", "sha256",
    "-show_entries", "packet=pts,dts,duration,flags,data_hash,pos,size:stream=time_base", "-of", "json", file]);
  const { packets, streams } = JSON.parse(result.stdout);
  return { packets, clock: Number(streams[0].time_base.split("/")[1]) };
}

/** Rebuild only the two movie sample tables, at the end of the file: mdat and its offsets stay fixed. */
function table(type, values, signed) {
  const runs = [];
  for (const value of values) {
    if (runs.at(-1)?.[1] === value) runs.at(-1)[0]++;
    else runs.push([1, value]);
  }
  const body = Buffer.alloc(8 + 8 * runs.length);
  body[0] = Number(signed);
  body.writeUInt32BE(runs.length, 4);
  for (const [i, [count, value]] of runs.entries()) {
    body.writeUInt32BE(count, 8 + i * 8);
    if (signed) body.writeInt32BE(value, 12 + i * 8);
    else body.writeUInt32BE(value, 12 + i * 8);
  }
  return box(type, body);
}

function rewriteTables(bytes, durations, offsets) {
  const result = [];
  for (let at = 0; at < bytes.length;) {
    const size = bytes.readUInt32BE(at);
    const type = bytes.toString("latin1", at + 4, at + 8);
    assert.ok(size >= 8 && at + size <= bytes.length, type);
    const body = bytes.subarray(at + 8, at + size);
    if (type === "stts") result.push(table(type, durations, false));
    else if (type === "ctts") result.push(table(type, offsets, true));
    else if (CONTAINERS.has(type)) result.push(box(type, rewriteTables(body, durations, offsets)));
    else result.push(bytes.subarray(at, at + size));
    at += size;
  }
  return Buffer.concat(result);
}

async function movie(t, { leading = false, ordered = false } = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ttv-604-field-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const original = path.join(directory, "original.mov");
  run(FFMPEG, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=64x64:rate=2997/100", "-frames:v", "480",
    "-c:v", "libx264", "-bf", ordered ? "0" : "2", "-x264-params", "b-adapt=0:scenecut=0:keyint=10000:min-keyint=1",
    "-force_key_frames", "expr:eq(n,179)+eq(n,303)+eq(n,423)", "-video_track_timescale", String(CLOCK),
    "-movflags", "+negative_cts_offsets", "-f", "mov", original]);
  const before = probe(original);
  assert.equal(before.clock, CLOCK);
  assert.deepEqual(before.packets.flatMap((p, i) => p.flags.includes("K") ? [i] : []), SYNC.slice(0, -1));
  assert.deepEqual(SYNC.slice(0, -1).map(i => before.packets[i].pts), CUTS.slice(0, -1));
  const file = path.join(directory, "field.mov");
  const originalBytes = await readFile(original);
  const pts = before.packets.map(p => p.pts);
  const durations = pts.map(() => 400);
  if (!ordered) {
    pts.splice(300, 7, 120000, 120800, 121600, 121200, 122800, 122000, 121600);
    pts[308] = 122400;
    durations[302] = 1;
    durations[303] = 399;
    if (leading) pts[304] = 120800;
  }
  let dts = 0;
  const offsets = pts.map((p, i) => { const offset = p - dts; dts += durations[i]; return offset; });
  const bytes = ordered ? originalBytes : rewriteTables(originalBytes, durations, offsets);
  await writeFile(file, bytes);
  const source = probe(file);
  assert.equal(source.clock, CLOCK);
  assert.deepEqual(source.packets.map(p => p.data_hash), before.packets.map(p => p.data_hash));
  if (!ordered) {
    // ffprobe reports H.264's nominal packet duration, so read actual decode
    // duration as the difference between adjacent independent probed DTSs.
    const six = source.packets.slice(301, 307).map((p, i) =>
      [i + 302, p.pts, source.packets[302 + i].dts - p.dts, p.flags.includes("K")]);
    assert.deepEqual(six, [[302, 120800, 400, false], [303, 121600, 1, false],
      [304, 121200, 399, true], [305, leading ? 120800 : 122800, 400, false], [306, 122000, 400, false],
      [307, 121600, 400, false]]);
    assert.notEqual(source.packets[302].data_hash, source.packets[306].data_hash);
  }
  const container = await ContainerFactory.create({ fileSize: bytes.length, readRange: async (a, b) => bytes.subarray(a, b + 1) });
  const inputs = new SegmentInputs({ tracks: await container.readTracks(), index: await container.readPacketIndex() });
  async function admit(from, to, alter = null, reserve = uncountedReserve) {
    const input = inputs.forInterval({ from: GRID[from], to: GRID[to], mode: "copy" });
    assert.equal(input.kind, "result", input.reason);
    if (!ordered && from === 1) {
      assert.equal(Math.round(input.tracks[0].packets.at(123).pts * CLOCK), 121600);
      assert.equal(Math.round(input.tracks[0].packets.at(123).duration * CLOCK), 1);
    }
    if (alter) {
      const packets = [...input.tracks[0].packets];
      alter(packets);
      input.tracks[0] = { ...input.tracks[0], packets: asView(packets) };
    }
    const admitted = await admitInput({ matroskaIdOf, sources: [{ sourceKey: "source-1", fileIndex: 0, input }], reserve,
      readRanges: async (_source, ranges) => ranges.map(([a, b]) => Buffer.from(bytes.subarray(a, b + 1))) });
    assert.equal(admitted.kind, "result", admitted.reason);
    return admitted;
  }
  return { directory, source, admit, leading, ordered };
}

// A module that does not load leaves every other check of this file to run.
const { copiedPictureEvidence } = await import("../../services/encode/copied-picture-evidence.js").catch(() => ({}));

/** The evidence of an admitted input's picture: attached to it, then given each packet as the writer gives it. */
function evidenceOf(admitted, options) {
  const tracks = admitted.tracks.map(input => {
    if (input.track.type !== "video" || input.shown) return input;
    const packets = [...input.packets];
    return { ...input, shown: { from: Math.min(...packets.map(p => p.pts)), to: Math.max(...packets.map(p => p.pts + p.duration)) } };
  });
  const evidence = copiedPictureEvidence({ ...admitted, tracks, attachEvidence() {} }, options);
  const video = tracks.find(input => input.track.type === "video");
  if (!evidence) return evidence;
  for (const packet of video.packets) {
    try {
      const slices = packetPayload(video, packet, admitted.readPacketSlices(video, packet));
      for (const _part of evidence.parts(packet, slices, options.origin));
    } catch {
      break;
    }
  }
  return evidence;
}

/** Independent source hashes and output clock, read from real mux bytes. */
async function checkPiece(file, source, index, originIndex = index) {
  const actual = probe(file);
  const expected = source.packets.slice(SYNC[index], SYNC[index + 1]);
  assert.deepEqual(actual.packets.map(p => p.data_hash), expected.map(p => p.data_hash), "decode-order picture identities");
  assert.deepEqual(actual.packets.map(p => p.flags.includes("K")), expected.map(p => p.flags.includes("K")));
  assert.equal(actual.clock, 1000000);
  const raw = fmp4Format.readMediaRanges(await readFile(file));
  assert.equal(raw.tracks[0].timescale, 1000000n);
  const runOrigin = Math.min(...source.packets.slice(SYNC[originIndex], SYNC[originIndex + 1]).map(p => p.pts));
  const originMicros = Math.round(runOrigin / CLOCK * 1000000);
  const pts = expected.map(p => originMicros + Math.round((p.pts - runOrigin) / CLOCK * 1000000));
  // Fragment edit position on the field clock has a one-tick uncertainty.
  // The actual duplicate right-hand stamp in the combined mux differs by +1.
  assert.ok(raw.tracks[0].positionErrorTicks <= 1n);
  for (const [i, p] of actual.packets.entries()) assert.ok(Math.abs(p.pts - pts[i]) <= Number(raw.tracks[0].positionErrorTicks),
    `sample ${i} has PTS ${p.pts}; expected ${pts[i]} on the output clock`);
  if (index === 1 && expected.at(-1).pts === 121600) {
    const excursion = raw.tracks[0].ranges.at(-1);
    assert.deepEqual(excursion, { start: 10143477n, end: 10143560n, frame: 33367n }, "the single isolated 1/11988s sample has exactly the field mux placement/duration");
  }
  return raw;
}

/** FFmpeg 6 uses explicit media type and pkt_* fields; 7/8 use the
 * video output stream log name and pts/dts. Both are emitted only after
 * monotonic DTS repair in fftools/ffmpeg_mux.c. */
function muxTraceOf(stderr) {
  const traces = [];
  for (const line of stderr.split(/\r?\n/)) {
    const match = /muxer <- type:video pkt_pts:(-?\d+) pkt_pts_time:\S+ pkt_dts:(-?\d+) pkt_dts_time:\S+ duration:(\d+)\b/.exec(line) ??
      /\[vost#\d+:\d+\/copy @ [^\]]+\] muxer <- pts:(-?\d+) pts_time:\S+ dts:(-?\d+) dts_time:\S+ duration:(\d+)\b/.exec(line);
    if (match) {
      const [, pts, dts, duration] = match;
      traces.push({ pts: BigInt(pts), dts: BigInt(dts), duration: BigInt(duration) });
    }
  }
  return traces;
}

test("post-repair mux trace keeps exact video packet timestamps in both FFmpeg 6 and 7/8 log layouts", () => {
  const expected = [{ pts: 1001n, dts: -2n, duration: 33367n }, { pts: -1n, dts: 999n, duration: 1n }];
  const layouts = [
    [
      "demuxer -> ist_index:0 type:video pkt_pts:0 pkt_pts_time:0 pkt_dts:0 pkt_dts_time:0 duration:40",
      "muxer <- type:audio pkt_pts:777 pkt_pts_time:0.000777 pkt_dts:777 pkt_dts_time:0.000777 duration:1 duration_time:0.000001 size:12",
      "muxer <- type:video pkt_pts:1001 pkt_pts_time:0.001001 pkt_dts:-2 pkt_dts_time:-0.000002 duration:33367 duration_time:0.033367 size:42",
      "muxer <- type:video pkt_pts:-1 pkt_pts_time:-0.000001 pkt_dts:999 pkt_dts_time:0.000999 duration:1 duration_time:0.000001 size:42"
    ],
    [
      "[vist#0:0/h264 @ 0x1234] demuxer -> pts:0 pts_time:0 dts:0 dts_time:0 duration:40",
      "[aost#0:1/copy @ 0x2345] muxer <- pts:777 pts_time:0.000777 dts:777 dts_time:0.000777 duration:1 duration_time:0.000001 size:12 latency(N/A)",
      "[vost#0:0/copy @ 0x1234] muxer <- pts:1001 pts_time:0.001001 dts:-2 dts_time:-0.000002 duration:33367 duration_time:0.033367 size:42 latency(total: 0.1ms)",
      "[vost#0:0/copy @ 0x1234] muxer <- pts:-1 pts_time:-0.000001 dts:999 dts_time:0.000999 duration:1 duration_time:0.000001 size:42 latency(N/A)"
    ]
  ];
  for (const lines of layouts) assert.deepEqual(muxTraceOf(lines.join("\n")), expected);
});

/** Actual command over a combined admitted input, or successive packet portions. */
async function mux(movie_, from, to, { successive = false, eof = false, alter = null, format = fieldFormat, shiftSeconds = 0, onMuxTrace = null } = {}) {
  const directory = await mkdtemp(path.join(movie_.directory, "mux-"));
  const admission = await movie_.admit(from, successive || eof ? from + 1 : to, alter);
  const command = buildAdmittedCommand({ admittedInput: admission, timeline: { published: GRID, cutGrid: "keyframe" }, output: {},
    segmentFormat: format, transcodeVideo: false, transcodeAudio: false, audioOnly: false, audioSeparate: true,
    startIndex: from, endIndex: to - 1, videoEncoder: softwareDescriptor(), segmentDurationSec: 4 });
  if (shiftSeconds) {
    const index = command.args.indexOf("-output_ts_offset") + 1;
    command.args[index] = (Number(command.args[index]) + shiftSeconds).toFixed(6);
  }
  const chunks = [];
  let next = from + 1;
  await writeAdmittedInput(admission, new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done(); } }),
    successive ? { next: () => next < to ? movie_.admit(next, ++next) : null } : {});
  if (onMuxTrace) {
    command.args[command.args.indexOf("-loglevel") + 1] = "info";
    command.args.unshift("-debug_ts");
  }
  const result = run(FFMPEG, command.args, { cwd: directory, input: Buffer.concat(chunks), stdio: ["pipe", "pipe", "pipe", "pipe"],
    ...(onMuxTrace ? { env: { ...process.env, AV_LOG_FORCE_NOCOLOR: "1" } } : {}) });
  if (onMuxTrace) onMuxTrace(muxTraceOf(result.stderr));
  const names = (await readdir(directory)).filter(name => name.startsWith("making-")).sort();
  assert.deepEqual(String(result.output[3]).split("\n").filter(Boolean), names);
  assert.equal(names.length, eof ? 1 : to - from);
  return names.map(name => path.join(directory, name));
}

/** The real run's closed-piece callback and store are used; only availability is supplied by the test. */
function actualTracks(coverage) {
  return coverage.tracks.map(({ id, kind, timescale, productionFrame, positionErrorTicks, firstSampleStart, ranges }) =>
    ({ id, kind, timescale, productionFrame, positionErrorTicks, firstSampleStart, ranges }));
}
function publisher(t, movie_, existingStore = null, format = fieldFormat, specParams = {}, grid = GRID, reserve = undefined) {
  const ready = new Map();
  const originalMedia = new Map();
  const inputs = { ...fakeEncodeInputs(), withdrawUnplaced() {}, roadFrom: () => Infinity };
  inputs.take = (_output, index) => {
    const result = ready.get(index) ?? null;
    ready.delete(index);
    return result;
  };
  const { manager, store, cleanup } = managerWithOwnStore({ planless: true, encodeInputs: inputs, ffmpegBin: FFMPEG, videoEncoder: softwareDescriptor(),
    segmentDurationSec: 4, ...(existingStore ? { segmentStore: existingStore } : {}) });
  t.after(async () => { await manager.lifecycle.disposeAll(); cleanup(); });
  const session = outputOn(manager, { id: "6040000000000001", key: KEY,
    spec: outputSpec({ cutGrid: "keyframe", audioSeparate: true, ...specParams }),
    timeline: new Timeline({ boundaries: grid, cutGrid: "keyframe" }), segmentCount: GRID.length - 1, segmentFormat: format,
    file: new SourceFile({ sourceKey: "source-1", fileIndex: 0, name: "field.mov" }).learn({ durationSeconds: GRID.at(-1) }),
    keyframes: new KeyframeTable().learn({ times: GRID.slice(0, -1), format: "mp4" }) });
  manager.encodeOrchestrator.setSegmentCount(KEY, GRID.length - 1);
  return {
    store, session, manager,
    async make(from, to, { append = false, alteredBytes = null, observeRun = null } = {}) {
      for (let i = from; i <= (append ? to : from); i++) ready.set(i, await movie_.admit(i, i + 1, null, reserve));
      manager.encodeOrchestrator.notePriorityMap(KEY, [{ from, to, priority: 1, withinSeconds: 0 }]);
      const originalRead = store.closedBytesOf.bind(store);
      const originalPublish = store.publish.bind(store);
      const publish = t.mock.method(store, "publish", (key, name, usedFormat, options) => {
        const raw = Buffer.from(options?.bytes ?? originalRead(key, name));
        const result = originalPublish(key, name, usedFormat, options);
        if (result) {
          const index = usedFormat.segmentIndexFromName(result);
          const file = path.join(movie_.directory, `original-${session.id}-${index}.mp4`);
          writeFileSync(file, raw);
          originalMedia.set(index, { raw, file });
        }
        return result;
      });
      if (alteredBytes) store.closedBytesOf = (key, name) => {
        const changed = typeof alteredBytes === "function" ? alteredBytes(name) : alteredBytes;
        if (!changed) return originalRead(key, name);
        writeFileSync(path.join(store.directoryFor(key), name), changed);
        return changed;
      };
      try {
        const run_ = manager.encodeRuns.makeRunOrRefusal(KEY, from, to, "synthetic field copy");
        assert.equal(run_.refused, undefined, run_.refused);
        observeRun?.(run_);
        // Adopt just as the real planner does, with FFmpeg closure reported through pipe:3.
        manager.encodeOrchestrator.adopt(KEY, run_);
        await once(run_.process, "close");
      } finally {
        publish.mock.restore();
        store.closedBytesOf = originalRead;
        for (const input of ready.values()) input.release();
        ready.clear();
      }
      return store.provenNumbers(KEY);
    },
    ranges(index) {
      return manager.encodeRuns.finishedMediaRangesOf(session, index);
    },
    raw(index) { return originalMedia.get(index).raw; },
    mediaFile(index) { return originalMedia.get(index).file; },
    file(index) {
      return store.pathOf(KEY, index);
    }
  };
}

test("the field-shaped preceding piece is published after EOF of its single admitted input and shares its exact excursion with its adjacent pieces", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const p = publisher(t, source);
  assert.deepEqual(await p.make(0, 0), [0], "the earlier ordinary neighbor is published");
  assert.deepEqual(await p.make(1, 2), [0, 1], "the extended command closes the preceding piece when stdin ends, with its one-tick excursion");
  assert.deepEqual(await p.make(2, 2), [0, 1, 2], "the next run accepts the actual shared-cut overlap");
  for (const i of [0, 1, 2]) {
    const actual = await checkPiece(p.mediaFile(i), source.source, i);
    assert.deepEqual(actualTracks(p.ranges(i)), actualTracks(actual), "publication retains actual sample ranges");
  }
});

test("publishing the following piece first does not refuse the preceding proved excursion", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const p = publisher(t, source);
  const combined = await mux(source, 1, 3);
  const [left, right] = await Promise.all(combined.map(async file => fmp4Format.readMediaRanges(await readFile(file)).tracks[0]));
  assert.equal(left.ranges.at(-1).end - right.ranges[0].start, 33450n);
  assert.equal(left.productionFrame, 33367n);
  assert.equal(right.productionFrame, 33367n);
  assert.deepEqual(await p.make(2, 2, { alteredBytes: await readFile(combined[1]) }), [2]);
  assert.deepEqual(await p.make(1, 1), [1, 2], "the overlap is independent of publication order");
  assert.deepEqual(await p.make(0, 0), [0, 1, 2]);
});

test("successive admitted packet inputs publish their distinct pieces and match a combined real mux", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const combined = await mux(source, 1, 3);
  const successive = await mux(source, 1, 3, { successive: true });
  for (const [offset, file] of combined.entries()) {
    await checkPiece(file, source.source, offset + 1, 1);
    await checkPiece(successive[offset], source.source, offset + 1, 1);
  }
  const p = publisher(t, source);
  assert.deepEqual(await p.make(1, 2, { append: true }), [1, 2], "both pieces from the appended input run are published");
  for (const i of [1, 2]) await checkPiece(p.mediaFile(i), source.source, i, 1);
});

test("an omitted excursion is rejected even though its actual closed output passes ordinary interval geometry", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const [file] = await mux(source, 1, 2, { alter: packets => packets.pop() });
  const raw = await readFile(file);
  const ranges = fmp4Format.readMediaRanges(raw);
  assert.equal(judgePiece(fmp4Format, ranges, undefined, { from: GRID[1], to: GRID[2], requiredKinds: ["vide"] }).whole,
    true, "omitting the excursion really evades the ordinary check");
  const p = publisher(t, source);
  assert.deepEqual(await p.make(1, 1, { alteredBytes: raw }), [], "a geometrically valid but incomplete slice is not published");
});

test("adoption by a fresh store keeps the preceding proved excursion available when the following piece closes", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const first = publisher(t, source);
  assert.deepEqual(await first.make(1, 1), [1], "the prior process published the complete slice");
  const actual = await checkPiece(first.mediaFile(1), source.source, 1);
  const adopted = new SegmentStore({ root: first.store.root });
  assert.equal(adopted.adoptWhatSurvived(key => key === KEY ? fieldFormat : null).adopted, 1);
  assert.deepEqual(adopted.provenNumbers(KEY), [1]);
  const next = publisher(t, source, adopted);
  assert.deepEqual(actualTracks(next.ranges(1)), actualTracks(actual));
  const [, following] = await mux(source, 1, 3);
  assert.deepEqual(await next.make(2, 2, { alteredBytes: await readFile(following) }), [1, 2], "re-read neighboring proof still explains the shared overlap");
});

test("leading reordered pictures of a subsequent packet slice are preserved rather than clipping their actual range", { timeout: LIMIT }, async t => {
  const source = await movie(t, { leading: true });
  const combined = await mux(source, 1, 3);
  const check = await checkPiece(combined[1], source.source, 2, 1);
  assert.ok(check.tracks[0].ranges[0].start < 10110110n);
  const p = publisher(t, source);
  assert.deepEqual(await p.make(1, 2, { append: true }), [1, 2], "both sides of the reordered cut publish");
  const raw = await checkPiece(p.mediaFile(2), source.source, 2, 1);
  assert.ok(raw.tracks[0].ranges[0].start < 10110110n, "the admitted leading sample presents before the cut");
  assert.deepEqual(actualTracks(p.ranges(2)), actualTracks(raw));
});

test("ordinary ordered packet copy still reaches the published cut without exceptional evidence", { timeout: LIMIT }, async t => {
  const source = await movie(t, { ordered: true });
  const p = publisher(t, source);
  assert.deepEqual(await p.make(1, 2, { append: true }), [1, 2]);
  for (const i of [1, 2]) await checkPiece(p.mediaFile(i), source.source, i, 1);
});

for (const [name, alter] of [
  ["a repeated sample identity", packets => { packets[40] = { ...packets[40], ranges: packets[39].ranges }; }],
  ["an extra decoded sample", packets => { packets.splice(41, 0, { ...packets[40], pts: packets[40].pts + 1 / CLOCK }); }],
  ["a replacement sample identity", packets => { packets[40] = { ...packets[40], ranges: packets[90].ranges }; }],
  ["the wrong decode order", packets => {
    const a = packets[40].ranges, b = packets[41].ranges;
    packets[40] = { ...packets[40], ranges: b };
    packets[41] = { ...packets[41], ranges: a };
  }],
  ["an excursion with an incorrect presentation timestamp", packets => {
    packets[123] = { ...packets[123], pts: 121200 / CLOCK };
  }]
]) {
  test(`the admitted slice rejects ${name} even on a clock where range geometry alone passes`, { timeout: LIMIT }, async t => {
    const source = await movie(t);
    const [file] = await mux(source, 1, 2, { alter, format: nativeFormat });
    const candidate = await readFile(file);
    const actual = probe(file).packets;
    const expected = source.source.packets.slice(SYNC[1], SYNC[2]);
    if (name === "an extra decoded sample") assert.equal(actual.length, expected.length + 1);
    else if (name === "an excursion with an incorrect presentation timestamp") {
      assert.deepEqual(actual.map(packet => packet.data_hash), expected.map(packet => packet.data_hash));
      assert.notEqual(actual.at(-1).pts, expected.at(-1).pts);
    } else {
      assert.equal(actual.length, expected.length);
      assert.notDeepEqual(actual.map(packet => packet.data_hash), expected.map(packet => packet.data_hash));
    }
    const ranges = fmp4Format.readMediaRanges(candidate);
    assert.equal(judgePiece(fmp4Format, ranges, undefined, { from: GRID[1], to: GRID[2], requiredKinds: ["vide"] }).whole,
      true, "ordinary geometry alone accepts this changed candidate");
    const p = publisher(t, source, null, nativeFormat);
    assert.deepEqual(await p.make(1, 1, { alteredBytes: candidate }), [], "wrong admitted sample cannot authorize publication");
  });
}

test("unbacked mdat sample bytes cannot prove the admitted exception even if trun declares complete sample ranges", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const [file] = await mux(source, 1, 2, { format: nativeFormat });
  const raw = await readFile(file);
  const { packets } = probe(file);
  const last = packets.at(-1);
  const end = Number(last.pos) + Number(last.size);
  assert.ok(end <= raw.length);
  const incomplete = raw.subarray(0, end - 1);
  const p = publisher(t, source, null, nativeFormat);
  assert.deepEqual(await p.make(1, 1, { alteredBytes: incomplete }), [], "not all claimed sample bytes exist");
});

test("the excursion's incorrect duration cannot be hidden inside the ordinary frame allowance", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const [file] = await mux(source, 1, 2, { alter: packets => { packets[123] = { ...packets[123], duration: 0.000001 }; } });
  const candidate = await readFile(file);
  const actual = fmp4Format.readMediaRanges(candidate);
  assert.deepEqual(actual.tracks[0].ranges.at(-1), { start: 10143477n, end: 10143478n, frame: 33367n });
  assert.equal(judgePiece(fmp4Format, actual, undefined, { from: GRID[1], to: GRID[2], requiredKinds: ["vide"] }).whole, true);
  const p = publisher(t, source);
  assert.deepEqual(await p.make(1, 1, { alteredBytes: candidate }), [], "a wrong duration cannot authorize publication");
});

/** Remove the real fragment's explicit first-sample sync flag while keeping
 * its data, durations and composition offsets intact. */
function markFirstPictureNonSync(bytes) {
  const copy = Buffer.from(bytes);
  let changed = false;
  function walk(start, end) {
    for (let at = start; at + 8 <= end;) {
      const size = copy.readUInt32BE(at);
      assert.ok(size >= 8 && at + size <= end);
      const type = copy.toString("latin1", at + 4, at + 8), body = at + 8;
      if (type === "moof" || type === "traf") walk(body, at + size);
      if (type === "trun" && !changed) {
        const flags = copy.readUInt32BE(body) & 0xffffff;
        assert.ok(flags & 4, "the first picture has an explicit sample flag");
        const offset = body + 8 + (flags & 1 ? 4 : 0);
        const first = copy.readUInt32BE(offset);
        assert.equal(first & 0x10000, 0, "the first picture was sync");
        copy.writeUInt32BE(first | 0x10000, offset);
        changed = true;
      }
      at += size;
    }
  }
  walk(0, copy.length);
  assert.ok(changed);
  return copy;
}

test("a missing sync flag on the admitted sync picture is rejected without changing its presentation geometry", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const [file] = await mux(source, 1, 2, { format: nativeFormat });
  const raw = await readFile(file);
  const candidate = markFirstPictureNonSync(raw);
  assert.deepEqual(fmp4Format.readMediaRanges(candidate), fmp4Format.readMediaRanges(raw));
  const p = publisher(t, source, null, nativeFormat);
  assert.deepEqual(await p.make(1, 1, { alteredBytes: candidate }), [], "the declared sync identity differs from admission");
});

test("old geometry-only storage cannot by itself authorize an excessive shared-cut overlap", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const [file] = await mux(source, 1, 2);
  const p = publisher(t, source);
  const raw = await readFile(file);
  const name = "making-old-00001.mp4";
  await writeFile(path.join(p.store.directoryFor(KEY), name), raw);
  assert.ok(p.store.publish(KEY, name, fieldFormat, { mediaRanges: fmp4Format.readMediaRanges(raw) }));
  const left = fmp4Format.readMediaRanges(raw);
  const [, following] = await mux(source, 1, 3);
  const bytes = await readFile(following);
  const right = fmp4Format.readMediaRanges(bytes);
  assert.equal(judgeNeighbors(left, right).whole, false);
  assert.deepEqual(await p.make(2, 2, { alteredBytes: bytes }), [1], "the existing unproved overhang cannot excuse the next piece");
});

for (const [direction, shiftSeconds] of [["gap", -0.2], ["overlap", 0.2]]) {
  test(`an already stored piece with a real unexplained ${direction} does not authorize publishing its neighbor`, { timeout: LIMIT }, async t => {
    const source = await movie(t);
    const [file] = await mux(source, 1, 2, { shiftSeconds });
    const raw = await readFile(file);
    const p = publisher(t, source);
    const name = "making-old-00001.mp4";
    await writeFile(path.join(p.store.directoryFor(KEY), name), raw);
    assert.ok(p.store.publish(KEY, name, fieldFormat, { mediaRanges: fmp4Format.readMediaRanges(raw) }));
    const [, following] = await mux(source, 1, 3);
    const bytes = await readFile(following);
    assert.equal(judgeNeighbors(fmp4Format.readMediaRanges(raw), fmp4Format.readMediaRanges(bytes)).whole, false);
    assert.deepEqual(await p.make(2, 2, { alteredBytes: bytes }), [1]);
  });
}

test("proof kept with a published piece cannot authorize a different piece's shifted media", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const proven = publisher(t, source);
  assert.deepEqual(await proven.make(1, 1), [1], "the source slice is legitimately proved");
  const [wrong] = await mux(source, 1, 2, { shiftSeconds: 0.2 });
  const shifted = await readFile(wrong);
  const p = publisher(t, source);
  const name = "making-wrong-00001.mp4";
  await writeFile(path.join(p.store.directoryFor(KEY), name), shifted);
  // Transplant the published evidence while substituting different actual
  // ranges. Neither storage nor a source hash alone can authorize that media.
  const ranges = { ...proven.ranges(1), ...fmp4Format.readMediaRanges(shifted) };
  assert.equal(p.store.publish(KEY, name, fieldFormat, { mediaRanges: ranges }), null);
  assert.deepEqual(p.store.provenNumbers(KEY), []);
});

/** Independently stated canonical access units and clocks for proof's unit
 * boundary. The real mux cases above verify that its adapter supplies these
 * same sample facts; here each fact can be varied without changing another. */
function proofFixture() {
  const ticks = [1_000_000, 950_000, 1_980_000, 1_999_999];
  const lengths = [40_000, 100000.4, 40000.4, 1.6];
  const packets = ticks.map((pts, i) => ({ pts: pts / 1e6, duration: lengths[i] / 1e6,
    keyframe: i === 0, ranges: [[i * 5, i * 5 + 4]] }));
  const admitted = { tracks: [{ track: { type: "video", packetFraming: "annex-b" }, packets }],
    readPacketSlices: (_input, packet) => [Buffer.from([0, 0]), Buffer.from([1, 0x65, packet.ranges[0][0] + 1])] };
  const expected = evidenceOf(admitted, { from: 1, to: 2, origin: 0.95, index: 1, address: KEY, run: "proof", hasNextCut: true });
  const samples = ticks.map((start, i) => ({ start: BigInt(start), duration: [40000n, 100001n, 40001n, 2n][i],
    sync: i === 0, bytes: Buffer.from([0, 0, 0, 2, 0x65, i * 5 + 1]) }));
  const tracks = [{ id: 1, kind: "vide", timescale: 1000000n, positionErrorTicks: 0n,
    productionFrame: 100001n, ranges: [{ start: 950000n, end: 1050001n, frame: 100001n }, { start: 1980000n, end: 2020001n, frame: 100001n }] }];
  const candidate = { id: 1, timescale: 1000000n, samples };
  const prove = (actual = candidate, ranges = { tracks }, evidence = expected) =>
    proveCopyBoundary({ readCopySamples: () => actual }, Buffer.from("closed synthetic unit"), ranges, evidence);
  return { admitted, candidate, tracks, prove };
}

test("canonical framing matches ordered admitted payloads across slice boundaries and both excursions", () => {
  const { prove } = proofFixture();
  const result = prove();
  assert.equal(result.reason, undefined);
  assert.equal(result.count, 4);
  assert.equal(result.proof.before, "50000");
  assert.equal(result.proof.after, "20001");
});

test("the evidence of a copied piece is taken from a view of its packets, with no list made of them", () => {
  const { admitted } = proofFixture();
  const [video] = admitted.tracks;
  const options = { from: 1, to: 2, origin: 0.95, index: 1, address: KEY, run: "proof", hasNextCut: true };
  const { view, asked } = countedPackets(video.packets);
  const records = evidence => upTo(evidence.count).map(place => evidence.at(place));
  assert.deepEqual(records(evidenceOf({ ...admitted, tracks: [{ ...video, packets: view }] }, options)),
    records(evidenceOf(admitted, options)));
  assert.equal(asked.listed, 0, "lists made of the view");
});

test("sample count rejects an extra final record even when every expected record still matches", () => {
  const { candidate, prove } = proofFixture();
  const extra = { ...candidate, samples: [...candidate.samples, candidate.samples[3]] };
  assert.match(prove(extra).reason, /^copy-boundary-sample-count/);
});

test("clock declarations cannot expand the source placement allowance or change track identity", () => {
  const { candidate, tracks, prove } = proofFixture();
  for (const [change, reason] of [[{ positionErrorTicks: 2n }, "copy-boundary-edit-clock"], [{ positionErrorTicks: -1n }, "copy-boundary-edit-clock"],
    [{ timescale: 999999n }, "copy-boundary-track-clock"], [{ id: 2 }, "copy-boundary-track-clock"]]) {
    assert.equal(prove(candidate, { tracks: [{ ...tracks[0], ...change }] }).reason, reason);
  }
  const changed = { ...candidate, samples: candidate.samples.map((s, i) => i === 1 ? { ...s, start: s.start + 2n } : s) };
  assert.equal(prove(changed, { tracks: [{ ...tracks[0], positionErrorTicks: 1n }] }).reason, "copy-boundary-sample-position");
});

test("interior rounding uses at most the two measured neighboring durations but last sample uses rounded BlockDuration", () => {
  const { candidate, prove } = proofFixture();
  for (const [index, duration] of [[1, 100002n], [2, 39999n], [3, 1n]]) {
    const changed = { ...candidate, samples: candidate.samples.map((s, i) => i === index ? { ...s, duration } : s) };
    assert.match(prove(changed).reason, new RegExp(`^copy-boundary-sample-duration: #${index} `));
  }
});

test("required excursion cannot become ordinary when canonical payload identity is unavailable", () => {
  const { admitted, prove } = proofFixture();
  const bad = { ...admitted, readPacketSlices: () => [Buffer.from([1, 2, 3, 4, 5])] };
  const expected = evidenceOf(bad, { from: 1, to: 2, origin: 0.95, index: 1, address: KEY, run: "proof", hasNextCut: true });
  assert.equal(prove(undefined, undefined, expected).reason, "copy-boundary-source-identity-unavailable");
});

test("range extrema must match the validated excursion and cannot be supplied by another media reading", () => {
  const { candidate, tracks, prove } = proofFixture();
  for (const change of [{ start: 949999n }, { end: 2020002n }]) {
    const ranges = tracks[0].ranges.map((range, i) => (change.start !== undefined ? i === 0 : i === 1) ? { ...range, ...change } : range);
    assert.equal(prove(candidate, { tracks: [{ ...tracks[0], ranges }] }).reason, "copy-boundary-range-mismatch");
  }
});

test("a packet crossing the cut by duration alone or leading presentation alone requires proof, including ordinary geometry", () => {
  const { admitted } = proofFixture();
  const cases = [
    { packets: [admitted.tracks[0].packets[0], admitted.tracks[0].packets[2]], count: 2 },
    { packets: [admitted.tracks[0].packets[0], admitted.tracks[0].packets[1]], count: 2 }
  ];
  for (const { packets, count } of cases) {
    const one = { ...admitted, tracks: [{ ...admitted.tracks[0], packets }] };
    const evidence = evidenceOf(one, { from: 1, to: 2, origin: 0.95, index: 1, address: KEY, run: "proof", hasNextCut: true });
    assert.equal(evidence?.count, count);
    assert.match(proveCopyBoundary({ readCopySamples: () => ({ samples: [] }) }, Buffer.alloc(0), null, evidence).reason,
      /^copy-boundary-sample-count/);
  }
});

test("output rescaling separately rounds the Matroska stamp and run origin rather than rounding their sum", () => {
  const packet = { pts: 1.0002, duration: 0.001, keyframe: true, ranges: [[0, 0]] };
  const bytes = Buffer.from([7]);
  const admitted = { tracks: [{ track: { type: "video" }, packets: [packet] }], readPacketSlices: () => [bytes] };
  const expected = evidenceOf(admitted, { from: 1, to: 1.001, origin: 0.9996, index: 1, address: KEY, run: "proof", hasNextCut: true });
  const actual = { id: 1, timescale: 1000n, samples: [{ start: 1001n, duration: 1n, sync: true, bytes }] };
  const tracks = [{ id: 1, kind: "vide", timescale: 1000n, positionErrorTicks: 0n, ranges: [{ start: 1001n, end: 1002n, frame: 1n }] }];
  const result = proveCopyBoundary({ readCopySamples: () => actual }, bytes, { tracks }, expected);
  assert.equal(result.reason, undefined);
  assert.equal(result.proof.after, "1");
});

function junction() {
  const shared = { address: KEY, rightIndex: 2, cut: 2, grid: [0, 1, 2, 3] };
  const left = { tracks: [{ id: 1, kind: "vide", timescale: 1000n, productionFrame: 40n,
    ranges: [{ start: 1000n, end: 2150n, frame: 40n }] }] };
  const right = { tracks: [{ id: 1, kind: "vide", timescale: 10000n, productionFrame: 300n,
    ranges: [{ start: 19500n, end: 30000n, frame: 300n }] }] };
  const leftStarts = [...Array.from({ length: 28 }, (_, i) => 1000n + BigInt(i) * 40n), 2110n];
  const rightStarts = [20000n, ...Array.from({ length: 35 }, (_, i) => 19500n + BigInt(i) * 300n)];
  for (const [coverage, index, from, to, run, sampleStarts, lengths] of [
    [left, 1, 1, 2, "left", leftStarts, leftStarts.map(() => 40n)],
    [right, 2, 2, 3, "right", rightStarts, rightStarts.map(() => 300n)]
  ]) {
    const track = coverage.tracks[0];
    const samples = sampleStarts.map((start, i) => ({ start, duration: lengths[i], sync: i === 0, bytes: Buffer.from([i + 1]) }));
    const packets = samples.map((sample, i) => ({ pts: Number(sample.start) / Number(track.timescale), duration: Number(sample.duration) / Number(track.timescale),
      keyframe: sample.sync, ranges: [[i, i]] }));
    const admitted = { tracks: [{ track: { type: "video" }, packets }], readPacketSlices: (_input, packet) => [samples[packet.ranges[0][0]].bytes] };
    const evidence = evidenceOf(admitted, { from, to, origin: from > 1 ? 1.95 : 1, index, address: KEY, run, hasNextCut: true });
    const result = proveCopyBoundary({ readCopySamples: () => ({ id: track.id, timescale: track.timescale, samples }) }, Buffer.from(run), coverage, evidence);
    assert.ok(result.proof, result.reason);
    coverage.copyBoundaryProof = result.proof;
  }
  return { left, right, shared };
}

test("both exact shared-cut excursions explain signed overlap across different output clocks", () => {
  const { left, right, shared } = junction();
  assert.deepEqual(judgeNeighbors(left, right, shared), { whole: true, explained: "2000000", residual: "0", clock: "10000000" });
});

test("unknown, borrowed or mismatched proof fields do not explain a real shared-cut overlap", () => {
  const invalid = [{ version: 2 }, { address: "another-output" }, { index: 0 }, { run: null }, { id: 2 },
    { timescale: "1001" }, { first: "1001" }, { last: "2151" }, { toMicros: 1999999 }, { after: "151" }, { after: "-150" }];
  for (const change of invalid) {
    const { left, right, shared } = junction();
    Object.assign(left.copyBoundaryProof, change);
    assert.equal(judgeNeighbors(left, right, shared).whole, false, JSON.stringify(change));
  }
  const { left, right, shared } = junction();
  // Even correctly bound proof for a different track cannot explain a junction.
  right.tracks[0].id = right.copyBoundaryProof.id = 2;
  assert.equal(judgeNeighbors(left, right, shared).whole, false);
});

test("explaining only actual overlap does not excuse a positive or negative residual beyond one frame", () => {
  const { left, right, shared } = junction();
  delete right.copyBoundaryProof;
  right.tracks[0].ranges[0].start = 20500n;
  assert.equal(judgeNeighbors(left, right, shared).whole, false, "positive 50 ms residual remains above 40 ms frame");
  right.tracks[0].ranges[0].start = 20400n;
  assert.equal(judgeNeighbors(left, right, shared).whole, true, "40 ms residual is the ordinary limit");
  right.tracks[0].ranges[0].start = 19000n;
  assert.equal(judgeNeighbors(left, right, shared).whole, false, "negative 100 ms residual remains invalid");
  right.tracks[0].ranges[0].start = 22000n;
  assert.equal(judgeNeighbors(left, right, shared).whole, false, "positive 50 ms actual gap cannot be explained at all");
});

test("a piece proof cannot waive a different actual end or an unproved end excursion", () => {
  const { left } = junction();
  const interval = { from: 1, to: 2, requiredKinds: ["vide"], copyBoundary: { proof: left.copyBoundaryProof } };
  assert.equal(judgePiece(fmp4Format, left, undefined, interval).whole, true);
  left.tracks[0].ranges[0].end += 1n;
  assert.equal(judgePiece(fmp4Format, left, undefined, interval).whole, false);
  left.tracks[0].ranges[0].end -= 1n;
  left.copyBoundaryProof.after = "0";
  assert.equal(judgePiece(fmp4Format, left, undefined, interval).whole, false);
});

test("the store binds published proof separately to run, output, piece and closed byte identity", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const p = publisher(t, source);
  assert.deepEqual(await p.make(1, 1), [1]);
  const bytes = p.raw(1);
  const coverage = p.ranges(1);
  const proof = coverage.copyBoundaryProof;
  assert.ok(proof, "the admitted proof is persisted");
  const independent = new SegmentStore({ root: await mkdtemp(path.join(source.directory, "store-")) });
  independent.directoryFor(KEY, fieldFormat);
  const name = `making-${proof.run}-00001.mp4`;
  for (const changed of [{ run: "wrong" }, { address: "wrong" }, { index: 2 }, { digest: "wrong" }, { version: 2 },
    { fromMicros: undefined }, { before: ["0"] }, { id: String(proof.id) }, { last: String(BigInt(proof.last) + 1n) }]) {
    assert.equal(independent.publish(KEY, name, fieldFormat, { bytes, mediaRanges: { ...coverage, copyBoundaryProof: { ...proof, ...changed } } }), null, JSON.stringify(changed));
    assert.deepEqual(independent.provenNumbers(KEY), []);
  }
  assert.ok(independent.publish(KEY, name, fieldFormat, { bytes, mediaRanges: coverage }));
  assert.deepEqual(independent.mediaRangesOf(KEY, 1).copyBoundaryProof, proof);
  const sidecar = independent.pathOf(KEY, 1) + ".copy-proof.json";
  assert.deepEqual(JSON.parse(await readFile(sidecar, "utf8")), proof);
  assert.ok(independent.publish(KEY, name, fieldFormat, { bytes }));
  assert.equal(independent.mediaRangesOf(KEY, 1).copyBoundaryProof, undefined, "replacement without evidence retires cached and persisted proof");
  await assert.rejects(readFile(sidecar), { code: "ENOENT" });
});

test("a fresh adoption never attaches stale or corrupt proof to replaced media or another address or piece", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const p = publisher(t, source);
  assert.deepEqual(await p.make(1, 1), [1]);
  const file = p.file(1), sidecar = file + ".copy-proof.json";
  const proof = p.ranges(1).copyBoundaryProof;
  const fresh = () => {
    const store = new SegmentStore({ root: p.store.root });
    assert.equal(store.adoptWhatSurvived(key => key === KEY ? fieldFormat : null).adopted, 1);
    return store.mediaRangesOf(KEY, 1)?.copyBoundaryProof;
  };
  assert.deepEqual(fresh(), proof);
  for (const content of ["{", ...[{ index: 2 }, { address: "other" }, { digest: "wrong" }, { version: 2 }].map(change => JSON.stringify({ ...proof, ...change }))]) {
    await writeFile(sidecar, content);
    assert.equal(fresh(), undefined);
  }
  await writeFile(sidecar, JSON.stringify(proof));
  const [replacement] = await mux(source, 1, 2, { shiftSeconds: 0.2 });
  await writeFile(file, await readFile(replacement));
  assert.equal(fresh(), undefined, "same served name and stale proof cannot authorize different actual bytes");
});

test("proof metadata failure leaves the piece unpublished, and retirement removes proof and interrupted sidecars", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const p = publisher(t, source);
  assert.deepEqual(await p.make(1, 1), [1]);
  const bytes = p.raw(1);
  const coverage = p.ranges(1);
  const proof = coverage.copyBoundaryProof;
  const store = new SegmentStore({ root: await mkdtemp(path.join(source.directory, "store-")) });
  const dir = store.directoryFor(KEY, fieldFormat);
  const served = path.join(dir, fieldFormat.segmentFileName(1));
  const sidecar = served + ".copy-proof.json";
  const name = `making-${proof.run}-00001.mp4`;
  await mkdir(sidecar);
  assert.equal(store.publish(KEY, name, fieldFormat, { bytes, mediaRanges: coverage }), null);
  assert.deepEqual(store.provenNumbers(KEY), []);
  await rm(sidecar, { recursive: true });
  assert.ok(store.publish(KEY, name, fieldFormat, { bytes, mediaRanges: coverage }));
  assert.ok(store.mediaRangesOf(KEY, 1).copyBoundaryProof);
  assert.ok(store.remove(KEY, 1) > 0);
  assert.equal(store.mediaRangesOf(KEY, 1), undefined);
  await assert.rejects(readFile(sidecar), { code: "ENOENT" });
  await writeFile(sidecar, JSON.stringify(proof));
  await writeFile(sidecar + ".123.1.tmp", "interrupted");
  const adopted = new SegmentStore({ root: store.root });
  adopted.adoptWhatSurvived(key => key === KEY ? fieldFormat : null);
  assert.deepEqual(adopted.provenNumbers(KEY), []);
  assert.ok(!(await readdir(dir)).some(name_ => name_.includes(".copy-proof.json")), "unadoptable metadata is retired");
});

/** Change only a named box declaration, keeping its byte positions and payload. */
function changeBoxType(bytes, target, type) {
  const result = Buffer.from(bytes);
  let changed = 0;
  function walk(start, end) {
    for (let at = start; at + 8 <= end;) {
      const size = result.readUInt32BE(at);
      assert.ok(size >= 8 && at + size <= end);
      const name = result.toString("latin1", at + 4, at + 8);
      if (name === target) { result.write(type, at + 4, 4, "latin1"); changed++; }
      if (["moov", "mvex", "moof", "traf"].includes(name)) walk(at + 8, at + size);
      at += size;
    }
  }
  walk(0, result.length);
  assert.ok(changed, target);
  return result;
}

test("sample identity requires data wholly inside declared mdat even if the exact bytes exist elsewhere in the fragment", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const [file] = await mux(source, 1, 2);
  const raw = await readFile(file);
  assert.equal(fmp4Format.readCopySamples(raw).samples.length, 124);
  const outsideMdat = changeBoxType(raw, "mdat", "free");
  assert.throws(() => fmp4Format.readCopySamples(outsideMdat), /sample bytes are incomplete/);
});

test("sample proof refuses media with an undeclared fragment decode clock", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const [file] = await mux(source, 1, 2);
  const raw = await readFile(file);
  assert.throws(() => fmp4Format.readCopySamples(changeBoxType(raw, "tfdt", "free")), /undeclared track/);
});

test("sample proof refuses media with no declared default flags on its nonfirst pictures", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const [file] = await mux(source, 1, 2);
  const raw = changeBoxType(await readFile(file), "trex", "free");
  let defaultFlags = 0;
  function walk(start, end) {
    for (let at = start; at + 8 <= end;) {
      const size = raw.readUInt32BE(at);
      const name = raw.toString("latin1", at + 4, at + 8), body = at + 8;
      if (["moof", "traf"].includes(name)) walk(body, at + size);
      if (name === "tfhd") {
        const flags = raw.readUIntBE(body + 1, 3);
        if (flags & 32) { raw.writeUIntBE(flags & ~32, body + 1, 3); defaultFlags++; }
      }
      at += size;
    }
  }
  walk(0, raw.length);
  assert.ok(defaultFlags, "there were default sample flags");
  assert.throws(() => fmp4Format.readCopySamples(raw), /sample bytes are incomplete/);
});

test("admission evidence is owned by individual appended pieces and released upon publication and run exit", { timeout: LIMIT }, async t => {
  const source = await movie(t, { leading: true });
  const p = publisher(t, source);
  let run_;
  const seen = [];
  const original = p.store.publish.bind(p.store);
  p.store.publish = (...args) => {
    const index = fieldFormat.segmentIndexFromName(fieldFormat.servedNameOf(args[1]));
    if (index >= 0) seen.push({ index, pieces: [...run_.copyBoundaries.keys()], origin: run_.copyBoundaries.get(index)?.originMicros });
    return original(...args);
  };
  assert.deepEqual(await p.make(1, 2, { append: true, observeRun: run => { run_ = run; } }), [1, 2]);
  assert.deepEqual(seen.map(({ index }) => index), [1, 2]);
  assert.ok(seen[0].pieces.includes(1));
  assert.deepEqual(seen[1].pieces, [2], "the previous piece released its evidence before the subsequent publication");
  assert.equal(seen[1].origin, Math.round(GRID[1] * 1e6), "successive packet timestamps use the initial run's, not its own slice's origin");
  assert.equal(run_.copyBoundaries.size, 0);
});

test("a failed exceptional closure clears retained proof when its run ends", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const [file] = await mux(source, 1, 2, { alter: packets => packets.pop() });
  const p = publisher(t, source);
  let run_;
  assert.deepEqual(await p.make(1, 1, { alteredBytes: await readFile(file), observeRun: run => { run_ = run; } }), []);
  assert.equal(run_.copyBoundaries.size, 0, "failed piece evidence is retired with the failed run");
});

/** A reservation that counts what is held, and lets a part of it stay when the rest is given back. */
function countedReservation() {
  const memory = { held: 0, asked: [] };
  memory.reserve = bytes => {
    memory.held += bytes;
    memory.asked.push(bytes);
    let whole = true;
    const release = () => {
      if (whole) memory.held -= bytes;
      whole = false;
    };
    release.keep = part => {
      if (!whole) return () => {};
      whole = false;
      memory.held -= bytes - part;
      let kept = true;
      return () => {
        if (kept) memory.held -= part;
        kept = false;
      };
    };
    return release;
  };
  return memory;
}

/** What one piece's input reserves, as an admission of its own asks: the records of its pictures, 17 bytes each, and the rest. */
async function reservedFor(source, from) {
  let asked = null;
  const plain = await source.admit(from, from + 1, null, reserved => { asked = reserved; return uncountedReserve(); });
  const records = 17 * plain.tracks.find(input => input.track.type === "video").packets.length;
  plain.release();
  return { bytes: asked - records, records };
}

const retiring = async t => {
  const source = await movie(t), memory = countedReservation();
  const p = publisher(t, source, null, fieldFormat, {}, GRID, memory.reserve);
  return { source, memory, p, ...await reservedFor(source, 1) };
};

test("the records of a published piece stay reserved after its input is released and are given back once it is published",
  { timeout: LIMIT }, async t => {
    const { p, memory, bytes, records } = await retiring(t);
    const original = p.store.publish.bind(p.store);
    const held = [];
    p.store.publish = (...args) => {
      held.push(memory.held);
      return original(...args);
    };
    assert.deepEqual(await p.make(1, 1), [1]);
    await settle();
    assert.equal(memory.asked[0], bytes + records);
    assert.equal(held[0], records, "held as the piece was published: the records alone");
    assert.equal(memory.held, 0);
  });

test("the records of a refused piece are given back when its run ends", { timeout: LIMIT }, async t => {
  const { source, p, memory, records } = await retiring(t);
  const [file] = await mux(source, 1, 2, { alter: packets => packets.pop() });
  const altered = await readFile(file), held = [];
  assert.deepEqual(await p.make(1, 1, { alteredBytes: () => { held.push(memory.held); return altered; } }), []);
  await settle();
  assert.equal(held[0], records, "held as the closed piece was read: the records alone");
  assert.equal(memory.held, 0);
});

test("the records of a run stopped before its input was written are given back", { timeout: LIMIT }, async t => {
  const { p, memory, bytes, records } = await retiring(t);
  let held = null;
  assert.deepEqual(await p.make(1, 1, { observeRun: run => {
    held = memory.held;
    run.stop("the test stops the run");
  } }), []);
  await settle();
  assert.equal(held, bytes + records, "held by the input of the run that was stopped");
  assert.equal(memory.held, 0);
});

test("a closed packet-copy piece without its admission cannot be published merely for passing ordinary geometry", { timeout: LIMIT }, async t => {
  const source = await movie(t, { ordered: true });
  const p = publisher(t, source);
  assert.deepEqual(await p.make(1, 1, { observeRun: run => { run.copyBoundaries.delete(1); } }), []);
});

test("transcoded output does not require the copy-specific admitted-slice map", { timeout: LIMIT }, async t => {
  const source = await movie(t, { ordered: true });
  const p = publisher(t, source, null, fieldFormat, { transcodeVideo: true, width: 64, height: 64, fps: 29.97 });
  let run_;
  assert.deepEqual(await p.make(1, 1, { observeRun: run => { run_ = run; } }), [1]);
  assert.equal(run_.copyBoundaries, undefined);
});

test("the legacy missing-leading-pictures escape does not authorize a genuine positive gap beside a proved copy slice", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const [file] = await mux(source, 0, 1, { shiftSeconds: -0.2 });
  const raw = await readFile(file);
  const left = fmp4Format.readMediaRanges(raw);
  const [next] = await mux(source, 1, 2);
  const right = fmp4Format.readMediaRanges(await readFile(next));
  left.nextLeadingSeconds = Number(right.tracks[0].ranges[0].start - left.tracks[0].ranges.at(-1).end) / 1e6;
  assert.ok(left.nextLeadingSeconds > 0.1);
  assert.equal(judgeNeighbors(left, right).whole, false);
  assert.ok(lacksOnlyItsLeadingPictures(left, right), "the gap would qualify for the legacy escape by geometry alone");
  const p = publisher(t, source);
  p.store.directoryFor(KEY, fieldFormat);
  assert.ok(p.store.publish(KEY, "making-old-00000.mp4", fieldFormat, { bytes: raw, mediaRanges: left }));
  assert.deepEqual(await p.make(1, 1), [0], "the known positive gap cannot be explained by proof of the next cut");
});

test("bit-offset payload identity compares normalized canonical access-unit bytes", () => {
  const packet = { pts: 1.99, duration: 0.02, keyframe: true, ranges: [[0, 1]], bitOffset: 4, bitLength: 8 };
  const admitted = { tracks: [{ track: { type: "video" }, packets: [packet] }],
    readPacketSlices: () => [Buffer.from([0xa5]), Buffer.from([0xc0])] };
  const expected = evidenceOf(admitted, { from: 1, to: 2, origin: 1.99, index: 1, address: KEY, run: "proof", hasNextCut: true });
  const sample = { start: 1990000n, duration: 20000n, sync: true, bytes: Buffer.from([0x5c]) };
  const tracks = [{ id: 1, kind: "vide", timescale: 1000000n, ranges: [{ start: 1990000n, end: 2010000n, frame: 20000n }] }];
  const result = proveCopyBoundary({ readCopySamples: () => ({ id: 1, timescale: 1000000n, samples: [sample] }) },
    Buffer.from([0x5c]), { tracks }, expected);
  assert.equal(result.reason, undefined);
  assert.equal(result.proof.after, "10000");
});

test("every nonexcursion duration must be source-backed even when a longer frame leaves both proof extrema unchanged", () => {
  const { candidate, tracks, prove } = proofFixture();
  assert.ok(prove().proof);
  const changed = { ...candidate, samples: candidate.samples.map((sample, i) => i === 0 ? { ...sample, duration: 900000n } : sample) };
  assert.equal(changed.samples[0].start + changed.samples[0].duration < tracks[0].ranges.at(-1).end, true);
  const inflated = { tracks: [{ ...tracks[0], productionFrame: 900000n, ranges: [{ start: 950000n, end: 1900000n, frame: 900000n }, { ...tracks[0].ranges[1], frame: 900000n }] }] };
  assert.equal(prove(changed, inflated).reason, "copy-boundary-sample-duration: #0 actual=900000 exceeds guarded component");
});

test("every real exceptional trun duration matches the independent repaired mux decode clock and final rounded BlockDuration", { timeout: LIMIT }, async t => {
  const anchors = { nonleading: new Set(), leading: new Set() };
  for (const leading of [false, true]) {
    const source = await movie(t, { leading });
    for (const [from, to, successive] of [[1, 2, false], [1, 3, false], [1, 3, true]]) {
      let trace;
      const files = await mux(source, from, to, { successive, onMuxTrace: value => { trace = value; } });
      assert.equal(trace.length, SYNC[to] - SYNC[from], "post-repair mux trace has all admitted source records");
      for (const [i, file] of files.entries()) {
        const index = from + i;
        await checkPiece(file, source.source, index, from);
        const actual = fmp4Format.readCopySamples(await readFile(file));
        const first = SYNC[index], count = SYNC[index + 1] - first;
        const segmentTrace = trace.slice(first - SYNC[from], first - SYNC[from] + count);
        assert.equal(actual.samples.length, count);
        assert.equal(actual.timescale, 1000000n);
        for (const [offset, sample] of actual.samples.entries()) {
          const label = `leading=${leading} successive=${successive} piece=${index} #${offset}`;
          const packet = source.source.packets[first + offset];
          const next = source.source.packets[first + offset + 1];
          const traced = segmentTrace[offset];
          // A piece's edit position may shift every stamp, but the ordered
          // muxed composition offsets and decode steps have no tolerance.
          assert.equal(sample.start - actual.samples[0].start, traced.pts - segmentTrace[0].pts, label);
          if (offset === count - 1) {
            const roundedBlockDuration = BigInt(Math.round((next.dts - packet.dts) * 1e6 / CLOCK));
            assert.equal(traced.duration, roundedBlockDuration, label);
            assert.equal(sample.duration, roundedBlockDuration, label);
          } else {
            const repairedStep = segmentTrace[offset + 1].dts - traced.dts;
            assert.equal(sample.duration, repairedStep, label);
            anchors[leading ? "leading" : "nonleading"].add(repairedStep);
          }
        }
      }
    }
  }
  for (const step of [33367n, 1n, 33365n]) assert.ok(anchors.nonleading.has(step), `nonleading contains measured ${step}us step`);
  assert.ok(anchors.leading.has(66733n), "leading contains the measured 66733us step");
});

/** The source claims the exact 400/11988 cadence; input payloads are distinct.
 * The output extents are independently stated, including gaps and inflation. */
function continuityFixture({ inflation = 66733n, gap = 0n, first = 1000000n, shorten = false, cut = 1300000n, inflationIndex = 0 } = {}) {
  const nominal = 33367n;
  const starts = Array.from({ length: 10 }, (_, index) => first + BigInt(index) * nominal + (index >= 4 ? gap : 0n));
  const packets = starts.map((start, i) => ({ pts: Number(start) / 1e6, duration: 400 / CLOCK,
    keyframe: i === 0, ranges: [[i, i]] }));
  const payloads = starts.map((_, i) => Buffer.from([i + 1]));
  const admitted = { tracks: [{ track: { type: "video" }, packets }], readPacketSlices: (_input, packet) => [payloads[packet.ranges[0][0]]] };
  const expected = evidenceOf(admitted, { from: 1, to: Number(cut) / 1e6, origin: Number(first) / 1e6,
    index: 1, address: KEY, run: "continuity", hasNextCut: true });
  const samples = starts.map((start, i) => ({ start, duration: (i === inflationIndex || (gap && i === 4)) ? inflation : (shorten && i === 3 ? 1n : nominal),
    sync: i === 0, bytes: payloads[i] }));
  // The actual range endpoints, as a format reading would report; the
  // raw ranges never use the nominal source cap.
  const ranges = [];
  for (const sample of samples) {
    const end = sample.start + sample.duration;
    const last = ranges.at(-1);
    if (last && sample.start <= last.end) {
      if (end > last.end) last.end = end;
      if (sample.duration > last.frame) last.frame = sample.duration;
    } else ranges.push({ start: sample.start, end, frame: sample.duration });
  }
  const actual = { id: 1, timescale: 1000000n, samples };
  const coverage = { tracks: [{ id: 1, kind: "vide", timescale: actual.timescale, productionFrame: inflation > nominal ? inflation : nominal,
    positionErrorTicks: 0n, firstSampleStart: first, ranges }] };
  const result = proveCopyBoundary({ readCopySamples: () => actual }, Buffer.from("independent continuity"), coverage, expected);
  return { coverage, result, cut, nominal };
}

test("a legitimate reconstructed 66733 duration inside guarded support keeps source authority at 33367 and raw ranges intact", () => {
  const ordinary = continuityFixture({ inflation: 33367n });
  const inflated = continuityFixture();
  assert.ok(ordinary.result.proof, ordinary.result.reason);
  assert.ok(inflated.result.proof, inflated.result.reason);
  assert.deepEqual(inflated.coverage.tracks[0].ranges.map(({ start, end }) => [start, end]),
    ordinary.coverage.tracks[0].ranges.map(({ start, end }) => [start, end]));
  assert.equal(inflated.coverage.tracks[0].productionFrame, 66733n);
  assert.equal(inflated.result.proof.continuityFrame, "33367", "source cadence, not reconstructed maximum, is durable authority");
  assert.equal(ordinary.result.proof.continuityFrame, "33367");
  assert.deepEqual(inflated.result.guardedRanges.map(range => range.frame), [33367n]);
});

test("the published real leading variant retains reconstructed media frame and source-derived continuity cap", { timeout: LIMIT }, async t => {
  const source = await movie(t, { leading: true });
  const p = publisher(t, source);
  assert.deepEqual(await p.make(1, 2, { append: true }), [1, 2]);
  const actual = await checkPiece(p.mediaFile(2), source.source, 2, 1);
  const published = p.ranges(2);
  assert.equal(actual.tracks[0].productionFrame, 66733n);
  assert.deepEqual(actualTracks(published), actualTracks(actual), "actual ranges and production frame are unmodified");
  assert.equal(published.copyBoundaryProof.continuityFrame, "33367");
});

test("inflation supported inside a component cannot expand a neighbor residual beyond the source frame", () => {
  for (const inflation of [33367n, 66733n]) {
    const { coverage, result, cut } = continuityFixture({ inflation });
    assert.ok(result.proof, result.reason);
    const left = { ...coverage, copyBoundaryProof: result.proof };
    const shared = { address: KEY, rightIndex: 2, cut: Number(cut) / 1e6, grid: [0, 1, 1.3, 2] };
    const right = { tracks: [{ id: 1, kind: "vide", timescale: 1000000n, productionFrame: 33367n,
      positionErrorTicks: 0n, ranges: [{ start: cut - 33367n, end: 2000000n, frame: 33367n }] }] };
    assert.equal(judgeNeighbors(left, right, shared).whole, true, "one source frame of residual is permitted");
    right.tracks[0].ranges[0].start = cut - 50000n;
    assert.equal(judgeNeighbors(left, right, shared).whole, false, "50000us overlap residual exceeds the independently sourced 33367us frame");
  }
});

test("inflation supported inside a component cannot authorize a larger cut shift", () => {
  const { coverage, result } = continuityFixture({ first: 1050000n });
  assert.ok(result.proof, result.reason);
  const proven = { ...coverage, copyBoundaryProof: result.proof };
  assert.equal(cutShiftOf(proven, 1, "vide"), null, "50000us is outside the trusted source frame");
});

test("inflation supported inside one component cannot hide a real 50000us interval gap elsewhere", () => {
  for (const inflation of [33367n, 66733n]) {
    const { coverage, result } = continuityFixture({ inflation, gap: 50000n });
    assert.ok(result.proof, result.reason);
    assert.equal(coverage.tracks[0].ranges[1].start - coverage.tracks[0].ranges[0].end, 50000n);
    const verdict = judgePiece(fmp4Format, coverage, undefined, { from: 1, to: 1.3, requiredKinds: ["vide"], copyBoundary: result });
    assert.equal(verdict.whole, false, "an independently measured gap above the source cap is refused");
  }
});

test("an interior duration that changes the raw extremum is not supported by its guarded extremum", () => {
  const { result } = continuityFixture({ inflation: 400000n });
  assert.equal(result.proof, undefined, "a reconstructed extent cannot move the actual edge past its source-supported component");
  assert.ok(result.reason);
});

test("a shortened interior sample exposing a gap beyond the source frame remains incomplete", () => {
  const { coverage, result } = continuityFixture({ inflation: 33367n, gap: 10000n, shorten: true });
  assert.ok(result.proof, result.reason);
  assert.equal(coverage.tracks[0].ranges[1].start - coverage.tracks[0].ranges[0].end, 43366n);
  assert.equal(judgePiece(fmp4Format, coverage, undefined, { from: 1, to: 1.3, requiredKinds: ["vide"], copyBoundary: result }).whole, false);
});

test("adoption accepts only a complete typed durable proof including unused boundary fields and producer identity", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const p = publisher(t, source);
  assert.deepEqual(await p.make(1, 1), [1]);
  const sidecar = p.file(1) + ".copy-proof.json";
  const original = JSON.parse(await readFile(sidecar, "utf8"));
  const [, next] = await mux(source, 1, 3);
  const right = fmp4Format.readMediaRanges(await readFile(next));
  const shared = { address: KEY, rightIndex: 2, cut: GRID[2], grid: GRID };
  const reread = async record => {
    await writeFile(sidecar, JSON.stringify(record));
    const store = new SegmentStore({ root: p.store.root });
    assert.equal(store.adoptWhatSurvived(key => key === KEY ? fieldFormat : null).adopted, 1);
    return store.mediaRangesOf(KEY, 1);
  };
  assert.equal(judgeNeighbors(await reread(original), right, shared).whole, true);
  for (const [field, value] of [
    ["run", "another-run"], ["run", ""], ["run", null],
    ["fromMicros", undefined], ["fromMicros", String(original.fromMicros)], ["fromMicros", original.fromMicros + 1],
    ["before", undefined], ["before", ["0"]], ["before", "00"], ["before", "-1"],
    ["after", [original.after]], ["timescale", Number(original.timescale)], ["id", String(original.id)],
    ["first", "0"], ["last", String(BigInt(original.last) + 1n)], ["toMicros", original.toMicros + 1],
    // The checksum must bind the record, not replace the media digest.
    ...Object.keys(original).filter(field => field !== "digest" && /^[a-f0-9]{64}$/.test(original[field])).map(field => [field, "0".repeat(64)])
  ]) {
    const coverage = await reread({ ...original, [field]: value });
    assert.ok(!coverage || !judgeNeighbors(coverage, right, shared).whole, `tampered ${field}=${JSON.stringify(value)}`);
  }
  assert.ok(Object.keys(original).some(field => field !== "digest" && /^[a-f0-9]{64}$/.test(original[field])), "a separate durable record checksum exists");
});

test("an adopted proof cannot explain overlap after the preceding piece's other grid cut changes", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const first = publisher(t, source);
  assert.deepEqual(await first.make(1, 1), [1]);
  const adopted = new SegmentStore({ root: first.store.root });
  assert.equal(adopted.adoptWhatSurvived(key => key === KEY ? fieldFormat : null).adopted, 1);
  const changedGrid = GRID.map((seconds, index) => index === 1 ? seconds + 0.1 : seconds);
  const next = publisher(t, source, adopted, fieldFormat, {}, changedGrid);
  const [, following] = await mux(source, 1, 3);
  assert.deepEqual(await next.make(2, 2, { alteredBytes: await readFile(following) }), [1]);
});

test("corrupt present metadata cannot unlock a genuine legacy leading-picture gap", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const [file] = await mux(source, 1, 2, { shiftSeconds: -0.2 });
  const [, next] = await mux(source, 1, 3);
  const leftBytes = await readFile(file), rightBytes = await readFile(next);
  const original = fmp4Format.readMediaRanges(leftBytes);
  const right = fmp4Format.readMediaRanges(rightBytes);
  const gap = Number(right.tracks[0].ranges[0].start - original.tracks[0].ranges.at(-1).end) / 1e6;
  const format = { ...fieldFormat, *mediaRangeSteps(raw, options) {
    const ranges = yield* fieldFormat.mediaRangeSteps(raw, options);
    if (raw.equals(leftBytes)) ranges.nextLeadingSeconds = gap;
    return ranges;
  } };
  assert.equal(judgeNeighbors(original, right).whole, false);
  assert.equal(lacksOnlyItsLeadingPictures({ ...original, nextLeadingSeconds: gap }, right), true);
  for (const corrupt of [false, true]) {
    const root = await mkdtemp(path.join(source.directory, "legacy-"));
    const initial = new SegmentStore({ root });
    initial.directoryFor(KEY, format);
    assert.ok(initial.publish(KEY, "making-old-00001.mp4", format, { bytes: leftBytes }));
    if (corrupt) await writeFile(initial.pathOf(KEY, 1) + ".copy-proof.json", "{");
    const adopted = new SegmentStore({ root });
    assert.equal(adopted.adoptWhatSurvived(key => key === KEY ? format : null).adopted, 1);
    const p = publisher(t, source, adopted, format);
    const numbers = await p.make(2, 2, { alteredBytes: rightBytes });
    if (corrupt) {
      assert.ok(!numbers.includes(1), "invalid-present neighbor cannot remain available");
    } else assert.deepEqual(numbers, [1, 2]);
  }
});

async function diskProof(t) {
  const source = await movie(t);
  const p = publisher(t, source);
  assert.deepEqual(await p.make(1, 1), [1]);
  const bytes = p.raw(1), mediaRanges = p.ranges(1);
  const store = new SegmentStore({ root: await mkdtemp(path.join(source.directory, "accounting-")) });
  const dir = store.directoryFor(KEY, fieldFormat);
  t.after(() => store.dropAll("test finished"));
  const name = `making-${mediaRanges.copyBoundaryProof.run}-00001.mp4`;
  const sidecar = path.join(dir, fieldFormat.segmentFileName(1)) + ".copy-proof.json";
  const publish = () => store.publish(KEY, name, fieldFormat, { bytes, mediaRanges });
  return { store, dir, name, sidecar, bytes, mediaRanges, publish };
}

test("proof publication, removal and ordinary replacement account actual disk bytes without inflating the media peak", { timeout: LIMIT }, async t => {
  const { store, sidecar, bytes, name, publish } = await diskProof(t);
  assert.equal(store.stats().bytes, 0);
  assert.ok(publish());
  const proofBytes = (await stat(sidecar)).size;
  const physicalBytes = (await stat(sidecar.slice(0, -".copy-proof.json".length))).size;
  assert.ok(proofBytes > 0);
  assert.equal(store.stats().bytes, physicalBytes + proofBytes);
  assert.equal(store.inventory()[0].bytes, physicalBytes + proofBytes);
  assert.deepEqual(store.sizesOf(KEY), new Map([[1, bytes.length]]));
  assert.deepEqual(store.largestPiece(KEY), { index: 1, size: bytes.length });
  assert.equal(store.filesHeld(KEY), 1);
  assert.equal(store.remove(KEY, 1), physicalBytes + proofBytes);
  assert.equal(store.stats().bytes, 0);
  assert.ok(publish());
  assert.ok(store.publish(KEY, name, fieldFormat, { bytes }));
  await assert.rejects(stat(sidecar), { code: "ENOENT" });
  assert.equal(store.stats().bytes, bytes.length);
  assert.ok(store.drop(KEY, "test finished"));
  assert.deepEqual(store.stats(), { outputs: 0, bytes: 0 });
});

test("startup adoption and sweep distinguish proof and interrupted metadata bytes from media segment count", { timeout: LIMIT }, async t => {
  const { store, dir, sidecar, bytes, publish } = await diskProof(t);
  assert.ok(publish());
  const proofBytes = (await stat(sidecar)).size;
  const physicalBytes = (await stat(sidecar.slice(0, -".copy-proof.json".length))).size;
  const temp = sidecar + ".123.1.tmp";
  const orphan = path.join(dir, fieldFormat.segmentFileName(0)) + ".copy-proof.json";
  await writeFile(temp, "interrupted");
  await writeFile(orphan, "orphan");
  const sweep = store.sweep();
  assert.equal(sweep.segments, 1);
  assert.equal(sweep.bytes, physicalBytes + proofBytes + 11 + 6);
  const adopted = new SegmentStore({ root: store.root });
  assert.equal(adopted.adoptWhatSurvived(key => key === KEY ? fieldFormat : null).adopted, 1);
  assert.equal(adopted.stats().bytes, physicalBytes + proofBytes);
  assert.deepEqual(adopted.sizesOf(KEY), new Map([[1, bytes.length]]));
  await assert.rejects(stat(temp), { code: "ENOENT" });
  await assert.rejects(stat(orphan), { code: "ENOENT" });
  assert.ok(adopted.drop(KEY, "test finished"));
  assert.equal(adopted.stats().bytes, 0);
});

test("a metadata deletion refusal leaves only the actually retained sidecar bytes held and not reclaimed", { timeout: LIMIT }, async t => {
  const { store, sidecar, publish } = await diskProof(t);
  assert.ok(publish());
  const proofBytes = (await stat(sidecar)).size;
  const physicalBytes = (await stat(sidecar.slice(0, -".copy-proof.json".length))).size;
  store.stats();
  const original = fs.rmSync;
  const mocked = t.mock.method(fs, "rmSync", (target, options) => {
    if (target === sidecar) throw Object.assign(new Error("proof is busy"), { code: "EBUSY" });
    return original(target, options);
  });
  syncBuiltinESMExports();
  try {
    assert.equal(store.remove(KEY, 1), physicalBytes);
    assert.equal((await stat(sidecar)).size, proofBytes);
    assert.equal(store.stats().bytes, proofBytes);
    assert.equal(store.inventory()[0].bytes, proofBytes);
    assert.equal(store.filesHeld(KEY), 0);
    assert.equal(store.mediaRangesOf(KEY, 1), undefined);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
});

test("watch notifications update metadata sizes without a second directory listing or media throughput inflation", { timeout: LIMIT }, async t => {
  const { store, sidecar, bytes, publish } = await diskProof(t);
  assert.ok(publish());
  const reading = store.refresh(KEY);
  const proofBytes = (await stat(sidecar)).size;
  const physicalBytes = (await stat(sidecar.slice(0, -".copy-proof.json".length))).size;
  const temp = sidecar + ".123.1.tmp";
  let named = false;
  const witness = fs.watch(path.dirname(temp), { persistent: false }, (_event, fileName) => {
    if (fileName === path.basename(temp)) named = true;
  });
  t.after(() => witness.close());
  await until(() => {
    writeFileSync(temp, "temporary");
    return named;
  }, "the platform names the temporary metadata", { limitMs: 2000 });
  await settle(5);
  assert.equal(store.stats().bytes, physicalBytes + proofBytes + 9);
  assert.equal(store.refresh(KEY), reading);
  assert.deepEqual(store.sizesOf(KEY), new Map([[1, bytes.length]]));
  named = false;
  await rm(temp);
  await until(() => named, "the platform names the removed metadata", { limitMs: 2000 });
  await settle(5);
  assert.equal(store.stats().bytes, physicalBytes + proofBytes);
  assert.equal(store.refresh(KEY), reading);
});

/** One declared fixed-clock fragment. Size, duration, flags and signed
 * composition are explicit facts, independently written from the reader. */
function declaredFragment({ tfhdVersion = 0, tfhdFlags = 0x20000, tfhdFields = Buffer.alloc(0),
  tfdtVersion = 0, tfdtFlags = 0, tfdtExtra = Buffer.alloc(0),
  trunVersion = 1, trunFlags = 0xe01, firstFlags = Buffer.alloc(0), count = 2,
  trunExtra = Buffer.alloc(0), trafSuffix = Buffer.alloc(0), topSuffix = Buffer.alloc(0), extended = false,
  firstComposition = 0, secondComposition = -50, edits = [[0, 0]], sampleEntries = undefined, initChange = null, duplicateTfhd = false, duplicateTfdt = false, decodeClock = 1000 } = {}) {
  const fullHeader = (version, flags) => Buffer.from([version, flags >> 16 & 255, flags >> 8 & 255, flags & 255]);
  const init = movieFile({ movieDuration: 3000, tracks: [{ id: 1, kind: "video", timescale: 1000, durations: [], edits, sampleEntries }],
    trackDefaults: [[1, 40]] });
  if (initChange) initChange(init);
  const tfhd = box("tfhd", fullHeader(tfhdVersion, tfhdFlags), u32(1), tfhdFields);
  const tfdtClock = tfdtVersion === 1 ? u32(0, decodeClock) : u32(decodeClock);
  const tfdt = box("tfdt", fullHeader(tfdtVersion, tfdtFlags), tfdtClock, tfdtExtra);
  const mfhd = box("mfhd", fullHeader(0, 0), u32(1));
  const moof = offset => {
    const trun = box("trun", fullHeader(trunVersion, trunFlags), u32(count, offset), firstFlags,
      u32(2, 0, firstComposition, 2, 0x10000, secondComposition), trunExtra);
    const plain = box("moof", mfhd, box("traf", tfhd, ...(duplicateTfhd ? [tfhd] : []), tfdt, ...(duplicateTfdt ? [tfdt] : []), trun, trafSuffix));
    if (!extended) return plain;
    const header = Buffer.concat([u32(1), Buffer.from("moof"), Buffer.alloc(8)]);
    header.writeBigUInt64BE(BigInt(plain.length + 8), 8);
    return Buffer.concat([header, plain.subarray(8)]);
  };
  return Buffer.concat([init, moof(moof(0).length + 8), box("mdat", Buffer.from([7, 8, 9, 10])), topSuffix]);
}

function changeInitDeclaration(bytes, type, change) {
  // The byte fixture has exactly one such declaration; its type immediately
  // follows the length and precedes its full-box version/flags.
  const at = bytes.indexOf(Buffer.from(type)) + 4;
  assert.ok(at > 4);
  change(bytes, at);
}

function declaredProof(bytes = declaredFragment(), secondComposition = -50, index = 1) {
  const samples = [{ pts: 1, duration: 0.04, keyframe: true, ranges: [[0, 1]] },
    { pts: (1040 + secondComposition) / 1000, duration: 0.04, keyframe: false, ranges: [[2, 3]] }];
  const admitted = { tracks: [{ track: { type: "video" }, packets: samples }],
    readPacketSlices: (_input, packet) => [Buffer.from([7 + packet.ranges[0][0], 8 + packet.ranges[0][0]])] };
  const expected = evidenceOf(admitted, { from: 1, to: secondComposition > 0 ? 2 : 1.5, origin: Math.min(...samples.map(s => s.pts)),
    index, address: KEY, run: "declared", hasNextCut: true });
  assert.ok(expected);
  const first = BigInt(Math.min(1000, 1040 + secondComposition));
  const last = BigInt(Math.max(1000, 1040 + secondComposition) + 40);
  return proveCopyBoundary(fmp4Format, bytes, { tracks: [{ id: 1, kind: "vide", timescale: 1000n, productionFrame: 40n,
    ranges: [{ start: first, end: last, frame: 40n }] }] }, expected);
}

test("a well-formed declared fragment uses default duration and signed composition to prove the actual ordered samples", () => {
  const bytes = declaredFragment();
  assert.deepEqual(fmp4Format.readCopySamples(bytes).samples, [
    { start: 1000n, duration: 40n, sync: true, bytes: Buffer.from([7, 8]) },
    { start: 990n, duration: 40n, sync: false, bytes: Buffer.from([9, 10]) }
  ]);
  assert.ok(declaredProof(bytes).proof);
});

test("extended-size moof keeps sample offsets relative to the actual sixteen-byte box header", () => {
  const bytes = declaredFragment({ extended: true });
  const result = declaredProof(bytes);
  assert.ok(result.proof, result.reason);
  assert.deepEqual(fmp4Format.readCopySamples(bytes), fmp4Format.readCopySamples(declaredFragment()));
});

for (const [label, options] of [
  ["unsupported tfhd version", { tfhdVersion: 2 }],
  ["unknown tfhd flag", { tfhdFlags: 0x20004 }],
  ["missing sample-description-index optional field", { tfhdFlags: 0x20002 }],
  ["duplicate tfhd declaration", { duplicateTfhd: true }],
  ["duplicate tfdt declaration", { duplicateTfdt: true }],
  ["trailing tfhd field with no flag", { tfhdFields: u32(1) }],
  ["unsupported tfdt version", { tfdtVersion: 2 }],
  ["unknown tfdt flag", { tfdtFlags: 1 }],
  ["tfdt unexplained trailing field", { tfdtExtra: u32(0) }],
  ["unsupported trun version", { trunVersion: 2, secondComposition: 1000 }],
  ["unknown trun flag", { trunFlags: 0xe03 }],
  ["contradictory first-sample and per-sample flags", { trunFlags: 0xe05, firstFlags: u32(0) }],
  ["trun count omits a declared sample", { count: 1 }],
  ["trun unexplained trailing field", { trunExtra: u32(0) }],
  ["truncated nested box header", { trafSuffix: Buffer.from([0, 0, 0]) }],
  ["invalid nested extended header", { trafSuffix: Buffer.concat([u32(1), Buffer.from("free"), u32(0, 8)]) }],
  ["truncated top-level box header", { topSuffix: Buffer.from([0, 0, 0]) }],
  ["oversized top-level extended box", { topSuffix: Buffer.concat([u32(1), Buffer.from("free"), u32(0x200000, 0)]) }],
  ["unsupported media-clock version", { initChange: raw => changeInitDeclaration(raw, "mdhd", (b, at) => { b[at] = 2; }) }],
  ["unsupported track declaration version", { initChange: raw => changeInitDeclaration(raw, "tkhd", (b, at) => { b[at] = 2; }) }],
  ["unsupported movie-clock version", { initChange: raw => changeInitDeclaration(raw, "mvhd", (b, at) => { b[at] = 2; }) }],
  ["unsupported edit-list version", { initChange: raw => changeInitDeclaration(raw, "elst", (b, at) => { b[at] = 2; }) }],
  ["edit-list count exceeds its declarations", { initChange: raw => changeInitDeclaration(raw, "elst", (b, at) => b.writeUInt32BE(2, at + 4)) }],
  ["unsupported sample-default version", { initChange: raw => changeInitDeclaration(raw, "trex", (b, at) => { b[at] = 2; }) }]
]) {
  test(`strict copy sample reading rejects ${label} rather than proving earlier valid samples`, () => {
    const bytes = declaredFragment(options);
    assert.throws(() => fmp4Format.readCopySamples(bytes), undefined, label);
    assert.equal(declaredProof(bytes, options.secondComposition).reason, "copy-boundary-malformed-samples");
  });
}

test("version-one decode clocks, present description indices and multiple fragments keep their independent sample positions", () => {
  const first = declaredFragment({ tfdtVersion: 1, tfhdFlags: 0x20002, tfhdFields: u32(1) });
  const next = declaredFragment({ tfdtVersion: 1, decodeClock: 1080 });
  const moof = next.indexOf(Buffer.from("moof")) - 4;
  assert.ok(moof > 0);
  assert.deepEqual(fmp4Format.readCopySamples(Buffer.concat([first, next.subarray(moof)])).samples.map(sample => sample.start),
    [1000n, 990n, 1080n, 1070n]);
});

test("failed proof sealing and failed temporary cleanup charge the retained metadata without publishing the piece", { timeout: LIMIT }, async t => {
  const { store, dir, sidecar, publish } = await diskProof(t);
  assert.equal(store.stats().bytes, 0);
  const rename = fs.renameSync, remove = fs.rmSync;
  const renameMock = t.mock.method(fs, "renameSync", (from, to) => {
    if (to === sidecar) throw Object.assign(new Error("proof rename refused"), { code: "EBUSY" });
    return rename(from, to);
  });
  const removeMock = t.mock.method(fs, "rmSync", (target, options) => {
    if (target.startsWith(sidecar + ".")) throw Object.assign(new Error("temporary proof is busy"), { code: "EBUSY" });
    return remove(target, options);
  });
  syncBuiltinESMExports();
  try {
    assert.equal(publish(), null);
    assert.deepEqual(store.provenNumbers(KEY), []);
    const names = (await readdir(dir)).filter(name => name.includes(".copy-proof.json."));
    assert.equal(names.length, 1, "failed cleanup really leaves a file");
    const held = (await stat(path.join(dir, names[0]))).size;
    assert.ok(held > 0);
    assert.equal(store.stats().bytes, held);
    assert.equal(store.inventory()[0].bytes, held);
    assert.equal(store.filesHeld(KEY), 0);
    assert.deepEqual(store.largestPiece(KEY), { index: -1, size: 0 });
  } finally {
    renameMock.mock.restore();
    removeMock.mock.restore();
    syncBuiltinESMExports();
  }
});

test("duration endpoints and nonpositive reconstructed samples are refused even inside supported extrema", () => {
  const { candidate, prove } = proofFixture();
  assert.ok(prove().proof);
  for (const [index, duration] of [[0, 0n], [1, 100002n], [2, 39999n], [3, 1n]]) {
    const samples = candidate.samples.map((sample, i) => i === index ? { ...sample, duration } : sample);
    assert.match(prove({ ...candidate, samples }).reason, new RegExp(`^copy-boundary-sample-duration: #${index} `));
  }
});

test("raw sample facts must agree with the separate decoded anchor and production frame", () => {
  const { candidate, tracks, prove } = proofFixture();
  assert.equal(prove().proof.continuityFrame, "100001", "the longest source ceiling need not be the first record");
  for (const changed of [{ firstSampleStart: 1000001n }, { productionFrame: 100002n }]) {
    assert.equal(prove(candidate, { tracks: [{ ...tracks[0], ...changed }] }).reason, "copy-boundary-range-mismatch");
  }
});

test("piece cap independently limits the first decoded anchor and the end shortage", () => {
  for (const [options, reason] of [
    [{ first: 1050000n }, "segment-start-outside-interval-vide"],
    [{ first: 980000n, cut: 1360000n, inflationIndex: 1 }, "segment-end-outside-interval-vide"]
  ]) {
    const { coverage, result, cut } = continuityFixture(options);
    assert.ok(result.proof, result.reason);
    assert.equal(judgePiece(fmp4Format, coverage, undefined, { from: 1, to: Number(cut) / 1e6,
      requiredKinds: ["vide"], copyBoundary: result }).reason, reason);
  }
});

test("guarded-only continuity refuses a gap even if a separate raw range reader joins its edges", () => {
  const { coverage, result } = continuityFixture({ inflation: 66733n, gap: 50000n });
  assert.ok(result.proof);
  const track = coverage.tracks[0];
  const merged = { tracks: [{ ...track, ranges: [{ start: track.ranges[0].start, end: track.ranges.at(-1).end, frame: track.productionFrame }] }] };
  assert.equal(judgePiece(fmp4Format, merged, undefined, { from: 1, to: 1.3, requiredKinds: ["vide"], copyBoundary: result }).reason,
    "segment-gap-within-interval-vide");
});

test("source frame ceiling is rescaled outward on the declared nonmicrosecond clock", () => {
  const packet = { pts: 1.99, duration: 400 / CLOCK, keyframe: true, ranges: [[0, 0]] };
  const bytes = Buffer.from([7]);
  const admitted = { tracks: [{ track: { type: "video" }, packets: [packet] }], readPacketSlices: () => [bytes] };
  const expected = evidenceOf(admitted, { from: 1, to: 2, origin: 1.99, index: 1, address: KEY, run: "native", hasNextCut: true });
  const samples = [{ start: 23856n, duration: 400n, sync: true, bytes }];
  const actual = { id: 1, timescale: 11988n, samples };
  const tracks = [{ id: 1, kind: "vide", timescale: 11988n, productionFrame: 400n, ranges: [{ start: 23856n, end: 24256n, frame: 400n }] }];
  const result = proveCopyBoundary({ readCopySamples: () => actual }, bytes, { tracks }, expected);
  assert.ok(result.proof, result.reason);
  assert.equal(result.proof.continuityFrame, "401", "ceil(33367 * 11988 / 1000000) is 401");
});

test("a proof-only interval reading still caps individual raw range allowances", () => {
  const { coverage, result } = continuityFixture({ inflation: 66733n, gap: 50000n });
  assert.ok(result.proof);
  assert.equal(coverage.tracks[0].ranges[1].frame, 66733n);
  assert.equal(judgePiece(fmp4Format, coverage, undefined, { from: 1, to: 1.3, requiredKinds: ["vide"],
    copyBoundary: { proof: result.proof } }).reason, "segment-gap-within-interval-vide");
});

test("the right neighbor uses its own source cadence and both of its cuts", () => {
  const { coverage, result } = continuityFixture();
  assert.ok(result.proof);
  const right = { ...coverage, copyBoundaryProof: result.proof };
  const shared = { address: KEY, rightIndex: 1, cut: 1, grid: [0, 1, 1.3] };
  const left = { tracks: [{ id: 1, kind: "vide", timescale: 1000000n, productionFrame: 33367n,
    ranges: [{ start: 0n, end: 966633n, frame: 33367n }] }] };
  assert.equal(judgeNeighbors(left, right, shared).whole, true);
  left.tracks[0].ranges[0].end = 950000n;
  assert.equal(judgeNeighbors(left, right, shared).whole, false);
  left.tracks[0].ranges[0].end = 1000000n;
  assert.equal(judgeNeighbors(left, right, { ...shared, grid: [0, 1, 1.31] }).whole, false);
  assert.equal(judgeNeighbors({ ...left, copyBoundaryProofInvalid: true }, right, shared).whole, false);
});

/** A producer can serialize invalid values with a perfectly valid checksum.
 * The file schema, not the checksum alone, must reject them. */
function sealedRecord(record) {
  const fields = ["version", "address", "index", "run", "fromMicros", "toMicros", "id",
    "timescale", "first", "last", "before", "after", "continuityFrame", "digest"];
  return { ...record, checksum: createHash("sha256").update(JSON.stringify(fields.map(field => record[field]))).digest("hex") };
}

test("record schema checks independently of a successful canonical checksum and exact byte binding", { timeout: LIMIT }, async t => {
  const { bytes, mediaRanges } = await diskProof(t);
  const proof = mediaRanges.copyBoundaryProof;
  const binding = { address: KEY, index: 1, run: proof.run };
  assert.deepEqual(sealedRecord(proof), proof);
  const valid = (record, changedBinding = binding, media = bytes, format = fmp4Format) =>
    format.validateCopyBoundaryProof(record, media, changedBinding);
  assert.equal(valid(proof), true);
  for (const [field, value] of [
    ["before", String(BigInt(proof.before) + 1n)], ["after", String(BigInt(proof.after) + 1n)],
    ["before", "00"], ["after", [proof.after]], ["run", ""], ["run", "bad-run"],
    ["continuityFrame", "0"], ["continuityFrame", "01"], ["fromMicros", String(proof.fromMicros)],
    ["fromMicros", -1], ["toMicros", proof.fromMicros], ["id", String(proof.id)], ["timescale", Number(proof.timescale)]
  ]) {
    const record = sealedRecord({ ...proof, [field]: value });
    assert.equal(valid(record, { ...binding, run: record.run }), false, `invalid producer ${field}=${JSON.stringify(value)}`);
  }
  assert.equal(valid(proof, { ...binding, run: "different" }), false);
  assert.equal(valid(proof, { ...binding, address: "another" }), false);
  assert.equal(valid(proof, { ...binding, index: 2 }), false);
  // A top-level opaque free box changes the digest without changing any media fact.
  const appended = Buffer.concat([bytes, box("free", Buffer.from("extra"))]);
  assert.equal(valid(proof, binding, appended), false);
  const alteredFormat = { ...fmp4Format, *pictureSampleSteps(raw, options) {
    const actual = yield* fmp4Format.pictureSampleSteps(raw, options);
    actual.ranges.tracks[0].ranges[0].start -= 1000000n;
    return actual;
  } };
  assert.equal(valid(proof, binding, bytes, alteredFormat), false, "the record disagrees with the range read of the bytes");
});

test("proof publication refuses invalid-present and invalid bound records rather than silently publishing ordinary bytes", { timeout: LIMIT }, async t => {
  const { store, bytes, name, mediaRanges, sidecar } = await diskProof(t);
  const proof = mediaRanges.copyBoundaryProof;
  for (const coverage of [
    { ...mediaRanges, copyBoundaryProofInvalid: true },
    { ...mediaRanges, copyBoundaryProof: sealedRecord({ ...proof, run: "different" }) },
    { ...mediaRanges, copyBoundaryProof: sealedRecord({ ...proof, index: 2 }) },
    { ...mediaRanges, copyBoundaryProof: sealedRecord({ ...proof, digest: "0".repeat(64) }) }
  ]) {
    assert.equal(store.publish(KEY, name, fieldFormat, { bytes, mediaRanges: coverage }), null);
    assert.deepEqual(store.provenNumbers(KEY), []);
    await assert.rejects(stat(sidecar), { code: "ENOENT" });
  }
});

test("watch invalidates a cached proof after parsed corrupt metadata and charges per-piece temporary retirement", { timeout: LIMIT }, async t => {
  const { store: original, bytes, name, mediaRanges } = await diskProof(t);
  const root = await mkdtemp(path.join(original.root, "watch-"));
  const store = new SegmentStore({ root });
  let notify;
  const mocked = t.mock.method(fs, "watch", (_dir, _options, listener) => {
    notify = listener;
    return Object.assign(new EventEmitter(), { close() {} });
  });
  syncBuiltinESMExports();
  try {
    const dir = store.directoryFor(KEY, fieldFormat);
    const sidecar = path.join(dir, fieldFormat.segmentFileName(1)) + ".copy-proof.json";
    assert.ok(store.publish(KEY, name, fieldFormat, { bytes, mediaRanges }));
    assert.ok(store.mediaRangesOf(KEY, 1).copyBoundaryProof);
    assert.equal(typeof notify, "function");
    writeFileSync(sidecar, "{}");
    notify("change", path.basename(sidecar));
    const ranges = store.mediaRangesOf(KEY, 1);
    assert.equal(ranges?.copyBoundaryProof, undefined);
    assert.ok(!ranges || ranges.copyBoundaryProofInvalid);
    const temp = sidecar + ".123.1.tmp";
    writeFileSync(temp, "temp");
    notify("rename", path.basename(temp));
    const size = (await stat(sidecar.slice(0, -".copy-proof.json".length))).size + 2 + 4;
    assert.equal(store.inventory()[0].segments[0].size, size);
    assert.equal(store.remove(KEY, 1), size);
    await assert.rejects(stat(temp), { code: "ENOENT" });
    assert.equal(store.stats().bytes, 0);
  } finally {
    store.dropAll("test finished");
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
});

test("strict declarations reject nested size-zero, undersized extended top-level and malformed init descendants", () => {
  const cases = [
    declaredFragment({ trafSuffix: Buffer.concat([u32(0), Buffer.from("free")]) }),
    declaredFragment({ topSuffix: Buffer.concat([u32(1), Buffer.from("free"), u32(0, 8)]) }),
    declaredFragment({ initChange: raw => changeInitDeclaration(raw, "stco", (b, at) => b.writeUInt32BE(0xfffffff0, at - 8)) })
  ];
  for (const bytes of cases) assert.throws(() => fmp4Format.readCopySamples(bytes), /Malformed MP4 box boundary/);
});

test("strict declarations reject illegal init flags, edit rates and default description indices", () => {
  for (const [type, change] of [
    ["tkhd", (b, at) => { b[at + 1] = 128; }],
    ["mdhd", (b, at) => { b[at + 3] = 1; }],
    ["mvhd", (b, at) => { b[at + 3] = 1; }],
    ["elst", (b, at) => { b[at + 19] = 1; }],
    ["elst", (b, at) => b.writeInt32BE(-2, at + 12)],
    ["trex", (b, at) => b.writeUInt32BE(0, at + 8)]
  ]) {
    assert.throws(() => fmp4Format.readCopySamples(declaredFragment({ initChange: raw => changeInitDeclaration(raw, type, change) })), undefined, type);
  }
});

test("strict declarations reject contradictory or empty track flags, zero descriptions, missing and malformed fragment headers and runs", () => {
  assert.throws(() => fmp4Format.readCopySamples(declaredFragment({ tfhdFlags: 0x30000 })));
  assert.throws(() => fmp4Format.readCopySamples(declaredFragment({ tfhdFlags: 0x20002, tfhdFields: u32(0) })));
  const base = declaredFragment({ tfhdFlags: 1, tfhdFields: u32(0, 0) });
  const absolute = base.indexOf(Buffer.from("moof")) - 4;
  changeInitDeclaration(base, "tfhd", (raw, at) => raw.writeBigUInt64BE(BigInt(absolute), at + 8));
  assert.deepEqual(fmp4Format.readCopySamples(base).samples, fmp4Format.readCopySamples(declaredFragment()).samples);
  const both = Buffer.from(base);
  changeInitDeclaration(both, "tfhd", (raw, at) => raw.writeUIntBE(0x20001, at + 1, 3));
  assert.throws(() => fmp4Format.readCopySamples(both));
  const noHeader = changeBoxType(declaredFragment(), "mfhd", "free");
  assert.throws(() => fmp4Format.readCopySamples(noHeader));
  const badHeader = declaredFragment();
  changeInitDeclaration(badHeader, "mfhd", (raw, at) => { raw[at] = 1; });
  assert.throws(() => fmp4Format.readCopySamples(badHeader));
  const empty = box("moof", box("mfhd", u32(0, 2)), box("traf",
    box("tfhd", u32(0x20000, 1)), box("tfdt", u32(0, 1080))));
  assert.throws(() => fmp4Format.readCopySamples(Buffer.concat([declaredFragment(), empty])));
});

test("failed ordinary replacement cannot retire the old proof while its exceptional media is still served", { timeout: LIMIT }, async t => {
  const { store, sidecar, name, bytes, mediaRanges, served, physical, before, published, announced } = await watchedReplacement(t);
  const rename = fs.renameSync;
  const mocked = t.mock.method(fs, "renameSync", (from, to) => {
    if (to === served) throw Object.assign(new Error("served rename refused"), { code: "EBUSY" });
    return rename(from, to);
  });
  syncBuiltinESMExports();
  try {
    assert.equal(store.publish(KEY, name, fieldFormat, { bytes }), null);
    assert.deepEqual(await readFile(served), physical);
    const fresh = new SegmentStore({ root: store.root });
    assert.equal(fresh.adoptWhatSurvived(key => key === KEY ? fieldFormat : null).adopted, 1);
    assert.equal(store.pathOf(KEY, 1), served);
    assert.equal(store.isClosed(KEY, 1), true);
    assert.deepEqual(store.provenNumbers(KEY), [1]);
    assert.equal(await store.waitFor(KEY, 1, Infinity, Promise.resolve()), true);
    assert.equal(fresh.pathOf(KEY, 1), served);
    const ranges = fresh.mediaRangesOf(KEY, 1);
    assert.deepEqual(ranges.copyBoundaryProof, mediaRanges.copyBoundaryProof,
      "the unchanged exceptional piece retains its matching proof");
    assert.equal(ranges.copyBoundaryProofInvalid, undefined);
    assert.equal(store.stats().bytes, physical.length + (await stat(sidecar)).size);
    assert.equal(store.revisionOf(KEY), before, "a refused media rename does not change the held media revision");
    assert.deepEqual(published, []);
    assert.equal(announced.mock.callCount(), 0);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
});

/** Watch only at the kernel notification boundary; bytes, adoption and accounting are real. */
async function watchedReplacement(t) {
  const { store: original, bytes, name, mediaRanges } = await diskProof(t);
  const root = await mkdtemp(path.join(original.root, "replacement-"));
  const initial = new SegmentStore({ root });
  initial.directoryFor(KEY, fieldFormat);
  assert.ok(initial.publish(KEY, name, fieldFormat, { bytes, mediaRanges }));
  const store = new SegmentStore({ root });
  const watches = new Map();
  const mocked = t.mock.method(fs, "watch", (dir, _options, listener) => {
    watches.set(dir, listener);
    return Object.assign(new EventEmitter(), { close() {} });
  });
  syncBuiltinESMExports();
  t.after(() => {
    store.dropAll("test finished");
    mocked.mock.restore();
    syncBuiltinESMExports();
  });
  const dir = store.directoryFor(KEY, fieldFormat);
  const served = path.join(dir, fieldFormat.segmentFileName(1));
  const sidecar = served + ".copy-proof.json";
  assert.equal(store.adoptWhatSurvived(key => key === KEY ? fieldFormat : null).adopted, 1);
  assert.deepEqual(store.mediaRangesOf(KEY, 1).copyBoundaryProof, mediaRanges.copyBoundaryProof);
  const proofBytes = (await stat(sidecar)).size;
  const physicalBytes = (await stat(sidecar.slice(0, -".copy-proof.json".length))).size;
  assert.equal(store.stats().bytes, physicalBytes + proofBytes);
  const physical = await readFile(served);
  const before = store.revisionOf(KEY);
  const published = [];
  store.onPublished((key, index) => published.push([key, index]));
  const announced = t.mock.method(store, "announce");
  const notify = (file, event = "rename") => {
    assert.equal(typeof watches.get(path.dirname(file)), "function");
    watches.get(path.dirname(file))(event, path.basename(file));
  };
  const replacement = Buffer.concat([bytes, box("free", Buffer.from("distinct replacement bytes"))]);
  const proof = sealedRecord({ ...mediaRanges.copyBoundaryProof, digest: createHash("sha256").update(replacement).digest("hex") });
  assert.ok(fieldFormat.validateCopyBoundaryProof(proof, replacement, { address: KEY, index: 1, run: proof.run }));
  return { store, bytes, name, mediaRanges, served, sidecar, proofBytes, physical, before, published, announced, notify, replacement, proof };
}

test("failed exceptional replacement never leaves unchanged exceptional media without present evidence", { timeout: LIMIT }, async t => {
  const { store, name, mediaRanges, served, sidecar, physical, published, announced, notify, replacement, proof } = await watchedReplacement(t);
  const rename = fs.renameSync;
  const mocked = t.mock.method(fs, "renameSync", (from, to) => {
    if (to === served) throw Object.assign(new Error("served rename refused"), { code: "EBUSY" });
    return rename(from, to);
  });
  syncBuiltinESMExports();
  try {
    assert.equal(store.publish(KEY, name, fieldFormat, { bytes: replacement, mediaRanges: { ...mediaRanges, copyBoundaryProof: proof } }), null);
    assert.deepEqual(await readFile(served), physical);
    const retained = JSON.parse(await readFile(sidecar, "utf8"));
    const check = () => {
      const ranges = store.mediaRangesOf(KEY, 1);
      if (retained.checksum === mediaRanges.copyBoundaryProof.checksum) {
        assert.deepEqual(ranges.copyBoundaryProof, mediaRanges.copyBoundaryProof);
      } else {
        assert.deepEqual(retained, proof);
        assert.ok(!ranges || ranges.copyBoundaryProofInvalid);
        assert.equal(ranges?.copyBoundaryProof, undefined);
      }
      assert.deepEqual(published, []);
      assert.equal(announced.mock.callCount(), 0);
    };
    check();
    notify(sidecar);
    check();
    assert.equal(store.stats().bytes, physical.length + (await stat(sidecar)).size);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
});

test("proof retirement refusal after a served rename reconciles replacement bytes without publication", { timeout: LIMIT }, async t => {
  const { store, name, mediaRanges, served, sidecar, proofBytes, before, published, announced, notify, replacement } = await watchedReplacement(t);
  const remove = fs.rmSync;
  const mocked = t.mock.method(fs, "rmSync", (target, options) => {
    if (target === sidecar) throw Object.assign(new Error("proof is busy"), { code: "EBUSY" });
    return remove(target, options);
  });
  syncBuiltinESMExports();
  try {
    assert.equal(store.publish(KEY, name, fieldFormat, { bytes: replacement }), null);
    assert.deepEqual(await readFile(served), replacement, "the rename actually completed before retirement failed");
    assert.deepEqual(JSON.parse(await readFile(sidecar, "utf8")), mediaRanges.copyBoundaryProof);
    const mediaSize = (await stat(served)).size;
    assert.equal((await stat(sidecar)).size, proofBytes);
    const check = () => {
      const ranges = store.mediaRangesOf(KEY, 1);
      assert.ok(!ranges || ranges.copyBoundaryProofInvalid);
      assert.equal(ranges?.copyBoundaryProof, undefined, "the old cached proof has no authority over the replacement");
      assert.equal(store.stats().bytes, mediaSize + proofBytes);
      assert.deepEqual(store.inventory(), [{ key: KEY, bytes: mediaSize + proofBytes, segments: [{ index: 1, size: mediaSize + proofBytes }] }]);
      assert.ok(store.revisionOf(KEY) > before, "the held revision reflects the successful media rename");
      assert.deepEqual(published, []);
      assert.equal(announced.mock.callCount(), 0);
    };
    check();
    await assertUnavailable(store);
    notify(served);
    notify(sidecar, "change");
    check();
    await assertUnavailable(store);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(store.remove(KEY, 1), replacement.length + proofBytes);
  assert.equal(store.stats().bytes, 0);
});

test("successful store-owned publication announces once while a self-named muxer still announces on watch", { timeout: LIMIT }, async t => {
  const { store, name, served, sidecar, published, announced, notify, replacement } = await watchedReplacement(t);
  assert.equal(store.publish(KEY, name, fieldFormat, { bytes: replacement }), path.basename(served));
  await assert.rejects(stat(sidecar), { code: "ENOENT" });
  assert.deepEqual(published, [[KEY, 1]]);
  assert.equal(announced.mock.callCount(), 1);
  assert.equal(store.pathOf(KEY, 1), served);
  assert.equal(store.isClosed(KEY, 1), true);
  assert.equal(await store.waitFor(KEY, 1, Infinity, Promise.resolve()), true);
  notify(served);
  notify(sidecar);
  assert.deepEqual(published, [[KEY, 1]], "the watch must not announce the same store-owned publication again");
  assert.equal(announced.mock.callCount(), 1);
  const selfNamed = "self-named-muxer";
  const dir = store.directoryFor(selfNamed, fieldFormat);
  const file = path.join(dir, fieldFormat.segmentFileName(0));
  const wait = store.waitFor(selfNamed, 0, Infinity);
  writeFileSync(file, replacement);
  notify(file);
  assert.equal(store.waitingFor(selfNamed), 0);
  assert.equal(await wait, true);
  assert.deepEqual(published, [[KEY, 1], [selfNamed, 0]]);
  assert.equal(announced.mock.callCount(), 2);
  assert.equal(store.isClosed(selfNamed, 0), true);
  assert.equal(await store.waitFor(selfNamed, 0, Infinity, Promise.resolve()), true);
});

for (const [label, options] of [
  ["missing stsd", { initChange: b => changeInitDeclaration(b, "stsd", (raw, at) => raw.write("free", at - 4)) }],
  ["stsd version", { initChange: b => changeInitDeclaration(b, "stsd", (raw, at) => { raw[at] = 1; }) }],
  ["stsd flags", { initChange: b => changeInitDeclaration(b, "stsd", (raw, at) => { raw[at + 3] = 1; }) }],
  ["stsd count with no declared entry", { initChange: b => changeInitDeclaration(b, "stsd", (raw, at) => raw.writeUInt32BE(0, at + 4)) }],
  ["stsd count larger than actual entries", { initChange: b => changeInitDeclaration(b, "stsd", (raw, at) => raw.writeUInt32BE(2, at + 4)) }],
  ["stsd entry beyond the enclosing declaration", { initChange: b => changeInitDeclaration(b, "stsd", (raw, at) => raw.writeUInt32BE(1000, at + 8)) }],
  ["stsd undersized SampleEntry in an otherwise well-formed box", { sampleEntries: [box("avc1", Buffer.alloc(7))] }],
  ["stsd omits a second complete description from its count", {
    sampleEntries: [box("avc1", Buffer.alloc(78)), box("avc1", Buffer.alloc(78))],
    initChange: b => changeInitDeclaration(b, "stsd", (raw, at) => raw.writeUInt32BE(1, at + 4))
  }],
  ["trex selects a nonexistent description despite a valid explicit override", { tfhdFlags: 0x20002, tfhdFields: u32(1), initChange: b => changeInitDeclaration(b, "trex", (raw, at) => raw.writeUInt32BE(2, at + 8)) }],
  ["trex selects a nonexistent description", { initChange: b => changeInitDeclaration(b, "trex", (raw, at) => raw.writeUInt32BE(2, at + 8)) }],
  ["tfhd selects a nonexistent description", { tfhdFlags: 0x20002, tfhdFields: u32(2) }],
  ["missing trex despite all explicit fragment defaults", {
    tfhdFlags: 0x2003a, tfhdFields: u32(1, 40, 2, 0),
    initChange: b => changeInitDeclaration(b, "trex", (raw, at) => raw.write("free", at - 4))
  }],
  ["a second real edit", { edits: [[1000, 0], [1000, 2000]] }],
  ["an empty edit after real media", { edits: [[1000, 0], [1000, -1]] }]
]) {
  test(`strict source proof refuses ${label} even with otherwise valid picture facts`, () => {
    assert.ok(declaredProof().proof);
    const bytes = declaredFragment(options);
    assert.equal(declaredProof(bytes).reason, "copy-boundary-malformed-samples");
  });
}

test("the selected default or explicit second sample description is accepted when two real entries are declared", () => {
  const ordinary = fmp4Format.readCopySamples(declaredFragment());
  const sampleEntries = [box("avc1", Buffer.alloc(78)), box("avc1", Buffer.alloc(78))];
  for (const options of [
    { sampleEntries, initChange: b => changeInitDeclaration(b, "trex", (raw, at) => raw.writeUInt32BE(2, at + 8)) },
    { sampleEntries, tfhdFlags: 0x20002, tfhdFields: u32(2) }
  ]) {
    assert.deepEqual(fmp4Format.readCopySamples(declaredFragment(options)), ordinary);
    assert.ok(declaredProof(declaredFragment(options)).proof);
  }
});

test("supported affine leading empty edits followed by one real edit retain the actual picture clock", () => {
  const ordinary = fmp4Format.readCopySamples(declaredFragment());
  const edited = fmp4Format.readCopySamples(declaredFragment({ edits: [[100, -1], [200, -1], [3000, 300]],
    tfhdFlags: 0x20002, tfhdFields: u32(1) }));
  assert.deepEqual(edited, ordinary);
});

for (const origin of [999, 1000, 1079]) {
  test(`strict proof rejects per-track decode origin ${origin} before the prior end despite unchanged PTS and payload`, () => {
    const first = declaredFragment();
    const join = next => Buffer.concat([first, next.subarray(next.indexOf(Buffer.from("moof")) - 4)]);
    const control = join(declaredFragment({ decodeClock: 1080 }));
    const expected = fmp4Format.readCopySamples(control);
    const difference = 1080 - origin;
    const candidate = join(declaredFragment({ decodeClock: origin, firstComposition: difference, secondComposition: -50 + difference }));
    assert.deepEqual(fmp4Format.readMediaRanges(candidate), fmp4Format.readMediaRanges(control), "composition compensates for changed decode clock");
    assert.deepEqual(expected.samples.map(({ start }) => start), [1000n, 990n, 1080n, 1070n]);
    assert.throws(() => fmp4Format.readCopySamples(candidate));
  });
}

test("separated reconstructed decode origins and signed compositions stay valid", () => {
  const first = declaredFragment();
  const next = declaredFragment({ decodeClock: 1120, firstComposition: -40, secondComposition: -90 });
  assert.deepEqual(fmp4Format.readCopySamples(Buffer.concat([first, next.subarray(next.indexOf(Buffer.from("moof")) - 4)])).samples.map(s => s.start),
    [1000n, 990n, 1080n, 1070n]);
});

/** Default-width runs with an independently specified payload offset for each run. */
function defaultRuns(runs, payload = Buffer.from([7, 8, 9, 10]), audioRuns = null) {
  const tracks = [{ id: 1, kind: "video", timescale: 1000, durations: [], edits: [[0, 0]] }];
  if (audioRuns) tracks.push({ id: 2, kind: "audio", timescale: 1000, durations: [], edits: [[0, 0]] });
  const init = movieFile({ movieDuration: 3000, tracks, trackDefaults: tracks.map(({ id }) => [id, 40]) });
  const traf = (id, entries, offset) => box("traf", box("tfhd", u32(0x20010, id, 1)), box("tfdt", u32(0, 1000)),
    ...entries.map(([count, start]) => box("trun", u32(1, count, offset + start))));
  const moof = offset => box("moof", box("mfhd", u32(0, 1)), traf(1, runs, offset),
    ...(audioRuns ? [traf(2, audioRuns, offset)] : []));
  return Buffer.concat([init, moof(moof(0).length + 8), box("mdat", payload)]);
}

test("valid disjoint default-width runs describe each payload byte once", () => {
  const bytes = defaultRuns([[2, 0], [2, 2]]);
  assert.deepEqual(fmp4Format.readCopySamples(bytes).samples.map(s => [s.start, s.duration, s.bytes[0]]),
    [[1000n, 40n, 7], [1040n, 40n, 8], [1080n, 40n, 9], [1120n, 40n, 10]]);
  const multiplexed = defaultRuns([[2, 0]], undefined, [[2, 2]]);
  assert.deepEqual(fmp4Format.readCopySamples(multiplexed).samples.map(s => s.bytes[0]), [7, 8]);
});

for (const [label, runs, audioRuns] of [
  ["aggregate overlap within the payload count", [[2, 0], [2, 1]]],
  ["aggregate repeated ranges exceeding the payload count", [[4, 0], [4, 0]]],
  ["a later default run extends past the payload", [[2, 0], [3, 2]]],
  ["repeated payload across video and audio tracks", [[2, 0]], [[2, 0]]]
]) {
  test(`strict preflight refuses ${label} before slicing sample payloads`, t => {
    const raw = defaultRuns(runs, undefined, audioRuns);
    const original = Buffer.prototype.subarray;
    let sampleSlices = 0;
    const payloadAt = raw.length - 4;
    const mocked = t.mock.method(Buffer.prototype, "subarray", function (start, end) {
      if (this === raw && start >= payloadAt && end === start + 1) sampleSlices++;
      return original.call(this, start, end);
    });
    try {
      let refused = false;
      try { fmp4Format.readCopySamples(raw); } catch { refused = true; }
      assert.equal(sampleSlices, 0, "no sample payloads materialized before complete aggregate validation");
      assert.equal(refused, true);
    } finally {
      mocked.mock.restore();
    }
  });
}

for (const [label, runs] of [
  ["50,000 defaulted samples with only four payload bytes", [[50000, 0]]],
  ["two repeated runs declaring the same payload", [[4, 0], [4, 0]]]
]) {
  test(`exceptional EncodeRuns close rejects ${label} without tolerant range materialization`, { timeout: LIMIT }, async t => {
    const source = await movie(t);
    const raw = defaultRuns(runs);
    let walks = 0;
    const format = { ...fieldFormat, mediaRangeSteps(bytes, options) {
      if (bytes.equals(raw)) walks++;
      return fieldFormat.mediaRangeSteps(bytes, options);
    } };
    const p = publisher(t, source, null, format);
    assert.deepEqual(await p.make(1, 1, { alteredBytes: raw }), []);
    assert.equal(walks, 0, "malformed exceptional input must fail strict preflight before the tolerant range reader");
  });
}

/** Store queries, serving and waits agree independently of physical inventory. */
async function assertUnavailable(store, { key = KEY, index = 1 } = {}) {
  const waiting = store.waitFor(key, index, Infinity, Promise.resolve());
  assert.equal(await waiting, false, "physical files cannot satisfy a readiness waiter");
  assert.equal(store.pathOf(key, index), null);
  assert.equal(store.isClosed(key, index), false);
  assert.ok(!store.provenNumbers(key).includes(index));
  assert.equal(store.sizesOf(key).has(index), false, "unavailable bytes never enter transfer/peak forecasts");
  assert.equal(store.largestPiece(key).index, -1);
}

test("a same-byte ordinary rename with failed proof retirement has no ready path before or after watch and restart", { timeout: LIMIT }, async t => {
  const { store, name, bytes, served, sidecar, proofBytes, published, announced, notify } = await watchedReplacement(t);
  const remove = fs.rmSync;
  const mocked = t.mock.method(fs, "rmSync", (target, options) => {
    if (target === sidecar) throw Object.assign(new Error("proof is busy"), { code: "EBUSY" });
    return remove(target, options);
  });
  syncBuiltinESMExports();
  try {
    assert.equal(store.publish(KEY, name, fieldFormat, { bytes }), null);
    assert.deepEqual(await readFile(served), bytes, "the ordinary media rename completed with identical media");
    assert.equal((await stat(sidecar)).size, proofBytes, "the old proof survived retirement refusal");
    await assertUnavailable(store);
    assert.equal(store.stats().bytes, bytes.length + proofBytes);
    notify(served);
    notify(sidecar, "change");
    await assertUnavailable(store);
    assert.deepEqual(published, []);
    assert.equal(announced.mock.callCount(), 0);
    const fresh = new SegmentStore({ root: store.root });
    fresh.adoptWhatSurvived(key => key === KEY ? fieldFormat : null);
    await assertUnavailable(fresh);
    assert.equal(fresh.stats().bytes, bytes.length + proofBytes);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(store.remove(KEY, 1), bytes.length + proofBytes);
  await assert.rejects(stat(served), { code: "ENOENT" });
  await assert.rejects(stat(sidecar), { code: "ENOENT" });
  assert.equal(store.stats().bytes, 0);
});

for (const corrupt of [false, true]) {
  test(`required proof ${corrupt ? "corruption" : "deletion"} removes ready authority while retaining and reclaiming actual disk bytes`, { timeout: LIMIT }, async t => {
    const { store, served, sidecar, physical, published, announced, notify } = await watchedReplacement(t);
    if (corrupt) await writeFile(sidecar, "{}");
    else await rm(sidecar);
    const held = physical.length + (corrupt ? 2 : 0);
    assert.deepEqual(await readFile(served), physical, "media itself has not changed");
    notify(sidecar, corrupt ? "change" : "rename");
    await assertUnavailable(store);
    assert.equal(store.stats().bytes, held);
    assert.equal(store.filesHeld(KEY), 1, "an unavailable physical media file is still held");
    assert.deepEqual(store.inventory(), [{ key: KEY, bytes: held, segments: [{ index: 1, size: held }] }]);
    assert.deepEqual(published, []);
    assert.equal(announced.mock.callCount(), 0);
    const fresh = new SegmentStore({ root: store.root });
    fresh.adoptWhatSurvived(key => key === KEY ? fieldFormat : null);
    await assertUnavailable(fresh);
    assert.equal(fresh.stats().bytes, held);
    assert.equal(fresh.remove(KEY, 1), held);
    await assert.rejects(stat(served), { code: "ENOENT" });
    assert.equal(fresh.stats().bytes, 0);
  });
}

test("a fresh proof-bearing reread rejects malformed generated counts before the tolerant range port", { timeout: LIMIT }, async t => {
  const { store, name, bytes, mediaRanges, served, sidecar } = await watchedReplacement(t);
  const malformed = defaultRuns([[50000, 0]]);
  // Replace only the on-disk media after successful publication. The old
  // record remains present, so this cannot be treated as ordinary absence.
  assert.ok(store.publish(KEY, name, fieldFormat, { bytes, mediaRanges }));
  await writeFile(served, malformed);
  assert.ok((await stat(sidecar)).size > 0);
  let walks = 0;
  const format = { ...fieldFormat, mediaRangeSteps(raw, options) {
    if (raw.equals(malformed)) walks++;
    return fieldFormat.mediaRangeSteps(raw, options);
  } };
  const fresh = new SegmentStore({ root: store.root });
  fresh.adoptWhatSurvived(key => key === KEY ? format : null);
  fresh.mediaRangesOf(KEY, 1);
  assert.equal(walks, 0, "invalid-present stored media must never materialize tolerant sample arrays");
  await assertUnavailable(fresh);
});

async function streamBytes(answer) {
  assert.equal(answer?.kind, "file");
  const chunks = [];
  for await (const chunk of answer.stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

test("actual active and retained media transfer and init equal the ordinary publication of the identical original fragment", { timeout: LIMIT }, async t => {
  const { store, bytes, name, mediaRanges } = await diskProof(t);
  const p = publisher(t, null, store);
  t.mock.method(p.manager.renditions, "declaredTracks", () => ({ video: true, audio: false }));
  const file = fieldFormat.segmentFileName(1), init = fieldFormat.initFileName;
  assert.ok(store.publish(KEY, name, fieldFormat, { bytes, mediaRanges }));
  const serving = p.manager.serving;
  assert.deepEqual(await store.readSegmentBytes(KEY, 1), bytes, "the owner returns exactly the original media");
  const calls = [];
  for (const method of ["stripInit", "extractInit", "countSegmentTracks"]) {
    const actual = fieldFormat[method];
    t.mock.method(fieldFormat, method, function (raw, ...rest) {
      calls.push([method, raw]);
      return actual.call(this, raw, ...rest);
    });
  }
  const header = await streamBytes(await serving.getFileStream(p.session.id, init));
  const proved = await streamBytes(await serving.getFileStream(p.session.id, file));
  const retainedRaw = [];
  const prepareRetained = fmp4Format.prepareSegmentBytes;
  t.mock.method(fmp4Format, "prepareSegmentBytes", function (fragment, options) {
    retainedRaw.push(options.rawBytes);
    return prepareRetained.call(this, fragment, options);
  });
  const retained = await streamBytes(await serving.storedPieceOf(KEY, p.session.id, file));
  assert.deepEqual(retainedRaw, [bytes], "the retained format receives precisely the original media");
  assert.deepEqual(retained, proved);
  assert.ok(calls.some(([method]) => method === "stripInit"));
  assert.ok(calls.some(([method]) => method === "extractInit"));
  for (const [, raw] of [...calls]) assert.ok(raw.equals(bytes) || raw.equals(fmp4Format.extractInit(bytes)) ||
    raw.equals(fmp4Format.stripInit(bytes)), "the format sees only original media and original media-derived bytes");
  assert.ok(proved.length > 0);
  assert.deepEqual(proved, fieldFormat.prepareSegmentBytes(fieldFormat.stripInit(bytes), {
    rawBytes: bytes, initBytes: header, startSeconds: fieldFormat.readSegmentStartSeconds(bytes)
  }), "transfer applies only the existing media rewrite to the exact original bytes");
  assert.deepEqual(store.sizesOf(KEY), new Map([[1, bytes.length]]), "available media forecast excludes private durable identity");
  assert.ok(store.publish(KEY, name, fieldFormat, { bytes }));
  assert.deepEqual(await readFile(store.pathOf(KEY, 1)), bytes, "ordinary stored bytes retain exact original representation");
  assert.equal(store.mediaRangesOf(KEY, 1)?.copyBoundaryProof, undefined, "ordinary replacement cannot keep a cached proof");
  assert.deepEqual(proved, await streamBytes(await serving.getFileStream(p.session.id, file)));
  assert.deepEqual(retained, await streamBytes(await serving.storedPieceOf(KEY, p.session.id, file)));
  assert.deepEqual(header, await streamBytes(await serving.getFileStream(p.session.id, init)));
  assert.deepEqual(header, fieldFormat.prepareSharedInit(fieldFormat.extractInit(bytes), { audioEncoderDelay: 0 }));
});

test("missing required proof cannot satisfy real segment serving, retained serving or first-ready measurement", { timeout: LIMIT }, async t => {
  const { store, served, sidecar, notify } = await watchedReplacement(t);
  const p = publisher(t, null, store);
  const serving = p.manager.serving;
  const file = fieldFormat.segmentFileName(1);
  const first = t.mock.method(p.manager.coldStarts, "noteSegmentServed");
  assert.ok(serving.hasStoredPiece(KEY, file));
  const encode = p.manager.encodeOrchestrator;
  encode.notePriorityMap(KEY, [{ from: 1, to: 1, priority: 1, withinSeconds: 0 }]);
  encode.reconcile();
  assert.equal(encode.coverageOf(KEY).isReady(1), true);
  await rm(sidecar);
  assert.ok((await stat(served)).size > 0);
  const answer = await serving.getFileStream(p.session.id, file);
  if (answer.stream) await streamBytes(answer);
  assert.notEqual(answer.kind, "file", "missing proof may never serve actual media");
  assert.equal(first.mock.callCount(), 0, "missing proof may never record first-ready");
  notify(sidecar, "rename");
  encode.reconcile();
  assert.equal(encode.coverageOf(KEY).isReady(1), false, "the planner recomputes from the same unavailable path authority");
  assert.equal(serving.hasStoredPiece(KEY, file), false);
  assert.equal(await serving.storedPieceOf(KEY, p.session.id, file), null);
  assert.equal(await serving.waitForSegment(p.session.id, file, Infinity, Promise.resolve()), false);
  assert.deepEqual(serving.producedNumbers(p.session), []);
});

test("exceptional rename mismatch leaves an unavailable pair immediately and after fresh adoption", { timeout: LIMIT }, async t => {
  const { store, name, mediaRanges, served, sidecar, physical, published, announced, notify, replacement, proof } = await watchedReplacement(t);
  const rename = fs.renameSync;
  const mocked = t.mock.method(fs, "renameSync", (from, to) => {
    if (to === served) throw Object.assign(new Error("served rename refused"), { code: "EBUSY" });
    return rename(from, to);
  });
  syncBuiltinESMExports();
  try {
    assert.equal(store.publish(KEY, name, fieldFormat, { bytes: replacement, mediaRanges: { ...mediaRanges, copyBoundaryProof: proof } }), null);
    assert.deepEqual(await readFile(served), physical);
    const retained = JSON.parse(await readFile(sidecar, "utf8"));
    if (retained.checksum === mediaRanges.copyBoundaryProof.checksum) {
      // An implementation may retain the prior valid pair instead of leaving
      // the new record alongside unchanged old media.
      assert.equal(store.pathOf(KEY, 1), served);
      return;
    }
    assert.deepEqual(retained, proof);
    await assertUnavailable(store);
    notify(sidecar);
    await assertUnavailable(store);
    assert.deepEqual(published, []);
    assert.equal(announced.mock.callCount(), 0);
    const fresh = new SegmentStore({ root: store.root });
    fresh.adoptWhatSurvived(key => key === KEY ? fieldFormat : null);
    await assertUnavailable(fresh);
    assert.equal(fresh.stats().bytes, physical.length + (await stat(sidecar)).size);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
});

for (const missing of ["proof", "media"]) {
  test(`restoring the matching marked ${missing} by watch wakes an already registered waiter once`, { timeout: LIMIT }, async t => {
    const { store, served, sidecar, notify, published, announced } = await watchedReplacement(t);
    const file = missing === "proof" ? sidecar : served;
    const saved = await readFile(file);
    await rm(file);
    notify(file);
    await assertUnavailable(store);
    const waiting = store.waitFor(KEY, 1, Infinity);
    assert.equal(store.waitingFor(KEY), 1);
    store.announce(KEY, 1);
    assert.equal(store.waitingFor(KEY), 1, "an announce cannot decide readiness while pair is invalid");
    announced.mock.resetCalls();
    // The counterpart is physically present, but not a ready pair yet.
    await writeFile(file, saved);
    notify(file);
    assert.equal(store.waitingFor(KEY), 0);
    assert.equal(await waiting, true);
    assert.equal(store.pathOf(KEY, 1), served);
    assert.deepEqual(published, [[KEY, 1]]);
    assert.equal(announced.mock.callCount(), 1);
    notify(sidecar, "change");
    assert.deepEqual(published, [[KEY, 1]]);
    assert.equal(announced.mock.callCount(), 1);
  });
}

test("a whole read spanning a same-path ordinary replacement never returns stale original bytes", { timeout: LIMIT }, async t => {
  const { store, name, bytes, served, replacement } = await watchedReplacement(t);
  assert.ok(store.publish(KEY, name, fieldFormat, { bytes }));
  let snapshot, release;
  const held = new Promise(resolve => { release = resolve; });
  const began = Promise.withResolvers();
  const actualRead = fs.promises.readFile;
  const actualOpen = fs.promises.open;
  const holdWith = async raw => {
    snapshot = raw;
    began.resolve();
    await held;
  };
  // The read is held once its bytes are taken, whether it is `readFile` or a handle opened for the file.
  const mocked = t.mock.method(fs.promises, "readFile", async (file, ...options) => {
    const raw = await actualRead(file, ...options);
    if (file === served) await holdWith(raw);
    return raw;
  });
  const opened = t.mock.method(fs.promises, "open", async (file, ...options) => {
    const handle = await actualOpen(file, ...options);
    if (file !== served) return handle;
    const close = handle.close.bind(handle);
    handle.close = async () => {
      await holdWith(await actualRead(file));
      return close();
    };
    return handle;
  });
  syncBuiltinESMExports();
  try {
    const reading = store.readSegmentBytes(KEY, 1, served);
    await began.promise;
    assert.deepEqual(snapshot, bytes);
    assert.ok(store.publish(KEY, name, fieldFormat, { bytes: replacement }));
    assert.equal(store.pathOf(KEY, 1), served, "the canonical path did not change");
    release();
    assert.equal(await reading, null);
  } finally {
    release();
    mocked.mock.restore();
    opened.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(await store.readSegmentBytes(KEY, 1, served), replacement);
});

test("ordinary current raw rewrite rejects malformed proof-bearing following input before slicing even its first sample", t => {
  const current = declaredFragment();
  const following = defaultRuns([[2, 0], [2, 1]]);
  const original = Buffer.prototype.subarray;
  let slices = 0;
  const mocked = t.mock.method(Buffer.prototype, "subarray", function (start, end) {
    if (this === following && start >= following.length - 4 && end === start + 1) slices++;
    return original.call(this, start, end);
  });
  try {
    assert.throws(() => presentationSegment(current, following, { from: 0.9, to: 1.1 },
      { proofBearing: false, followingProofBearing: true }), /Overlapping fragment payload ranges/);
    assert.equal(slices, 0, "the following required input has not entered permissive materialization");
  } finally {
    mocked.mock.restore();
  }
});

test("an ordinary current piece cannot walk malformed proof-bearing following bytes through its tolerant range port", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  const malformed = defaultRuns([[50000, 0]]);
  let tolerant = 0, followingRead = 0;
  const format = { ...fieldFormat, mediaRangeSteps(raw, options) {
    if (raw.equals(malformed)) tolerant++;
    return fieldFormat.mediaRangeSteps(raw, options);
  }, pictureSampleSteps(raw, options) {
    if (raw.equals(malformed)) followingRead++;
    return fieldFormat.pictureSampleSteps(raw, options);
  } };
  const p = publisher(t, source, null, format);
  assert.deepEqual(await p.make(0, 1, { append: true, alteredBytes: name =>
    format.segmentIndexFromName(format.servedNameOf(name)) === 1 ? malformed : null,
    observeRun(run) { assert.equal(run.copyBoundaries.get(0), null, "the current source piece requires no excursion proof"); }
  }), []);
  assert.ok(followingRead > 0, "the following bytes were examined");
  assert.equal(tolerant, 0, "the malformed required input never uses tolerant range parsing");
});

test("strict preflight refuses a data offset outside actual mdat even within the total byte budget", () => {
  const raw = defaultRuns([[2, -4]]);
  assert.throws(() => fmp4Format.readCopySamples(raw), /sample bytes are incomplete/);
});

test("strict preflight refuses zero constant and variable sizes and durations", () => {
  for (const [type, field] of [["tfhd", 8], ["trex", 12], ["trun", 12]]) {
    const raw = type === "trun" ? declaredFragment() : defaultRuns([[2, 0]]);
    changeInitDeclaration(raw, type, (b, at) => b.writeUInt32BE(0, at + field));
    assert.throws(() => fmp4Format.readCopySamples(raw), /sample bytes are incomplete/);
  }
  const variableDuration = declaredFragment({ trunFlags: 0xf01, trunExtra: Buffer.alloc(8) });
  // Each described sample has zero duration; all entries still fit their declaration.
  changeInitDeclaration(variableDuration, "trun", (b, at) => { b.writeUInt32BE(0, at + 12); b.writeUInt32BE(2, at + 16); });
  assert.throws(() => fmp4Format.readCopySamples(variableDuration), /sample bytes are incomplete/);
});

test("strict preflight refuses unexpected picture cardinality before materializing any samples", t => {
  const raw = defaultRuns([[2, 0], [2, 2]]);
  let slices = 0;
  const subarray = Buffer.prototype.subarray;
  const mocked = t.mock.method(Buffer.prototype, "subarray", function (start, end) {
    if (this === raw && start >= raw.length - 4 && end === start + 1) slices++;
    return subarray.call(this, start, end);
  });
  try {
    assert.throws(() => fmp4Format.readCopySamples(raw, { expectedCount: 3 }), { sampleCount: 4 });
    assert.equal(slices, 0);
  } finally { mocked.mock.restore(); }
});

test("required current raw rewrite rejects aggregate overlap before materializing payload", t => {
  const raw = defaultRuns([[2, 0], [2, 1]]);
  let slices = 0;
  const original = Buffer.prototype.subarray;
  const mocked = t.mock.method(Buffer.prototype, "subarray", function (start, end) {
    if (this === raw && start >= raw.length - 4 && end === start + 1) slices++;
    return original.call(this, start, end);
  });
  try {
    assert.throws(() => presentationSegment(raw, null, { from: 0.9, to: 1.2 }, { proofBearing: true }), /Overlapping fragment payload ranges/);
    assert.equal(slices, 0);
  } finally { mocked.mock.restore(); }
});

test("valid required current closure uses strict facts for ranges without a second tolerant walk", { timeout: LIMIT }, async t => {
  const source = await movie(t);
  let tolerant = 0;
  const format = { ...fieldFormat, mediaRangeSteps(raw, options) {
    tolerant++;
    return fieldFormat.mediaRangeSteps(raw, options);
  } };
  const p = publisher(t, source, null, format);
  assert.deepEqual(await p.make(1, 1), [1]);
  assert.equal(tolerant, 0);
});

test("a separately sealed producer record of identical bytes cannot replace the marked proof", { timeout: LIMIT }, async t => {
  const { store, sidecar, bytes, mediaRanges, notify } = await watchedReplacement(t);
  const proof = sealedRecord({ ...mediaRanges.copyBoundaryProof, run: "anotherproducer" });
  assert.ok(fieldFormat.validateCopyBoundaryProof(proof, bytes, { address: KEY, index: 1 }));
  await writeFile(sidecar, JSON.stringify(proof));
  notify(sidecar, "change");
  await assertUnavailable(store);
});

test("required proof removal invalidates the path query before a watcher notice", { timeout: LIMIT }, async t => {
  const { store, sidecar } = await watchedReplacement(t);
  await rm(sidecar);
  assert.equal(store.pathOf(KEY, 1), null);
  await assertUnavailable(store);
});

test("required proof removal reaches the bulk query by the watcher notice, or by a query of that piece", { timeout: LIMIT }, async t => {
  const { store, sidecar, notify } = await watchedReplacement(t);
  await rm(sidecar);
  const real = fs.statSync;
  const stats = t.mock.method(fs, "statSync", (...args) => real(...args));
  syncBuiltinESMExports();
  try {
    assert.deepEqual(store.provenNumbers(KEY), [1], "nothing has been reported about the piece");
    assert.equal(stats.mock.callCount(), 0);
  } finally {
    stats.mock.restore();
    syncBuiltinESMExports();
  }
  notify(sidecar);
  assert.deepEqual(store.provenNumbers(KEY), []);
  await assertUnavailable(store);
});

test("ordinary publication interrupted by physical removal at rename cannot announce a ready piece", { timeout: LIMIT }, async t => {
  const { store, name, served, published, announced, replacement } = await watchedReplacement(t);
  const rename = fs.renameSync;
  const mocked = t.mock.method(fs, "renameSync", (from, to) => {
    rename(from, to);
    if (to === served) fs.rmSync(to);
  });
  syncBuiltinESMExports();
  try {
    assert.equal(store.publish(KEY, name, fieldFormat, { bytes: replacement }), null);
    await assertUnavailable(store);
    assert.deepEqual(published, []);
    assert.equal(announced.mock.callCount(), 0);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
});

test("querying restored proof before its watch must not lose the registered readiness waiter", { timeout: LIMIT }, async t => {
  const { store, sidecar, notify, published, announced } = await watchedReplacement(t);
  const proof = await readFile(sidecar);
  await rm(sidecar);
  notify(sidecar);
  let cancel;
  const cancelled = new Promise(resolve => { cancel = resolve; });
  const pending = store.waitFor(KEY, 1, Infinity, cancelled);
  try {
    assert.equal(store.waitingFor(KEY), 1);
    await writeFile(sidecar, "{}");
    notify(sidecar);
    assert.equal(store.waitingFor(KEY), 1, "invalid to still invalid is not a readiness transition");
    assert.deepEqual(published, []);
    await writeFile(sidecar, proof);
    assert.ok(store.pathOf(KEY, 1));
    assert.equal(store.waitingFor(KEY), 0, "the query itself notifies registered waiters");
    assert.deepEqual(published, [[KEY, 1]], "the query itself notifies publication listeners");
    notify(sidecar);
    assert.equal(store.waitingFor(KEY), 0);
    assert.equal(await pending, true);
    assert.deepEqual(published, [[KEY, 1]]);
    assert.equal(announced.mock.callCount(), 1);
  } finally { cancel(); }
});

test("repeated media watch after restoring a matching marked pair announces once", { timeout: LIMIT }, async t => {
  const { store, served, notify, published, announced } = await watchedReplacement(t);
  const bytes = await readFile(served);
  await rm(served);
  notify(served);
  const pending = store.waitFor(KEY, 1, Infinity);
  await writeFile(served, bytes);
  notify(served);
  assert.equal(store.waitingFor(KEY), 0);
  assert.equal(await pending, true);
  assert.deepEqual(published, [[KEY, 1]]);
  notify(served, "change");
  assert.deepEqual(published, [[KEY, 1]]);
  assert.equal(announced.mock.callCount(), 1);
});

function controlledStore(t, root) {
  const watches = new Map();
  const mocked = t.mock.method(fs, "watch", (dir, _options, listener) => {
    const watcher = Object.assign(new EventEmitter(), { close() {} });
    watches.set(dir, { listener, watcher });
    return watcher;
  });
  syncBuiltinESMExports();
  const store = new SegmentStore({ root });
  t.after(() => {
    store.dropAll("test finished");
    mocked.mock.restore();
    syncBuiltinESMExports();
  });
  return { store, notify(key, name) {
    const listener = watches.get(store.pathFor(key))?.listener;
    assert.equal(typeof listener, "function");
    listener("rename", name);
  }, loseWatch(key) {
    watches.get(store.pathFor(key)).watcher.emit("error", new Error("watch unavailable"));
  } };
}

test("a first explicit publication notifies once and only after the handed media ranges are available", { timeout: LIMIT }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "first-publication-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { store, notify } = controlledStore(t, root);
  const ranges = { tracks: [] };
  const format = { ...fieldFormat, mediaRangeSteps: function* () {} };
  const dir = store.directoryFor(KEY, format);
  const expected = path.join(dir, format.segmentFileName(0));
  const events = [];
  store.onPublished((key, index) => events.push([key, index, store.pathOf(key, index), store.mediaRangesOf(key, index)]));
  assert.equal(store.publish(KEY, "making-first-00000.mp4", format, { bytes: Buffer.from("closed media"), mediaRanges: ranges }), path.basename(expected));
  assert.deepEqual(events, [[KEY, 0, expected, ranges]]);
  notify(KEY, path.basename(expected));
  assert.deepEqual(events, [[KEY, 0, expected, ranges]]);
  const another = path.join(dir, format.segmentFileName(1));
  writeFileSync(another, "not named by the store");
  assert.equal(store.pathOf(KEY, 1), null, "store-owned output does not probe unknown numbers");
  notify(KEY, path.basename(another));
  assert.deepEqual(events.map(event => event.slice(0, 3)), [[KEY, 0, expected], [KEY, 1, another]]);
});

test("ordinary watched arrival and unchanged named notices do not rescan the directory", { timeout: LIMIT }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "named-arrival-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { store, notify } = controlledStore(t, root);
  const dir = store.directoryFor(KEY, fieldFormat);
  const readDir = fs.readdirSync;
  const listings = t.mock.method(fs, "readdirSync", (...args) => readDir(...args));
  syncBuiltinESMExports();
  try {
    notify(KEY, "making-first-00000.mp4");
    notify(KEY, fieldFormat.segmentFileName(0));
    assert.equal(listings.mock.callCount(), 0, "unobserved named notices do not establish a reading");
    const events = [];
    store.onPublished((key, index) => events.push([key, index]));
    const cancel = Promise.resolve();
    const pending = store.waitFor(KEY, 0, Infinity, cancel);
    assert.equal(store.waitingFor(KEY), 1);
    assert.equal(listings.mock.callCount(), 1);
    const name = fieldFormat.segmentFileName(0);
    const file = path.join(dir, name);
    writeFileSync(file, "closed ordinary media");
    notify(KEY, name);
    assert.equal(store.waitingFor(KEY), 0);
    assert.equal(await pending, true);
    assert.equal(store.pathOf(KEY, 0), file);
    notify(KEY, name);
    notify(KEY, name + ".copy-proof.json");
    writeFileSync(file, "different closed ordinary media bytes");
    notify(KEY, name);
    assert.equal(store.pathOf(KEY, 0), file);
    assert.equal(store.sizesOf(KEY).get(0), fs.statSync(file).size);
    assert.deepEqual(events, [[KEY, 0]], "a changed but continuously ready file is not a new arrival");
    const another = path.join(dir, fieldFormat.segmentFileName(1));
    writeFileSync(another, "self-named media");
    assert.equal(store.pathOf(KEY, 1), another, "a self-named output's query can see a piece before the watch");
    assert.deepEqual(events, [[KEY, 0], [KEY, 1]]);
    notify(KEY, path.basename(another));
    assert.deepEqual(events, [[KEY, 0], [KEY, 1]]);
    assert.equal(listings.mock.callCount(), 1);
  } finally {
    listings.mock.restore();
    syncBuiltinESMExports();
  }
});

for (const [trigger, retire] of [["unwatched query", false], ["unnamed watch", false], ["unnamed watch", true], ["unwatched query", true]]) {
  test(`the ${trigger} reconciles both restored proof pairs before invoking a readiness listener${retire ? " which retires the output" : ""}`, { timeout: LIMIT }, async t => {
    const source = await movie(t, { leading: true });
    const p = publisher(t, source);
    assert.deepEqual(await p.make(1, 2, { append: true }), [1, 2]);
    const root = await mkdtemp(path.join(source.directory, "batch-recovery-"));
    const { store, notify, loseWatch } = controlledStore(t, root);
    const dir = store.directoryFor(KEY, fieldFormat);
    const proofs = [1, 2].map(index => {
      const ranges = p.ranges(index);
      assert.ok(ranges.copyBoundaryProof, `piece ${index} has actual admitted proof`);
      const name = fieldFormat.segmentFileName(index);
      const making = `making-${ranges.copyBoundaryProof.run}-${String(index).padStart(5, "0")}.mp4`;
      assert.equal(store.publish(KEY, making, fieldFormat, { bytes: p.raw(index), mediaRanges: ranges }), name);
      const file = path.join(dir, name + ".copy-proof.json");
      return { file, proof: fs.readFileSync(file) };
    });
    for (const { file } of proofs) {
      fs.rmSync(file);
      notify(KEY, path.basename(file));
    }
    assert.deepEqual(store.provenNumbers(KEY), []);
    let cancel;
    const cancelled = new Promise(resolve => { cancel = resolve; });
    const pending = [1, 2].map(index => store.waitFor(KEY, index, Infinity, cancelled));
    try {
      assert.equal(store.waitingFor(KEY), 2);
      const observed = [];
      let depth = 0;
      store.onPublished((key, index) => {
        depth += 1;
        const entry = { key, index, depth, numbers: null };
        observed.push(entry);
        entry.numbers = store.provenNumbers(key);
        if (retire) store.drop(key, "a listener retires the output");
        depth -= 1;
      });
      if (trigger === "unwatched query") loseWatch(KEY);
      for (const { file, proof } of proofs) writeFileSync(file, proof);
      if (trigger === "unwatched query") fs.utimesSync(dir, new Date(1000), new Date(1000));
      if (trigger === "unnamed watch") notify(KEY, null);
      else assert.deepEqual(store.provenNumbers(KEY), retire ? [] : [1, 2]);
      assert.equal(store.waitingFor(KEY), 0);
      const results = await Promise.all(pending);
      if (retire) {
        assert.equal(observed.length, 1, "no pending publication is emitted for a retired output");
        const index = observed[0].index;
        assert.deepEqual(observed, [{ key: KEY, index, depth: 1, numbers: [1, 2] }]);
        assert.deepEqual(results, [index === 1, index === 2]);
        assert.deepEqual(store.provenNumbers(KEY), []);
      } else {
        assert.deepEqual(results, [true, true]);
        assert.deepEqual(observed.sort((a, b) => a.index - b.index), [1, 2].map(index => ({ key: KEY, index, depth: 1, numbers: [1, 2] })));
        for (const { file } of proofs) notify(KEY, path.basename(file));
        assert.equal(observed.length, 2, "later unchanged notices do not repeat already recovered pairs");
      }
    } finally { cancel(); }
  });
}


test("a named pre-watch arrival with an unchanged directory timestamp notifies only newly available media", { timeout: LIMIT }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pre-watch-arrival-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { store, notify } = controlledStore(t, root);
  store.useFormat(KEY, fieldFormat);
  const dir = store.pathFor(KEY);
  fs.mkdirSync(dir);
  const names = [0, 1].map(index => fieldFormat.segmentFileName(index));
  writeFileSync(path.join(dir, names[0]), "existing media");
  const directoryTime = new Date(1000);
  fs.utimesSync(dir, directoryTime, directoryTime);
  const events = [];
  store.onPublished((key, index) => events.push([key, index]));
  assert.deepEqual(store.provenNumbers(KEY), [0]);
  assert.deepEqual(events, [], "initial unwatched inventory does not constitute a publication");
  let cancel;
  const cancelled = new Promise(resolve => { cancel = resolve; });
  const pending = store.waitFor(KEY, 1, Infinity, cancelled);
  try {
    assert.equal(store.waitingFor(KEY), 1);
    writeFileSync(path.join(dir, names[1]), "newly available media");
    fs.utimesSync(dir, directoryTime, directoryTime);
    notify(KEY, names[1]);
    assert.equal(store.waitingFor(KEY), 0);
    assert.equal(await pending, true);
    assert.deepEqual(store.provenNumbers(KEY), [0, 1]);
    assert.deepEqual(events, [[KEY, 1]], "the ready piece in the prior reading did not arrive again");
    notify(KEY, names[0]);
    assert.deepEqual(events, [[KEY, 1]]);
    const later = store.waitFor(KEY, 2, Infinity, cancelled);
    const third = fieldFormat.segmentFileName(2);
    writeFileSync(path.join(dir, third), "another newly available piece");
    notify(KEY, null);
    assert.equal(store.waitingFor(KEY), 0);
    assert.equal(await later, true);
    assert.deepEqual(store.provenNumbers(KEY), [0, 1, 2]);
    assert.deepEqual(events, [[KEY, 1], [KEY, 2]], "an unnamed notice preserves the prior ready numbers");
    const listenerOnly = "listener-only-muxer";
    const anotherDir = store.directoryFor(listenerOnly, fieldFormat);
    writeFileSync(path.join(anotherDir, names[0]), "first media named by its muxer");
    notify(listenerOnly, names[0]);
    assert.deepEqual(events, [[KEY, 1], [KEY, 2], [listenerOnly, 0]], "a named muxer arrival notifies a publication listener even without a waiter");
  } finally { cancel(); }
});

/** Actual declared sample proof, real stored bytes and controlled notices. */
async function declaredStore(t, { bytes = declaredFragment(), required = true, format = fmp4Format } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "declared-store-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { store, notify } = controlledStore(t, root);
  const dir = store.directoryFor(KEY, format);
  const name = format.segmentFileName(1);
  const file = path.join(dir, name);
  const sidecar = file + ".copy-proof.json";
  const making = format.makingFileNameTemplate("declared");
  const makingName = path.basename(making).replace(/%0?\d*d/, "00001");
  const proof = required ? declaredProof(bytes).proof : null;
  if (required) assert.ok(proof, "the admitted fixture genuinely proves the original sample bytes");
  assert.equal(store.publish(KEY, makingName, format, { bytes,
    ...(required ? { mediaRanges: { ...fmp4Format.readCopySamples(bytes, { withRanges: true }).ranges, copyBoundaryProof: proof } } : {})
  }), name);
  assert.equal(store.pathOf(KEY, 1), file);
  const events = [];
  store.onPublished((key, index) => events.push([key, index]));
  return { store, notify, file, sidecar, name, proof, events, dir, makingName };
}

for (const trigger of ["point", "bulk"]) {
  test(`known proof-only media restored before a watch recovers through the ${trigger === "point" ? "point authority" : "watch notice"} exactly once`,
    { timeout: LIMIT }, async t => {
      const bytes = declaredFragment();
      const { store, notify, file, sidecar, name, proof, events, dir } = await declaredStore(t);
      const physical = await readFile(file);
      const metadataSize = (await stat(sidecar)).size;
      await rm(file);
      notify(KEY, name);
      assert.equal(store.pathOf(KEY, 1), null);
      assert.deepEqual(store.provenNumbers(KEY), []);
      assert.equal(store.stats().bytes, metadataSize, "actual retained proof bytes remain held");
      const before = store.revisionOf(KEY);
      const cancelled = Promise.withResolvers();
      const pending = store.waitFor(KEY, 1, Infinity, cancelled.promise);
      try {
        assert.equal(store.waitingFor(KEY), 1);
        await writeFile(file, physical);
        const unknown = path.join(dir, fmp4Format.segmentFileName(2));
        await writeFile(unknown, bytes);
        const realStat = fs.statSync;
        const statCalls = t.mock.method(fs, "statSync", (...args) => realStat(...args));
        syncBuiltinESMExports();
        try {
          if (trigger === "point") assert.equal(store.pathOf(KEY, 1), file, "the known proof-only point can recover before its notice");
          else {
            assert.deepEqual(store.provenNumbers(KEY), [], "nothing has been reported about the piece");
            assert.equal(statCalls.mock.callCount(), 0);
            notify(KEY, name);
            assert.deepEqual(store.provenNumbers(KEY), [1], "the bulk query follows the notice");
          }
          assert.equal(store.waitingFor(KEY), 0);
          assert.equal(await pending, true);
          assert.deepEqual(events, [[KEY, 1]]);
          assert.equal(store.pathOf(KEY, 2), null);
          assert.ok(!statCalls.mock.calls.some(({ arguments: [target] }) => target === unknown || target === unknown + ".copy-proof.json"),
            "the store-owned unknown number is never probed");
          assert.deepEqual(store.sizesOf(KEY), new Map([[1, bytes.length]]));
          assert.equal(store.stats().bytes, physical.length + metadataSize);
          assert.deepEqual(store.inventory(), [{ key: KEY, bytes: physical.length + metadataSize, segments: [{ index: 1, size: physical.length + metadataSize }] }]);
          assert.ok(store.revisionOf(KEY) > before);
          assert.deepEqual(store.mediaRangesOf(KEY, 1).copyBoundaryProof, proof);
          assert.deepEqual(await store.readSegmentBytes(KEY, 1), bytes);
          notify(KEY, name);
          notify(KEY, path.basename(sidecar));
          assert.deepEqual(events, [[KEY, 1]], "the later unchanged notices are not new publications");
        } finally {
          statCalls.mock.restore();
          syncBuiltinESMExports();
        }
      } finally { cancelled.resolve(); }
    });
}

/** Observe actual filesystem traffic without substituting storage facts. */
function watchOrdinaryQueries(t, file, format) {
  const methods = ["statSync", "readdirSync", "readFileSync", "openSync", "readSync"];
  const fakes = new Map(methods.map(method => {
    const actual = fs[method];
    return [method, t.mock.method(fs, method, (...args) => actual(...args))];
  }));
  const validate = format.validateCopyBoundaryProof ? t.mock.method(format, "validateCopyBoundaryProof") : null;
  syncBuiltinESMExports();
  return {
    assertNoBodyOrListing() {
      assert.equal(fakes.get("readdirSync").mock.callCount(), 0, "a known watched query must not list the directory");
      assert.ok(!fakes.get("readFileSync").mock.calls.some(({ arguments: [target] }) => target === file),
        "reconciling ordinary proof stamps must not read the whole media");
      for (const { arguments: [, , , length, position] } of fakes.get("readSync").mock.calls) {
        assert.ok(length <= format.copyProofEnvelopeLength, "only the fixed private identity prefix may be read");
        assert.equal(position, 0, "ordinary recognition is a fixed-prefix read, not a payload-tail scan");
      }
      assert.equal(validate?.mock.callCount() ?? 0, 0, "ordinary media must not undergo proof hashing");
    },
    assertNoIO() {
      for (const [method, fake] of fakes) assert.equal(fake.mock.callCount(), 0, `a known watched query should perform no ${method}`);
    },
    restore() {
      for (const fake of fakes.values()) fake.mock.restore();
      validate?.mock.restore();
      syncBuiltinESMExports();
    }
  };
}

for (const invalid of ["malformed", "mismatched"]) {
  for (const first of ["provenNumbers", "sizesOf", "revisionOf", "stats"]) {
    test(`ordinary known fMP4 with ${invalid} present proof is followed from its notice, first by ${first}`,
      { timeout: LIMIT }, async t => {
        const bytes = declaredFragment();
        const { store, notify, file, sidecar, events } = await declaredStore(t, { required: false });
        assert.deepEqual(store.provenNumbers(KEY), [1]);
        const before = store.revisionOf(KEY);
        const mismatch = declaredProof(declaredFragment({ secondComposition: -60 }), -60).proof;
        assert.ok(mismatch);
        const content = invalid === "malformed" ? "{" : JSON.stringify(mismatch);
        await writeFile(sidecar, content);
        const observation = watchOrdinaryQueries(t, file, fmp4Format);
        try {
          assert.deepEqual(store.provenNumbers(KEY), [1], "nothing has been reported about the piece");
          assert.deepEqual(store.sizesOf(KEY), new Map([[1, bytes.length]]));
          assert.equal(store.revisionOf(KEY), before);
          assert.equal(store.stats().bytes, bytes.length);
          observation.assertNoIO();
          notify(KEY, path.basename(sidecar));
          if (first === "provenNumbers") assert.deepEqual(store.provenNumbers(KEY), []);
          if (first === "sizesOf") assert.deepEqual(store.sizesOf(KEY), new Map());
          if (first === "revisionOf") assert.ok(store.revisionOf(KEY) > before, "invalid-present proof changes authoritative readiness revision");
          if (first === "stats") assert.equal(store.stats().bytes, bytes.length + Buffer.byteLength(content));
          assert.deepEqual(store.provenNumbers(KEY), []);
          assert.deepEqual(store.sizesOf(KEY), new Map());
          assert.equal(store.stats().bytes, bytes.length + Buffer.byteLength(content));
          assert.ok(store.revisionOf(KEY) > before);
          assert.equal(store.pathOf(KEY, 1), null);
          assert.equal(store.isClosed(KEY, 1), false);
          assert.deepEqual(events, []);
          observation.assertNoBodyOrListing();
        } finally { observation.restore(); }
      });
  }
}

test("unchanged ordinary watched fMP4 answers repeated queries without reading media bodies or listings", { timeout: LIMIT }, async t => {
  const bytes = declaredFragment();
  const { store, file } = await declaredStore(t, { required: false });
  const observation = watchOrdinaryQueries(t, file, fmp4Format);
  try {
    for (let i = 0; i < 3; i++) {
      assert.equal(store.pathOf(KEY, 1), file);
      assert.deepEqual(store.provenNumbers(KEY), [1]);
      assert.deepEqual(store.sizesOf(KEY), new Map([[1, bytes.length]]));
      assert.equal(store.stats().bytes, bytes.length);
    }
    observation.assertNoBodyOrListing();
  } finally { observation.restore(); }
});

test("unchanged known watched MPEG-TS retains the no-I/O point and bulk readiness path", { timeout: LIMIT }, async t => {
  const bytes = Buffer.alloc(188, 0xff);
  bytes.set([0x47, 0x1f, 0xff, 0x10]);
  const { store, file } = await declaredStore(t, { bytes, required: false, format: mpegtsFormat });
  const revision = store.revisionOf(KEY);
  const observation = watchOrdinaryQueries(t, file, mpegtsFormat);
  try {
    for (let i = 0; i < 3; i++) {
      assert.equal(store.pathOf(KEY, 1), file);
      assert.equal(store.isClosed(KEY, 1), true);
      assert.deepEqual(store.provenNumbers(KEY), [1]);
      assert.deepEqual(store.sizesOf(KEY), new Map([[1, bytes.length]]));
      assert.equal(store.stats().bytes, bytes.length);
      assert.equal(store.revisionOf(KEY), revision);
    }
    observation.assertNoIO();
  } finally { observation.restore(); }
  assert.deepEqual(await store.readSegmentBytes(KEY, 1), bytes);
});

/** Extend the last declared sample and its actual mdat, not the top-level box sequence. */
function fragmentEndingInPayload(payload) {
  const raw = declaredFragment();
  changeInitDeclaration(raw, "trun", (b, at) => b.writeUInt32BE(2 + payload.length, at + 24));
  raw.writeUInt32BE(12 + payload.length, raw.length - 12);
  return Buffer.concat([raw, payload]);
}

const formerFooter = Buffer.concat([u32(56), Buffer.from("uuid"),
  Buffer.from("f9300785a7bd4f9b9ba0d34c7de0683a", "hex"), Buffer.alloc(32, 0x5a)]);

test("ordinary raw fMP4 with the exact former footer signature in its last sample remains ordinary", { timeout: LIMIT }, async t => {
  const raw = fragmentEndingInPayload(formerFooter);
  assert.deepEqual(fmp4Format.readCopySamples(raw).samples.at(-1).bytes, Buffer.concat([Buffer.from([9, 10]), formerFooter]));
  const { store, file, sidecar } = await declaredStore(t, { bytes: raw, required: false });
  assert.deepEqual(await readFile(file), raw);
  await assert.rejects(stat(sidecar), { code: "ENOENT" });
  assert.deepEqual(await store.readSegmentBytes(KEY, 1), raw);
  const fresh = new SegmentStore({ root: store.root });
  fresh.adoptWhatSurvived(key => key === KEY ? fmp4Format : null);
  assert.equal(fresh.pathOf(KEY, 1), file);
  assert.deepEqual(await fresh.readSegmentBytes(KEY, 1), raw);
  assert.deepEqual(fresh.sizesOf(KEY), new Map([[1, raw.length]]));
});

/** A raw first box can have a size of zero (to EOF), one (extended), or
 * a size at least its header. A reserved impossible header is not media. */
function plausibleRawFirstBox(raw) {
  if (raw.length < 8) return false;
  const length = raw.readUInt32BE();
  const userTypeBytes = raw.toString("latin1", 4, 8) === "uuid" ? 16 : 0;
  if (length === 0) return raw.length >= 8 + userTypeBytes;
  if (length === 1) return raw.length >= 16 + userTypeBytes && raw.readBigUInt64BE(8) >= BigInt(16 + userTypeBytes) && raw.readBigUInt64BE(8) <= BigInt(raw.length);
  return length >= 8 + userTypeBytes && length <= raw.length;
}

test("required terminal size-zero mdat has a disjoint durable identity and unwraps the exact original EOF", { timeout: LIMIT }, async t => {
  const raw = declaredFragment();
  raw.writeUInt32BE(0, raw.length - 12);
  const samples = fmp4Format.readCopySamples(declaredFragment());
  assert.deepEqual(fmp4Format.readCopySamples(raw), samples, "zero-size terminal mdat is legal and has identical sample boundaries");
  const { store, file, sidecar, proof } = await declaredStore(t, { bytes: raw });
  const physical = await readFile(file);
  assert.ok(!plausibleRawFirstBox(physical), "stored identity cannot be confused with any valid raw BMFF first-box header");
  assert.deepEqual(await store.readSegmentBytes(KEY, 1), raw);
  assert.equal(store.stats().bytes, physical.length + (await stat(sidecar)).size);
  assert.deepEqual(store.sizesOf(KEY), new Map([[1, raw.length]]));
  const fresh = new SegmentStore({ root: store.root });
  fresh.adoptWhatSurvived(key => key === KEY ? fmp4Format : null);
  assert.deepEqual(fresh.mediaRangesOf(KEY, 1).copyBoundaryProof, proof);
  const unwrapped = await fresh.readSegmentBytes(KEY, 1);
  assert.deepEqual(unwrapped, raw);
  assert.deepEqual(fmp4Format.readCopySamples(unwrapped), samples);
});

test("actual private identity inside an ordinary sample is not interpreted as an envelope", { timeout: LIMIT }, async t => {
  const raw = declaredFragment();
  const { store, file, makingName } = await declaredStore(t);
  const physical = await readFile(file);
  const originalAt = physical.indexOf(raw);
  assert.ok(originalAt >= 0);
  const identity = Buffer.concat([physical.subarray(0, originalAt), physical.subarray(originalAt + raw.length)]);
  assert.ok(identity.length > 0);
  const ordinary = fragmentEndingInPayload(identity);
  assert.deepEqual(fmp4Format.readCopySamples(ordinary).samples.at(-1).bytes, Buffer.concat([Buffer.from([9, 10]), identity]));
  assert.equal(store.publish(KEY, makingName, fmp4Format, { bytes: ordinary }), path.basename(file));
  assert.deepEqual(await store.readSegmentBytes(KEY, 1), ordinary);
});

test("an incomplete recognized private identity is invalid-present after fresh adoption", { timeout: LIMIT }, async t => {
  const raw = declaredFragment();
  const { store, file, sidecar } = await declaredStore(t);
  const physical = await readFile(file);
  const originalAt = physical.indexOf(raw);
  assert.ok(originalAt >= 0);
  const identity = Buffer.concat([physical.subarray(0, originalAt), physical.subarray(originalAt + raw.length)]);
  assert.ok(identity.length > 1);
  const truncated = identity.subarray(0, -1);
  await writeFile(file, truncated);
  await rm(sidecar);
  const fresh = new SegmentStore({ root: store.root });
  fresh.adoptWhatSurvived(key => key === KEY ? fmp4Format : null);
  await assertUnavailable(fresh);
  assert.equal(fresh.stats().bytes, truncated.length);
  assert.equal(await fresh.readSegmentBytes(KEY, 1), null);
});

for (const length of [1, 2, 3, 4, 55]) {
  for (const withSidecar of [false, true]) {
    test(`a ${length}-byte truncated private identity is unavailable after adoption ${withSidecar ? "with" : "without"} its sidecar`,
      { timeout: LIMIT }, async t => {
        const raw = declaredFragment();
        const { store, file, sidecar } = await declaredStore(t, { bytes: raw });
        const stored = await readFile(file);
        assert.equal(stored.indexOf(raw), 56, "the fixture holds the actual sealed private identity");
        const truncated = stored.subarray(0, length);
        await writeFile(file, truncated);
        if (!withSidecar) await rm(sidecar);
        const held = (await stat(file)).size + (withSidecar ? (await stat(sidecar)).size : 0);
        const fresh = new SegmentStore({ root: store.root });
        const published = [];
        fresh.onPublished((key, index) => published.push([key, index]));
        assert.equal(fresh.adoptWhatSurvived(key => key === KEY ? fmp4Format : null).adopted, 1);
        assert.deepEqual(fresh.provenNumbers(KEY), [], "an incomplete private identity is not available media");
        assert.deepEqual(fresh.sizesOf(KEY), new Map());
        await assertUnavailable(fresh);
        assert.equal(await fresh.readSegmentBytes(KEY, 1), null);
        assert.equal(fresh.stats().bytes, held);
        assert.equal(fresh.filesHeld(KEY), 1);
        assert.deepEqual(published, []);
      });
  }
}

test("only matching nonempty partial bytes identify a truncated private identity", () => {
  assert.equal(fmp4Format.copyProofEnvelope(Buffer.alloc(0)), null, "no bytes cannot identify a reserved prefix");
  const stored = fmp4Format.sealCopyProof(declaredFragment(), "5a".repeat(32));
  for (const length of [1, 2, 3]) {
    const mismatching = Buffer.from(stored.subarray(0, length));
    mismatching[length - 1] ^= 1;
    assert.equal(fmp4Format.copyProofEnvelope(mismatching), null, "nonmatching bytes are not a reserved prefix");
  }
});

test("ordinary raw fMP4 remains available after fresh adoption without a sidecar", { timeout: LIMIT }, async t => {
  const raw = declaredFragment();
  const { store, file, sidecar } = await declaredStore(t, { bytes: raw, required: false });
  await assert.rejects(stat(sidecar), { code: "ENOENT" });
  const fresh = new SegmentStore({ root: store.root });
  assert.equal(fresh.adoptWhatSurvived(key => key === KEY ? fmp4Format : null).adopted, 1);
  assert.deepEqual(fresh.provenNumbers(KEY), [1]);
  assert.deepEqual(fresh.sizesOf(KEY), new Map([[1, raw.length]]));
  assert.equal(fresh.pathOf(KEY, 1), file);
  assert.equal(fresh.isClosed(KEY, 1), true);
  assert.deepEqual(await fresh.readSegmentBytes(KEY, 1), raw);
  assert.equal(fresh.stats().bytes, (await stat(file)).size);
});

test("an unnamed notice reconciles both restored proof-only indices before any readiness listener", { timeout: LIMIT }, async t => {
  const bytes = declaredFragment();
  const { store, dir, file, notify, events } = await declaredStore(t);
  const proof = declaredProof(bytes, -50, 2).proof;
  const secondName = fmp4Format.segmentFileName(2);
  assert.ok(proof);
  assert.equal(store.publish(KEY, "making-declared-00002.mp4", fmp4Format, { bytes, mediaRanges: { ...fmp4Format.readCopySamples(bytes, { withRanges: true }).ranges, copyBoundaryProof: proof } }), secondName);
  events.length = 0;
  const files = [file, path.join(dir, secondName)];
  const saved = await Promise.all(files.map(file => readFile(file)));
  for (const file of files) {
    await rm(file);
    notify(KEY, path.basename(file));
  }
  assert.deepEqual(store.provenNumbers(KEY), []);
  const cancelled = Promise.withResolvers();
  const pending = [1, 2].map(index => store.waitFor(KEY, index, Infinity, cancelled.promise));
  const observed = [];
  let depth = 0;
  store.onPublished((key, index) => {
    depth += 1;
    const entry = { index, depth, numbers: null };
    observed.push(entry);
    entry.numbers = store.provenNumbers(key);
    depth -= 1;
  });
  try {
    assert.equal(store.waitingFor(KEY), 2);
    for (const [index, file] of files.entries()) await writeFile(file, saved[index]);
    assert.deepEqual(store.provenNumbers(KEY), [], "nothing has been reported about either piece");
    notify(KEY, null);
    assert.deepEqual(store.provenNumbers(KEY), [1, 2]);
    assert.equal(store.waitingFor(KEY), 0);
    assert.deepEqual(await Promise.all(pending), [true, true]);
    assert.deepEqual(observed.sort((a, b) => a.index - b.index), [1, 2].map(index => ({ index, depth: 1, numbers: [1, 2] })));
    assert.deepEqual(events.sort((a, b) => a[1] - b[1]), [[KEY, 1], [KEY, 2]]);
    for (const file of files) notify(KEY, path.basename(file));
    assert.deepEqual(events.sort((a, b) => a[1] - b[1]), [[KEY, 1], [KEY, 2]]);
  } finally { cancelled.resolve(); }
});

test("ordinary known fMP4 with unreadable proof stamp loses bulk readiness at its notice and recovers once the invalid proof is removed", { timeout: LIMIT }, async t => {
  const bytes = declaredFragment();
  const { store, file, sidecar, notify, events } = await declaredStore(t, { required: false });
  const before = store.revisionOf(KEY);
  await writeFile(sidecar, "{");
  const actual = fs.statSync;
  const unreadable = t.mock.method(fs, "statSync", (target, ...args) => {
    if (target === sidecar) throw Object.assign(new Error("proof stamp unavailable"), { code: "EACCES" });
    return actual(target, ...args);
  });
  syncBuiltinESMExports();
  try {
    notify(KEY, path.basename(sidecar));
    assert.deepEqual(store.provenNumbers(KEY), [], "unreadable proof association cannot preserve the old ordinary answer");
    assert.ok(store.revisionOf(KEY) > before);
    assert.deepEqual(store.sizesOf(KEY), new Map());
    assert.equal(store.pathOf(KEY, 1), null);
    assert.deepEqual(events, []);
  } finally {
    unreadable.mock.restore();
    syncBuiltinESMExports();
  }
  notify(KEY, path.basename(sidecar));
  assert.equal(store.stats().bytes, bytes.length + 1, "readable invalid proof bytes remain held");
  assert.deepEqual(store.provenNumbers(KEY), []);
  const cancelled = Promise.withResolvers();
  const pending = store.waitFor(KEY, 1, Infinity, cancelled.promise);
  try {
    assert.equal(store.waitingFor(KEY), 1);
    const invalidRevision = store.revisionOf(KEY);
    await rm(sidecar);
    assert.deepEqual(store.provenNumbers(KEY), [], "nothing has been reported about the piece");
    notify(KEY, path.basename(sidecar));
    assert.deepEqual(store.provenNumbers(KEY), [1], "the bulk query recovers the ordinary piece at its notice");
    assert.equal(store.waitingFor(KEY), 0);
    assert.equal(await pending, true);
    assert.equal(store.pathOf(KEY, 1), file);
    assert.equal(store.stats().bytes, bytes.length);
    assert.ok(store.revisionOf(KEY) > invalidRevision);
    assert.deepEqual(await store.readSegmentBytes(KEY, 1), bytes);
    notify(KEY, path.basename(sidecar));
    assert.deepEqual(events, [[KEY, 1]]);
  } finally { cancelled.resolve(); }
});

test("unchanged ordinary watched fMP4 bulk readiness makes no file system call", { timeout: LIMIT }, async t => {
  const bytes = declaredFragment();
  const { store } = await declaredStore(t, { required: false });
  const observation = watchOrdinaryQueries(t, null, fmp4Format);
  try {
    assert.deepEqual(store.provenNumbers(KEY), [1]);
    assert.deepEqual(store.sizesOf(KEY), new Map([[1, bytes.length]]));
    assert.equal(store.stats().bytes, bytes.length);
    observation.assertNoIO();
  } finally { observation.restore(); }
});

for (const [part, offset] of [["version", 4], ["identifier", 8], ["checksum", -32]]) {
  test(`a corrupted private identity ${part} fails closed with or without the matching sidecar`, { timeout: LIMIT }, async t => {
    const raw = declaredFragment();
    const { store, file, sidecar } = await declaredStore(t);
    const physical = await readFile(file);
    const originalAt = physical.indexOf(raw);
    assert.ok(originalAt > 0);
    const corrupt = Buffer.from(physical);
    corrupt[offset < 0 ? originalAt + offset : offset] ^= 0x80;
    const savedProof = await readFile(sidecar);
    await writeFile(file, corrupt);
    for (const present of [true, false]) {
      if (!present) await rm(sidecar);
      const fresh = new SegmentStore({ root: store.root });
      fresh.adoptWhatSurvived(key => key === KEY ? fmp4Format : null);
      await assertUnavailable(fresh);
      assert.equal(await fresh.readSegmentBytes(KEY, 1), null);
      assert.equal(fresh.stats().bytes, corrupt.length + (present ? savedProof.length : 0));
    }
  });
}

test("a proof stamp that moves over the same record and bytes is not validated again", { timeout: LIMIT }, async t => {
  const { store, sidecar, notify, mediaRanges } = await watchedReplacement(t);
  const kept = store.mediaRangesOf(KEY, 1);
  const validated = t.mock.method(fieldFormat, "validateCopyBoundaryProof");
  fs.utimesSync(sidecar, new Date(1000), new Date(1000));
  notify(sidecar, "change");
  assert.deepEqual(store.provenNumbers(KEY), [1]);
  assert.equal(validated.mock.callCount(), 0);
  assert.equal(store.mediaRangesOf(KEY, 1), kept);
  assert.deepEqual(kept.copyBoundaryProof, mediaRanges.copyBoundaryProof);
});
