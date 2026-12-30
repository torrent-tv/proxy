/**
 * A closed piece is read in turns with the rest of the thread (torrent-tv/meta#588): its walks, the order in which a run
 * answers what it is told meanwhile, and its publication. Pieces are made in memory; the encoder of a run is a process that
 * only waits, or none. No FFmpeg, no network, no torrent. The product's segment format is used as it is, without the helper
 * of the other checks, which puts readers beside it.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { EncodeRun } from "../../services/encode/EncodeRun.js";
import * as proofs from "../../services/encode/copy-boundary-proof.js";
import { recordChecksum } from "../../services/encode/segment-formats/copy-boundary-record.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import * as pieces from "../../services/encode/segment-formats/presentation-segment.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { SegmentStore } from "../../services/storage/segment-store/SegmentStore.js";
import { logger } from "../../utils/logger.js";
import * as turns from "../../utils/take-turns.js";
import { fakeEncodeInputs } from "./helpers/admitted-input.js";
import { closedPiece, decodedPiece, evidenceOf, marked, shownFrom } from "./helpers/closed-piece-bytes.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { box } from "./helpers/mp4-file.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { until } from "./helpers/wait.js";

const KEY = "source-1:fmt=fmp4:grid=kf@0:video-only:v=0/copy";
const SERVED = "segment-00001.mp4";
const LIMIT = 60_000;

/**
 * A program that takes an encoder's place and only waits, until the run is stopped. The proxy's own probe of the encoder,
 * whose output is thrown away, is refused at once: no run stops it.
 */
function waitingEncoder(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "ttv-waits-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const program = path.join(directory, "waits.sh");
  writeFileSync(program, "#!/bin/sh\ncase \"$*\" in *' -f null -') exit 1;; esac\nexec sleep 60\n", { mode: 0o755 });
  return program;
}

const OUTPUT = "6040000000000001";

/**
 * The real `EncodeRuns` and `SegmentStore` over an output whose pieces are cut at `from`, `to` and four seconds on, or at
 * `boundaries`. `register` puts an output of this address in the catalog.
 */
function encoding(t, { from = 1.001, to, sound = false, take, boundaries = [0, from, to, to + 4], readsOriginal = false }) {
  const lines = [];
  for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, line => lines.push(String(line)));
  const inputs = { ...fakeEncodeInputs(), withdrawUnplaced() {}, roadFrom: () => Infinity, take, readsOriginal: () => readsOriginal };
  const { manager, store, root, cleanup } = managerWithOwnStore({ planless: true, encodeInputs: inputs, ffmpegBin: waitingEncoder(t) });
  t.after(async () => { await manager.lifecycle.disposeAll(); cleanup(); });
  const register = id => outputOn(manager, { id, key: KEY, spec: outputSpec({ cutGrid: "keyframe", audioSeparate: !sound }),
    timeline: new Timeline({ boundaries, cutGrid: "keyframe" }), segmentCount: boundaries.length - 1, segmentFormat: fmp4Format });
  register(OUTPUT);
  return { manager, store, root, lines, register,
    start(first, last) {
      const run = manager.encodeRuns.makeRunOrRefusal(KEY, first, last, "a check asked for it");
      assert.equal(run.refused, undefined, run.refused);
      // Not adopted by the plan, so nothing else would stop its process.
      t.after(() => run.stop("the check is over"));
      return run;
    } };
}

/** An admitted input whose writing is of no matter to the check. */
const silentInput = () => ({ kind: "result", fingerprint: "1".padStart(64, "0"), originSeconds: 1, bytes: 1,
  tracks: [{ track: { type: "video" }, packets: [], shown: null }], release() {}, stream: async function* () { yield Buffer.alloc(1); } });

/**
 * A run of piece 1 whose file is closed under its working name, with its evidence unless the piece carries its sound.
 * `published` notes each publication: what the store was given, and how many turns other work had had by then.
 */
function closedRun(t, piece, { sound = false, proof = !sound } = {}) {
  const made = encoding(t, { from: proof ? 1.001 : 1, to: piece.to, sound, take: silentInput });
  const run = made.start(1, 1);
  run.cutShiftSeconds = 0;
  if (proof) run.copyBoundaries = new Map([[1, evidenceOf(piece, run.makingTag, KEY)]]);
  const name = `making-${run.makingTag}-00001.mp4`;
  writeFileSync(path.join(made.store.directoryFor(KEY, fmp4Format), name), piece.bytes);
  const published = [], others = { links: 0, on: false };
  const publish = made.store.publish.bind(made.store);
  t.mock.method(made.store, "publish", (key, makingName, format, read) => {
    published.push({ links: others.links, name: makingName, read,
      raw: Buffer.from(read.bytes ?? made.store.closedBytesOf(key, makingName)) });
    return publish(key, makingName, format, read);
  });
  /** A chain of `setImmediate`: each link is a turn the rest of the thread had. */
  const watch = () => {
    others.on = true;
    const link = () => { if (others.on) { others.links += 1; setImmediate(link); } };
    setImmediate(link);
    t.after(() => { others.on = false; });
  };
  const close = () => run.onClosed(name, null, null, { namedAt: Date.now() });
  return { ...made, run, name, published, publish, watch, close };
}

/** The piece stands under its served name with the ranges and the record of its pictures. */
function assertProved(store, piece, run) {
  const ranges = store.mediaRangesOf(KEY, 1);
  assert.deepEqual(ranges.tracks.map(track => [track.kind, track.ranges]),
    [["vide", [{ start: 1000n, end: BigInt(piece.end), frame: 1n }]]]);
  const { index, run: tag, first, last, before, after, digest } = ranges.copyBoundaryProof;
  assert.deepEqual({ index, tag, first, last, before, after, digest }, { index: 1, tag: run.makingTag, first: "1000",
    last: String(piece.end), before: "1", after: "0", digest: createHash("sha256").update(piece.bytes).digest("hex") });
}

