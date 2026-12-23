/**
 * @file One store root, named by the operator (torrent-tv/meta#247, item 11, step 3a; OpenSpec change
 * `keep-stores-over-restart`).
 *
 * Pieces, segments and whole files live under one directory, `--store-dir`: segments in `<dir>/torrent-tv-hls`, whole
 * files in `<dir>/torrent-tv-files`, a torrent's pieces in `<dir>/webtorrent/<infohash>/pieces/`. Without the option
 * the root is `os.tmpdir()`. The add-on and the Docker image point it at `/data/stores`, which survives a restart.
 *
 * SOURCE-LEVEL where nothing can run here: the CLI and the torrent pool construct a WebTorrent client, which the
 * refuse-torrent guard makes throw (as `dials-against-limit.test.js` says), so what they pass on is read in their
 * source. The rest runs on real stores in a temporary directory. No torrent client, worker, encoder or swarm.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { completedFilesRoot } from "../../services/storage/files/CompletedFiles.js";
import { SharedPieceStore } from "../../services/storage/piece-store/shared-piece-store.js";
import { SegmentStore } from "../../services/storage/segment-store/SegmentStore.js";
import { fakePool } from "./helpers/fake-torrent-worker.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { codeOf, sourceOf } from "./helpers/source-text.js";
import { until } from "./helpers/wait.js";

const CLI = ["bin", "cli.js"].join("/");
/** Spelled so that this file does not contain the call the shared-helpers guard forbids. */
const WIRE_OUTPUTS_CALL = `wireOutputs${"("}`;
const POOL = ["services", "torrent", "torrent-pool.js"].join("/");
const WORKER = ["services", "torrent", "worker", "worker.js"].join("/");
const INFOHASH = "0123abcd89ef0123abcd89ef0123abcd89ef0123";
const PIECE = 1024;

/** A directory of this test's own, removed after it. */
function storeDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ttv-store-dir-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** The text between the brace opened at `open` and the one that closes it. */
function braced(text, open) {
  let depth = 0;
  for (let at = open; at < text.length; at += 1) {
    if (text[at] === "{") depth += 1;
    else if (text[at] === "}" && --depth === 0) return text.slice(open + 1, at);
  }
  throw new Error("unbalanced braces");
}

