/**
 * @file One store of segments, addressed by what they are, and what it makes of
 * what a killed process left behind.
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, watch, writeFileSync } from "node:fs";
import os from "node:os";
import { EventEmitter } from "node:events";
import path from "node:path";
import { directoryNameFor, SegmentStore } from "../../services/storage/segment-store/SegmentStore.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { settle, until } from "./helpers/wait.js";

/**
 * @returns {{ store: SegmentStore, root: string, lines: string[] }}
 */
function storeInATempRoot() {
  const root = mkdtempSync(path.join(os.tmpdir(), "segment-store-"));
  const lines = [];
  const store = new SegmentStore({
    root,
    logger: { info: (line) => lines.push(line), warn: (line) => lines.push(line) }
  });
  return { store, root, lines };
}

/**
 * @param {string} dir
 * @param {number} index
 * @param {number} bytes
 */
function writeSegment(dir, index, bytes = 16) {
  writeFileSync(path.join(dir, fmp4Format.segmentFileName(index)), Buffer.alloc(bytes));
}

const KEY = "torrent:abc:fmt=fmp4:grid=kf@0:video-only:v=0/copy";

test("a published piece keeps the media intervals the encoding read from it", (t) => {
  // The store does not judge a piece; whether it is whole is the encoding's
  // decision (`encode/piece-completeness.js`), taken before it is published.
  const { store, root } = storeInATempRoot();
  t.after(() => { store.dropAll("the check is over"); rmSync(root, { recursive: true, force: true }); });
  const format = { ...fmp4Format, mediaRangeSteps: () => assert.fail("the store does not read a piece it was handed") };
  const dir = store.directoryFor(KEY);
  store.useFormat(KEY, format);
  writeFileSync(path.join(dir, "making-0-00000.mp4"), Buffer.from("closed"));
  assert.deepEqual(store.closedBytesOf(KEY, "making-0-00000.mp4"), Buffer.from("closed"));
  const mediaRanges = { tracks: [] };
  const partitioned = Buffer.from("complete presentation interval");
  assert.equal(store.publish(KEY, "making-0-00000.mp4", format, { mediaRanges, bytes: partitioned }), "segment-00000.mp4");
  assert.deepEqual(readFileSync(store.pathOf(KEY, 0)), partitioned);
  assert.equal(store.mediaRangesOf(KEY, 0), mediaRanges);
});

test("a closed piece says when its encoder last wrote it, on the file's own clock", (t) => {
  const { store, root } = storeInATempRoot();
  t.after(() => { store.dropAll("the check is over"); rmSync(root, { recursive: true, force: true }); });
  const dir = store.directoryFor(KEY);
  writeFileSync(path.join(dir, "making-0-00003.mp4"), Buffer.from("closed"));
  utimesSync(path.join(dir, "making-0-00003.mp4"), new Date(1_000_000), new Date(2_000_000));
  assert.equal(store.writtenAtOf(KEY, "making-0-00003.mp4"), 2_000_000);
  assert.equal(store.writtenAtOf(KEY, "making-0-00004.mp4"), null);
});

test("a stored piece is taken off the disk at its owner's word", (t) => {
  const { store, root, lines } = storeInATempRoot();
  t.after(() => { store.dropAll("the check is over"); rmSync(root, { recursive: true, force: true }); });
  const format = { ...fmp4Format, mediaRangeSteps: function* () { return { tracks: [] }; } };
  const dir = store.directoryFor(KEY);
  store.useFormat(KEY, format);
  writeSegment(dir, 71);
  assert.ok(store.mediaRangesOf(KEY, 71));
  store.remove(KEY, 71, "short of its cut");
  assert.equal(store.pathOf(KEY, 71), null);
  assert.equal(store.mediaRangesOf(KEY, 71), undefined);
  assert.ok(lines.some((line) => line.includes("segment 71") && line.includes("short of its cut")));
});

