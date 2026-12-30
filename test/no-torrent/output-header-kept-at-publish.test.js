/**
 * @file An output's header is kept when its first piece is published, and
 * serving it never reads more pieces than it needs (torrent-tv/meta#500).
 *
 * Every piece of a picture cut at given times carries its own header. The
 * header of the output is a fact of production, so production records it: the
 * first published piece that carries the output's declared tracks supplies it,
 * before anybody asks for a file. A request that finds none kept (an output
 * made before the proxy knew how, or one that nobody recorded) derives it from
 * the pieces in order and stops at the first that carries the declared tracks.
 *
 * On the Home Assistant host (2026-12-14) two such requests each read the 470
 * proven pieces of a picture copied ahead of the player (about 2.4 GB held at
 * once, twice), main-thread `arrayBuffers` reached 3930 MiB and the process
 * ended before either request was answered.
 *
 * Real pieces are written to a store of the check's own; the file reader and
 * the format's header reader are the counted edges. No encoder, no torrent.
 */

import test from "node:test";
import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { logger } from "../../utils/logger.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { SegmentStore } from "../../services/storage/segment-store/SegmentStore.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { box } from "./helpers/mp4-file.js";
import { settle } from "./helpers/wait.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";

// Each check has an output of its own (a key and a session id): a store that
// is let go later still announces its late directory events, and what a
// listener of that store says must not read as this check's.
let outputsMade = 0;
const VIDEO = { id: 1, timescale: 90_000 };
const AUDIO = { id: 2, timescale: 48_000 };
const PROVEN_PIECES = 470;
const BACKSTOP_MS = 3_000;

/**
 * A piece shaped like the `segment` muxer's output: header, one fragment per
 * track and a trailing index, all in one file.
 *
 * @param {Array<{ id: number, timescale: number }>} tracks
 * @returns {Buffer}
 */
function piece(tracks, decodeTime = 0) {
  const mvhdBody = Buffer.alloc(100);
  mvhdBody.writeUInt32BE(1000, 12);
  const traks = tracks.map(({ id, timescale }) => {
    const tkhdBody = Buffer.alloc(84);
    tkhdBody.writeUInt32BE(id, 12);
    const mdhdBody = Buffer.alloc(20);
    mdhdBody.writeUInt32BE(timescale, 12);
    const elstBody = Buffer.alloc(20);
    elstBody.writeUInt32BE(1, 4);
    elstBody.writeInt32BE(-1, 12);
    elstBody.writeInt16BE(1, 16);
    return box("trak", box("tkhd", tkhdBody), box("edts", box("elst", elstBody)), box("mdia", box("mdhd", mdhdBody)));
  });
  const trafs = tracks.map(({ id }) => {
    const tfhdBody = Buffer.alloc(8);
    tfhdBody.writeUInt32BE(id, 4);
    const tfdtBody = Buffer.alloc(12);
    tfdtBody.writeUInt8(1, 0);
    tfdtBody.writeBigUInt64BE(BigInt(decodeTime), 4);
    return box("traf", box("tfhd", tfhdBody), box("tfdt", tfdtBody));
  });
  return Buffer.concat([
    box("ftyp", Buffer.alloc(16, 0)),
    box("moov", box("mvhd", mvhdBody), ...traks),
    box("moof", ...trafs),
    box("mdat", Buffer.alloc(64, 0x5a)),
    box("mfra", Buffer.alloc(24, 0))
  ]);
}

const WHOLE = [VIDEO, AUDIO];
const tracksOf = (bytes) => fmp4Format.countInitTracks(bytes);

/**
 * A store that lets a check take off the listeners the proxy registered on its
 * published pieces, to make an output whose pieces were closed before any
 * listener recorded their header (the pieces an earlier process left, or ones
 * a run closed before the proxy kept headers at all).
 */
class StoreWithListeners extends SegmentStore {
  stops = [];

  onPublished(listener) {
    const stop = super.onPublished(listener);
    this.stops.push(stop);
    return stop;
  }
}