for (const [what, count, shape] of [
  ["a proved piece of 100 000 pictures", 100_000, {}],
  ["a proved piece with a fragment for each of 20 000 pictures", 20_000, { each: true }]
]) {
  test(`other work runs while ${what} is read, and the piece is published as it is`, { timeout: LIMIT }, async t => {
    const piece = closedPiece(count, shape);
    const { run, store, published, watch, close } = closedRun(t, piece);
    watch();
    assert.equal(await close(), SERVED);
    assert.ok(published[0].links > 0, "no other work ran before the publication");
    assertProved(store, piece, run);
  });
}

test("a run of a copied picture has evidence for each of its pieces", { timeout: LIMIT }, async t => {
  const grid = [0, 4, 8, 12];
  const take = (_output, index) => ({ kind: "result", fingerprint: String(index).padStart(64, "0"), originSeconds: grid[1], bytes: 1,
    tracks: [{ track: { type: "video", matroskaCodecId: "V_MPEG4/ISO/AVC" }, shown: { from: grid[index] - 0.001, to: grid[index + 1] },
      packets: [{ pts: grid[index], duration: 0.001, keyframe: true }] }],
    attachEvidence() {}, release() {}, stream: async function* () { yield Buffer.alloc(1); } });
  const { manager, start } = encoding(t, { from: grid[1], to: grid[2], take });
  manager.encodeOrchestrator.setSegmentCount(KEY, 3);
  manager.encodeOrchestrator.notePriorityMap(KEY, [{ from: 1, to: 2, priority: 1, withinSeconds: 0 }]);
  const run = start(1, 2);
  await until(() => run.copyBoundaries?.get(2) != null, "the evidence of the second piece's input");
  assert.deepEqual([...run.copyBoundaries].map(([index, evidence]) => [index, evidence?.index]), [[1, 1], [2, 2]]);
});

test("a walk of 400 000 samples keeps no list: two walks give equal samples, none of them the same object",
  { timeout: LIMIT }, () => {
    const piece = closedPiece(400_000);
    const read = turns.atOnce(fmp4Format.pictureSampleSteps(piece.bytes, { expectedCount: piece.count }));
    assert.equal(Array.isArray(read.samples), false);
    assert.equal(read.samples.length, piece.count);
    const again = read.samples[Symbol.iterator]();
    let walked = 0, different = 0, same = 0;
    for (const sample of read.samples) {
      if (sample === null) continue;
      let other = again.next().value;
      while (other === null) other = again.next().value;
      walked += 1;
      if (other === sample) same += 1;
      if (other.start !== sample.start || other.duration !== sample.duration || other.sync !== sample.sync ||
        !other.bytes.equals(sample.bytes)) different += 1;
    }
    assert.deepEqual({ walked, different, same }, { walked: piece.count, different: 0, same: 0 });
  });

/** Chosen: by the design, the samples or boxes read between two places where the thread may be handed back. */
const BETWEEN_STOPS = 4096;

/** The places at which work given in steps may be left. */
function stopsOf(steps) {
  let stops = 0;
  while (!steps.next().done) stops += 1;
  return stops;
}

test("each reading of a closed piece can be left at least after each 4096 samples", { timeout: LIMIT }, () => {
  const piece = closedPiece(4 * BETWEEN_STOPS + 1);
  const read = () => fmp4Format.pictureSampleSteps(piece.bytes, { expectedCount: piece.count, withRanges: true });
  const actual = turns.atOnce(read());
  const stops = {
    samples: stopsOf(read()),
    walk: [...actual.samples].filter(sample => sample === null).length,
    ranges: stopsOf(fmp4Format.mediaRangeSteps(piece.bytes)),
    proof: stopsOf(proofs.copyBoundaryProofSteps(piece.bytes, evidenceOf(piece, "7", KEY), actual)),
    rewriting: stopsOf(pieces.presentationSegmentSteps(piece.bytes, null, { from: 1, to: piece.to }, { proofBearing: true })),
    leadingPictures: stopsOf(pieces.leadingPictureSteps(piece.bytes, { proofBearing: true }))
  };
  for (const [reading, times] of Object.entries(stops)) {
    assert.ok(times >= Math.floor(piece.count / BETWEEN_STOPS), `${reading}: ${times} stops over ${piece.count} samples`);
  }
});

test("a piece of 400 000 pictures with sound is rewritten, and its ranges are those of its samples",
  { timeout: LIMIT }, async t => {
    const piece = closedPiece(400_000, { sound: 400 });
    const { store, published, close } = closedRun(t, piece, { sound: true });
    assert.equal(await close(), SERVED);
    assert.ok(published[0].read.bytes, "the store was given no rewritten bytes");
    assert.deepEqual(store.mediaRangesOf(KEY, 1).tracks.map(track => [track.kind, track.ranges.map(({ start, end }) => ({ start, end }))]),
      [["vide", [{ start: 1000n, end: BigInt(piece.end) }]], ["soun", [{ start: 1000n, end: BigInt(piece.end) }]]]);
  });

test("a piece of 96 pictures is published before the call that names it returns", { timeout: LIMIT }, t => {
  const piece = closedPiece(96);
  const { run, name, store, published } = closedRun(t, piece);
  // The names as the encoder says them on its fourth channel: the piece, then the file after it.
  run.process.stdio[3].emit("data", `${name}\nmaking-${run.makingTag}-00002.mp4\n`);
  assert.equal(published.length, 1);
  assertProved(store, piece, run);
});

const nameOf = index => `making-7-${String(index).padStart(5, "0")}.mp4`;
const numberOf = name => {
  const number = /(\d{5})\.mp4$/.exec(name);
  return number ? Number(number[1]) : null;
};
const turn = () => new Promise(resolve => setImmediate(resolve));

