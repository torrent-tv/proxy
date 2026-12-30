/**
 * @file The subtitle walk (torrent-tv/meta#280, design.md §6.5 C): a held file from a fake pool, the container built once, one
 * walk at a time; which files are walked, when, and to whom the lines are handed (torrent-tv/meta#574, AC 4.1, OpenSpec
 * change `cues-stores`, "When a file is walked").
 */

import test from "node:test";
import assert from "node:assert/strict";
import { SubtitleWalk } from "../../services/media/SubtitleWalk.js";
import { forgetSubtitles } from "../../services/media/SubtitleCues.js";
import { SubtitleOrchestrator } from "../../services/media/SubtitleOrchestrator.js";
import { codeOf, sourceOf } from "./helpers/source-text.js";
import { settle, until } from "./helpers/wait.js";
import { cueReaders, NO_TRACK_CUES } from "./support/cue-readers.js";
import { serverJoins } from "./support/server-joins.js";

const torrent = { pieceLength: 100, files: [{ name: "film.mkv", length: 1000 }, { name: "empty.srt", length: 0 }] };

function walk(overrides = {}) {
  const calls = { read: [], known: [], wanted: [], built: 0, lines: [], warnings: [] };
  let container = undefined;
  const ports = {
    torrents: {
      knownTorrent: sourceKey => { calls.known.push(sourceKey); return sourceKey === "src" ? torrent : null; },
      heldRangesOf: () => [[0, 999]],
      readHeldOf: (t, fileIndex, start, end) => { calls.read.push([fileIndex, start, end]); return Buffer.alloc(end - start + 1); }
    },
    containers: {
      known: () => container,
      containerFor: async () => { calls.built += 1; container = { tracks: [] }; return container; }
    },
    paramsFor: async request => ({ ...request, label: "film.mkv" }),
    wantedSeconds: (sourceKey, fileIndex) => { calls.wanted.push([sourceKey, fileIndex]); return [12, 600]; },
    isWanted: () => true,
    trackCues: NO_TRACK_CUES,
    logger: { info: line => calls.lines.push(line), warn: line => calls.warnings.push(line), error() {} },
    ...overrides
  };
  return { calls, subtitleWalk: new SubtitleWalk(ports) };
}

test("a held file reads through the pool and states its length, name and portion", async () => {
  const { calls, subtitleWalk } = walk();
  const file = await subtitleWalk.heldFileFor("src", 0);
  assert.equal(file.length, 1000);
  assert.equal(file.name, "film.mkv");
  assert.equal(file.portionBytes, 100);
  await file.readHeld(0, 9);
  assert.deepEqual(calls.read, [[0, 0, 9]]);
  assert.deepEqual(await file.heldRanges(), [[0, 999]]);
});

test("an unknown torrent or an empty file has no held file", async () => {
  const { subtitleWalk } = walk();
  assert.equal(await subtitleWalk.heldFileFor("other", 0), null);
  assert.equal(await subtitleWalk.heldFileFor("src", 1), null);
  assert.equal(await subtitleWalk.heldFileFor("src", 7), null);
});

test("a torrent handed in is used without asking the pool", async () => {
  const { calls, subtitleWalk } = walk();
  assert.ok(await subtitleWalk.heldFileFor("other", 0, torrent));
  assert.deepEqual(calls.known, []);
});

test("the container is built once, and the one already known is reused", async () => {
  const { calls, subtitleWalk } = walk();
  const file = await subtitleWalk.heldFileFor("src", 0);
  const first = await file.container();
  const second = await file.container();
  assert.equal(first, second);
  assert.equal(calls.built, 1);
});

test("where the viewers stand is asked of the port with the file's own address", async () => {
  const { calls, subtitleWalk } = walk();
  const file = await subtitleWalk.heldFileFor("src", 0);
  assert.deepEqual(file.wantedSeconds(), [12, 600]);
  assert.deepEqual(calls.wanted, [["src", 0]]);
});

test("the walk's orchestrator is built here", () => {
  assert.ok(walk().subtitleWalk.subtitles instanceof SubtitleOrchestrator);
});

test("one walk at a time, and one more after it however many were asked meanwhile", async () => {
  const { calls, subtitleWalk } = walk();
  const done = [subtitleWalk.pushFreshCues("src", 0), subtitleWalk.pushFreshCues("src", 0), subtitleWalk.pushFreshCues("src", 0)];
  await Promise.all(done);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.known.length, 2);
});

test("a walk that throws says so and does not reject", async () => {
  const { calls, subtitleWalk } = walk({ torrents: { knownTorrent: () => { throw new Error("gone"); } } });
  await subtitleWalk.pushFreshCues("sourcekey1234", 3);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.warnings.length, 1);
  assert.match(calls.warnings[0], /\bsourceke:3\b.*\bgone$/);
});

// Which files are walked, and what becomes of their lines.

