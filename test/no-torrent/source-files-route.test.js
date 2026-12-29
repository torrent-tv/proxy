/**
 * @file WHAT THE BROWSER IS TOLD IS IN A TORRENT.
 *
 * This is the one place the product answers it. The browser used to answer it
 * as well — a list of video extensions in its parser and a second, shorter pair
 * inside its picker — and the three had already diverged: measured 2026-09-12,
 * `.dat` was offered there as video and not counted here, which also decides
 * whether a sidecar whose name matches nothing can belong to the only video
 * present.
 *
 * So the shape of this answer is a contract with the page, and the page shows
 * what it is given without looking at a name.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { handleApiSourceFilesGet } from "../../routes/api/sources/files/get.js";
import { ViewerRequests } from "../../services/server/ViewerRequests.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";
import { linkSampleOf } from "./helpers/viewer-reports.js";
import { SEEK_A, SEEK_B, withSeek } from "./helpers/viewer-seeks.js";

test("a cancelled metadata request removes its subscription without sending a file list", async () => {
  const { req, reply, sent, deps } = harness([]);
  reply.raw = new EventEmitter();
  deps.torrentPool.getTorrent = () => new Promise(() => {});
  const waiting = handleApiSourceFilesGet(req, reply, deps);
  assert.equal(reply.raw.listenerCount("close"), 1);
  reply.raw.emit("close");
  await waiting;
  assert.equal(sent.body, null);
  assert.equal(reply.raw.listenerCount("close"), 0);
});

test("metadata readiness removes the cancellation subscription", async () => {
  const { req, reply, deps } = harness([]);
  reply.raw = new EventEmitter();
  await handleApiSourceFilesGet(req, reply, deps);
  assert.equal(reply.raw.listenerCount("close"), 0);
});

/**
 * A request, a reply and the torrent behind them.
 *
 * @param {Array<{ path: string, length: number }>} files
 * @returns {{ req: object, reply: object, sent: { body: object | null, code: number }, deps: object }}
 */
function harness(files) {
  const sent = { body: null, code: 200 };
  const reply = {
    code(value) {
      sent.code = value;
      return reply;
    },
    send(body) {
      sent.body = body;
      return reply;
    }
  };
  const deps = {
    sourceRegistry: { get: () => ({ sourceType: "magnet", source: "magnet:?xt=urn:btih:abc" }) },
    torrentPool: {
      async getTorrent() {
        return { name: "Drifters", infoHash: "abc", files };
      }
    }
  };
  return { req: { params: { sourceKey: "key" }, query: {} }, reply, sent, deps };
}

test("the files come back in reading order, each saying what it is", () => {
  const { req, reply, sent, deps } = harness([
    { path: "Drifters/ep 10.mkv", length: 9 },
    { path: "Drifters/ep 2.mkv", length: 9 },
    { path: "Drifters/Rus Sound/ep 2.mka", length: 2 },
    { path: "Drifters/notes.nfo", length: 1 }
  ]);

  return handleApiSourceFilesGet(req, reply, deps).then(() => {
    assert.equal(sent.code, 200);
    assert.deepEqual(
      sent.body.files.map((file) => [file.relativePath, file.kind]),
      [
        // Runs of digits compare as numbers, so 2 comes before 10; the torrent's
        // own order is whatever the tool that made it chose.
        ["ep 2.mkv", "video"],
        ["ep 10.mkv", "video"],
        ["notes.nfo", "other"],
        ["Rus Sound/ep 2.mka", "audio"]
      ]
    );
    // Relative to the torrent root: WebTorrent prefixes its own name to every
    // path, and stripping it here means one rule in the product rather than two
    // that can disagree.
    assert.ok(sent.body.files.every((file) => !file.relativePath.startsWith("Drifters/")));
  });
});