/**
 * A picture whose output carries video and audio, on a manager with a store of
 * its own.
 *
 * @param {object} t - The test context.
 * @param {{ count: number, tracksOfPiece: (index: number) => Array<{ id: number, timescale: number }> } | null} [proven] -
 *   Pieces closed before any listener recorded their header: written under
 *   their served names with every listener of the store taken off, so the
 *   store proves them and nothing keeps a header.
 */
async function pictureOutput(t, proven = null) {
  outputsMade += 1;
  const KEY = `header-at-publish-${outputsMade}:fmt=fmp4:grid=kf@0:video-only:v=0/copy`;
  const SESSION_ID = `55555555666677${String(outputsMade).padStart(2, "0")}`;
  const root = mkdtempSync(path.join(os.tmpdir(), "ttv-header-"));
  const segmentStore = new StoreWithListeners({ root });
  const { manager, cleanup } = managerWithOwnStore({ planless: true, segmentStore });
  const lines = [];
  const watchers = new Set();
  for (const level of ["info", "warn", "error"]) {
    t.mock.method(logger, level, (line) => {
      lines.push(String(line));
      for (const watcher of [...watchers]) watcher();
    });
  }
  t.after(async () => {
    await manager.lifecycle.disposeAll();
    cleanup();
    rmSync(root, { recursive: true, force: true });
  });
  /**
   * Resolves when a line containing `text` has been said; rejects with `what`
   * if none is said within `BACKSTOP_MS` (a backstop for a regression, not what
   * the check waits for: the line is the event).
   */
  const untilSaid = (text, what) => new Promise((resolve, reject) => {
    const check = () => {
      if (lines.some((line) => line.includes(text))) { watchers.delete(check); clearTimeout(giveUp); resolve(); }
    };
    const giveUp = setTimeout(() => { watchers.delete(check); reject(new Error(what)); }, BACKSTOP_MS);
    watchers.add(check);
    check();
  });
  // The source has a picture and a soundtrack, and this output carries both.
  manager.getCachedMediaInfo = () => ({ videoCodec: "h264", audioCodec: "aac", durationSeconds: 400 });
  manager.segmentStore.useFormat(KEY, fmp4Format);
  const dirPath = manager.segmentStore.directoryFor(KEY, fmp4Format);
  const session = outputOn(manager, {
    id: SESSION_ID,
    key: KEY,
    spec: outputSpec({ transcodeVideo: false, transcodeAudio: false, cutGrid: "keyframe" }),
    timeline: new Timeline({
      boundaries: Array.from({ length: PROVEN_PIECES + 1 }, (_, index) => index * 4),
      cutGrid: "keyframe"
    }),
    segmentFormat: fmp4Format
  });
  manager.viewers.of(session, "viewer-a").moveTo(0);
  if (proven) {
    for (const stop of segmentStore.stops) stop();
    await leaveProvenPieces(manager, KEY, dirPath, proven.count, proven.tracksOfPiece);
    assert.equal(manager.segmentStore.initOf(KEY), null, "no header is kept");
  }
  return { manager, session, dirPath, lines, untilSaid, KEY, SESSION_ID };
}

/**
 * Writes pieces under their served names, as a run that closed them left them,
 * and returns once the store proves every one: it learns of a file from the
 * directory's own events.
 */
async function leaveProvenPieces(manager, key, dirPath, count, tracksOfPiece) {
  const wholes = new Map();
  for (let index = 0; index < count; index += 1) {
    const tracks = tracksOfPiece(index);
    const key = tracks.map(({ id }) => id).join();
    if (!wholes.has(key)) wholes.set(key, piece(tracks));
    writeFileSync(path.join(dirPath, fmp4Format.segmentFileName(index)), wholes.get(key));
  }
  while (manager.segmentStore.provenNumbers(key).length < count) {
    await new Promise((resolve) => {
      const stop = manager.segmentStore.subscribeChanges(key, () => { stop(); resolve(); });
    });
  }
}