test("two viewers of one output are given the same directory", (t) => {
  const { store, root } = storeInATempRoot();
  t.after(() => {
    // The store lets its directories go, and only then is the root removed: it
    // holds a watch on each of them — that is how a piece closed by a muxer
    // with no channel of its own becomes an event — and a directory with an
    // open watch cannot be removed on Windows.
    store.dropAll("the check is over");
    rmSync(root, { recursive: true, force: true });
  });

  // Which viewer asked never enters it — the address is what the segments are.
  assert.equal(store.directoryFor(KEY), store.directoryFor(KEY));
  assert.notEqual(store.directoryFor(KEY), store.directoryFor(`${KEY}:other`));
});

test("the directory says what it holds, so a later process can tell", (t) => {
  const { store, root } = storeInATempRoot();
  t.after(() => {
    // The store lets its directories go, and only then is the root removed: it
    // holds a watch on each of them — that is how a piece closed by a muxer
    // with no channel of its own becomes an event — and a directory with an
    // open watch cannot be removed on Windows.
    store.dropAll("the check is over");
    rmSync(root, { recursive: true, force: true });
  });

  const dir = store.directoryFor(KEY);
  const names = readdirSync(dir);
  assert.deepEqual(names, ["key.txt"]);
});

test("a piece under its served name is finished, and the last one too", (t) => {
  const { store, root } = storeInATempRoot();
  t.after(() => {
    // The store lets its directories go, and only then is the root removed: it
    // holds a watch on each of them — that is how a piece closed by a muxer
    // with no channel of its own becomes an event — and a directory with an
    // open watch cannot be removed on Windows.
    store.dropAll("the check is over");
    rmSync(root, { recursive: true, force: true });
  });

  const dir = store.directoryFor(KEY);
  store.useFormat(KEY, fmp4Format);
  writeSegment(dir, 0);
  writeSegment(dir, 1);
  writeSegment(dir, 2);

  // It was "the NEXT number exists", which left the last piece of every run
  // unprovable for ever and — the moment two runs share an output — declared a
  // half-written file finished because somebody else had written the one after
  // it. The name is the proof now, so all three count.
  assert.deepEqual(store.provenNumbers(KEY), [0, 1, 2]);
});

test("a piece still being written is not a piece, and its name says so", (t) => {
  const { store, root } = storeInATempRoot();
  t.after(() => {
    // The store lets its directories go, and only then is the root removed: it
    // holds a watch on each of them — that is how a piece closed by a muxer
    // with no channel of its own becomes an event — and a directory with an
    // open watch cannot be removed on Windows.
    store.dropAll("the check is over");
    rmSync(root, { recursive: true, force: true });
  });

  const dir = store.directoryFor(KEY);
  store.useFormat(KEY, fmp4Format);
  writeSegment(dir, 0);
  // What ffmpeg is writing into right now, tagged with the run that opened it.
  writeFileSync(path.join(dir, "making-0-00001.mp4"), Buffer.alloc(64));

  assert.deepEqual(store.provenNumbers(KEY), [0]);
  assert.equal(store.isClosed(KEY, 1), false);
  assert.equal(store.pathOf(KEY, 1), null);

  // And closing it is one rename, after which it is servable.
  assert.equal(store.publish(KEY, "making-0-00001.mp4", { ...fmp4Format, mediaRangeSteps: undefined }), "segment-00001.mp4");
  assert.equal(store.isClosed(KEY, 1), true);
});

test("a file of no bytes is not a segment, whatever it is called", (t) => {
  const { store, root } = storeInATempRoot();
  t.after(() => {
    // The store lets its directories go, and only then is the root removed: it
    // holds a watch on each of them — that is how a piece closed by a muxer
    // with no channel of its own becomes an event — and a directory with an
    // open watch cannot be removed on Windows.
    store.dropAll("the check is over");
    rmSync(root, { recursive: true, force: true });
  });

  const dir = store.directoryFor(KEY);
  store.useFormat(KEY, fmp4Format);
  writeSegment(dir, 0);
  writeSegment(dir, 1);
  writeSegment(dir, 2, 0);

  // A file of no bytes under a served name cannot arise from this proxy any
  // more — a piece takes that name only on being closed — but a killed process
  // can leave one, and taking it for a segment once closed the only hole in the
  // numbering and convinced the look-ahead the encoder had produced it.
  assert.equal(store.pathOf(KEY, 2), null);
  assert.deepEqual(store.provenNumbers(KEY), [0, 1]);
});