/** A run whose pieces are answered when the check says so; `held` are those being read. */
function runOf({ to = 5, plain = () => false, holdsTail = false, tailThrows = false } = {}) {
  const child = Object.assign(new EventEmitter(), { pid: 4242, stdio: [null, null, null, new EventEmitter()], signals: [],
    stderr: new EventEmitter(),
    kill(signal) { child.signals.push(signal); return true; } });
  const said = [], held = new Map(), warnings = [], namedAt = new Map(), ends = [], tails = [];
  let clock = 1000;
  const run = new EncodeRun({ address: "output", from: 1, to, buildArgs: () => [], spawn: () => child, now: () => clock,
    logger: { info() {}, warn: line => warnings.push(line) }, lastSegmentIndex: () => to, indexOfName: numberOf,
    onClosed(name, following, _timing, given) {
      const index = numberOf(name);
      namedAt.set(index, given.namedAt);
      said.push(`read ${index}${following ? ` before ${numberOf(following)}` : ""}`);
      const served = `segment-${name.slice(-9)}`;
      if (plain(index)) return served;
      const answer = new Promise((resolve, reject) => held.set(index, { publish: () => resolve(served), refuse: reject }));
      // Seen by whoever waits for it; a run that does not wait must not end the process of the check.
      answer.catch(() => {});
      return answer;
    },
    onTail(name) {
      said.push(`tail ${numberOf(name)}`);
      if (tailThrows) throw new Error("the file after the last cut could not be read");
      return holdsTail ? new Promise(resolve => tails.push(resolve)) : undefined;
    },
    onProduced: index => said.push(`published ${index}`),
    onEnded: ended => { ends.push(ended); said.push(`ended ${ended.ending} reached ${ended.reached}`); } });
  return { run, child, said, held, warnings, namedAt, ends, tails,
    name: (...all) => child.stdio[3].emit("data", all.map(index => `${nameOf(index)}\n`).join("")),
    exit(code) { child.emit("exit", code, null); child.emit("close", code, null); },
    pass: ms => { clock += ms; } };
}

test("names that come while a piece is read wait for it, and each is answered in the order it came",
  { timeout: LIMIT }, async () => {
    const { said, name, held, namedAt, pass } = runOf();
    name(1, 2, 3);
    name(4);
    await turn();
    assert.deepEqual(said, ["read 1 before 2"]);
    pass(700);
    held.get(1).publish();
    await turn();
    assert.deepEqual(said.slice(1), ["published 1", "read 2 before 3"]);
    held.get(2).publish();
    await turn();
    assert.deepEqual(said.slice(3), ["published 2", "read 3 before 4"]);
    assert.deepEqual([namedAt.get(2), namedAt.get(3)], [1000, 1000], "a name is dated when it comes");
  });

test("a stop reaches the process at once, and what was closed before it is published after the piece being read",
  { timeout: LIMIT }, async () => {
    const { run, said, name, held, child, exit, pass, ends } = runOf();
    name(1, 2);
    name(3);
    run.stop("the viewer moved");
    assert.deepEqual([child.signals, run.isAlive, run.isStopping], [["SIGTERM"], false, true]);
    pass(30);
    name(4);
    exit(255);
    pass(700);
    await turn();
    assert.deepEqual(said, ["read 1 before 2"], "neither the flushed file nor the exit goes past the piece being read");
    held.get(1).publish();
    await turn();
    assert.deepEqual(said.slice(1), ["published 1", "read 2 before 3"]);
    held.get(2).publish();
    await turn();
    assert.deepEqual(said.slice(3), ["published 2", "read 3 before 4"], "the last piece closed before the stop is read against the flush");
    held.get(3).publish();
    await turn();
    assert.deepEqual(said.slice(5), ["published 3", "tail 4", "ended stopped reached 3"]);
    assert.deepEqual([ends[0].livedMs, ends[0].dyingMs], [30, 30], "the end is dated when the process ended");
  });

test("the end of the process waits for the pieces still to be answered, and the run counts as alive until then",
  { timeout: LIMIT }, async () => {
    const { run, said, name, held, child, exit, pass, ends } = runOf({ to: 2 });
    name(1, 2);
    pass(200);
    exit(0);
    pass(700);
    await turn();
    assert.deepEqual([said, run.isAlive, run.pause("ahead"), child.signals], [["read 1 before 2"], true, false, []]);
    held.get(1).publish();
    await turn();
    assert.deepEqual([said.slice(1), run.isAlive], [["published 1", "read 2"], true]);
    held.get(2).publish();
    await turn();
    assert.deepEqual(said.slice(3), ["published 2", "ended complete reached 2"]);
    assert.equal(ends[0].livedMs, 200);
  });

test("the end of the process waits for a file that is not published while it is read", { timeout: LIMIT }, async () => {
  const { said, name, tails, exit } = runOf({ to: 2, plain: () => true, holdsTail: true });
  name(1, 2);
  name(3);
  exit(0);
  await turn();
  assert.equal(said.at(-1), "tail 3");
  tails[0]();
  await turn();
  assert.equal(said.at(-1), "ended complete reached 2");
});

test("a process error that comes while a piece is read ends the run after that piece", { timeout: LIMIT }, async () => {
  const { said, name, held, child } = runOf();
  name(1, 2);
  child.emit("error", new Error("the process failed"));
  await turn();
  assert.deepEqual(said, ["read 1 before 2"]);
  held.get(1).publish();
  await turn();
  assert.deepEqual(said.slice(1), ["published 1", "ended failed reached 1"]);
});

test("a piece refused after a stop is not published and the run ends as stopped", { timeout: LIMIT }, async () => {
  const { run, said, name, held, exit, warnings } = runOf();
  name(1, 2);
  run.stop("the viewer moved");
  held.get(1).refuse(new Error("not whole"));
  exit(255);
  await turn();
  held.get(2)?.publish();
  await turn();
  assert.deepEqual(said, ["read 1 before 2", "read 2", "published 2", "ended stopped reached 0"]);
  assert.ok(warnings.some(line => line.includes(`${nameOf(1)} closed before the stop is not published`)), warnings.join("\n"));
});