/**
 * Counts every read of a file in `dirPath` while the check runs, by `readFile`
 * or through a handle opened for it: which piece, and how many were being read
 * at the same moment.
 *
 * @param {string} dirPath
 * @returns {{ names: string[], mostAtOnce: () => number, stop: () => void }}
 */
function countReadsIn(dirPath) {
  const { readFile, open } = fsp;
  const names = [];
  let reading = 0;
  let most = 0;
  const begin = (file) => {
    names.push(path.basename(String(file)));
    reading += 1;
    most = Math.max(most, reading);
  };
  const end = () => { reading -= 1; };
  fsp.readFile = async (file, ...rest) => {
    if (!String(file).startsWith(dirPath)) return readFile(file, ...rest);
    begin(file);
    try {
      return await readFile(file, ...rest);
    } finally {
      end();
    }
  };
  fsp.open = async (file, ...rest) => {
    if (!String(file).startsWith(dirPath)) return open(file, ...rest);
    begin(file);
    let handle;
    try {
      handle = await open(file, ...rest);
    } catch (error) {
      end();
      throw error;
    }
    const close = handle.close.bind(handle);
    handle.close = () => close().finally(end);
    return handle;
  };
  syncBuiltinESMExports();
  return {
    names,
    mostAtOnce: () => most,
    stop() {
      fsp.readFile = readFile;
      fsp.open = open;
      syncBuiltinESMExports();
    }
  };
}