const line = (at) => ({ startSeconds: at, endSeconds: at + 1, text: `line ${at}`, source: at * 100 });
const FILE = { sourceKey: "src", fileIndex: 0 };

/**
 * A file with one text track, of which each pass finds the next of `passes`: the lines, whether clusters are left for another
 * pass, how many clusters are read after it, and what happens meanwhile. `wanted` says whether a viewer has the file selected.
 */
async function fileOf(t, passes) {
  forgetSubtitles("src");
  t.after(() => forgetSubtitles("src"));
  const scene = { wanted: true, walks: 0, reads: 0 };
  const track = { trackNumber: 7, declaredIndex: 1, codecId: "S_TEXT/UTF8", language: "eng", languageSource: "language" };
  const container = {
    readSubtitlePlan: async () => { scene.reads += 1; return { tracks: [track], declared: [], secondsPerTick: 0.001 }; },
    readHeldCues: async () => {
      const { lines = [], more = false, covered = scene.walks + 1, meanwhile = () => {} } = passes[scene.walks] ?? {};
      scene.walks += 1;
      await meanwhile(scene);
      return { found: new Map(lines.length ? [[7, lines]] : []), covered, indexed: 5, withdrawn: [], more };
    }
  };
  const readers = await cueReaders({ known: () => container, forget() {} }, {
    torrents: { knownTorrent: () => torrent, heldRangesOf: () => [[0, 999]], readHeldOf: () => null },
    isWanted: (sourceKey, fileIndex) => scene.wanted && sourceKey === "src" && fileIndex === 0
  });
  return Object.assign(scene, readers, { walked: () => readers.walk.pushFreshCues("src", 0) });
}

test("a file that a viewer has selected is walked, though nobody asked for its lines, and they are handed to their owner (AC 4.1)", async (t) => {
  const scene = await fileOf(t, [{ lines: [line(1), line(3)] }]);
  await scene.walked();
  assert.deepEqual(scene.handed, [{ file: FILE, trackIndex: 1, clusters: 1, detectedLanguage: null, from: "walk",
    lines: [[1, 1, 2, "line 1"], [2, 3, 4, "line 3"]] }]);
});

test("a file that nobody has selected is not read at all, and is walked once somebody has (AC 4.1)", async (t) => {
  const scene = await fileOf(t, [{ lines: [line(1)] }]);
  scene.wanted = false;
  await scene.walked();
  assert.deepEqual([scene.reads, scene.walks], [0, 0]);
  scene.wanted = true;
  await scene.walked();
  assert.deepEqual([scene.reads, scene.walks, scene.handed.length], [1, 1, 1]);
});

test("a pass that left clusters is followed by another, though no piece arrives (AC 4.1)", async (t) => {
  const scene = await fileOf(t, [{ lines: [line(1)], more: true }, { lines: [line(3)] }]);
  await scene.walked();
  await until(() => scene.handed.length === 2, "the lines of the second pass");
  assert.deepEqual(scene.handed[1].lines.map(([n, start]) => [n, start]), [[1, 1], [2, 3]]);
  assert.equal(scene.walks, 2);
});