test("a piece refused while the run goes on ends it as a publication failure, and what waited is not published",
  { timeout: LIMIT }, async () => {
    const { said, name, held, child, exit, ends } = runOf();
    name(1, 2, 3);
    held.get(1).refuse(new Error("not whole"));
    await turn();
    assert.deepEqual([child.signals, said], [["SIGTERM"], ["read 1 before 2"]]);
    exit(255);
    await turn();
    assert.equal(ends.length, 1);
    assert.match(said.at(-1), /^ended publication.failed/);
    assert.equal(said.length, 2);
  });

test("a neighbour published while a piece is read is the one the piece is judged against", { timeout: LIMIT }, async t => {
  const piece = closedPiece(100_000);
  // One second after the cut the two pieces share.
  const neighbour = closedPiece(96, { first: piece.end + 1000 });
  const { store, publish, lines, close } = closedRun(t, piece);
  const name = "making-9-00002.mp4";
  setImmediate(() => {
    writeFileSync(path.join(store.directoryFor(KEY, fmp4Format), name), neighbour.bytes);
    publish(KEY, name, fmp4Format, {});
  });
  await assert.rejects(async () => close(), { code: "ERR_INCOMPLETE_MEDIA" });
  assert.ok(lines.some(line => line.includes("not publishing piece 1") && line.includes("neighbor=#2")), lines.join("\n"));
  assert.equal(store.pathOf(KEY, 1), null);
});

/** A proved piece published once, with what the store was given for it. */
async function publishedPiece(t) {
  const piece = closedPiece(96);
  const made = closedRun(t, piece);
  assert.equal(await made.close(), SERVED);
  return { ...made, piece, given: made.published[0] };
}

/** The product's format, counting how often its samples are read. */
function countedFormat() {
  const format = { ...fmp4Format }, counted = { format, reads: 0 };
  for (const reader of ["readCopySamples", "pictureSampleSteps"]) {
    const own = fmp4Format[reader];
    if (own) format[reader] = function (...given) { counted.reads += 1; return own.apply(this, given); };
  }
  return counted;
}

/** A store of its own, with the piece's closed file written under its working name. */
function otherStore(t, given, bytes = given.raw) {
  const root = mkdtempSync(path.join(os.tmpdir(), "ttv-turns-store-"));
  const store = new SegmentStore({ root, logger: { info() {}, warn() {} } });
  t.after(() => { store.dropAll("the check is over"); rmSync(root, { recursive: true, force: true }); });
  const directory = store.directoryFor(KEY, fmp4Format);
  const write = written => writeFileSync(path.join(directory, given.name), written);
  write(bytes);
  return { store, directory, write };
}

test("the store publishes a proved piece without reading its samples", { timeout: LIMIT }, async t => {
  const { given } = await publishedPiece(t);
  const { store } = otherStore(t, given);
  const counted = countedFormat();
  assert.equal(store.publish(KEY, given.name, counted.format, { mediaRanges: given.read.mediaRanges }), SERVED);
  assert.deepEqual(store.mediaRangesOf(KEY, 1).tracks, given.read.mediaRanges.tracks);
  assert.equal(counted.reads, 0, "the samples were read by the store");
});

test("other bytes under the record of a piece are refused, and the piece served before stays", { timeout: LIMIT }, async t => {
  const { given } = await publishedPiece(t);
  const { store, directory, write } = otherStore(t, given);
  const read = { mediaRanges: given.read.mediaRanges };
  assert.equal(store.publish(KEY, given.name, fmp4Format, read), SERVED);
  const served = readFileSync(path.join(directory, SERVED));
  write(Buffer.concat([given.raw, box("free", Buffer.from("other"))]));
  assert.equal(store.publish(KEY, given.name, fmp4Format, read), null);
  assert.deepEqual(readFileSync(path.join(directory, SERVED)), served);
  assert.equal(store.pathOf(KEY, 1), path.join(directory, SERVED));
});

test("a store started over a proved piece reads its samples, and refuses it when they do not agree with the record",
  { timeout: LIMIT }, async t => {
    const { given, store, root } = await publishedPiece(t);
    const started = () => {
      const counted = countedFormat();
      const fresh = new SegmentStore({ root, logger: { info() {}, warn() {} } });
      fresh.adoptWhatSurvived(key => key === KEY ? counted.format : null);
      return { piece: fresh.pathOf(KEY, 1), reads: counted.reads };
    };
    const agreeing = started();
    assert.equal(agreeing.piece, store.pathOf(KEY, 1));
    assert.ok(agreeing.reads > 0, "the samples were not read");
    // A record whose own checksums hold, of a range that ends one tick after the samples do.
    const directory = store.directoryFor(KEY, fmp4Format);
    const sidecar = path.join(directory, (await readdir(directory)).find(file => file.endsWith(".copy-proof.json")));
    const record = JSON.parse(readFileSync(sidecar, "utf8"));
    record.last = String(BigInt(record.last) + 1n);
    record.checksum = recordChecksum(record);
    writeFileSync(sidecar, JSON.stringify(record));
    writeFileSync(path.join(directory, SERVED), fmp4Format.sealCopyProof(given.raw, record.checksum));
    assert.equal(started().piece, null);
  });