test("clearing up after one run leaves every other run's work alone", (t) => {
  const { store, root } = storeInATempRoot();
  t.after(() => {
    // The store lets its directories go, and only then is the root removed: it
    // holds a watch on each of them — that is how a piece closed by a muxer
    // with no channel of its own becomes an event — and a directory with an
    // open watch cannot be removed on Windows.
    store.dropAll("the check is over");
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("segment-store-"));
    rmSync(root, { recursive: true, force: true });
  });

  const dir = store.directoryFor(KEY);
  store.useFormat(KEY, fmp4Format);
  // Two live runs, each with a piece open, plus finished pieces of both.
  writeSegment(dir, 0);
  writeSegment(dir, 100);
  writeFileSync(path.join(dir, "making-0-00001.mp4"), Buffer.alloc(64));
  writeFileSync(path.join(dir, "making-100-00101.mp4"), Buffer.alloc(64));

  // The run that began at #0 ends. Its own unfinished piece goes and nothing
  // else does — which the old rule could not manage: it took the highest SERVED
  // name inside the ended run's stretch and judged its bytes, so with the
  // naming rule above it would have removed #0, a piece that run had closed.
  assert.equal(store.clearUpAfter(KEY, 0), 1);
  writeFileSync(path.join(dir, "making-0r1-00001.mp4"), Buffer.alloc(64));
  writeFileSync(path.join(dir, "making-0r2-00001.mp4"), Buffer.alloc(64));
  assert.equal(store.clearUpAfter(KEY, "0r1"), 1);
  assert.equal(readdirSync(dir).includes("making-0r2-00001.mp4"), true,
    "another run at the same segment retains its own partial file");
  assert.deepEqual(store.provenNumbers(KEY), [0, 100]);
  assert.equal(
    readdirSync(dir).includes("making-100-00101.mp4"),
    true,
    "the other run is still writing its own"
  );
});

test("a directory that has not moved is not read again", (t) => {
  const { store, root } = storeInATempRoot();
  t.after(() => {
    // The store lets its directories go, and only then is the root removed: it
    // holds a watch on each of them — that is how a piece closed by a muxer
    // with no channel of its own becomes an event — and a directory with an
    // open watch cannot be removed on Windows.
    store.dropAll("the check is over");
    rmSync(root, { recursive: true, force: true });
  });

  const dir = store.directoryFor(KEY);
  store.useFormat(KEY, fmp4Format);
  writeSegment(dir, 0);
  writeSegment(dir, 1);

  const first = store.refresh(KEY);
  const second = store.refresh(KEY);
  assert.equal(first, second, "the same reading is handed back, not a fresh listing");
});

test("what a killed process left is found, named and counted", (t) => {
  const { store, root, lines } = storeInATempRoot();
  t.after(() => {
    // The store lets its directories go, and only then is the root removed: it
    // holds a watch on each of them — that is how a piece closed by a muxer
    // with no channel of its own becomes an event — and a directory with an
    // open watch cannot be removed on Windows.
    store.dropAll("the check is over");
    rmSync(root, { recursive: true, force: true });
  });

  const dir = path.join(root, directoryNameFor(KEY));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "key.txt"), `${KEY}\n`);
  writeSegment(dir, 0);
  writeSegment(dir, 1);
  const orphan = path.join(root, "0123456789abcdef");
  mkdirSync(orphan, { recursive: true });
  writeSegment(orphan, 0);

  const swept = store.sweep();
  assert.equal(swept.directories, 2);
  assert.equal(swept.unidentified, 1, "the one with no key file cannot be matched to a request");
  assert.equal(swept.segments, 3);
  assert.match(lines.join("\n"), /startup sweep/);
  assert.match(lines.join("\n"), /ended\s+without anything recording why/);
});

