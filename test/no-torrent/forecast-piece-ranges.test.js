/**
 * @file What the viewer's progress answer reads of the stored pieces.
 *
 * `ViewerRequests` asks `outputForecastGeometry.segmentsOf` for the pieces near
 * the viewer inside the progress answer.
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { SegmentStore } from "../../services/storage/segment-store/SegmentStore.js";
import { logger } from "../../utils/logger.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { until } from "./helpers/wait.js";

const KEY = "source-1:fmt=fmp4:grid=kf@0:video-only:v=0/copy";
const LIMIT = 60_000;
/** Stops of one walk; any number above one shows that the walk is left and taken up again. */
const STOPS = 4;
const STOP_MS = 2;

/**
 * An output whose two pieces stand in the store with nothing kept of their
 * reading, as a piece of an earlier life of the process or of the `hls` muxer does.
 * `read` is what the format answers for a piece.
 */
function unreadPieces(t, read = bytes => ({ tracks: [], of: String(bytes) }), started = () => {}, segmentStore = undefined) {
  const turns = { count: 0, on: true };
  const link = () => { if (turns.on) { turns.count += 1; setImmediate(link); } };
  setImmediate(link);
  const walks = [];
  const format = { ...fmp4Format, needsSegmentRewrite: false, servedMediaRanges: coverage => coverage,
    mediaRangeSteps: function* (bytes, where) {
      const walk = { piece: String(bytes), startedAt: turns.count, endedAt: null };
      walk.walkingBeside = walks.filter(other => other.endedAt === null).length;
      walk.startSeconds = where.startSeconds;
      walks.push(walk);
      started();
      for (let stop = 0; stop < STOPS; stop++) {
        // Longer than a turn of this thread takes, so the walk hands the thread back at every stop.
        for (const from = performance.now(); performance.now() - from < STOP_MS;);
        yield;
      }
      walk.endedAt = turns.count;
      return read(bytes, where);
    } };
  const { manager, store, cleanup } = managerWithOwnStore({ planless: true, segmentStore });
  t.after(async () => { turns.on = false; await manager.lifecycle.disposeAll(); cleanup(); });
  const output = outputOn(manager, { id: "6050000000000001", key: KEY, segmentFormat: format });
  const files = [0, 1].map(index => path.join(output.dirPath, format.segmentFileName(index)));
  for (const [index, file] of files.entries()) fs.writeFileSync(file, `piece ${index}`);
  const inventory = store.sizesOf(KEY);
  assert.deepEqual([...inventory.keys()].sort(), [0, 1]);
  const answer = () => {
    const segments = manager.outputForecastGeometry.segmentsOf(output, inventory, 0);
    return [0, 1].map(index => segments.find(segment => segment.index === index).mediaRanges);
  };
  return { manager, store, output, format, files, walks, answer };
}

test("the progress answer reads no whole piece, and the piece's ranges are there afterwards",
  { timeout: LIMIT }, async t => {
    const { files, walks, answer } = unreadPieces(t);
    const real = fs.readFileSync;
    const readWhole = [];
    const mocked = t.mock.method(fs, "readFileSync", (target, ...options) => {
      if (files.includes(target)) readWhole.push(path.basename(target));
      return real.call(fs, target, ...options);
    });
    syncBuiltinESMExports();
    try {
      assert.deepEqual(answer(), [undefined, undefined], "unknown until read");
      assert.deepEqual(readWhole, [], "no piece is read inside the answer");
      assert.equal(walks.filter(walk => walk.endedAt !== null).length, 0, "no piece is walked inside the answer");
    } finally {
      mocked.mock.restore();
      syncBuiltinESMExports();
    }
    // Asked again while the reading goes on, then once it is there.
    answer();
    await until(() => answer().every(Boolean), "both pieces are read", { limitMs: 5000 });
    assert.deepEqual(answer().map(ranges => ranges.of), ["piece 0", "piece 1"]);
    assert.deepEqual(walks.map(walk => walk.piece).sort(), ["piece 0", "piece 1"], "each piece is read once");
    for (const walk of walks) assert.ok(walk.endedAt > walk.startedAt, "other work had turns while the piece was walked");
  });