test("work that ends before its first stop is answered in the caller's turn, longer work in turns",
  { timeout: LIMIT }, async () => {
    assert.equal(turns.inTurns((function* () { return 5; })()), 5);
    let taken = 0;
    const answer = turns.inTurns((function* () { yield; yield; return 6; })(), async () => { taken += 1; });
    assert.ok(answer instanceof Promise);
    assert.deepEqual([await answer, taken], [6, 2]);
    assert.throws(() => turns.inTurns((function* () { throw new Error("read at once"); })()), /read at once/);
    await assert.rejects(turns.inTurns((function* () { yield; throw new Error("read later"); })()), /read later/);
    assert.equal(turns.atOnce((function* () { yield; yield; return 7; })()), 7);
  });

test("the order of samples is that of a stable sort, with a stop at least after each 4096", { timeout: LIMIT }, async () => {
  const { SampleTimes } = await import("../../services/encode/segment-formats/SampleTimes.js");
  for (const [count, kinds] of [[0, 1], [1, 1], [2, 1], [BETWEEN_STOPS, 7], [BETWEEN_STOPS + 1, 1000], [20_000, 1_000_000_000], [20_000, 1]]) {
    let seed = 7;
    const starts = Array.from({ length: count }, () => { seed = (seed * 16807) % 2147483647; return seed % kinds; });
    const times = new SampleTimes();
    for (const start of starts) times.add(BigInt(start), 1, 1);
    const steps = times.inPresentationOrder();
    let stops = 0, step = steps.next();
    while (!step.done) {
      stops += 1;
      step = steps.next();
    }
    assert.deepEqual([...step.value], starts.map((_, at) => at).sort((a, b) => starts[a] - starts[b]), `${count} samples`);
    assert.ok(stops >= Math.floor(count / BETWEEN_STOPS), `${stops} stops over ${count} samples`);
  }
});

test("the order of fewer than 4096 samples is given without a stop, that of 4096 with one, however much is in order already",
  { timeout: LIMIT }, async () => {
    const { SampleTimes } = await import("../../services/encode/segment-formats/SampleTimes.js");
    const stopsFor = starts => {
      const times = new SampleTimes();
      for (const start of starts) times.add(BigInt(start), 1, 1);
      return stopsOf(times.inPresentationOrder());
    };
    const inOrder = count => Array.from({ length: count }, (_, at) => at);
    // With the first pair the other way round the merges fill 4096 places, the last where two runs stand in order already.
    const onePair = count => [1, 0, ...inOrder(count).slice(2)];
    assert.deepEqual([stopsFor(onePair(BETWEEN_STOPS - 1)), stopsFor(onePair(BETWEEN_STOPS))], [0, 1]);
    // Turned round, every pair is merged.
    assert.equal(stopsFor(inOrder(BETWEEN_STOPS - 1).reverse()), 0);
    assert.ok(stopsFor(inOrder(BETWEEN_STOPS).reverse()) >= 1);
  });

test("a time outside the exact range of numbers is refused", { timeout: LIMIT }, async () => {
  const { SampleTimes } = await import("../../services/encode/segment-formats/SampleTimes.js");
  const times = new SampleTimes();
  times.add(2n ** 62n, 1, 1);
  assert.equal(times.startOf(0), 2n ** 62n);
  assert.throws(() => times.add(0n, 1, 1), RangeError);
  assert.throws(() => times.add(2n ** 62n, 2 ** 32, 1), RangeError);
});

/** Rejections nobody handled, kept for the check: the proxy's process stays up after one. */
function unhandledOf(t) {
  const reasons = [], others = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", reason => reasons.push(reason.message));
  t.after(() => {
    process.removeAllListeners("unhandledRejection");
    for (const listener of others) process.on("unhandledRejection", listener);
  });
  return reasons;
}

test("after an answer that throws, what waited behind it is answered", { timeout: LIMIT }, async t => {
  const reasons = unhandledOf(t);
  const { run, said, name, held, exit } = runOf({ tailThrows: true });
  name(1, 2);
  run.stop("the viewer moved");
  name(3);
  exit(255);
  held.get(1).publish();
  await turn();
  held.get(2).publish();
  await turn();
  assert.deepEqual(reasons, ["the file after the last cut could not be read"]);
  assert.deepEqual(said.slice(-3), ["published 2", "tail 3", "ended stopped reached 2"]);
});

test("a pause that comes while the files before it are read is no part of what the first name took",
  { timeout: LIMIT }, async () => {
    const { run, name, held, exit, pass, ends } = runOf({ to: 2 });
    pass(10);
    name(0, 1);
    pass(20);
    assert.equal(run.pause("ahead"), true);
    pass(500);
    assert.equal(run.resume("wanted"), true);
    held.get(0).publish();
    await turn();
    run.stop("the viewer moved");
    exit(255);
    held.get(1).publish();
    await turn();
    assert.deepEqual([ends[0].firstNamedMs, ends[0].firstNamedWallMs], [10, 10]);
  });

test("a run whose process ends while it is paused was stopped until then, not until its last file is answered",
  { timeout: LIMIT }, async () => {
    const { run, name, held, exit, pass, ends } = runOf({ to: 2 });
    name(1, 2);
    run.pause("ahead");
    pass(100);
    exit(255);
    pass(700);
    held.get(1).publish();
    await turn();
    assert.deepEqual([ends[0].stoppedMs, ends[0].livedMs], [100, 100]);
  });

test("an input said to be cut short after a stop was ordered does not hold back the piece closed before it",
  { timeout: LIMIT }, async () => {
    const { run, said, child, name, held, exit } = runOf();
    name(1, 2);
    run.stop("the viewer moved");
    child.stderr.emit("data", "Error during demuxing: Input/output error\n");
    held.get(1).publish();
    await turn();
    name(3);
    exit(255);
    held.get(2)?.publish();
    await turn();
    assert.deepEqual(said.slice(2), ["read 2 before 3", "published 2", "tail 3", "ended stopped reached 2"]);
  });