test("what survived a kill is taken back whole, minus what was still being written", (t) => {
  const { store, root } = storeInATempRoot();
  t.after(() => {
    // The store lets its directories go, and only then is the root removed: it
    // holds a watch on each of them — that is how a piece closed by a muxer
    // with no channel of its own becomes an event — and a directory with an
    // open watch cannot be removed on Windows.
    store.dropAll("the check is over");
    rmSync(root, { recursive: true, force: true });
  });

  const dir = path.join(root, directoryNameFor(KEY));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "key.txt"), `${KEY}
`);
  for (let index = 0; index <= 5; index += 1) {
    writeSegment(dir, index);
  }
  // The piece the kernel interrupted. It never had a served name, so it cannot
  // be mistaken for one — which is what the old rule could only guess at, by
  // always throwing the highest number away.
  writeFileSync(path.join(dir, "making-0-00006.mp4"), Buffer.alloc(64));

  const taken = store.adoptWhatSurvived(() => fmp4Format);

  assert.equal(taken.adopted, 1);
  assert.equal(taken.unprovenRemoved, 1, "the one under a working name");
  // All six kept rather than five: the highest served name used to be thrown
  // away because nothing could prove it, and on the copy branch that is a piece
  // whose bytes depend only on the source and cost a short machine to remake.
  assert.deepEqual(store.provenNumbers(KEY), [0, 1, 2, 3, 4, 5]);
});

test("a directory that cannot name itself is thrown away rather than served", (t) => {
  const { store, root } = storeInATempRoot();
  t.after(() => {
    // The store lets its directories go, and only then is the root removed: it
    // holds a watch on each of them — that is how a piece closed by a muxer
    // with no channel of its own becomes an event — and a directory with an
    // open watch cannot be removed on Windows.
    store.dropAll("the check is over");
    rmSync(root, { recursive: true, force: true });
  });

  const orphan = path.join(root, "0123456789abcdef");
  mkdirSync(orphan, { recursive: true });
  writeSegment(orphan, 0);

  const taken = store.adoptWhatSurvived(() => fmp4Format);

  assert.equal(taken.adopted, 0);
  assert.equal(taken.dropped, 1);
  assert.equal(readdirSync(root).length, 0);
});

test("an output this proxy can no longer serve is thrown away too", (t) => {
  const { store, root } = storeInATempRoot();
  t.after(() => {
    // The store lets its directories go, and only then is the root removed: it
    // holds a watch on each of them — that is how a piece closed by a muxer
    // with no channel of its own becomes an event — and a directory with an
    // open watch cannot be removed on Windows.
    store.dropAll("the check is over");
    rmSync(root, { recursive: true, force: true });
  });

  const dir = path.join(root, directoryNameFor(KEY));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "key.txt"), `${KEY}\n`);
  writeSegment(dir, 0);

  const taken = store.adoptWhatSurvived(() => null);

  assert.equal(taken.dropped, 1);
  assert.equal(readdirSync(root).length, 0);
});

test("what the store weighs is reported, and dropping one output frees it", (t) => {
  const { store, root } = storeInATempRoot();
  t.after(() => {
    // The store lets its directories go, and only then is the root removed: it
    // holds a watch on each of them — that is how a piece closed by a muxer
    // with no channel of its own becomes an event — and a directory with an
    // open watch cannot be removed on Windows.
    store.dropAll("the check is over");
    rmSync(root, { recursive: true, force: true });
  });

  const dir = store.directoryFor(KEY);
  store.useFormat(KEY, fmp4Format);
  writeSegment(dir, 0, 1000);
  writeSegment(dir, 1, 1000);

  assert.equal(store.stats().bytes, 2000);
  store.drop(KEY, "nobody is watching it");
  assert.equal(store.stats().outputs, 0);
  assert.equal(readdirSync(root).length, 0, "the watched output directory was removed");
});

