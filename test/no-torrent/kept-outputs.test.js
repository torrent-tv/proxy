/**
 * @file Produced segments are kept over a graceful restart and taken up with the last read they had
 * (torrent-tv/meta#247, item 11, step 3b; OpenSpec change `keep-stores-over-restart`).
 *
 * Once shutdown starts no encoder is placed. Disposing every output keeps their directories, each with its last read
 * recorded on its `key.txt`; the next process adopts them and starts their keeping period from that last read, not
 * from the adoption.
 *
 * The real manager, lifecycle and segment store over a temporary directory (`managerWithOwnStore`). The orchestrator's
 * `reconcile`, which places runs, is replaced by a counter, so no encoder is spawned. No torrent client, worker or
 * swarm.
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs, { existsSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { logger } from "../../utils/logger.js";
import { IDLE_KEEP_MS } from "../../services/storage/keep.js";
import { OutputRetention } from "../../services/encode/output/OutputRetention.js";
import { SegmentStore } from "../../services/storage/segment-store/SegmentStore.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputSpec } from "./helpers/output-spec.js";

const KEY = outputSpec({ transcodeVideo: false }).toKey();
const MINUTE = 60 * 1000;

/** A store root of this test's own, removed after it. */
function storeRoot(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "ttv-kept-outputs-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 }));
  return root;
}

/** A manager over `root` whose orchestrator counts the plans that would place runs instead of placing them. */
function managerOver(t, root) {
  const { manager } = managerWithOwnStore({ segmentStore: new SegmentStore({ root, logger }) });
  let reconciled = 0;
  manager.encodeOrchestrator.reconcile = () => { reconciled += 1; };
  t.after(() => manager.lifecycle.disposeAll());
  return { manager, reconciled: () => reconciled };
}

/** One finished segment of `KEY` in `store`; returns its output's directory. */
function oneSegment(store) {
  const dir = store.directoryFor(KEY, fmp4Format);
  writeFileSync(path.join(dir, fmp4Format.segmentFileName(0)), Buffer.alloc(100));
  return dir;
}

/** The lines the proxy's logger is given during a test. */
function captureLines(t) {
  const lines = [];
  for (const level of ["info", "warn"]) t.mock.method(logger, level, (line) => { lines.push(String(line)); });
  return lines;
}

/** An output directory a previous process left in `root`, last read `ageMs` ago. */
function leftBehind(root, ageMs) {
  const store = new SegmentStore({ root });
  const dir = oneSegment(store);
  const at = new Date(Date.now() - ageMs);
  utimesSync(path.join(dir, "key.txt"), at, at);
  return dir;
}

// Close order (AC-51).

test("PINNING: a plan before shutdown places runs", (t) => {
  const { manager, reconciled } = managerOver(t, storeRoot(t));
  manager.encodeRuns.planEncodersNow();
  assert.equal(reconciled(), 1);
});

test("once shutdown starts, a plan places no run", async (t) => {
  const { manager, reconciled } = managerOver(t, storeRoot(t));
  await manager.lifecycle.disposeAll();
  const before = reconciled();
  manager.encodeRuns.planEncodersNow();
  assert.equal(reconciled(), before);
});

test("closing the encoding stops every later plan, and closing it twice is the same", (t) => {
  const { manager, reconciled } = managerOver(t, storeRoot(t));
  manager.encodeRuns.close();
  manager.encodeRuns.close();
  manager.encodeRuns.planEncodersNow();
  assert.equal(reconciled(), 0);
});

// Segments kept at close (AC-44).

test("disposing every output at shutdown keeps their directories and segments", async (t) => {
  const root = storeRoot(t);
  const { manager } = managerOver(t, root);
  const dir = oneSegment(manager.segmentStore);
  await manager.lifecycle.disposeAll();
  assert.ok(existsSync(path.join(dir, fmp4Format.segmentFileName(0))));
  assert.ok(existsSync(path.join(dir, "key.txt")));
});

test("closing the segment store records each output's last read on its key.txt", (t) => {
  const root = storeRoot(t);
  const lastRead = Date.now() - 3 * MINUTE;
  const store = new SegmentStore({ root, now: () => lastRead });
  const dir = oneSegment(store);
  assert.equal(store.lastReadAt(KEY), lastRead);
  store.close("the proxy is shutting down");
  const recorded = statSync(path.join(dir, "key.txt")).mtimeMs;
  assert.ok(Math.abs(recorded - lastRead) < 1000, `key.txt says ${recorded}, the last read was ${lastRead}`);
  assert.ok(existsSync(dir), "and the directory stays");
});

test("closing the segment store ends its watch of every output", (t) => {
  const closedWatches = [];
  const watchDirectory = fs.watch;
  t.mock.method(fs, "watch", (...args) => {
    const watcher = watchDirectory(...args);
    const close = watcher.close.bind(watcher);
    watcher.close = () => { closedWatches.push(String(args[0])); close(); };
    return watcher;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const store = new SegmentStore({ root: storeRoot(t) });
  const dir = oneSegment(store);
  store.directoryFor(KEY, fmp4Format);
  assert.equal(fs.watch.mock.callCount() > 0, true, "the store watches its output");
  store.close("the proxy is shutting down");
  assert.deepEqual(closedWatches, [dir]);
});

test("a new process over the same store root adopts the segments the previous one kept at shutdown", async (t) => {
  const root = storeRoot(t);
  const first = managerOver(t, root);
  oneSegment(first.manager.segmentStore);
  await first.manager.lifecycle.disposeAll();

  const lines = captureLines(t);
  const second = managerOver(t, root);
  const adopted = second.manager.lifecycle.adoptSegmentsLeftBehind();
  assert.equal(adopted.adopted, 1);
  assert.ok(second.manager.segmentStore.isClosed(KEY, 0), "its segment is served from the disk, with no encode run");
  assert.equal(second.reconciled(), 0);
  const said = lines.filter((line) => line.startsWith("segment-store adopted "));
  assert.equal(said.length, 1, lines.join("\n"));
  assert.match(said[0], /: 1 segments a previous process had finished$/);
});

// The keeping period from the last read (AC-45 d).

test("the keeping period of an output seeded with its last read runs from that read", () => {
  const retention = new OutputRetention();
  retention.seed("output", 1_000);
  retention.observe("output", false, 5_000);
  assert.equal(retention.expired("output", IDLE_KEEP_MS, 1_000 + IDLE_KEEP_MS), true);
  assert.equal(retention.expired("output", IDLE_KEEP_MS, 1_000 + IDLE_KEEP_MS - 1), false);
});

test("a seeded output that is needed again is not expired", () => {
  const retention = new OutputRetention();
  retention.seed("output", 1_000);
  retention.observe("output", true, 2_000);
  assert.equal(retention.expired("output", IDLE_KEEP_MS, 1_000 + IDLE_KEEP_MS), false);
});

test("an adopted output last read a keeping period ago goes on the first pass", (t) => {
  const root = storeRoot(t);
  const dir = leftBehind(root, IDLE_KEEP_MS + MINUTE);
  const { manager } = managerOver(t, root);
  manager.lifecycle.adoptSegmentsLeftBehind();
  manager.lifecycle.keepWithinRoom();
  assert.equal(existsSync(dir), false);
});

test("PINNING: an adopted output last read a minute ago stays on the first pass", (t) => {
  const root = storeRoot(t);
  const dir = leftBehind(root, MINUTE);
  const { manager } = managerOver(t, root);
  manager.lifecycle.adoptSegmentsLeftBehind();
  manager.lifecycle.keepWithinRoom();
  assert.ok(existsSync(dir));
});