/** Copied from the original file: the input is one stretch, to the last number asked for. */
const originalTake = (_output, index, mayReach) => ({ kind: "result", fingerprint: String(index).padStart(64, "0"),
  originSeconds: index, bytes: 1, original: true, to: mayReach, tracks: [],
  sources: [{ fileIndex: 0, timeShiftSeconds: 0,
    input: { original: true, demuxer: "matroska", from: index, selections: [{ index: 0, track: { type: "video" } }] } }],
  release() {}, stream: async function* () {} });

/** The endings of the manager's runs, as they come. */
function endingsOf(t, manager) {
  const ended = [], noteRunEnded = manager.encodeRuns.noteRunEnded;
  t.mock.method(manager.encodeRuns, "noteRunEnded", function (...given) {
    ended.push(given[2].ending);
    return noteRunEnded.apply(this, given);
  });
  return ended;
}

/** The run's encoder closes the file of piece `index` with these bytes and names it. */
function closeFile(store, run, index, bytes) {
  const name = `making-${run.makingTag}-${String(index).padStart(5, "0")}.mp4`;
  writeFileSync(path.join(store.directoryFor(KEY, fmp4Format), name), bytes);
  run.process.stdio[3].emit("data", `${name}\n`);
}

/** The mark of the keyframe at `second`; the pictures shown before it are numbered on from it. */
const keyframeAt = second => 0xc0de0000 + second * 0x10000;

/** A file that begins with the keyframe at `second`, the three pictures shown before it, and `more` pictures after it. */
const fileAt = (second, more, leading = keyframeAt(second) + 1) => decodedPiece([{ shown: second * 1000, mark: keyframeAt(second) },
  ...shownFrom(second * 1000 - 120, 3, leading), ...shownFrom(second * 1000 + 40, more, keyframeAt(second) + 0x100)]);

/** What the run's readings of its unpublished files answer. */
function readingsOf(run) {
  const readings = [], own = run.onTail;
  run.onTail = name => {
    const reading = own(name);
    readings.push(reading);
    return reading;
  };
  return readings;
}

/** The files both runs flush are read from the same turn on. */
for (const [longer, more, order] of [["#2", [20_000, 10_000], [4, 2]], ["#4", [10_000, 20_000], [2, 4]]]) {
  test(`two runs of one output read their unpublished files at once, that of ${longer} longer, and the pictures of both are kept`,
    { timeout: LIMIT }, async t => {
      const { manager, store, lines, start } = encoding(t, { from: 1, to: 2, take: originalTake, boundaries: [0, 1, 2, 3, 4, 5, 6] });
      const ended = endingsOf(t, manager);
      // Each hand-back of the thread is then taken, so the longer file is the one read last.
      t.mock.method(performance, "now", () => 0);
      const before = [start(1, 1), start(3, 3)], read = [];
      // Stopped first: the file each flushes is not published, only read.
      for (const run of before) run.stop("the viewer moved");
      for (const [at, index] of [2, 4].entries()) {
        const readings = readingsOf(before[at]);
        closeFile(store, before[at], index, fileAt(index, more[at]));
        assert.ok(readings[0] instanceof Promise, `the file of #${index} is read in turns`);
        readings[0].then(() => read.push(index));
      }
      await until(() => ended.length === 2, "the ends of the two runs");
      assert.deepEqual(read, order);

      const after = [start(2, 2), start(4, 4)];
      for (const [at, index] of [2, 4].entries()) {
        closeFile(store, after[at], index, fileAt(index, 24, keyframeAt(index) + 0x201));
        after[at].stop("the check is over");
      }
      await until(() => ended.length === 4, "the ends of the runs after them");
      for (const index of [2, 4]) {
        const served = readFileSync(store.pathOf(KEY, index));
        assert.deepEqual([1, 3, 0x201, 0x203].map(mark => served.includes(marked(keyframeAt(index) + mark))),
          [true, true, false, false], `the pictures before the keyframe of #${index} are those of the run before\n${lines.join("\n")}`);
      }
    });
}

test("what is read of an unpublished file for an output forgotten meanwhile is not kept",
  { timeout: LIMIT }, async t => {
    const { manager, store, lines, start, register } = encoding(t, { from: 1, to: 2, take: originalTake });
    const ended = endingsOf(t, manager);
    const before = start(1, 1);
    const readings = readingsOf(before);
    // Past the run's last cut, with no piece waiting for its name: its reading begins in this turn, and it is never published.
    closeFile(store, before, 2, fileAt(2, 10_000));
    assert.ok(readings[0] instanceof Promise, "the file is still being read");
    const gone = manager.outputs.get(OUTPUT);
    manager.outputs.delete(OUTPUT);
    manager.encodeRuns.forgetEncodingOfGone(gone);
    await readings[0];
    // An output of the same address comes before the run of the one that is gone has ended.
    register("6040000000000002");
    before.stop("the output is gone");
    await until(() => ended.length === 1, "the end of the run");

    const after = start(2, 2);
    closeFile(store, after, 2, fileAt(2, 24, keyframeAt(2) + 0x201));
    after.stop("the check is over");
    await until(() => ended.length === 2, "the end of the second run");
    const served = readFileSync(store.pathOf(KEY, 2));
    assert.deepEqual([1, 3].map(mark => served.includes(marked(keyframeAt(2) + mark))), [false, false],
      `the pictures the run of the output that is gone had read\n${lines.join("\n")}`);
  });