test("a watched directory is read once and then kept up piece by piece", async (t) => {
  // Read again on every change of its modification time, which every working
  // file moves, the soundtrack's 2250 pieces were listed again for each new one:
  // 71 s of the main thread in fifteen minutes on Home Assistant (r22,
  // torrent-tv/meta#178).
  const { store, root } = storeInATempRoot();
  t.after(() => { store.dropAll("the check is over"); rmSync(root, { recursive: true, force: true }); });
  const dir = store.directoryFor(KEY);
  store.useFormat(KEY, fmp4Format);
  writeSegment(dir, 0, 10);
  writeSegment(dir, 1, 30);
  const reading = store.refresh(KEY);
  assert.deepEqual(store.provenNumbers(KEY), [0, 1]);

  writeFileSync(path.join(dir, "making-7-00002.mp4"), Buffer.alloc(50));
  assert.equal(store.publish(KEY, "making-7-00002.mp4", fmp4Format), "segment-00002.mp4");
  assert.deepEqual(store.provenNumbers(KEY), [0, 1, 2]);
  assert.equal(store.sizesOf(KEY).get(2), 50);
  assert.deepEqual(store.largestPiece(KEY), { index: 2, size: 50 });
  assert.equal(store.stats().bytes, 90);
  assert.equal(store.refresh(KEY), reading, "the publication is put into the reading, not read again");

  // A working file opened and written moves the directory, and is no piece.
  // The store's own watch is told of the file in the same turn as this witness,
  // so waiting for the platform to name it here, then letting the queue run,
  // means the store has been told too. A watch that began a moment ago can miss
  // a first write, so the same bytes are written again until it is named.
  let named = false;
  const working = path.join(dir, "making-7-00003.mp4");
  const witness = watch(dir, { persistent: false }, (_event, name) => { if (name === "making-7-00003.mp4") named = true; });
  try {
    await until(() => {
      writeFileSync(working, Buffer.alloc(5));
      return named;
    }, "the platform to name the working file");
    await settle(5);
  } finally {
    witness.close();
  }
  assert.equal(store.refresh(KEY), reading, "a working file does not make the directory be read again");
  assert.deepEqual(store.provenNumbers(KEY), [0, 1, 2]);

  store.remove(KEY, 2, "the check takes it out");
  assert.deepEqual(store.provenNumbers(KEY), [0, 1]);
  assert.deepEqual(store.largestPiece(KEY), { index: 1, size: 30 });
  assert.equal(store.stats().bytes, 40);
  assert.equal(store.refresh(KEY), reading);
});

test("a piece renamed into place by its muxer is found when asked for, before the watch says so", (t) => {
  // The `hls` muxer renames its own pieces and reports nothing; the watch tells
  // the store a moment later. A question in between looks at the one file.
  const { store, root } = storeInATempRoot();
  t.after(() => { store.dropAll("the check is over"); rmSync(root, { recursive: true, force: true }); });
  const dir = store.directoryFor(KEY);
  store.useFormat(KEY, fmp4Format);
  store.refresh(KEY);
  writeSegment(dir, 5, 20);
  assert.ok(store.pathOf(KEY, 5));
  assert.deepEqual(store.provenNumbers(KEY), [5]);
  assert.equal(store.sizesOf(KEY).get(5), 20);
  writeFileSync(path.join(dir, fmp4Format.segmentFileName(6)), Buffer.alloc(0));
  assert.equal(store.pathOf(KEY, 6), null, "a file of no bytes is still no segment");
});

test("an output this store publishes is answered from its record, without looking at the disk", (t) => {
  // r61 (torrent-tv/meta#178): every question about a piece not made looked
  // at the disk, for every output, 12.6 s of 300 s of the main thread.
  const { store, root } = storeInATempRoot();
  t.after(() => { store.dropAll("the check is over"); rmSync(root, { recursive: true, force: true }); });
  const dir = store.directoryFor(KEY);
  store.useFormat(KEY, fmp4Format);
  store.refresh(KEY);
  writeFileSync(path.join(dir, "making-0-00000.mp4"), Buffer.alloc(20));
  assert.equal(store.publish(KEY, "making-0-00000.mp4", fmp4Format), "segment-00000.mp4");
  assert.ok(store.pathOf(KEY, 0), "a published piece is found");
  // Not how a piece of such an output arrives: written behind the store's
  // back, it shows the store did not look before the watch could tell it.
  writeSegment(dir, 1, 20);
  assert.equal(store.pathOf(KEY, 1), null, "a piece the store was not told of is not looked for");
});

