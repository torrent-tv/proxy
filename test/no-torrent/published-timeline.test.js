import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { EncodeOrchestrator } from "../../services/encode/EncodeOrchestrator.js";
import { EncodeRuns } from "../../services/encode/EncodeRuns.js";
import { OutputTimes } from "../../services/encode/OutputTimes.js";
import { CushionReport } from "../../services/encode/CushionReport.js";
import { ColdStarts } from "../../services/encode/quality/ColdStarts.js";
import { OutputCatalog } from "../../services/encode/output/OutputCatalog.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { mediaPlaylistText } from "../../services/encode/output/playlists.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { SegmentServing } from "../../services/server/SegmentServing.js";
import { SegmentStore } from "../../services/storage/segment-store/SegmentStore.js";
import { forwardLogsTo, logger } from "../../utils/logger.js";
import { box, u32 } from "./helpers/mp4-file.js";

// One track, a literal 24,000-tick media clock and 1,000-tick movie clock.
// A regular first edit (not an empty edit of zero duration) states no start.
function pieceInit(emptyMs = null) {
  const mvhd = Buffer.alloc(24);
  mvhd.writeUInt32BE(1000, 12);
  const tkhd = Buffer.alloc(20);
  tkhd.writeUInt32BE(1, 12);
  const mdhd = Buffer.alloc(24);
  mdhd.writeUInt32BE(24000, 12);
  const hdlr = Buffer.alloc(12);
  hdlr.write("vide", 8);
  const regular = u32(1000, 0, 0x00010000);
  const edits = emptyMs === null
    ? Buffer.concat([u32(0, 1), regular])
    : Buffer.concat([u32(0, 2, emptyMs, -1, 0x00010000), regular]);
  return Buffer.concat([
    box("ftyp", "isom", u32(0), "isom"),
    box("moov", box("mvhd", mvhd), box("trak", box("tkhd", tkhd),
      box("edts", box("elst", edits)), box("mdia", box("mdhd", mdhd), box("hdlr", hdlr))))
  ]);
}

function mediaFragment(decodeTicks, payload) {
  const tfhd = Buffer.alloc(12);
  tfhd.writeUIntBE(8, 1, 3);
  tfhd.writeUInt32BE(1, 4);
  tfhd.writeUInt32BE(1000, 8);
  const tfdt = Buffer.alloc(12);
  tfdt[0] = 1;
  tfdt.writeBigUInt64BE(decodeTicks, 4);
  const trun = Buffer.alloc(12);
  trun.writeUIntBE(0x800, 1, 3);
  trun.writeUInt32BE(1, 4);
  return Buffer.concat([
    box("moof", box("traf", box("tfhd", tfhd), box("tfdt", tfdt), box("trun", trun))),
    box("mdat", payload)
  ]);
}

function pieceBytes(emptyMs, first, second, { hasOwnInit = true } = {}) {
  const fragments = Buffer.concat([
    mediaFragment(first, Buffer.from([0x11, 0x22, 0x33, 0x44])),
    mediaFragment(second, Buffer.from([0x55, 0x66, 0x77, 0x88]))
  ]);
  return hasOwnInit ? Buffer.concat([pieceInit(emptyMs), fragments, box("mfra", box("mfro", u32(0, 24)))]) : fragments;
}

async function withPublishedTimeline(id, boundaries, check) {
  const root = mkdtempSync(path.join(os.tmpdir(), "ttv-published-timeline-"));
  const store = new SegmentStore({ root });
  const warnings = [];
  const planningRequests = [];
  forwardLogsTo((level, line) => {
    if (level === "warn") warnings.push(line);
  });
  try {
    const outputs = new OutputCatalog();
    const session = {
      id,
      outputKey: "published-timeline-picture",
      file: { key: "published-timeline-film" },
      spec: { carries: "video-only", transcodesVideo: false },
      timeline: new Timeline({ boundaries, cutGrid: "keyframe" }),
      segmentFormat: fmp4Format,
      useSyntheticPlaylist: boundaries.length >= 2,
      playlistText: mediaPlaylistText({ boundaries, segmentFormat: fmp4Format })
    };
    outputs.set(id, session);
    const encodeOrchestrator = new EncodeOrchestrator({ logger, segmentSeconds: 4 });
    const encodeRuns = new EncodeRuns({ outputs, encodeOrchestrator, segmentFiles: store, logger });
    const outputTimes = new OutputTimes({
      logger, outputs, segmentDurationSec: 4,
      runsOf: output => encodeRuns.runsOf(output),
      // No other family member or run exists. Any stop here is unexpected.
      stopRun: () => assert.fail("no encoder run can be stopped in this fixture"),
      // Observe the request; there is no connected encoder scheduling loop.
      planEncodersSoon: () => planningRequests.push("plan")
    });
    const cushion = new CushionReport({ encodeRuns });
    const serving = new SegmentServing({
      outputs, segmentStore: store, encodeRuns, encodeOrchestrator, outputTimes, cushion,
      coldStarts: new ColdStarts()
    });
    store.directoryFor(session.outputKey, fmp4Format);
    store.keepInit(session.outputKey, pieceInit());
    assert.deepEqual(encodeRuns.runsOf(session), []);
    async function bodyOf(fileName, contentType, isPlaylist) {
      const answer = await serving.getFileStream(id, fileName);
      assert.equal(answer.kind, "file", answer.message ?? answer.reason);
      const chunks = [];
      for await (const chunk of answer.stream) chunks.push(Buffer.from(chunk));
      assert.equal(answer.contentType, contentType);
      assert.equal(answer.isPlaylist, isPlaylist);
      return Buffer.concat(chunks);
    }
    async function servePiece(index, raw) {
      const digits = String(index).padStart(5, "0");
      const name = `segment-${digits}.mp4`;
      assert.equal(store.publish(session.outputKey, `making-a-${digits}.mp4`, fmp4Format, { bytes: raw }), name);
      return bodyOf(name, "video/mp4", false);
    }
    await check({
      session, outputTimes, servePiece,
      playlist: () => bodyOf("index.m3u8", "application/vnd.apple.mpegurl", true),
      disagreements: () => warnings.filter(line => line.includes(`transcode ${id} segment #`) &&
        line.includes("while the playlist")),
      planningRequests
    });
    assert.deepEqual(encodeRuns.runsOf(session), []);
  } finally {
    forwardLogsTo(null);
    store.dropAll("the check is over");
    rmSync(root, { recursive: true, force: true });
  }
}