test("what is read of an unpublished file for a piece made meanwhile is not kept", { timeout: LIMIT }, async t => {
  // The piece each input is taken from.
  const taken = [], take = (output, index, mayReach) => {
    taken.push(index);
    return originalTake(output, index, mayReach);
  };
  const { manager, store, lines, start } = encoding(t, { from: 1, to: 2, take, readsOriginal: true });
  const ended = endingsOf(t, manager);
  const before = start(1, 1);
  const readings = readingsOf(before);
  closeFile(store, before, 2, fileAt(2, 10_000));
  assert.ok(readings[0] instanceof Promise, "the file is still being read");
  // Pieces 1 and 2 are published as another run would publish them.
  for (const [index, bytes] of [[1, decodedPiece(shownFrom(1000, 25, 0xc0de0001))], [2, fileAt(2, 24)]]) {
    const name = `making-9-0000${index}.mp4`;
    writeFileSync(path.join(store.directoryFor(KEY, fmp4Format), name), bytes);
    assert.ok(store.publish(KEY, name, fmp4Format, {}), lines.join("\n"));
  }
  await readings[0];
  before.stop("the viewer moved");
  await until(() => ended.length === 1, "the end of the run");
  store.remove(KEY, 2, "the check takes it away");
  // Nothing is known of the pictures before its keyframe: a run there reads from the keyframe before, of the piece made.
  taken.length = 0;
  start(2, 2);
  assert.equal(taken[0], 1);
});

/** The names of the piece and of the file after it, as the encoder says them; that file is on the disk. */
function namePiece({ store, run, name }, piece) {
  const after = `making-${run.makingTag}-00002.mp4`;
  writeFileSync(path.join(store.directoryFor(KEY, fmp4Format), after), closedPiece(2, { first: piece.end }).bytes);
  run.process.stdio[3].emit("data", `${name}\n${after}\n`);
}

/** By the design, a piece of fewer than {@link BETWEEN_STOPS} samples is read in one stretch. */
for (const [what, count, shape] of [
  ["4095 pictures in the order I P B P B", BETWEEN_STOPS - 1, {}],
  ["4095 pictures with three B pictures after each P", BETWEEN_STOPS - 1, { between: 3 }],
  ["400 pictures, a fragment each", 400, { each: true }]
]) {
  for (const proof of [true, false]) {
    test(`a piece of ${what}, ${proof ? "with" : "without"} a proof, is published in the turn of its name`,
      { timeout: LIMIT }, async t => {
        const piece = closedPiece(count, shape);
        const made = closedRun(t, piece, { proof });
        namePiece(made, piece);
        const inTheTurn = made.published.length;
        await until(() => made.published.length === 1, "the publication");
        assert.equal(inTheTurn, 1);
      });
  }
}

test("a piece of 3000 boxes is published in the turn of its name, however often they are walked", { timeout: LIMIT }, async t => {
  // At the top level, where every walk over a piece's boxes meets them.
  const piece = closedPiece(96);
  piece.bytes = Buffer.concat([piece.bytes, ...Array.from({ length: 3000 }, () => box("free", Buffer.alloc(0)))]);
  const made = closedRun(t, piece);
  namePiece(made, piece);
  const inTheTurn = made.published.length;
  await until(() => made.published.length === 1, "the publication");
  assert.equal(inTheTurn, 1);
});

for (const proof of [true, false]) {
  test(`a piece of 4096 pictures shown in another order than decoded, ${proof ? "with" : "without"} a proof, is read in turns`,
    { timeout: LIMIT }, async t => {
      const piece = closedPiece(BETWEEN_STOPS);
      const made = closedRun(t, piece, { proof });
      namePiece(made, piece);
      assert.equal(made.published.length, 0);
      await until(() => made.published.length === 1, "the publication");
    });
}

test("the leading pictures a stopped run flushes end the piece before them, and begin the first piece of the run that starts there",
  { timeout: LIMIT }, async t => {
    const { manager, store, lines, start } = encoding(t, { from: 1, to: 2, take: originalTake });
    const ended = endingsOf(t, manager);
    // The keyframe of piece 2 and the three pictures shown before it, which only a run that read the group before can make.
    const keyframe = { shown: 2000, mark: 0xc0de0100 };
    const piece = (index, run, bytes) => closeFile(store, run, index, bytes);

    const before = start(1, 2);
    piece(1, before, decodedPiece(shownFrom(1000, 22, 0xc0de0001)));
    before.stop("the viewer moved");
    // Longer than one part of a reading, so the file is read in turns.
    piece(2, before, decodedPiece([keyframe, ...shownFrom(1880, 3, 0xc0de0101), ...shownFrom(2040, 10_000, 0xc0de1000)]));
    await until(() => ended.length === 1, "the end of the stopped run");
    assert.deepEqual(store.mediaRangesOf(KEY, 1)?.tracks[0].ranges.map(({ start: at, end }) => [at, end]), [[1000n, 1880n]],
      lines.join("\n"));

    const after = start(2, 2);
    piece(2, after, decodedPiece([keyframe, ...shownFrom(1880, 3, 0xc0de0201), ...shownFrom(2040, 99, 0xc0de1000)]));
    after.stop("the check is over");
    await until(() => ended.length === 2, "the end of the second run");
    assert.deepEqual(store.mediaRangesOf(KEY, 2)?.tracks[0].ranges.map(({ start: at, end }) => [at, end]), [[1880n, 6000n]],
      lines.join("\n"));
    const served = readFileSync(store.pathOf(KEY, 2));
    assert.deepEqual([0xc0de0101, 0xc0de0103, 0xc0de0201, 0xc0de0203].map(mark => served.includes(marked(mark))),
      [true, true, false, false], "the pictures before the keyframe are those of the run before");
  });

test("an input known to be cut short when a stop is ordered holds back the piece closed before it", { timeout: LIMIT }, async () => {
  const { run, said, child, name, exit } = runOf({ plain: () => true });
  name(1);
  child.stderr.emit("data", "Error during demuxing: Input/output error\n");
  run.stop("the viewer moved");
  name(2);
  exit(255);
  await turn();
  assert.deepEqual(said, ["tail 2", "ended stopped reached 0"]);
});

test("after a refused publication nothing more is read of what had come", { timeout: LIMIT }, async () => {
  const { said, name, held } = runOf({ to: 1 });
  name(1, 2);
  held.get(1).refuse(new Error("not whole"));
  await turn();
  assert.deepEqual(said, ["read 1 before 2"]);
});