test("a pass that left clusters is not followed by another when the last viewer has left the file meanwhile (AC 4.1)", async (t) => {
  const scene = await fileOf(t, [{ lines: [line(1)], more: true, meanwhile: (file) => { file.wanted = false; } }]);
  await scene.walked();
  for (let turn = 0; turn < 10; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([scene.walks, scene.handed.length], [1, 1], "what the pass read is a fact of the file and is kept");
});

for (const isBack of [false, true]) {
  test(`the lines of a pass whose source was forgotten meanwhile${isBack ? " and added again" : ""} are dropped, with one line (AC 4.1)`, async (t) => {
    const scene = await fileOf(t, [{ lines: [line(1)], meanwhile: ({ forget, trackCues }) => {
      forget("src");
      if (isBack) trackCues.readingOf("src");
    } }, { lines: [line(3)] }]);
    await scene.walked();
    assert.deepEqual(scene.handed, []);
    assert.deepEqual(scene.lines.filter((said) => said.startsWith("[material]")), ["[material] dropped file=src:0 track=1 from=walk reason=source-forgotten"]);
    await scene.walked();
    assert.deepEqual(scene.handed.map(({ lines }) => lines), [[[1, 3, 4, "line 3"]]]);
  });
}

test("lines found by a pass that read no cluster more are handed on (AC 4.1)", async (t) => {
  const scene = await fileOf(t, [{ lines: [line(1)], covered: 1 }, { lines: [line(3)], covered: 1 }]);
  await scene.walked();
  await scene.walked();
  assert.deepEqual(scene.handed.map(({ lines }) => lines.map(([, start]) => start)), [[1], [1, 3]]);
});

// What `server.js` joins: its own statements, run over fakes at the edge (`support/server-joins.js`).

test("the server walks, when pieces of a file arrive, that file only and only while a present viewer of the source has it selected (AC 4.1)", async (t) => {
  const joins = serverJoins(t, { pass: () => ({ lines: [line(1)] }) });
  joins.selects("v1", "src", 0);
  joins.selects("elsewhere", "other", 1);
  joins.viewers.visibleFiles("v1", "src", [1]);
  joins.onPiecesArrived({ sourceKey: "src", fileIndexes: [1] });
  await settle(5);
  assert.deepEqual(joins.walked, [], "on screen is not selected");
  joins.selects("v2", "src", 1);
  joins.onPiecesArrived({ sourceKey: "src", fileIndexes: [1] });
  await until(() => joins.linesOf("src", 1).length === 1, "the lines in the file's store");
  assert.deepEqual(joins.walked, ["src:1"]);
  assert.deepEqual(joins.linesOf("src", 0), []);
});

test("the server walks each selected file of a source when its torrent becomes known, and on no other outcome (AC 4.1)", async (t) => {
  const joins = serverJoins(t, { pass: () => ({ lines: [line(1)] }) });
  joins.selects("v1", "src", 0);
  joins.selects("v2", "src", 1);
  const observed = { sourceKey: "src", startedAt: 1, endedAt: 2 };
  joins.onObserved({ ...observed, outcome: "failed" });
  await settle(5);
  assert.deepEqual(joins.walked, []);
  joins.onObserved({ ...observed, outcome: "ready" });
  await until(() => [0, 1].every((fileIndex) => joins.linesOf("src", fileIndex).length === 1), "the lines of both files");
  assert.deepEqual([...joins.walked].sort(), ["src:0", "src:1"]);
});

test("the server walks the file that a seek has selected (AC 4.1)", async (t) => {
  const joins = serverJoins(t, { pass: () => ({ lines: [line(1)] }) });
  joins.selects("v1", "src", 1);
  joins.viewerIntents.fileSelected("src", 1);
  await until(() => joins.linesOf("src", 1).length === 1, "the lines in the file's store");
  assert.deepEqual(joins.walked, ["src:1"]);
});

test("the server's forgetting of a source drops what a walk still reads of it, and the next reading begins anew (AC 4.1)", async (t) => {
  let forgetting = () => {};
  const joins = serverJoins(t, { pass: (order) => {
    if (order === 2) forgetting();
    return { lines: [line(order)] };
  } });
  joins.selects("v1", "src", 0);
  const arrive = () => joins.onPiecesArrived({ sourceKey: "src", fileIndexes: [0] });
  arrive();
  await until(() => joins.linesOf("src", 0).length === 1, "the first lines");
  forgetting = () => joins.onSourceForgotten({ sourceKey: "src" });
  arrive();
  await until(() => joins.walked.length === 2, "the walk that is forgotten");
  await settle(5);
  assert.deepEqual(joins.materialStores.namesOf({ sourceKey: "src", fileIndex: 0 }), { tracks: {} });
  arrive();
  await until(() => joins.linesOf("src", 0).length > 0, "the lines of the next reading");
  assert.deepEqual(joins.linesOf("src", 0), [[1, "line 3"]]);
});

// And read as text.

test("the server walks the wanted files when one is selected, when pieces arrive and when the torrent is known, and forgets the lines of a source (AC 4.1)", () => {
  const server = codeOf(sourceOf("server.js"));
  const between = (from, to) => {
    const at = server.indexOf(from);
    assert.ok(at >= 0, from);
    return server.slice(at, server.indexOf(to, at));
  };
  const walk = /new SubtitleWalk\(\{/.exec(server);
  const ports = server.slice(walk.index, walk.index + 900);
  assert.match(ports, /\bisWanted\b/);
  assert.match(server, /\bforSource\(sourceKey\)[\s\S]{0,120}\bselectedFileIndex\b/, "a present viewer has the file selected");
  assert.doesNotMatch(ports, /\bonSubtitleCues\b/);
  const observed = between("onObserved:", "onHoldingsChanged:");
  assert.match(observed, /["']ready["']/, "the torrent has become known");
  assert.match(observed, /subtitle|walk/i);
  assert.match(between("onPiecesArrived:", "createViewerIntents("), /\bpushFreshCues\(/);
  assert.match(server.slice(server.indexOf("createViewerIntents({"), server.indexOf("createViewerStores({")), /\bfileSelected\b/);
  const [, owner] = /const (\w+) = createTrackCues\(/.exec(server) ?? [];
  assert.ok(owner, "the owner of the lines is made in the server");
  const [, stores] = /const (\w+) = createMaterialStores\(/.exec(server);
  const forgetting = between("onSourceForgotten", "onPiecesArrived");
  const [lines, forgotten] = [owner, stores].map((name) => forgetting.indexOf(`${name}.forget(sourceKey)`));
  assert.ok(lines >= 0 && forgotten > lines, "no line makes a store after the stores are forgotten");
});