test("a piece whose format reads no ranges is read once", { timeout: LIMIT }, async t => {
  const { walks, answer, store, format } = unreadPieces(t, () => undefined);
  answer();
  await until(() => walks.length === 2 && walks.every(walk => walk.endedAt !== null), "both pieces are read", { limitMs: 5000 });
  for (let again = 0; again < 3; again++) {
    assert.deepEqual(answer(), [undefined, undefined]);
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(walks.length, 2);
  // What is read of a piece published over it is answered.
  const published = { tracks: [] };
  assert.ok(store.publish(KEY, "making-1-00001.mp4", format, { bytes: Buffer.from("made again"), mediaRanges: published }));
  assert.equal(answer()[1], published);
});

/** Turns enough for every queued walk to have ended, for a check that nothing more is read. */
async function walksOver() {
  for (let turn = 0; turn < 4 * STOPS; turn++) await new Promise(resolve => setImmediate(resolve));
}

/** Puts other bytes under a piece's name and waits for the watch to have told the store. */
async function rewrite(store, file, bytes) {
  const before = store.revisionOf(KEY);
  fs.writeFileSync(file, bytes);
  await until(() => store.revisionOf(KEY) !== before, "the watch names the piece", { limitMs: 2000 });
}

/** What is said of stored pieces read for the forecast. */
function saidOfReading(t) {
  const lines = [];
  for (const level of ["info", "warn"]) t.mock.method(logger, level, line => { lines.push(String(line)); });
  return () => lines.filter(line => line.includes("stored piece"));
}

test("the queued reading takes one piece at a time", { timeout: LIMIT }, async t => {
  const said = saidOfReading(t);
  const { walks, answer } = unreadPieces(t);
  answer();
  answer();
  await until(() => answer().every(Boolean), "both pieces are read", { limitMs: 5000 });
  await walksOver();
  assert.deepEqual(walks.map(walk => walk.walkingBeside), [0, 0]);
  assert.deepEqual(walks.map(walk => walk.startSeconds), [0, 12.5], "each piece is read where its cut puts it");
  assert.equal(said().length, 1);
  assert.match(said()[0], /encode: read 2 stored piece\(s\)/);
});

test("the queued reading stops for an output that is gone", { timeout: LIMIT }, async t => {
  const said = saidOfReading(t);
  let gone = () => {};
  const { manager, output, walks, answer } = unreadPieces(t, undefined, () => gone());
  gone = () => manager.outputs.delete(output.id);
  answer();
  await walksOver();
  assert.deepEqual(walks.map(walk => walk.endedAt), [null], "neither the walk in hand nor the next goes on");
  assert.deepEqual(said(), [], "nothing is said to have been read");
});

test("a piece whose reading fails is not read again until its bytes change", { timeout: LIMIT }, async t => {
  let fails = true;
  const { store, files, walks, answer } = unreadPieces(t, bytes => {
    if (fails) throw new Error("unreadable boxes");
    return { tracks: [], of: String(bytes) };
  });
  answer();
  await walksOver();
  answer();
  await walksOver();
  assert.equal(walks.length, 2);
  fails = false;
  await rewrite(store, files[0], "other bytes");
  answer();
  await until(() => answer()[0], "the new bytes are read", { limitMs: 5000 });
  await walksOver();
  assert.deepEqual([answer()[0].of, answer()[1], walks.length], ["other bytes", undefined, 3]);
});

test("a piece read before its output had the header is read again once the header is there",
  { timeout: LIMIT }, async t => {
    const { store, walks, answer } = unreadPieces(t,
      (bytes, { initBytes }) => initBytes ? { tracks: [], of: String(bytes) } : undefined);
    answer();
    await walksOver();
    answer();
    await walksOver();
    assert.equal(walks.length, 2, "not again while there is still no header");
    store.keepInit(KEY, Buffer.from("header"));
    answer();
    await until(() => answer().every(Boolean), "both are read with the header", { limitMs: 5000 });
    await walksOver();
    assert.equal(walks.length, 4);
  });

test("what was read of bytes that were replaced during the walk is not kept", { timeout: LIMIT }, async t => {
  let replace = () => {};
  const { store, format, walks, answer } = unreadPieces(t, undefined, () => replace());
  const published = { tracks: [] };
  replace = () => {
    replace = () => {};
    assert.ok(store.publish(KEY, "making-1-00000.mp4", format, { bytes: Buffer.from("made again"), mediaRanges: published }));
  };
  answer();
  await walksOver();
  assert.equal(answer()[0], published);
  assert.equal(walks.filter(walk => walk.piece === "piece 0").length, 1);
});

test("what a walk that failed says of replaced bytes is not kept", { timeout: LIMIT }, async t => {
  let replace = () => {};
  const { store, format, answer } = unreadPieces(t, bytes => {
    if (String(bytes) === "piece 0") throw new Error("unreadable boxes");
    return { tracks: [] };
  }, () => replace());
  const published = { tracks: [] };
  replace = () => {
    replace = () => {};
    assert.ok(store.publish(KEY, "making-1-00000.mp4", format, { bytes: Buffer.from("made again"), mediaRanges: published }));
  };
  answer();
  await walksOver();
  assert.equal(answer()[0], published);
});

test("the pieces of two outputs under the same numbers are each read", { timeout: LIMIT }, async t => {
  const { manager, store, format, walks, answer } = unreadPieces(t);
  const other = outputOn(manager, { id: "6050000000000002", key: `${KEY}:other`, segmentFormat: format });
  for (const index of [0, 1]) fs.writeFileSync(path.join(other.dirPath, format.segmentFileName(index)), `other ${index}`);
  const inventory = store.sizesOf(`${KEY}:other`);
  answer();
  manager.outputForecastGeometry.segmentsOf(other, inventory, 0);
  await walksOver();
  await walksOver();
  assert.deepEqual(walks.map(walk => walk.piece).sort(), ["other 0", "other 1", "piece 0", "piece 1"]);
});

test("a reading that throws does not end the queue", { timeout: LIMIT }, async t => {
  saidOfReading(t);
  const { store, answer } = unreadPieces(t);
  const real = store.mediaRangeSteps.bind(store);
  t.mock.method(store, "mediaRangeSteps", (key, index, where) => {
    if (index === 0) throw new Error("the store cannot be asked");
    return real(key, index, where);
  });
  answer();
  await until(() => answer()[1], "the second piece is read", { limitMs: 5000 });
  // The last answer queued the first piece again; its reading ends here, not in the next test.
  await walksOver();
});

test("a piece of a format that reads no ranges is not queued", { timeout: LIMIT }, async t => {
  const said = saidOfReading(t);
  const { manager, store, cleanup } = managerWithOwnStore({ planless: true });
  t.after(async () => { await manager.lifecycle.disposeAll(); cleanup(); });
  const format = { ...fmp4Format, needsSegmentRewrite: false, mediaRangeSteps: undefined };
  const output = outputOn(manager, { id: "6050000000000003", key: KEY, segmentFormat: format });
  fs.writeFileSync(path.join(output.dirPath, format.segmentFileName(0)), "piece 0");
  const asked = t.mock.method(store, "mediaRangeSteps");
  manager.outputForecastGeometry.segmentsOf(output, store.sizesOf(KEY), 0);
  await walksOver();
  assert.equal(asked.mock.callCount(), 0);
  assert.deepEqual(said(), []);
});

/**
 * Fails the next `times` reads of one file with a passing error, and keeps what
 * either the store or the proxy logs.
 */
function failingReads(t, file, times) {
  const reads = { failed: 0, lines: [] };
  const said = line => { reads.lines.push(String(line)); };
  for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, said);
  const real = fs.readFileSync;
  const mocked = t.mock.method(fs, "readFileSync", (target, ...options) => {
    if (target === file() && reads.failed < times) {
      reads.failed += 1;
      throw Object.assign(new Error("EMFILE: too many open files"), { code: "EMFILE" });
    }
    return real.call(fs, target, ...options);
  });
  syncBuiltinESMExports();
  t.after(() => { mocked.mock.restore(); syncBuiltinESMExports(); });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "failed-reads-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  reads.store = new SegmentStore({ root, logger: { info: said, warn: said, error: said } });
  /** The counts of the lines that say how many stored pieces were read. */
  reads.counts = () => reads.lines.map(line => /encode: read (\d+) stored piece/.exec(line)?.[1])
    .filter(Boolean).map(Number);
  reads.logged = () => reads.lines.some(line => line.includes("EMFILE"));
  return reads;
}