test("the end of the process waits for a file flushed by a stop while it is read", { timeout: LIMIT }, async () => {
  const { run, said, name, tails, exit } = runOf({ plain: () => true, holdsTail: true });
  name(1);
  run.stop("the viewer moved");
  name(2);
  exit(255);
  await turn();
  assert.equal(said.at(-1), "tail 2");
  tails[0]();
  await turn();
  assert.equal(said.at(-1), "ended stopped reached 1");
});

test("the last piece named before a stop is the run's last proven one, however late it is published, and no later one",
  { timeout: LIMIT }, async () => {
    const { run, name, held, exit, ends } = runOf();
    name(1, 2);
    run.stop("the viewer moved");
    held.get(1).publish();
    await turn();
    name(3);
    exit(255);
    held.get(2).publish();
    await turn();
    assert.deepEqual([ends[0].reached, ends[0].provenName], [2, "segment-00001.mp4"]);
  });

/** A chain of `setImmediate`, each link a turn the rest of the thread had; `others.links` is how many there were. */
function otherWork(t) {
  const others = { links: 0, on: true };
  const link = () => { if (others.on) { others.links += 1; setImmediate(link); } };
  setImmediate(link);
  t.after(() => { others.on = false; });
  return others;
}

test("the pieces beside one being judged are read in turns before the verdict, where the store has not read them",
  { timeout: LIMIT }, async t => {
    const piece = closedPiece(96, { sound: 1 });
    const { store, publish, close, lines } = closedRun(t, piece, { sound: true });
    const beside = [closedPiece(1000, { each: true, sound: 1, first: 0 }), closedPiece(4000, { each: true, sound: 1, first: piece.end })];
    for (const [at, neighbour] of [0, 2].map((index, i) => [index, beside[i]])) {
      const name = `making-9-${String(at).padStart(5, "0")}.mp4`;
      writeFileSync(path.join(store.directoryFor(KEY, fmp4Format), name), neighbour.bytes);
      publish(KEY, name, fmp4Format, {});
    }
    // Each hand-back of the thread is then taken, whatever the machine measures.
    t.mock.method(performance, "now", () => 0);
    const others = otherWork(t), turnsOf = new Map(), own = fmp4Format.mediaRangeSteps;
    t.mock.method(fmp4Format, "mediaRangeSteps", function* (bytes, context) {
      const began = others.links;
      const ranges = yield* own.call(this, bytes, context);
      turnsOf.set(bytes.length, others.links - began);
      return ranges;
    });
    assert.equal(await close(), SERVED, lines.join("\n"));
    assert.deepEqual(beside.map(neighbour => turnsOf.get(neighbour.bytes.length) > 0), [true, true], JSON.stringify([...turnsOf]));
  });

test("the line of a published piece says in how many parts it was read, and nothing where it was read at once",
  { timeout: LIMIT }, async t => {
    t.mock.method(performance, "now", () => 0);
    const large = closedRun(t, closedPiece(100_000));
    large.watch();
    assert.equal(await large.close(), SERVED);
    const line = large.lines.find(said => said.includes("#1 written by the encoder"));
    // One turn of other work between each two parts.
    assert.ok(line.endsWith(`, read in ${large.published[0].links + 1} parts`), `${large.published[0].links} turns: ${line}`);
    const small = closedRun(t, closedPiece(96));
    assert.equal(small.close(), SERVED);
    assert.doesNotMatch(small.lines.find(said => said.includes("#1 written by the encoder")), /read in/);
  });

/** A store of its own with nothing in it, and the publication of a piece under the number 2. */
function emptyStore(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "ttv-turns-store-"));
  const store = new SegmentStore({ root, logger: { info() {}, warn() {} } });
  t.after(() => { store.dropAll("the check is over"); rmSync(root, { recursive: true, force: true }); });
  const directory = store.directoryFor(KEY, fmp4Format);
  return { store, put(piece) {
    writeFileSync(path.join(directory, "making-9-00002.mp4"), piece.bytes);
    assert.equal(store.publish(KEY, "making-9-00002.mp4", fmp4Format, {}), "segment-00002.mp4");
  } };
}

test("the ranges read in steps of a piece that was replaced meanwhile are not those of the one in its place",
  { timeout: LIMIT }, t => {
    const { store, put } = emptyStore(t);
    put(closedPiece(20_000));
    const steps = store.mediaRangeSteps(KEY, 2);
    assert.equal(steps.next().done, false);
    put(closedPiece(96, { first: 5000 }));
    assert.equal(turns.atOnce(steps), undefined);
    assert.equal(store.mediaRangesOf(KEY, 2).tracks[0].ranges[0].start, 5000n);
  });

test("the ranges kept of a proved piece do not serve for other bytes under its record", { timeout: LIMIT }, async t => {
  const { given, store } = await publishedPiece(t);
  const { checksum } = given.read.mediaRanges.copyBoundaryProof;
  writeFileSync(store.pathOf(KEY, 1), fmp4Format.sealCopyProof(Buffer.concat([given.raw, box("free", Buffer.from("other"))]), checksum));
  assert.equal(store.pathOf(KEY, 1), null);
});

test("of several pictures that differ from those of the input the first is named", { timeout: LIMIT }, () => {
  const piece = closedPiece(16);
  const actual = turns.atOnce(fmp4Format.pictureSampleSteps(piece.bytes, { expectedCount: 16, withRanges: true }));
  const samples = [...actual.samples].filter(sample => sample !== null);
  samples[3] = { ...samples[3], sync: true };
  samples[7] = { ...samples[7], start: samples[7].start + 500n };
  assert.equal(turns.atOnce(proofs.copyBoundaryProofSteps(piece.bytes, evidenceOf(piece, "7", KEY), { ...actual, samples })).reason,
    "copy-boundary-sample-sync");
});