test("source facts are recorded without attaching a first-frame estimate", async () => {
  const { req, reply, sent, deps } = harness([
    { path: "Film/episode.mkv", length: 900 },
    { path: "Film/subtitle.srt", length: 12 }
  ]);
  // An old page says its link in the query.
  req.query = { consumerId: "viewer", linkMbps: "18.5", linkSampleAgeMs: "120" };
  const calls = [];
  deps.viewerRequests = {
    noteWaitFileSnapshot: value => {
      calls.push(value);
    }
  };

  await handleApiSourceFilesGet(req, reply, deps);

  assert.equal(sent.body.files.find(file => file.kind === "video").waitEstimate, undefined);
  assert.equal(sent.body.files.find(file => file.kind === "subtitle").waitEstimate, undefined);
  assert.deepEqual(calls[0], { consumerId: "viewer", sourceKey: "key", fileIndex: 0,
    fileName: "Film/episode.mkv", fileLength: 900 });
});

test("late file listing cannot attach old facts to a reused viewer id", async () => {
  let resolveTorrent;
  let torrentStarted;
  const started = new Promise(resolve => { torrentStarted = resolve; });
  const torrentWait = new Promise(resolve => { resolveTorrent = resolve; });
  const viewers = new Viewers();
  const original = viewers.selectsFile("reused", "old-source", 0);
  withSeek(original, SEEK_A);
  original.linkSample(linkSampleOf(99));
  const playbackState = new ViewerPlaybackState();
  const viewerRequests = new ViewerRequests({ viewers, viewerPlaybackState: playbackState });
  const { req, reply, deps } = harness([]);
  req.params.sourceKey = "old-source";
  req.query = { consumerId: "reused", linkMbps: "99", linkSampleAgeMs: "0" };
  deps.sourceRegistry.get = () => ({ sourceType: "magnet", source: "unused" });
  deps.torrentPool.getTorrent = () => { torrentStarted(); return torrentWait; };
  deps.viewers = viewers;
  deps.viewerRequests = viewerRequests;
  const pending = handleApiSourceFilesGet(req, reply, deps);
  await started;

  viewers.hasGone("reused");
  const replacement = viewers.selectsFile("reused", "new-source", 1);
  withSeek(replacement, SEEK_B);
  replacement.linkSample(linkSampleOf(3));
  resolveTorrent({ name: "Old", infoHash: "abc", files: [{ path: "Old.mkv", length: 100 }] });
  await pending;

  assert.equal(playbackState.waitCount(replacement), 0);
  assert.equal(playbackState.viewerCount(), 0);
});

test("each picture is named by its index, with its episode", () => {
  const { req, reply, sent, deps } = harness([
    { path: "Drifters/ep 1.mkv", length: 9 },
    { path: "Drifters/Rus Sound/ep 1.mka", length: 2 },
    { path: "Drifters/Sub/ep 1.ass", length: 1 },
    { path: "Drifters/ep 2.mkv", length: 9 }
  ]);

  return handleApiSourceFilesGet(req, reply, deps).then(() => {
    const episode = (number) => ({
      season: null,
      episodes: [number],
      part: null,
      special: false,
      showHint: "",
      titleHint: ""
    });
    assert.deepEqual(sent.body.items, [
      { fileIndex: 0, episode: episode(1) },
      { fileIndex: 3, episode: episode(2) }
    ]);
    // Two numbered pictures of one show: the release is a series.
    assert.equal(sent.body.shape, "series");
  });
});

test("the answer names each video once, whatever belongs to it", async () => {
  const itemsWith = async (subtitleFiles) => {
    const { req, reply, sent, deps } = harness([
      { path: "Drifters/1/Film.mkv", length: 9 },
      { path: "Drifters/2/Film.mkv", length: 9 },
      ...Array.from({ length: subtitleFiles }, (_, at) => ({ path: `Drifters/Sub/${at}/Film.srt`, length: 1 }))
    ]);
    await handleApiSourceFilesGet(req, reply, deps);
    return sent.body.items;
  };
  const one = await itemsWith(1);
  const many = await itemsWith(20);

  assert.equal(one.length, 2);
  for (const item of [...one, ...many]) {
    assert.deepEqual(Object.keys(item).sort(), ["episode", "fileIndex"]);
  }
  assert.equal(JSON.stringify(many).length, JSON.stringify(one).length);
});

test("a torrent whose metadata has not arrived says so and lists nothing", () => {
  const { req, reply, sent, deps } = harness([]);

  return handleApiSourceFilesGet(req, reply, deps).then(() => {
    assert.deepEqual(sent.body.files, []);
    assert.deepEqual(sent.body.items, []);
    assert.equal(sent.body.name, "Drifters");
  });
});