const sum = counts => counts.reduce((total, count) => total + count, 0);

test("a piece whose read failed once is read at a later answer, and only what was read is counted",
  { timeout: LIMIT }, async t => {
    let failing;
    const reads = failingReads(t, () => failing, 1);
    const { files, walks, answer } = unreadPieces(t, undefined, undefined, reads.store);
    failing = files[1];
    answer();
    await walksOver();
    assert.deepEqual(reads.counts(), [1]);
    assert.ok(reads.logged(), "the failed read is logged");
    const walked = walks.length;
    assert.equal(answer()[1], undefined);
    assert.equal(walks.length, walked, "it is read outside the answer");
    await walksOver();
    assert.deepEqual(answer().map(ranges => ranges?.of), ["piece 0", "piece 1"]);
    assert.deepEqual(reads.counts(), [1, 1]);
  });

test("a piece whose header could not be read once is read at a later answer", { timeout: LIMIT },
  async t => {
    let header;
    const reads = failingReads(t, () => header, 1);
    const { output, format, answer } = unreadPieces(t,
      (bytes, { initBytes }) => initBytes ? { tracks: [], of: String(bytes) } : undefined, undefined, reads.store);
    header = path.join(output.dirPath, format.initFileName);
    fs.writeFileSync(header, "header");
    answer();
    await walksOver();
    assert.equal(reads.failed, 1);
    assert.ok(reads.logged(), "the failed read is logged");
    answer();
    await walksOver();
    assert.deepEqual(answer().map(ranges => ranges?.of), ["piece 0", "piece 1"]);
    assert.equal(sum(reads.counts()), 2);
  });

