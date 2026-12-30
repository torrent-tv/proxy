import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { handleApiSubtitlesGet } from "../../routes/api/subtitles/get.js";
import { SubtitleController } from "../../services/server/controllers/SubtitleController.js";
import { SubtitleOrchestrator } from "../../services/media/SubtitleOrchestrator.js";

test("a request that names a track of a file gets 400 and asks nothing of the file (AC 4.1)", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  const asked = [];
  const noted = (what) => (...said) => { asked.push([what, ...said]); return null; };
  app.get("/api/subtitles", (req, reply) => handleApiSubtitlesGet(req, reply, {
    sourceRegistry: { get: () => ({ sourceType: "magnet", source: "none" }) },
    torrentPool: { knownTorrent: () => ({ files: [{ name: "video.mkv", length: 100 }] }), getTorrent: () => assert.fail("subtitle delivery cannot add a source") },
    subtitles: { getTracks: noted("tracks"), getDeclaredTracks: noted("declared"), getCues: noted("cues"), waitForDocument: noted("document"),
      hasTrackDeclaration: () => false }
  }));
  for (const over of ["trackIndex=0", "trackIndex=2&since=4&consumerId=one", "trackIndex=x"]) {
    const answer = await app.inject(`/api/subtitles?sourceKey=source&fileIndex=0&${over}`);
    assert.equal(answer.statusCode, 400, over);
    assert.deepEqual(Object.keys(answer.headers).filter((name) => /^x-subtitle-/i.test(name)), []);
  }
  assert.deepEqual(asked, []);
});

test("a subtitle file of a source that is not running is not added by the request for it", async () => {
  const controller = new SubtitleController({ sourceRegistry: { get: () => ({}) }, subtitles: new SubtitleOrchestrator({}),
    torrentPool: { knownTorrent: () => null, getTorrent: () => assert.fail("subtitle delivery cannot add a source") } });
  assert.equal((await controller.getSubtitle({ sourceKey: "source", fileIndex: 0 })).pending, true);
});

test("a subtitle document request waits for prepared bytes and cancels with its caller", async () => {
  const subtitles = new SubtitleOrchestrator({});
  const controller = new SubtitleController({ sourceRegistry: { get: () => ({}) },
    torrentPool: { knownTorrent: () => ({ files: [{ name: "text.srt", length: 50 }] }) }, subtitles });
  const cancellation = new AbortController();
  const pending = controller.getSubtitle({ sourceKey: "source", fileIndex: 0, signal: cancellation.signal });
  cancellation.abort();
  await assert.rejects(pending, { name: "AbortError" });
  const ready = controller.getSubtitle({ sourceKey: "source", fileIndex: 0 });
  const bytes = Buffer.from("1\n00:00:01,000 --> 00:00:02,000\nText\n");
  await subtitles.inspectFile({ sourceKey: "source", fileIndex: 0, label: "text.srt", fileSize: bytes.length,
    readRange: async () => bytes });
  assert.match((await ready).vtt, /^WEBVTT/);
});