/** Counts every synchronous file system call; the store imports these by name. */
function fileCalls(t) {
  const calls = [];
  const fakes = ["statSync", "lstatSync", "existsSync", "readdirSync", "readFileSync", "openSync"].map((method) => {
    const actual = fs[method];
    return t.mock.method(fs, method, (...args) => {
      calls.push(`${method} ${path.basename(String(args[0]))}`);
      return actual.apply(fs, args);
    });
  });
  syncBuiltinESMExports();
  return {
    calls,
    restore() {
      for (const fake of fakes) fake.mock.restore();
      syncBuiltinESMExports();
    }
  };
}

/** Three pieces published with what was read of each at its closing. */
function publishedPieces(t) {
  const { store, root } = storeInATempRoot();
  t.after(() => { store.dropAll("the check is over"); rmSync(root, { recursive: true, force: true }); });
  const walks = [];
  const format = { ...fmp4Format, mediaRangeSteps: function* (bytes) { walks.push(String(bytes)); return { tracks: [] }; } };
  const dir = store.directoryFor(KEY, format);
  const ranges = [0, 1, 2].map((index) => ({ tracks: [], index }));
  for (const [index, mediaRanges] of ranges.entries()) {
    const making = `making-1-0000${index}.mp4`;
    assert.equal(store.publish(KEY, making, format, { bytes: Buffer.from(`piece ${index}`), mediaRanges }),
      format.segmentFileName(index));
  }
  return { store, root, dir, format, ranges, walks };
}

function bulkAnswers(store) {
  return {
    numbers: store.provenNumbers(KEY),
    files: store.filesHeld(KEY),
    sizes: [...store.sizesOf(KEY)].sort((left, right) => left[0] - right[0]),
    revision: store.revisionOf(KEY),
    largest: store.largestPiece(KEY).size,
    inventory: store.inventory()[0].segments.map((segment) => segment.index).sort((left, right) => left - right),
    bytes: store.stats().bytes
  };
}

test("a watched directory's bulk answers cost no file system call for pieces nothing was reported about", async (t) => {
  const { store, root, format } = publishedPieces(t);
  await settle(5);
  const before = bulkAnswers(store);
  assert.deepEqual(before.numbers, [0, 1, 2]);
  const adopted = new SegmentStore({ root });
  t.after(() => adopted.dropAll("the check is over"));
  adopted.directoryFor(KEY, format);
  assert.deepEqual(adopted.provenNumbers(KEY), [0, 1, 2], "pieces of an earlier life are read once");
  const observed = fileCalls(t);
  try {
    assert.deepEqual(bulkAnswers(store), before);
    assert.deepEqual(observed.calls, [], "pieces published by this store");
    assert.deepEqual(bulkAnswers(adopted).numbers, [0, 1, 2]);
    assert.deepEqual(observed.calls, [], "pieces found when the directory was read");
  } finally { observed.restore(); }
});

test("clearing up after a run leaves what a watched directory holds known", async (t) => {
  const { store, dir } = publishedPieces(t);
  writeFileSync(path.join(dir, "making-2-00003.mp4"), "left open");
  await settle(5);
  const before = bulkAnswers(store);
  assert.equal(store.clearUpAfter(KEY, 2), 1);
  const observed = fileCalls(t);
  try {
    assert.deepEqual(bulkAnswers(store), before);
    assert.deepEqual(observed.calls, []);
  } finally { observed.restore(); }
});

/** Watches that say only what a check tells them to; call before the store watches. */
function heldWatches(t) {
  const watches = [];
  const mocked = t.mock.method(fs, "watch", (_dir, _options, listener) => {
    const watcher = Object.assign(new EventEmitter(), { close() {}, tell: listener });
    watches.push(watcher);
    return watcher;
  });
  syncBuiltinESMExports();
  t.after(() => { mocked.mock.restore(); syncBuiltinESMExports(); });
  return watches;
}

test("a record read before its watch began is followed after one more reading", (t) => {
  heldWatches(t);
  const { store, root } = storeInATempRoot();
  t.after(() => { store.dropAll("the check is over"); rmSync(root, { recursive: true, force: true }); });
  store.useFormat(KEY, fmp4Format);
  const dir = store.pathFor(KEY);
  mkdirSync(dir);
  writeSegment(dir, 0);
  const time = new Date(1000);
  utimesSync(dir, time, time);
  assert.deepEqual(store.provenNumbers(KEY), [0]);
  // Arrives before the watch and leaves the directory's time as it was: nothing reports it.
  writeSegment(dir, 1);
  utimesSync(dir, time, time);
  store.directoryFor(KEY);
  assert.deepEqual(store.provenNumbers(KEY), [0, 1]);
  const observed = fileCalls(t);
  try {
    assert.deepEqual(store.provenNumbers(KEY), [0, 1]);
    assert.equal(store.filesHeld(KEY), 2);
    assert.deepEqual(observed.calls, []);
  } finally { observed.restore(); }
});

