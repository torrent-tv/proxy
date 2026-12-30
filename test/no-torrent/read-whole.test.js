/**
 * @file A made piece is read from the disk in one request (torrent-tv/meta#591,
 * OpenSpec change `piece-read-in-one-request`).
 *
 * `fs.promises.readFile` asks for 512 KiB at a time, and each request waits for
 * a turn of the event loop. A piece read whole is asked for with one request for
 * its length, asked again only for what a short answer left.
 *
 * The files are in a temporary directory, the serving reads them through a real
 * `SegmentStore` and the rest of its host is a set of fakes. No proxy route, no encoder and no torrent is started.
 */

import assert from "node:assert/strict";
import { createHook } from "node:async_hooks";
import { chmod, mkdir, mkdtemp, open, rm, truncate, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { SegmentServing } from "../../services/server/SegmentServing.js";
import { SegmentStore } from "../../services/storage/segment-store/SegmentStore.js";
import { codeOf, sourceOf } from "./helpers/source-text.js";

/** A backstop only: a check that never gets its event fails here instead of holding the run. */
const BOUND = 10_000;

/** Loaded per check: `utils/read-whole.js`. */
const readWholeOf = async () => (await import("../../utils/read-whole.js")).readWhole;

/** `bytes` bytes that differ from one place to the next, so a misplaced read shows. */
const patterned = (bytes) => Buffer.alloc(bytes, Buffer.from(Array.from({ length: 251 }, (_, at) => at)));

/** The size of the slow fragment of the field: 29 requests of 512 KiB with `readFile`. */
const PIECE = patterned(14_720_457);

/** A directory holding `files`, by name. */
async function directoryWith(t, files) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "read-whole-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const [name, bytes] of Object.entries(files)) await writeFile(path.join(directory, name), bytes);
  return directory;
}

async function fileHandlePrototype() {
  const handle = await open(fileURLToPath(import.meta.url), "r");
  const prototype = Object.getPrototypeOf(handle);
  await handle.close();
  return prototype;
}

/**
 * Watches every read request made of a file handle from now to the end of the
 * check: the handle and the length asked for. `answer` may change what a request
 * is given; without it the request is made as it was.
 */
async function watchReads(t, answer = (request, make) => make(request.length)) {
  const prototype = await fileHandlePrototype();
  const original = prototype.read;
  const reads = [];
  t.mock.method(prototype, "read", function (first, second, third, fourth) {
    // The three forms of `FileHandle.read`, as one.
    let request;
    if (!ArrayBuffer.isView(first)) request = { ...first };
    else if (second !== null && typeof second === "object") request = { buffer: first, ...second };
    else request = { buffer: first, offset: second, length: third, position: fourth };
    request.offset ??= 0;
    request.length ??= request.buffer.byteLength - request.offset;
    request.position ??= null;
    reads.push({ handle: this, length: request.length });
    return answer(request, (length) => original.call(this, request.buffer, request.offset, length, request.position));
  });
  return reads;
}

/**
 * The requests the thread makes of the file system from now until `stop`: each
 * one is a wait for a turn of the event loop.
 */
function countRequests(t) {
  let requests = 0;
  const hook = createHook({
    init(_id, type) {
      if (type === "FSREQPROMISE" || type === "FILEHANDLECLOSEREQ") requests += 1;
    }
  });
  hook.enable();
  t.after(() => hook.disable());
  return {
    stop() {
      hook.disable();
      return requests;
    }
  };
}

// ── `readWhole` (AC-2 and AC-3) ──────────────────────────────────────────────

for (const bytes of [0, 1, 512 * 1024 + 1, 3 * 512 * 1024 + 7]) {
  test(`a file of ${bytes} bytes is given whole`,
    { timeout: BOUND }, async (t) => {
      const file = patterned(bytes);
      const directory = await directoryWith(t, { piece: file });
      const readWhole = await readWholeOf();

      const given = await readWhole(path.join(directory, "piece"));

      assert.ok(Buffer.isBuffer(given));
      assert.ok(given.equals(file), `${given.length} bytes of ${file.length} given`);
    });
}

test("a short answer is continued from the position reached, asking for the rest",
  { timeout: BOUND }, async (t) => {
    const file = patterned(4500);
    const directory = await directoryWith(t, { piece: file });
    const readWhole = await readWholeOf();
    const reads = await watchReads(t, ({ length }, make) => make(Math.min(length, 1000)));

    const given = await readWhole(path.join(directory, "piece"));

    assert.ok(given.equals(file), "the bytes differ");
    assert.deepEqual(reads.map(({ length }) => length), [4500, 3500, 2500, 1500, 500]);
  });

test("a file that became shorter after its length was taken gives what is there",
  { timeout: BOUND }, async (t) => {
    const file = patterned(4500);
    const directory = await directoryWith(t, { piece: file });
    const piece = path.join(directory, "piece");
    const readWhole = await readWholeOf();
    let hasShrunk = false;
    await watchReads(t, async ({ length }, make) => {
      if (!hasShrunk) {
        hasShrunk = true;
        await truncate(piece, 100);
      }
      return make(length);
    });

    const given = await readWhole(piece);

    assert.deepEqual(given, file.subarray(0, 100));
  });