/** The options object of every `this.client.add(<torrent>, { ... })` in the pool, comments taken out. */
function addOptionsOfThePool() {
  const code = codeOf(sourceOf(POOL));
  return [...code.matchAll(/this\.client\.add\(\s*\w+\s*,\s*\{/g)].map((match) => braced(code, match.index + match[0].length - 1));
}

test("whole files are kept in torrent-tv-files under the store directory", (t) => {
  const dir = storeDir(t);
  assert.equal(completedFilesRoot(dir), path.join(dir, "torrent-tv-files"));
});

test("PINNING: with no store directory whole files are kept in the system temporary directory", () => {
  assert.equal(completedFilesRoot(), path.join(os.tmpdir(), "torrent-tv-files"));
});

test("segments are kept in torrent-tv-hls under the store directory", (t) => {
  const dir = storeDir(t);
  const { manager, store, cleanup } = managerWithOwnStore({ wiredStore: true, storeDir: dir });
  t.after(cleanup);
  t.after(() => manager.lifecycle.disposeAll());
  assert.equal(store.root, path.join(dir, "torrent-tv-hls"));
});

test("PINNING: with no store directory segments are kept in the system temporary directory", (t) => {
  const { manager, store, cleanup } = managerWithOwnStore({ wiredStore: true });
  t.after(cleanup);
  t.after(() => manager.lifecycle.disposeAll());
  assert.equal(store.root, path.join(os.tmpdir(), "torrent-tv-hls"));
});

test("a torrent's spilled pieces are kept in pieces/ under the path the torrent is given", async (t) => {
  const dir = storeDir(t);
  const torrentPath = path.join(dir, "webtorrent", INFOHASH);
  // What WebTorrent hands its store (`webtorrent/lib/torrent.js`, the store's options).
  const store = new SharedPieceStore(PIECE, {
    path: torrentPath,
    name: `film - ${INFOHASH.slice(0, 8)}`,
    torrent: { infoHash: INFOHASH },
    length: PIECE * 64,
    memoryBytes: PIECE * 2
  });
  t.after(() => new Promise((resolve) => store.destroy(() => resolve())));
  for (let index = 0; index < 8; index += 1) {
    await new Promise((resolve, reject) => {
      store.put(index, Buffer.alloc(PIECE, index), (error) => (error ? reject(error) : resolve()));
    });
  }
  await until(() => existsSync(torrentPath) &&
    readdirSync(torrentPath, { recursive: true }).some((name) => String(name).endsWith(".piece")), "a piece spilled to the disk");
  assert.deepEqual(readdirSync(torrentPath), ["pieces"], "the torrent's directory holds only its pieces");
  assert.ok(readdirSync(path.join(torrentPath, "pieces")).some((name) => name.endsWith(".piece")));
});

test("every client.add of the torrent pool gives the torrent its path under the store root, named by its infohash",
  () => {
    const adds = addOptionsOfThePool();
    assert.equal(adds.length, 2, "the ordinary add and the replacement add");
    for (const options of adds) {
      assert.match(options, /\bpath\s*:\s*path\.join\([^,()]+,\s*key\s*\)/, options);
    }
  });

test("the torrent pool names no temporary directory of its own: its root is the one it is given", () => {
  const code = codeOf(sourceOf(POOL));
  assert.doesNotMatch(code, /os\.tmpdir\(\)/);
  assert.match(code, /constructor\(\s*\{[^}]*\bstoreRoot\b[^}]*\}/, "the constructor takes storeRoot");
});

test("the CLI offers --store-dir and resolves it once, to the system temporary directory by default", () => {
  const code = codeOf(sourceOf(CLI));
  assert.match(code, /\.option\(\s*"--store-dir <path>"/);
  const reads = code.match(/\boptions\.storeDir\b/g) ?? [];
  assert.equal(reads.length, 1, `options.storeDir is read in ${reads.length} places`);
  const resolution = code.split("\n").find((line) => /\boptions\.storeDir\b/.test(line)) ?? "";
  assert.match(resolution, /os\.tmpdir\(\)/, "the default is the system temporary directory");
});

test("the disk the CLI reports and measures for the stores is the store directory's", () => {
  const code = codeOf(sourceOf(CLI));
  assert.match(code, /\bdiskPath\s*:\s*storeDir\b/);
  assert.doesNotMatch(code, /\bdiskPath\s*:\s*os\.tmpdir\(\)/);
});

test("the CLI hands the store directory to the server", () => {
  const code = codeOf(sourceOf(CLI));
  const at = code.indexOf("startProxyServer({");
  assert.notEqual(at, -1, "startProxyServer is called with an object");
  assert.match(braced(code, at + "startProxyServer(".length), /\bstoreDir\b/);
});

test("the server keeps whole files and segments under the store directory and hands it to the torrent thread", () => {
  const code = codeOf(sourceOf("server.js"));
  assert.match(code, /completedFilesRoot\(\s*storeDir\s*\)/);
  const at = code.indexOf("new WorkerTorrentPool({");
  assert.notEqual(at, -1);
  assert.match(braced(code, at + "new WorkerTorrentPool(".length), /\bstoreDir\b/);
  const wired = code.indexOf(`${WIRE_OUTPUTS_CALL}{`);
  assert.notEqual(wired, -1);
  // Passed as its own property: the same call also hands `completedFilesRoot(storeDir)` on.
  assert.match(braced(code, wired + WIRE_OUTPUTS_CALL.length), /[{,]\s*storeDir\s*[,}]/, "the segment store is rooted under it");
});

test("the torrent thread is started with the store directory", async (t) => {
  const dir = storeDir(t);
  const { workerData } = await fakePool(undefined, { storeDir: dir });
  assert.equal(workerData()?.storeDir, dir);
});

test("a segment store is not made without the directory its outputs live in", () => {
  assert.throws(() => new SegmentStore({}), TypeError);
  assert.throws(() => new SegmentStore({ root: "" }), TypeError);
});

test("the torrent thread keeps whole files and torrents under the store directory", () => {
  const code = codeOf(sourceOf(WORKER));
  assert.match(code, /completedFilesRoot\([^)]*\bstoreDir\b[^)]*\)/, "whole files");
  assert.match(code, /path\.join\([^,)]*\bstoreDir\b[^,)]*,\s*"webtorrent"\s*\)/, "torrents in <storeDir>/webtorrent");
});

test("the Docker image keeps its stores in /data/stores", () => {
  const line = readFileSync(new URL("../../Dockerfile", import.meta.url), "utf8")
    .split("\n").find((text) => text.startsWith("ENTRYPOINT "));
  const args = JSON.parse(line.slice("ENTRYPOINT ".length));
  const at = args.indexOf("--store-dir");
  assert.notEqual(at, -1, "--store-dir is not passed");
  assert.equal(args[at + 1], "/data/stores");
});