test("what was read of a piece at its closing outlasts the clearing up after a run", async (t) => {
  const { store, dir, format, ranges, walks } = publishedPieces(t);
  await settle(5);
  const answered = () => ranges.map((kept, index) => store.mediaRangesOf(KEY, index) === kept);
  writeFileSync(path.join(dir, "making-2-00003.mp4"), "left open");
  assert.equal(store.clearUpAfter(KEY, 2), 1);
  assert.deepEqual(answered(), [true, true, true]);
  // A later run's publication and its own clean-up leave them as well.
  assert.ok(store.publish(KEY, "making-3-00003.mp4", format, { bytes: Buffer.from("piece 3"), mediaRanges: { tracks: [] } }));
  writeFileSync(path.join(dir, "making-3-00004.mp4"), "left open");
  assert.equal(store.clearUpAfter(KEY, 3), 1);
  assert.deepEqual(answered(), [true, true, true]);
  assert.deepEqual(walks, [], "no published piece was read again");
  // Other bytes under the name of a piece are not answered by what was read of the old ones.
  writeFileSync(path.join(dir, format.segmentFileName(0)), "other bytes under the same name");
  await until(() => store.mediaRangesOf(KEY, 0) !== ranges[0], "the replaced piece is read again", { limitMs: 2000 });
  assert.deepEqual(walks, ["other bytes under the same name"]);
});

test("what was read of a piece stays with its bytes, however the directory is read again", async (t) => {
  const watches = heldWatches(t);
  const { store, dir, format, ranges, walks } = publishedPieces(t);
  const answered = () => ranges.map((kept, index) => store.mediaRangesOf(KEY, index) === kept);
  const identity = store.observedPublicationOf(KEY, 1);
  watches.at(-1).tell("rename", null);
  assert.deepEqual(store.provenNumbers(KEY), [0, 1, 2]);
  assert.deepEqual(answered(), [true, true, true], "after an unnamed notice");
  assert.equal(store.observedPublicationOf(KEY, 1), identity, "the same bytes are the same publication");
  watches.at(-1).emit("error", new Error("the watch is lost"));
  assert.ok(store.keptRangesOf(KEY, 1), "what is kept is still told");
  assert.equal(watches.length, 2, "and the directory is watched again");
  assert.deepEqual(answered(), [true, true, true], "after a lost watch and a new reading");
  store.forget(KEY);
  assert.deepEqual(answered(), [true, true, true], "after the record was forgotten");
  assert.deepEqual(walks, []);

  writeFileSync(path.join(dir, format.segmentFileName(0)), "other bytes under the same name");
  watches.at(-1).tell("rename", null);
  assert.deepEqual(store.mediaRangesOf(KEY, 0), { tracks: [] });
  store.mediaRangesOf(KEY, 0);
  store.forget(KEY);
  store.mediaRangesOf(KEY, 0);
  assert.deepEqual(walks, ["other bytes under the same name"], "other bytes are read again, once");
});

test("a new reading under the watch answers what is on disk now", (t) => {
  const watches = heldWatches(t);
  const { store, dir, format } = publishedPieces(t);
  writeFileSync(path.join(dir, format.segmentFileName(0)), "other, longer bytes under the same name");
  writeFileSync(path.join(dir, `${format.segmentFileName(1)}.copy-proof.json`), "{}");
  watches.at(-1).tell("rename", null);
  assert.deepEqual(store.provenNumbers(KEY), [0, 2]);
  assert.equal(store.sizesOf(KEY).get(0), 39);
  // Read once more with nothing changed: the piece that was not available stays so.
  watches.at(-1).tell("rename", null);
  assert.deepEqual(store.provenNumbers(KEY), [0, 2]);
  assert.equal(store.keptRangesOf(KEY, 1), null, "nothing is told of a piece that is not available");
});