test("a file removed after it was opened is given whole",
  { timeout: BOUND }, async (t) => {
    const file = patterned(4500);
    const directory = await directoryWith(t, { piece: file });
    const piece = path.join(directory, "piece");
    const readWhole = await readWholeOf();
    await watchReads(t, async ({ length }, make) => {
      await rm(piece, { force: true });
      return make(length);
    });

    const given = await readWhole(piece);

    assert.ok(given.equals(file), "the bytes differ");
  });

test("a file the process may only read is read",
  { timeout: BOUND }, async (t) => {
    const directory = await directoryWith(t, { piece: "there" });
    const piece = path.join(directory, "piece");
    await chmod(piece, 0o400);
    const readWhole = await readWholeOf();

    assert.equal((await readWhole(piece)).toString("utf8"), "there");
  });

test("the bytes of a small file own their memory, not a slice of a shared pool",
  { timeout: BOUND }, async (t) => {
    const directory = await directoryWith(t, { piece: patterned(100) });
    const readWhole = await readWholeOf();

    const given = await readWhole(path.join(directory, "piece"));

    assert.equal(given.length, 100);
    assert.equal(given.buffer.byteLength, 100);
  });

test("a missing file rejects with ENOENT",
  { timeout: BOUND }, async (t) => {
    const directory = await directoryWith(t, { piece: "there" });
    await unlink(path.join(directory, "piece"));
    const readWhole = await readWholeOf();

    await assert.rejects(readWhole(path.join(directory, "piece")), { code: "ENOENT" });
  });

test("a read that fails rejects with its error and the file is closed",
  { timeout: BOUND }, async (t) => {
    const directory = await directoryWith(t, { piece: patterned(4500) });
    const readWhole = await readWholeOf();
    const failure = Object.assign(new Error("EIO: fixture"), { code: "EIO" });
    const reads = await watchReads(t, async () => { throw failure; });

    await assert.rejects(readWhole(path.join(directory, "piece")), (error) => error === failure);

    assert.equal(reads[0].handle.fd, -1, "the file stayed open");
  });

test("the file is closed after it was read",
  { timeout: BOUND }, async (t) => {
    const directory = await directoryWith(t, { piece: patterned(4500) });
    const readWhole = await readWholeOf();
    const reads = await watchReads(t);

    await readWhole(path.join(directory, "piece"));

    assert.equal(reads[0].handle.fd, -1, "the file stayed open");
  });

// ── The serving (AC-1 and AC-4) ──────────────────────────────────────────────

const OUTPUT_ID = "0123456789abcdef";
const GONE_KEY = "gone:fmt=fmp4";
/** What the fake format answers a fragment with: the piece without its first 16 bytes. */
const prepared = (fragment) => fragment.subarray(16);

/** A format whose fragments are read whole and rewritten before they are answered. */
const REWRITING_FORMAT = {
  initFileName: "init.mp4",
  needsSegmentRewrite: true,
  initContentType: "video/mp4",
  segmentContentType: "video/mp4",
  isSegmentFileName: (name) => /^segment-\d{5}\.mp4$/.test(name),
  segmentIndexFromName: (name) => Number(/^segment-(\d{5})\.mp4$/.exec(name)?.[1] ?? -1),
  segmentFileName: (index) => `segment-${String(index).padStart(5, "0")}.mp4`,
  prepareSegmentBytes: prepared
};

/** The same, whose pieces each carry the header: cut at given times. */
const SELF_CONTAINED_FORMAT = {
  ...REWRITING_FORMAT,
  explicitTimesMuxerArgs: () => [],
  extractInit: (piece) => Buffer.from(piece.subarray(0, 32))
};

const PIECE_NAME = "segment-00001.mp4";

/**
 * A store over a temporary directory holding `PIECE` as piece 1 of the output and of the gone one, and no header
 * unless `init` states one. The files are there before the store is told of the format, so it watches nothing.
 */
async function storeWithPiece(t, format, init = null) {
  const root = await directoryWith(t, {});
  const store = new SegmentStore({ root });
  for (const key of ["read-whole", GONE_KEY]) {
    await mkdir(store.pathFor(key), { recursive: true });
    await writeFile(path.join(store.pathFor(key), PIECE_NAME), PIECE);
    store.useFormat(key, format);
    if (init) store.keepInit(key, init);
  }
  return store;
}