function assertMedia(body, first, second) {
  // Two 88-byte media fragments; no init or trailing index. The tfdt v1
  // values and mdat bytes occupy these literal positions in our byte fixture.
  assert.equal(body.length, 176);
  assert.equal(body.toString("ascii", 4, 8), "moof");
  assert.equal(body.toString("ascii", 92, 96), "moof");
  assert.deepEqual([body.readBigUInt64BE(48), body.readBigUInt64BE(136)], [first, second]);
  assert.equal(body.toString("ascii", 80, 84), "mdat");
  assert.equal(body.toString("ascii", 168, 172), "mdat");
  assert.deepEqual(body.subarray(84, 88), Buffer.from([0x11, 0x22, 0x33, 0x44]));
  assert.deepEqual(body.subarray(172, 176), Buffer.from([0x55, 0x66, 0x77, 0x88]));
}

test("serving preserves a self-contained piece with a nonzero decode origin", { timeout: 5000 }, async () => {
  await withPublishedTimeline("0000000000000001", [0, 10, 15], async ({ session, outputTimes, servePiece, disagreements }) => {
    assertMedia(await servePiece(1, pieceBytes(10125, 12000n, 60000n)), 255000n, 303000n);
    assert.equal(outputTimes.trueStartAt(session, 1), 10.125);
    assert.deepEqual(disagreements(), []);
  });
});

test("only a gap greater than half a second reports a playlist disagreement", { timeout: 5000 }, async () => {
  await withPublishedTimeline("0000000000000002", [0, 10, 15], async ({ session, outputTimes, servePiece, disagreements }) => {
    assertMedia(await servePiece(1, pieceBytes(10500, 0n, 48000n)), 252000n, 300000n);
    assert.equal(outputTimes.trueStartAt(session, 1), 10.5);
    assert.deepEqual(disagreements(), []);
  });
  await withPublishedTimeline("0000000000000003", [0, 10, 15], async ({ session, outputTimes, servePiece, disagreements }) => {
    assertMedia(await servePiece(1, pieceBytes(10510, 0n, 48000n)), 252240n, 300240n);
    assert.equal(outputTimes.trueStartAt(session, 1), 10.51);
    const lines = disagreements();
    assert.equal(lines.length, 1);
    assert.ok(lines[0].includes("transcode 0000000000000003 segment #1 carries 10.510s while the playlist"));
    assert.ok(lines[0].includes("says 10.000s — a gap of 0.510s"));
  });
});

test("missing piece position keeps own init translation or uses the nominal segment fallback", { timeout: 5000 }, async () => {
  await withPublishedTimeline("0000000000000004", [0, 10, 15], async ({ session, outputTimes, servePiece, disagreements }) => {
    assertMedia(await servePiece(1, pieceBytes(null, 0n, 48000n)), 0n, 48000n);
    assert.equal(outputTimes.trueStartAt(session, 1), undefined);
    assert.deepEqual(disagreements(), []);
  });
  await withPublishedTimeline("0000000000000005", [], async ({ session, outputTimes, servePiece, disagreements }) => {
    assertMedia(await servePiece(2, pieceBytes(null, 12000n, 60000n, { hasOwnInit: false })), 192000n, 240000n);
    assert.equal(outputTimes.trueStartAt(session, 2), undefined);
    assert.deepEqual(disagreements(), []);
  });
});

test("a corrected live cut leaves the published playlist and seek grid unchanged", { timeout: 5000 }, async () => {
  await withPublishedTimeline("0000000000000006", [0, 4, 8, 12],
    async ({ session, outputTimes, servePiece, playlist, planningRequests }) => {
      const before = await playlist();
      const publishedPiece = "#EXTINF:4.000000,\nsegment-00002.mp4\n";
      assert.ok(before.toString().includes(publishedPiece));
      assert.ok(before.toString().endsWith("#EXT-X-ENDLIST\n"));
      assert.deepEqual(session.timeline.boundaries, [0, 4, 8, 12]);
      assert.deepEqual(outputTimes.publishedGridFor(session), [0, 4, 8, 12]);
      assertMedia(await servePiece(2, pieceBytes(9700, 0n, 48000n)), 232800n, 280800n);
      assert.equal(outputTimes.trueStartAt(session, 2), 9.7);
      assert.deepEqual(session.timeline.boundaries, [0, 4, 9.7, 12]);
      assert.deepEqual(outputTimes.publishedGridFor(session), [0, 4, 8, 12]);
      const after = await playlist();
      assert.deepEqual(after, before);
      assert.ok(after.toString().includes(publishedPiece));
      assert.ok(after.toString().endsWith("#EXT-X-ENDLIST\n"));
      assert.equal(outputTimes.segmentIndexForTime(session, 8.5), 2);
      assert.equal(outputTimes.runStartTimeFor(session, 2), 8);
      assert.deepEqual(planningRequests, ["plan"]);
    });
});