test("a piece whose stamp cannot be read at a new reading keeps its bytes counted", (t) => {
  const watches = heldWatches(t);
  const { store, dir, format } = publishedPieces(t);
  const bytes = store.stats().bytes;
  const unreadable = path.join(dir, format.segmentFileName(0));
  const actual = fs.statSync;
  const mocked = t.mock.method(fs, "statSync", (target, ...options) => {
    if (target === unreadable) throw Object.assign(new Error("no stamp"), { code: "EIO" });
    return actual(target, ...options);
  });
  syncBuiltinESMExports();
  try {
    watches.at(-1).tell("rename", null);
    assert.equal(store.stats().bytes, bytes);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
});

test("asking what is kept of a piece counts as a read of its output", (t) => {
  const { root, format } = publishedPieces(t);
  let clock = 1000;
  const store = new SegmentStore({ root, now: () => clock });
  t.after(() => store.dropAll("the check is over"));
  store.directoryFor(KEY, format);
  clock = 5000;
  store.keptRangesOf(KEY, 0);
  assert.equal(store.lastReadAt(KEY), 5000);
});

for (const [what, suffix] of [["media", ""], ["proof", ".copy-proof.json"]]) {
  test(`a bulk answer looks again only at the piece whose ${what} stamp could not be read`, (t) => {
    heldWatches(t);
    const { root, dir, format } = publishedPieces(t);
    const store = new SegmentStore({ root });
    t.after(() => store.dropAll("the check is over"));
    store.directoryFor(KEY, format);
    const piece = format.segmentFileName(1);
    const unreadable = path.join(dir, piece + suffix);
    let broken = true;
    const actual = fs.statSync;
    const mocked = t.mock.method(fs, "statSync", (target, ...options) => {
      if (broken && target === unreadable) throw Object.assign(new Error("no stamp"), { code: "EMFILE" });
      return actual(target, ...options);
    });
    syncBuiltinESMExports();
    t.after(() => { mocked.mock.restore(); syncBuiltinESMExports(); });
    store.provenNumbers(KEY);
    const arrived = [];
    store.onPublished((_key, index) => arrived.push(index));
    const observed = fileCalls(t);
    try {
      const others = () => observed.calls.filter((call) => !call.includes(piece));
      assert.ok(!store.provenNumbers(KEY).includes(1), "not available while its stamp cannot be read");
      assert.deepEqual(others(), []);
      broken = false;
      assert.deepEqual(store.provenNumbers(KEY), [0, 1, 2]);
      assert.deepEqual(others(), [], "no other piece is looked at");
      assert.deepEqual(arrived, [1], "the piece that became available is said to have arrived");
      observed.calls.length = 0;
      assert.deepEqual(store.provenNumbers(KEY), [0, 1, 2]);
      assert.deepEqual(observed.calls, []);
    } finally { observed.restore(); }
  });
}

test("a piece that goes away while its stamp is unread is not looked for again", (t) => {
  const watches = heldWatches(t);
  const { root, dir, format } = publishedPieces(t);
  const store = new SegmentStore({ root });
  t.after(() => store.dropAll("the check is over"));
  store.directoryFor(KEY, format);
  const unreadable = path.join(dir, format.segmentFileName(1));
  let broken = true;
  const actual = fs.statSync;
  const mocked = t.mock.method(fs, "statSync", (target, ...options) => {
    if (broken && target === unreadable) throw Object.assign(new Error("no stamp"), { code: "EMFILE" });
    return actual(target, ...options);
  });
  syncBuiltinESMExports();
  t.after(() => { mocked.mock.restore(); syncBuiltinESMExports(); });
  store.provenNumbers(KEY);
  rmSync(unreadable);
  broken = false;
  watches.at(-1).tell("rename", format.segmentFileName(1));
  const observed = fileCalls(t);
  try {
    assert.deepEqual(store.provenNumbers(KEY), [0, 2]);
    assert.deepEqual(observed.calls, []);
  } finally { observed.restore(); }
});