test("a piece that cannot be read is tried once for each progress answer", { timeout: LIMIT },
  async t => {
    let failing;
    const reads = failingReads(t, () => failing, Number.POSITIVE_INFINITY);
    const { files, answer } = unreadPieces(t, undefined, undefined, reads.store);
    failing = files[1];
    for (const asked of [1, 2, 3]) {
      answer();
      await walksOver();
      assert.equal(reads.failed, asked);
    }
    assert.deepEqual(reads.counts(), [1], "a failed read is not counted as read");
    assert.ok(reads.logged());
  });

test("ranges read of a piece are kept though the header could not be read", { timeout: LIMIT }, async t => {
  let header;
  const reads = failingReads(t, () => header, 1);
  // A piece that carries its own header gives its ranges without the output's.
  const { output, format, walks, answer } = unreadPieces(t, undefined, undefined, reads.store);
  header = path.join(output.dirPath, format.initFileName);
  fs.writeFileSync(header, "header");
  answer();
  await walksOver();
  assert.equal(reads.failed, 1);
  assert.deepEqual(answer().map(ranges => ranges?.of), ["piece 0", "piece 1"]);
  await walksOver();
  assert.equal(walks.length, 2);
  assert.deepEqual(reads.counts(), [2]);
});

test("a walk that gives nothing after the header could not be read keeps nothing", { timeout: LIMIT }, async t => {
  let header;
  const reads = failingReads(t, () => header, 1);
  const { output, format, answer } = unreadPieces(t, (bytes, { initBytes }) => {
    if (!initBytes) throw new Error("no header to read the boxes with");
    return { tracks: [], of: String(bytes) };
  }, undefined, reads.store);
  header = path.join(output.dirPath, format.initFileName);
  fs.writeFileSync(header, "header");
  answer();
  await walksOver();
  answer();
  await walksOver();
  assert.deepEqual(answer().map(ranges => ranges?.of), ["piece 0", "piece 1"]);
});

for (const [what, error, at] of [
  ["read of the file fails without a system error code", new RangeError("Array buffer allocation failed"), "file"],
  ["walk fails with a system error code", Object.assign(new Error("no memory"), { code: "ENOMEM" }), "walk"]
]) {
  test(`a piece whose ${what} is asked for again`, { timeout: LIMIT }, async t => {
    let failing, left = 1;
    const fail = () => { if (left > 0) { left -= 1; throw error; } };
    const real = fs.readFileSync;
    const mocked = t.mock.method(fs, "readFileSync", (target, ...options) => {
      if (at === "file" && target === failing) fail();
      return real.call(fs, target, ...options);
    });
    syncBuiltinESMExports();
    t.after(() => { mocked.mock.restore(); syncBuiltinESMExports(); });
    const { files, answer } = unreadPieces(t, bytes => {
      if (at === "walk" && String(bytes) === "piece 1") fail();
      return { tracks: [], of: String(bytes) };
    });
    failing = files[1];
    answer();
    await walksOver();
    answer();
    await walksOver();
    assert.equal(left, 0);
    assert.deepEqual(answer().map(ranges => ranges?.of), ["piece 0", "piece 1"]);
  });
}

test("a queued piece published during the walk before it is not counted as read", { timeout: LIMIT }, async t => {
  const said = saidOfReading(t);
  let publish = () => {};
  const { store, format, walks, answer } = unreadPieces(t, undefined, () => publish());
  const published = { tracks: [] };
  publish = () => {
    publish = () => {};
    assert.ok(store.publish(KEY, "making-1-00001.mp4", format, { bytes: Buffer.from("made again"), mediaRanges: published }));
  };
  answer();
  await walksOver();
  assert.equal(answer()[1], published);
  assert.equal(walks.length, 1);
  assert.match(said().join("\n"), /encode: read 1 stored piece\(s\)/);
});

test("nothing is asked of the store for a queued piece of an output that is gone", { timeout: LIMIT }, async t => {
  let gone = () => {};
  const { manager, store, output, answer } = unreadPieces(t, undefined, () => gone());
  let asked;
  gone = () => {
    manager.outputs.delete(output.id);
    // Asking marks the output as read and watches its directory.
    asked = t.mock.method(store, "keptRangesOf");
  };
  answer();
  await walksOver();
  assert.equal(asked.mock.callCount(), 0);
});