/** A serving of one output over a real store and a host of fakes. */
async function servingOf(t, { format = REWRITING_FORMAT, init = Buffer.from("init") } = {}) {
  const output = {
    id: OUTPUT_ID,
    outputKey: "read-whole",
    segmentFormat: format,
    spec: {},
    timeline: { boundaries: [0, 4, 8] },
    useSyntheticPlaylist: false
  };
  const segmentStore = await storeWithPiece(t, format, init);
  const serving = new SegmentServing({
    outputs: {
      get: (id) => (id === OUTPUT_ID ? output : null),
      outputsOn: () => [output],
      touch() {}
    },
    segmentStore,
    segmentFormatOfKey: () => format,
    specOfKey: () => ({}),
    declaredTracks: () => ({ video: true, audio: false }),
    cushion: { reportCushionFor() {} },
    coldStarts: { noteSegmentServed: () => null },
    encodeRuns: {
      noteRunProducedSegment() {},
      noteWanted() {},
      hasFailed: () => false,
      isWaitingForInput: () => false,
      isLive: () => false,
      liveRunsOf: () => [],
      earliestStartOf: () => 0,
      progressOf: () => null
    },
    encodeOrchestrator: { rankAt: () => ({ rank: 1, topRank: 1 }) },
    outputTimes: {
      segmentStartTime: () => 4,
      publishedStartTime: () => 4,
      segmentIndexForTime: () => 0,
      noteRunLanding() {},
      noteIndexAccuracy() {},
      notePlaylistDisagreement() {}
    },
    viewerSecondsOn: () => 0,
    runStartTimeFor: () => 0,
    buildMasterPlaylist: () => "#EXTM3U\n"
  });
  return { serving, segmentStore };
}

async function bytesOf(answer) {
  const chunks = [];
  for await (const chunk of answer.stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

test("a made fragment of 14 720 457 bytes is served with one read request",
  { timeout: BOUND }, async (t) => {
    const { serving } = await servingOf(t);
    const reads = await watchReads(t);
    const requests = countRequests(t);

    const answer = await serving.getFileStream(OUTPUT_ID, PIECE_NAME);
    const made = requests.stop();

    // The look for the file, then open, length, read and close.
    assert.equal(made, 5, `${made} requests of the file system`);
    assert.deepEqual(reads.map(({ length }) => length), [PIECE.length]);
    assert.ok((await bytesOf(answer)).equals(prepared(PIECE)), "the bytes differ");
  });

test("a stored piece of a gone output is the piece's bytes, rewritten", { timeout: BOUND }, async (t) => {
  const { serving } = await servingOf(t);

  const answer = await serving.storedPieceOf(GONE_KEY, OUTPUT_ID, PIECE_NAME);

  assert.ok((await bytesOf(answer)).equals(prepared(PIECE)), "the bytes differ");
});

test("a stored piece of a gone output is read with one request",
  { timeout: BOUND }, async (t) => {
    const { serving } = await servingOf(t);
    const reads = await watchReads(t);
    const requests = countRequests(t);

    await serving.storedPieceOf(GONE_KEY, OUTPUT_ID, PIECE_NAME);
    const made = requests.stop();

    // Open, length, read and close.
    assert.equal(made, 4, `${made} requests of the file system`);
    assert.deepEqual(reads.map(({ length }) => length), [PIECE.length]);
  });

test("the header derived for a request is the one the piece carries", { timeout: BOUND }, async (t) => {
  const { serving } = await servingOf(t, { format: SELF_CONTAINED_FORMAT, init: null });

  const answer = await serving.getFileStream(OUTPUT_ID, "init.mp4");

  assert.deepEqual(await bytesOf(answer), PIECE.subarray(0, 32));
});

test("the header derived for a request is taken from a piece read with one request",
  { timeout: BOUND }, async (t) => {
    const { serving } = await servingOf(t, { format: SELF_CONTAINED_FORMAT, init: null });
    const reads = await watchReads(t);
    const requests = countRequests(t);

    await serving.getFileStream(OUTPUT_ID, "init.mp4");
    const made = requests.stop();

    // The piece's size, then open, length, read and close.
    assert.equal(made, 5, `${made} requests of the file system`);
    assert.deepEqual(reads.map(({ length }) => length), [PIECE.length]);
  });

test("the header kept when a piece is published is taken from a piece read with one request",
  { timeout: BOUND }, async (t) => {
    const { serving, segmentStore } = await servingOf(t, { format: SELF_CONTAINED_FORMAT, init: null });
    const kept = Promise.withResolvers();
    const keepInit = segmentStore.keepInit.bind(segmentStore);
    t.mock.method(segmentStore, "keepInit", (key, init) => {
      kept.resolve(init);
      return keepInit(key, init);
    });
    const reads = await watchReads(t);
    const requests = countRequests(t);

    serving.keepHeaderOfPublished("read-whole", 1);
    const header = await kept.promise;
    const made = requests.stop();

    assert.deepEqual(header, PIECE.subarray(0, 32));
    assert.equal(made, 5, `${made} requests of the file system`);
    assert.deepEqual(reads.map(({ length }) => length), [PIECE.length]);
  });

test("the segment store reads no file whole with readFile",
  { timeout: BOUND }, () => {
    const calls = codeOf(sourceOf("services/storage/segment-store/SegmentStore.js")).match(/\breadFile\([^\n]*/g) ?? [];

    assert.deepEqual(calls, []);
  });