async function bodyOf(answer) {
  const chunks = [];
  for await (const chunk of answer.stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** Fails, naming a few of them, when a piece other than #0 was read. */
function assertNoPieceBeyondTheFirst(names) {
  const others = names.filter((name) => name !== fmp4Format.segmentFileName(0));
  assert.equal(others.length, 0, `${others.length} pieces beyond #0 were read, first of them ${others.slice(0, 3).join(", ")}`);
}

test("the first piece published is the one the header is kept from, before any file is asked for", { timeout: 10_000 }, async (t) => {
  const { manager, lines, untilSaid, KEY } = await pictureOutput(t);
  const first = piece(WHOLE);
  let asked = 0;
  const getFileStream = manager.serving.getFileStream.bind(manager.serving);
  manager.serving.getFileStream = (...args) => { asked += 1; return getFileStream(...args); };

  manager.segmentStore.publish(KEY, "making-ab-00000.mp4", fmp4Format, { bytes: first });
  await untilSaid(`header of ${KEY} kept from #0`, "no line said the header was kept");

  const kept = manager.segmentStore.initOf(KEY);
  assert.ok(kept, "the header of the output is kept");
  assert.equal(tracksOf(kept), 2);
  assert.deepEqual(kept, fmp4Format.prepareSharedInit(fmp4Format.extractInit(first), { audioEncoderDelay: 0 }));
  assert.equal(asked, 0, "nobody has asked for a file");
  assert.deepEqual(lines.filter((line) => line.includes(`header of ${KEY}`)), [
    `segment store: header of ${KEY} kept from #0 (2 track(s))`
  ]);
});

test("a header already kept is not derived again from later pieces or said again", { timeout: 10_000 }, async (t) => {
  const { manager, dirPath, lines, untilSaid, KEY } = await pictureOutput(t);
  manager.segmentStore.publish(KEY, "making-ab-00000.mp4", fmp4Format, { bytes: piece(WHOLE) });
  await untilSaid(`header of ${KEY} kept from #0`, "no line said the header was kept");
  const kept = manager.segmentStore.initOf(KEY);
  assert.ok(kept);

  const reads = countReadsIn(dirPath);
  try {
    manager.segmentStore.publish(KEY, "making-ab-00001.mp4", fmp4Format, { bytes: piece(WHOLE) });
    manager.segmentStore.publish(KEY, "making-ab-00002.mp4", fmp4Format, { bytes: piece(WHOLE) });
    // Everything a listener starts on a published piece has been started.
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    reads.stop();
  }

  assert.deepEqual(reads.names, [], "no later piece is read for a header already kept");
  assert.equal(manager.segmentStore.initOf(KEY), kept);
  assert.equal(lines.filter((line) => line.includes(`header of ${KEY}`)).length, 1, "said once per output");
});

test("a published piece that lacks a declared track keeps nothing, and the first that carries them is the one kept", { timeout: 10_000 }, async (t) => {
  const { manager, lines, untilSaid, KEY } = await pictureOutput(t);

  manager.segmentStore.publish(KEY, "making-ab-00000.mp4", fmp4Format, { bytes: piece([AUDIO]) });
  manager.segmentStore.publish(KEY, "making-ab-00001.mp4", fmp4Format, { bytes: piece(WHOLE) });
  await untilSaid(`header of ${KEY} kept from #1`, "no line said the header was kept from #1");

  assert.equal(tracksOf(manager.segmentStore.initOf(KEY)), 2, "a header of one track is not the output's header");
  assert.deepEqual(lines.filter((line) => line.includes(`header of ${KEY}`)), [
    `segment store: header of ${KEY} kept from #1 (2 track(s))`
  ]);
});

test("init.mp4 of an output with 470 proven pieces and no kept header reads one piece", { timeout: 20_000 }, async (t) => {
  const { manager, dirPath, SESSION_ID } = await pictureOutput(t, { count: PROVEN_PIECES, tracksOfPiece: () => WHOLE });
  const reads = countReadsIn(dirPath);
  let answer;
  try {
    answer = await manager.serving.getFileStream(SESSION_ID, "init.mp4", { consumerId: "viewer-a" });
  } finally {
    reads.stop();
  }

  assert.equal(answer.kind, "file");
  assert.equal(tracksOf(await bodyOf(answer)), 2);
  assertNoPieceBeyondTheFirst(reads.names);
  assert.ok(reads.names.length <= 1, `piece #0 was read ${reads.names.length} times`);
});

test("segment-00000.mp4 of such an output reads no piece but the one it asks for and the one that gives the header", { timeout: 20_000 }, async (t) => {
  const { manager, dirPath, SESSION_ID } = await pictureOutput(t, { count: PROVEN_PIECES, tracksOfPiece: () => WHOLE });
  const reads = countReadsIn(dirPath);
  let answer;
  try {
    answer = await manager.serving.getFileStream(SESSION_ID, "segment-00000.mp4", { consumerId: "viewer-a" });
  } finally {
    reads.stop();
  }

  assert.equal(answer.kind, "file");
  assertNoPieceBeyondTheFirst(reads.names);
  assert.ok(reads.names.length <= 2, `piece #0 was read ${reads.names.length} times: once for the segment, at most once for the header`);
});

test("the pieces up to the first that carries the declared tracks are read, one at a time, and no more", { timeout: 20_000 }, async (t) => {
  // #0..#2 were written before the video was muxed: they carry the sound only.
  const { manager, dirPath, SESSION_ID } = await pictureOutput(t, {
    count: PROVEN_PIECES,
    tracksOfPiece: (index) => (index < 3 ? [AUDIO] : WHOLE)
  });
  const reads = countReadsIn(dirPath);
  let answer;
  try {
    answer = await manager.serving.getFileStream(SESSION_ID, "init.mp4", { consumerId: "viewer-a" });
  } finally {
    reads.stop();
  }

  assert.equal(answer.kind, "file");
  assert.equal(tracksOf(await bodyOf(answer)), 2, "the header that carries both tracks is served");
  const allowed = [0, 1, 2, 3].map((index) => fmp4Format.segmentFileName(index));
  const beyond = reads.names.filter((name) => !allowed.includes(name));
  assert.equal(beyond.length, 0, `${beyond.length} pieces after #3 were read, first of them ${beyond.slice(0, 3).join(", ")}`);
  assert.ok(reads.mostAtOnce() <= 1, "pieces are read one at a time");
});

test("init.mp4 asked for twice and segment-00000.mp4 at the same moment read the pieces for the header once in all", { timeout: 20_000 }, async (t) => {
  const { manager, dirPath, SESSION_ID } = await pictureOutput(t, { count: PROVEN_PIECES, tracksOfPiece: () => WHOLE });
  const reads = countReadsIn(dirPath);
  let answers;
  try {
    answers = await Promise.all([
      manager.serving.getFileStream(SESSION_ID, "init.mp4", { consumerId: "viewer-a" }),
      manager.serving.getFileStream(SESSION_ID, "init.mp4", { consumerId: "viewer-a" }),
      manager.serving.getFileStream(SESSION_ID, "segment-00000.mp4", { consumerId: "viewer-a" })
    ]);
  } finally {
    reads.stop();
  }

  assert.deepEqual(answers.map((answer) => answer.kind), ["file", "file", "file"]);
  assertNoPieceBeyondTheFirst(reads.names);
  assert.ok(
    reads.names.length <= 2,
    `piece #0 was read ${reads.names.length} times: once for the segment, once for the header of both requests`
  );
});

// Guards of behaviour that must stay (they hold before the change too).
test("an output with no proven piece answers init.mp4 as still being made and reads nothing", async (t) => {
  const { manager, dirPath, SESSION_ID } = await pictureOutput(t);
  const reads = countReadsIn(dirPath);
  let answer;
  try {
    answer = await manager.serving.getFileStream(SESSION_ID, "init.mp4", { consumerId: "viewer-a" });
  } finally {
    reads.stop();
  }

  assert.equal(answer.kind, "warming-up");
  assert.deepEqual(reads.names, []);
});

test("when no piece declares every track the richest header is served and the shortfall is said", async (t) => {
  const { manager, lines, SESSION_ID } = await pictureOutput(t, { count: 3, tracksOfPiece: () => [AUDIO] });

  const answer = await manager.serving.getFileStream(SESSION_ID, "init.mp4", { consumerId: "viewer-a" });

  assert.equal(answer.kind, "file");
  assert.equal(tracksOf(await bodyOf(answer)), 1);
  assert.ok(
    lines.some((line) => line.includes(`transcode ${SESSION_ID} no piece declared 2 tracks; serving an init with 1`)),
    "the shortfall line stays"
  );
});

test("an output with no declared tracks keeps no header at publish", { timeout: 10_000 }, async (t) => {
  const { manager, lines, KEY } = await pictureOutput(t);
  manager.getCachedMediaInfo = () => null;

  manager.segmentStore.publish(KEY, "making-ab-00000.mp4", fmp4Format, { bytes: piece([AUDIO]) });
  manager.segmentStore.publish(KEY, "making-ab-00001.mp4", fmp4Format, { bytes: piece(WHOLE) });
  // Everything a listener starts on a published piece has been started and settled.
  await settle(5);

  assert.equal(manager.segmentStore.initOf(KEY), null, "nothing is kept without a declared set");
  assert.equal(lines.some((line) => line.includes(`header of ${KEY}`)), false, "and nothing is said");
});

test("with no declared tracks a request reads the pieces one at a time, serves the header with the most tracks and keeps none", { timeout: 20_000 }, async (t) => {
  const { manager, dirPath, SESSION_ID, KEY } = await pictureOutput(t, {
    count: 6,
    tracksOfPiece: (index) => (index === 3 ? WHOLE : [AUDIO])
  });
  manager.getCachedMediaInfo = () => null;
  const reads = countReadsIn(dirPath);
  let answer;
  try {
    answer = await manager.serving.getFileStream(SESSION_ID, "init.mp4", { consumerId: "viewer-a" });
  } finally {
    reads.stop();
  }

  assert.equal(answer.kind, "file");
  assert.equal(tracksOf(await bodyOf(answer)), 2, "the richest header is served");
  assert.deepEqual(
    [...new Set(reads.names)].sort(),
    [0, 1, 2, 3, 4, 5].map((index) => fmp4Format.segmentFileName(index)),
    "every proven piece is read, as none proves the set complete"
  );
  assert.ok(reads.mostAtOnce() <= 1, "pieces are read one at a time");
  assert.equal(manager.segmentStore.initOf(KEY), null, "the header is not kept");

  // The set becomes known: the next request derives again and keeps the header.
  manager.getCachedMediaInfo = () => ({ videoCodec: "h264", audioCodec: "aac", durationSeconds: 400 });
  const again = countReadsIn(dirPath);
  try {
    const second = await manager.serving.getFileStream(SESSION_ID, "init.mp4", { consumerId: "viewer-a" });
    assert.equal(tracksOf(await bodyOf(second)), 2);
  } finally {
    again.stop();
  }
  assert.ok(again.names.length > 0, "a request with a known declared set derives it again");
  assert.ok(manager.segmentStore.initOf(KEY), "and keeps it");
});

// Holds on this head already (a settled derivation is dropped from the shared
// map); it stays so the one-piece-at-a-time rewrite does not reuse a rejection.
test("a failed shared derivation is not reused by the next request", { timeout: 20_000 }, async (t) => {
  const { manager, SESSION_ID } = await pictureOutput(t, { count: 3, tracksOfPiece: () => WHOLE });
  const probe = manager.getCachedMediaInfo;
  let failing = true;
  manager.getCachedMediaInfo = (...args) => {
    if (failing) throw new Error("the probe cache is gone");
    return probe(...args);
  };

  const first = await manager.serving.getFileStream(SESSION_ID, "init.mp4", { consumerId: "viewer-a" }).then(
    (answer) => ({ answer }),
    (error) => ({ error })
  );
  assert.ok(first.error || first.answer?.kind !== "file", "the first derivation fails");

  failing = false;
  const second = await manager.serving.getFileStream(SESSION_ID, "init.mp4", { consumerId: "viewer-a" });
  assert.equal(second.kind, "file", "the next request starts a new derivation");
  assert.equal(tracksOf(await bodyOf(second)), 2);
});

test("a segment served while the declared tracks are unknown is prepared against the header derived for the request", { timeout: 20_000 }, async (t) => {
  const { manager, dirPath, SESSION_ID, KEY } = await pictureOutput(t, {
    count: 3,
    tracksOfPiece: (index) => (index === 1 ? WHOLE : [AUDIO])
  });
  manager.getCachedMediaInfo = () => null;
  // The piece begins late in its own timeline: rebasing moves that, stamping would replace it.
  const raw = piece(WHOLE, 900_000);
  writeFileSync(path.join(dirPath, fmp4Format.segmentFileName(1)), raw);
  const judged = [];
  const prepared = [];
  const judgeTracks = fmp4Format.judgeTracks.bind(fmp4Format);
  const prepareSegmentBytes = fmp4Format.prepareSegmentBytes.bind(fmp4Format);
  t.mock.method(fmp4Format, "judgeTracks", (raw, bytes, header) => { judged.push(header); return judgeTracks(raw, bytes, header); });
  t.mock.method(fmp4Format, "prepareSegmentBytes", (bytes, options) => { prepared.push(options.initBytes); return prepareSegmentBytes(bytes, options); });

  const answer = await manager.serving.getFileStream(SESSION_ID, fmp4Format.segmentFileName(1), { consumerId: "viewer-a" });

  assert.equal(answer.kind, "file");
  const derived = fmp4Format.prepareSharedInit(fmp4Format.extractInit(piece(WHOLE)), { audioEncoderDelay: 0 });
  assert.equal(manager.segmentStore.initOf(KEY), null, "the header is not kept");
  assert.equal(judged.length, 1);
  assert.equal(prepared.length, 1);
  assert.ok(prepared[0] && prepared[0].length > 0, "the segment is prepared against a header, not without one");
  assert.deepEqual(prepared[0], derived, "the header the segment is prepared against is the derived one");
  assert.deepEqual(judged[0], prepared[0], "the track check reads the same header");
  const expected = prepareSegmentBytes(fmp4Format.stripInit(raw), { startSeconds: 0, rawBytes: raw, initBytes: derived });
  assert.deepEqual(await bodyOf(answer), expected, "served rebased and stamped as with a kept header");
});
