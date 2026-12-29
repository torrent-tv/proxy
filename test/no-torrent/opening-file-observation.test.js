import assert from "node:assert/strict";
import { test } from "node:test";
import { createActualTrace, validateActualTrace } from "../../contract/envelope.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { KeyframeTables } from "../../services/media/KeyframeTables.js";
import { ProbeRequests } from "../../services/media/ProbeRequests.js";
import { SegmentSourceRanges } from "../../services/media/SegmentSourceRanges.js";
import { segmentReading } from "../../services/media/segment-reading.js";
import { MediaReadParams } from "../../services/server/MediaReadParams.js";
import { PlaybackResolution } from "../../services/torrent/PlaybackResolution.js";
import { DownloadMaps } from "../../services/viewer/DownloadMaps.js";

const logger = { info() {}, warn() {}, error() {} };
const sourceKey = "retained-file";
const file = { sourceKey, fileIndex: 0 };
const context = (request, revision = 1) => Object.freeze({
  page: "page", action: "open", revision, consumer: "viewer", generation: 1, request
});

function recording() {
  const rows = [];
  let tick = 0;
  const now = () => tick;
  const stream = createActualTrace({ producer: "proxy", incarnation: "file-observer", now, emit: row => rows.push(row) });
  return { rows, openingTrace: { stream, now }, clock: now, at: value => { tick = value; } };
}

function openingRows(rows, type, row) {
  const found = rows.filter(value => value.event === type && (!row || value.row === row));
  for (const value of found) assert.equal(validateActualTrace(value), null, JSON.stringify(value));
  return found;
}

async function compete(traced) {
  const { rows, openingTrace, at } = recording();
  const orchestrator = new ContainerOrchestrator();
  const firstEntered = Promise.withResolvers();
  const firstDone = Promise.withResolvers();
  const exactEntered = Promise.withResolvers();
  const exactDone = Promise.withResolvers();
  const order = [];
  const trackList = [{ type: "video" }];
  orchestrator.cache.set(`${sourceKey}:0`, {
    readTracks: async () => { throw new Error("the owner already holds the table"); },
    readPacketIndex: async interval => {
      order.push(interval.label);
      if (interval.label === "active") {
        firstEntered.resolve();
        await firstDone.promise;
      }
      if (interval.label === "exact") {
        exactEntered.resolve();
        await exactDone.promise;
      }
      return { prepareAudioDependencies: async () => {} };
    }
  });
  orchestrator.tracks.set(`${sourceKey}:0`, trackList);
  const input = (label, extra) => ({ ...file, requestId: label, fileSize: 64, readRange: async () => Buffer.alloc(0),
    ...(traced ? { openingTrace, openingContext: context(label) } : {}), ...extra });
  const queued = (label, from, to, rank, signal) => orchestrator.inspect(input(label, { signal,
    packetInterval: { from, to, label }, readPriority: { rank, serves: from, from, to } }), "packets");

  at(10);
  const active = queued("active", 0, 0, 150);
  await firstEntered.promise;
  at(11);
  const extension = queued("extension", 10, 20, 100);
  at(12);
  const exact = queued("exact", 10, 10, 100);
  at(13);
  const abort = new AbortController();
  const cancelled = queued("withdrawn", 11, 12, 200, abort.signal);
  at(14);
  const table = await orchestrator.inspect(input("held-tracks"), "tracks");
  assert.equal(table.value, trackList, "retained table answers before the lock is released");
  at(15);
  abort.abort();
  assert.equal((await cancelled).reason, "request-obsolete");
  assert.deepEqual(order, ["active"]);

  at(20);
  firstDone.resolve();
  await active;
  await exactEntered.promise;
  at(28);
  exactDone.resolve();
  await Promise.all([exact, extension]);
  return { rows, order };
}

test("actual file queue traces the predecessor, grant and service without changing read priority", { timeout: 5000 }, async () => {
  const [untraced, traced] = await Promise.all([compete(false), compete(true)]);
  assert.deepEqual(traced.order, ["active", "exact", "extension"]);
  assert.deepEqual(traced.order, untraced.order);
  assert.deepEqual(untraced.rows, []);
  const queue = openingRows(traced.rows, "opening-op", "ReadQueue");
  const exact = queue.find(row => row.phase === "queue" && row.at === 12);
  assert.ok(exact, "record the exact read joining the queue at 12");
  assert.equal(exact.reason, "lock-occupied");
  assert.ok(exact.predecessor, "the concrete active read is the predecessor");
  const knownPredecessor = traced.rows.find(row => row.event === "opening-op" && row.op === exact.predecessor && row.at === 10);
  assert.ok(knownPredecessor, "no phantom predecessor");
  const acquire = queue.find(row => row.op === exact.op && row.phase === "acquire");
  const release = queue.find(row => row.op === exact.op && row.phase === "release");
  assert.equal(acquire?.at, 20);
  assert.equal(release?.at, 28);
  const reader = openingRows(traced.rows, "opening-op", "P2").filter(row => row.statement === "packets");
  const service = reader.find(row => row.phase === "start" && row.at === 20);
  assert.ok(service, "service starts only after the actual grant");
  assert.equal(reader.find(row => row.op === service.op && row.phase === "end")?.at, 28);
});

test("cancelled queued reads never acquire a lock and held tracks are proof from the returned table", { timeout: 5000 }, async () => {
  const { rows } = await compete(true);
  const queue = openingRows(rows, "opening-op", "ReadQueue");
  const withdrawn = queue.find(row => row.phase === "queue" && row.at === 13);
  assert.ok(withdrawn, "track a waiting logical read before it is cancelled");
  assert.ok(queue.some(row => row.op === withdrawn.op && row.outcome === "cancelled" && row.at === 15));
  assert.ok(!queue.some(row => row.op === withdrawn.op && ["acquire", "start"].includes(row.phase)));
  const kept = openingRows(rows, "opening-cache", "P2").find(row => row.statement === "tracks" && row.kind === "statement");
  assert.deepEqual([kept?.cache, kept?.proof, kept?.at], ["hit", "answer-returned", 14]);
});

test("a joined keyframe read is not a cache hit until the concrete table is returned", { timeout: 5000 }, async () => {
  const { rows, openingTrace, at } = recording();
  const scan = Promise.withResolvers();
  let reads = 0;
  const owner = new KeyframeTables({ openingTrace, logger, readTable: () => { reads++; return scan.promise; } });
  at(21);
  const first = owner.read({ ...file, openingContext: context("first") });
  at(22);
  const second = owner.read({ ...file, openingContext: context("second") });
  const whilePending = rows.slice();
  at(28);
  scan.resolve({ times: [0, 2, 4], format: "avi", copyable: true });
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a, b);
  assert.equal(a.count, 3);

  at(31);
  assert.equal(await owner.read({ ...file, openingContext: context("third") }), a);
  assert.equal(reads, 1);
  const pendingFacts = openingRows(whilePending, "opening-cache", "P5");
  assert.ok(pendingFacts.some(row => row.kind === "keyframes" && row.cache === "joined" && row.proof === "pending-promise"),
    "the second requester joins the one pending read");
  assert.ok(!pendingFacts.some(row => row.cache === "hit"));
  const attachments = openingRows(rows, "opening-link", "P5").filter(row => row.phase === "attach" && ["first", "second"].includes(row.request));
  assert.equal(attachments.length, 2);
  assert.equal(new Set(attachments.map(row => row.op)).size, 1);
  assert.equal(new Set(attachments.map(row => row.edge)).size, 2);
  assert.ok(openingRows(rows, "opening-cache", "P5").some(row => row.kind === "keyframes" && row.cache === "hit" && row.proof === "answer-returned" && row.at === 31));
});

test("overlapping strict held reads credit twelve bytes for that file without crediting a short read", { timeout: 5000 }, async () => {
  const { rows, openingTrace, at } = recording();
  const owner = new ContainerOrchestrator();
  const asked = [];
  const bytes = Buffer.alloc(24);
  bytes.write("RIFF", 0);
  bytes.write("AVI ", 8);
  let onFileRead = () => undefined;
  const metadata = new MediaReadParams({
    openingTrace, heldFile: (_key, fileIndex) => ({
      length: bytes.length, name: "private-fixture.avi", offset: 0, portionBytes: 16,
      noteVideo() {}, async readHeld(first, last) {
        asked.push([fileIndex, first, last]);
        onFileRead(fileIndex, first, last);
        return last === 19 ? bytes.subarray(first, first + 2) : bytes.subarray(first, last + 1);
      }
    }),
    packetMemory: () => null, observeWait() {}, formatOf: () => "avi", learnKeyframes() {},
    reads: { revision: () => 1, memoryRevision: () => 1, record: () => false },
    maps: { epoch: () => 1, metadata: async () => {} },
    logger
  });
  const same = requestId => metadata.paramsFor({ ...file, requestId, openingContext: context(requestId) });
  at(1);
  const params = await same("sniff");
  const container = await owner.getContainer(params);
  assert.ok(container, "a real factory retains the strict held reader");
  const boundary = rows.length;
  asked.length = 0;
  const early = Promise.withResolvers();
  let reads = 0;
  const alreadyReturned = [];
  container.readTracks = async () => {
    const read = async (label, first, last) => {
      const buf = await container.readRange(first, last);
      alreadyReturned.push(label);
      return buf;
    };
    return Promise.all([read("low", 0, 7), read("high", 4, 11)]).then(async bytesByRequest => {
      assert.deepEqual(bytesByRequest.map(value => value.length), [8, 8]);
      await container.readRange(12, 19);
      return [];
    });
  };
  onFileRead = (_fileIndex, first) => {
    if (++reads === 2) early.resolve();
    if (first === 12) at(29);
  };
  at(21);
  const resultPromise = owner.inspect(await same("tracks"), "tracks");
  await early.promise;
  at(28);
  const result = await resultPromise;
  assert.equal(result.kind, "needs-ranges");
  assert.deepEqual(result.ranges, [[12, 19]]);
  assert.deepEqual(asked, [[0, 0, 7], [0, 4, 11], [0, 12, 19]]);
  assert.deepEqual(alreadyReturned.sort(), ["high", "low"]);

  const observed = openingRows(rows.slice(boundary), "opening-range", "P2");
  const accepted = observed.filter(row => row.kind === "completed");
  assert.ok(accepted.length > 0, "the retained read callback observes the current statement's actual accepted bytes");
  assert.equal(new Set(accepted.map(row => row.file)).size, 1);
  const positions = new Set(accepted.flatMap(row => row.intervals.flatMap(([low, high]) => Array.from({ length: high - low }, (_, i) => low + i))));
  assert.deepEqual([...positions].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.ok(observed.some(row => row.kind === "missing" && row.intervals.some(([low, high]) => low === 12 && high === 20)));
  const measurements = openingRows(rows.slice(boundary), "opening-work", "P2").filter(row => row.unit === "bytes" && row.provenance === "measured");
  assert.ok(measurements.length > 0);
  assert.equal(measurements.at(-1).done, 12);
  assert.equal(measurements.at(-1).total, undefined);
  assert.equal(measurements.at(-1).remaining, undefined);
});

test("probe retries wake only on changed held bytes, with no scheduled due", { timeout: 5000 }, async () => {
  const { rows, openingTrace, at } = recording();
  const publications = [];
  const probes = new ProbeRequests({ openingTrace, publish: async value => { publications.push(value.result.kind); } });
  let calls = 0;
  const accepted = { streams: [{ codec_type: "video" }], packets: [] };
  const read = { ...file, openingContext: context("probe-request"), statement: "ffprobe:packets",
    probe: async ({ requestId, signal }) => {
      if (++calls === 1) {
        assert.equal(probes.needs(requestId, 5, 9), true);
        assert.equal(signal.aborted, true);
        throw new DOMException("bytes missing", "AbortError");
      }
      return accepted;
    } };
  at(30);
  const first = await probes.read(read);
  assert.equal(first.kind, "needs-ranges");
  assert.deepEqual(first.ranges, [[5, 9]]);
  assert.equal((await probes.read(read)).kind, "needs-ranges");
  assert.equal(calls, 1);
  const pending = rows.slice();

  at(55);
  probes.bytesChanged(sourceKey, 1);
  assert.equal(calls, 1, "an unrelated file does not retry this probe");
  probes.bytesChanged(sourceKey, 0);
  const resolved = await probes.read(read);
  assert.equal(resolved.value, accepted);
  assert.equal(calls, 2);
  assert.deepEqual(publications, ["needs-ranges", "result"]);

  const wake = rows.filter(row => row.row === "X1" && ["opening-op", "opening-retry"].includes(row.event) && row.phase === "wake");
  assert.equal(wake.length, 1, "actual owner wake must be recorded once, not emitted by each waiter");
  assert.equal(wake[0].at, 55);
  assert.equal(wake[0].dueAt, undefined);
  assert.ok(!pending.some(row => row.row === "X1" && row.event === "opening-cache" && row.cache === "hit"),
    "same revision with missing bytes is still pending, not a held answer");
});

async function delayedDirectIndex({ refreshProjection = false, traced = true } = {}) {
  const { rows, openingTrace: trace, at, clock } = recording();
  const openingTrace = traced ? trace : null;
  const visits = [];
  const observeWait = (_source, kind, event) => {
    if (kind === "process" && event.process === "P4.1") visits.push({ ...event, at: clock() });
  };
  const trackList = [{ type: "video", trackNumber: 1, declaredIndex: 0 }];
  const reading = Promise.withResolvers();
  const started = Promise.withResolvers();
  const noted = [];
  const reads = [];
  const container = {
    supportsOriginalSourceRanges: async () => true,
    readSourceRanges: async ({ from, to }) => {
      reads.push({ from, to, at: clock() });
      if (from === 0 && clock() === 70) { started.resolve(); return reading.promise; }
      return { kind: "result", ranges: [[100, 103], [106, 109]] };
    }
  };
  let timeline = new Timeline({ boundaries: [0, 4, 8], cutGrid: "keyframe" });
  const orchestrator = { known: () => container,
    inspect: async (_params, statement) => ({ kind: "result", value: { tracks: trackList, "media-info": { startTimeSeconds: 0 },
      "source-navigation": true }[statement] }) };
  const resolution = new PlaybackResolution({ openingTrace, clock, logger,
    sourceRanges: new SegmentSourceRanges({ openingTrace, orchestrator }), paramsFor: async request => request, segmentReading,
    playedOutputsOf: () => [{ outputKey: "output", timeline, choices: [{ type: "video", index: 0, mode: "copy" }],
      revision: 0, sizes: () => new Map() }], pieceLengthOf: () => 4, noteSegmentInput: (...args) => noted.push(args),
    observeWait, refresh: async () => {}, turns: () => async () => {} });
  const published = [];
  const maps = new DownloadMaps({ openingTrace, clock, resolvePlayback: map => resolution.resolve(map),
    publish: map => { published.push(map.zones); return { appliedMs: 1 }; } });
  const cut = (from, to, revision) => maps.playback({ ...file, durationSeconds: 8, ...(traced ? { openingContext: context(`map-${revision}`, revision) } : {}),
    zones: [{ from, to, priority: 100, urgent: true, deadlineAt: 10_000 }] });
  for (let revision = 1; revision <= 6; revision++) {
    await maps.playback({ ...file, durationSeconds: 8, zones: [] });
  }
  at(70);
  const old = cut(0, 4, 7);
  await Promise.race([started.promise, old.then(() => assert.fail("revision 7 skipped the fixture's direct index"))]);
  at(80);
  await cut(4.25, 8, 8);
  assert.deepEqual(reads, [{ from: 0, to: 4, at: 70 }, { from: 0, to: 4, at: 80 }, { from: 4, to: 8, at: 80 }]);
  assert.deepEqual(noted.map(([key, index, output, segment, ranges]) => [key, index, output, segment, ranges]), [
    [sourceKey, 0, "output", 0, [[100, 109]]], [sourceKey, 0, "output", 1, [[100, 109]]]
  ], "both intersecting segments merge only their own fresh physical ranges");
  const currentBeforeLate = rows.slice();
  const before = published.length;
  at(95);
  reading.resolve({ kind: "result", ranges: [[2, 9]] });
  await old;

  assert.equal(published.length, before, "the retired pass must not publish after the current pass");
  const afterLate = rows.slice();
  if (refreshProjection) timeline = new Timeline({ boundaries: [0, 4, 8], cutGrid: "keyframe" });
  at(105);
  await cut(4.25, 8, 9);
  assert.deepEqual(reads, [{ from: 0, to: 4, at: 70 }, { from: 0, to: 4, at: 80 }, { from: 4, to: 8, at: 80 }],
    "the later pass does not reread an already projected segment for diagnostics");
  return { rows, currentBeforeLate, afterLate, visits: visits.filter(event => event.at === 105),
    publications: published.slice(before), inputs: noted.slice(2) };
}

test("a delayed direct index from revision 7 is historical and cannot certify revision 8", { timeout: 5000 }, async () => {
  const { rows, currentBeforeLate, afterLate } = await delayedDirectIndex();
  const oldOp = openingRows(rows, "opening-op", "P4.1").find(row => row.mapRevision === 7 && row.segment === 0);
  assert.ok(oldOp, "retain the physical identity of the still-unfinished old index pass");
  const freshOps = openingRows(currentBeforeLate, "opening-op", "P4.1")
    .filter(row => row.mapRevision === 8 && [0, 1].includes(row.segment));
  for (const segment of [0, 1]) {
    assert.ok(freshOps.some(row => row.segment === segment && row.op !== oldOp.op && row.at === 80),
      `segment ${segment} has independently scheduled revision-8 work before the late result`);
  }
  assert.notEqual(freshOps.find(row => row.segment === 0).op, freshOps.find(row => row.segment === 1).op);
  const current = openingRows(afterLate, "opening-range").filter(row => row.mapRevision === 8 && row.kind === "merged-map");
  const currentBefore = openingRows(currentBeforeLate, "opening-range").filter(row => row.mapRevision === 8 && row.kind === "merged-map");
  for (const segment of [0, 1]) {
    assert.ok(currentBefore.some(row => row.segment === segment && row.intervals.some(([low, high]) => low === 100 && high === 110)),
      `segment ${segment} merges fresh ranges before the late result`);
  }
  assert.deepEqual(current, currentBefore, "late work adds no current merged-map observations");
  assert.ok(!current.some(row => row.intervals.some(([low]) => low < 100)));
  assert.ok(!openingRows(rows, "opening-link").some(row => row.phase === "satisfy" &&
    [8, 9].includes(row.scope.revision) && (row.op === oldOp.op || row.mapRevision === 7)));
  const late = afterLate.slice(currentBeforeLate.length);
  assert.ok(!late.some(row => row.event === "opening-range" &&
    (row.kind === "merged-map" || row.kind === "raw-map")), "finishing a superseded read cannot publish fresh map geometry");
  assert.ok(!late.some(row => row.event === "opening-cache" && row.cache === "hit"),
    "stale completion cannot earn held-cache credit");
  const later = rows.slice(afterLate.length);
  assert.ok(openingRows(later, "opening-op", "P4").some(row => row.mapRevision === 9),
    "the independently scheduled pass after late completion has its own observations");
  assert.ok(!openingRows(later, "opening-range").some(row => ["raw-map", "merged-map"].includes(row.kind) &&
    row.intervals.some(([from, to]) => from < 10 && to > 2)), "later current map geometry cannot adopt the late [2,10) result");
  assert.ok(!openingRows(later, "opening-cache").some(row => row.cache === "hit" &&
    (row.priorOp === oldOp.op || row.op === oldOp.op)), "later current cache proof cannot adopt the retired physical operation");
});

test("a refreshed projection revisits the stale physical cache without giving it current map proof", { timeout: 5000 }, async () => {
  const traced = await delayedDirectIndex({ refreshProjection: true });
  const untraced = await delayedDirectIndex({ refreshProjection: true, traced: false });
  const legacy = result => result.visits.filter(event => event.phase === "end").map(event =>
    [event.segment, event.sourceInterval, event.method, event.outcome]);
  assert.ok(untraced.visits.some(event => event.phase === "begin" && event.segment === 0),
    "a new Timeline with the same boundaries actually revisits P4.1 for the affected segment");
  assert.ok(legacy(untraced).some(([segment, interval, method, outcome]) =>
    segment === 0 && interval?.from === 0 && interval.to === 4 && method === "source-range-cache" && outcome === "resolved"),
  "the real fresh projection visits the same physical range cache key, not its old projected result");
  assert.ok(untraced.inputs.some(([, , output, segment, ranges]) =>
    output === "output" && segment === 0 && ranges.some(([from, to]) => from === 2 && to === 9)),
  "the late physical result is the one the legacy projection consumed");
  assert.deepEqual(legacy(traced), legacy(untraced), "tracing must not change actual range resolution");
  assert.deepEqual(traced.inputs, untraced.inputs, "tracing must not change registered product ranges");
  assert.deepEqual(traced.publications, untraced.publications, "tracing must not change actual map publications");

  const later = traced.rows.slice(traced.afterLate.length);
  assert.ok(openingRows(later, "opening-op", "P4").some(row => row.mapRevision === 9),
    "the actual refreshed map has a current typed P4 observation");
  const affected = row => (row.mapRevision ?? row.scope?.revision ?? 9) === 9 &&
    (row.row === "P4" || row.row === "P4.1" && row.segment !== 1);
  assert.ok(!openingRows(later, "opening-range").some(row => ["raw-map", "merged-map"].includes(row.kind) &&
    row.intervals.some(([from, to]) => from < 10 && to > 2)), "the stale physical bytes are not valid current geometry");
  assert.ok(!openingRows(later, "opening-cache").some(row => affected(row) && row.cache === "hit"),
    "a regenerated or unrelated operation ID cannot turn a stale result into a current cache hit");
  assert.ok(!later.some(row => affected(row) && (row.event === "opening-state" && ["completed", "held"].includes(row.state) ||
    row.event === "opening-op" && (row.mark === "publish-full" || row.phase === "end" && row.outcome === "success") ||
    row.event === "opening-link" && ["satisfy", "retain"].includes(row.phase))),
  "legacy publication does not complete the current map or the affected segment");
});

test("missing index on one output preserves the other output's partial merge without claiming it read the gap", { timeout: 5000 }, async () => {
  const { rows, openingTrace, at, clock } = recording();
  const trackList = [{ type: "video", trackNumber: 1, declaredIndex: 0 }, { type: "audio", trackNumber: 2, declaredIndex: 0 }];
  const timeline = new Timeline({ boundaries: [0, 4], cutGrid: "keyframe" });
  const marked = [];
  let withheld = true;
  const orchestrator = { known: () => ({ readPacketIndex() {} }), inspect: async (params, statement) => {
    if (statement === "tracks") return { kind: "result", value: trackList };
    if (statement === "media-info") return { kind: "result", value: { startTimeSeconds: 0 } };
    if (statement === "source-navigation") return { kind: "result", value: false };
    if (withheld && params.packetInterval.trackIds.includes(1)) return { kind: "needs-ranges", ranges: [[900, 999]] };
    return { kind: "result", value: { inputFor: ({ trackId }) => ({ kind: "result", ranges: trackId === 2 ? [[100, 103], [106, 109]] : [[120, 130]] }) } };
  } };
  const choices = ["video", "audio"].map(type => ({ outputKey: type, timeline, choices: [{ type, index: 0, mode: "copy" }],
    revision: 0, sizes: () => new Map() }));
  const resolution = new PlaybackResolution({ openingTrace, clock, logger,
    sourceRanges: new SegmentSourceRanges({ openingTrace, orchestrator }), paramsFor: async request => request,
    segmentReading, playedOutputsOf: () => choices, pieceLengthOf: () => 4,
    noteSegmentInput: (_key, _fileIndex, kind, _segment, ranges) => marked.push([kind, ranges]),
    observeWait() {}, refresh: async () => {}, turns: () => async () => {} });
  const passes = [];
  const maps = new DownloadMaps({ openingTrace, clock, resolvePlayback: map => resolution.resolve(map),
    publish: map => { passes.push(map.zones); return { appliedMs: 1 }; } });
  const open = revision => maps.playback({ ...file, durationSeconds: 4, openingContext: context(`playlist-${revision}`, revision),
    zones: [{ from: 0, to: 4, priority: 100, urgent: true, deadlineAt: 10_000 }] });
  at(36);
  await open(1);
  assert.deepEqual(marked, [["audio", [[100, 109]]]]);
  assert.ok(passes.at(-1).some(zone => zone.byteStart === 100 && zone.byteEnd === 109));
  assert.ok(!passes.at(-1).some(zone => zone.byteStart === 120));
  const partial = rows.slice();

  withheld = false;
  at(52);
  await open(2);
  assert.deepEqual(marked, [["audio", [[100, 109]]], ["video", [[120, 130]]]]);
  const blocked = partial.filter(row => row.row === "P4.1" &&
    ["index-missing", "source-ranges-missing", "no-index"].includes(row.reason));
  assert.ok(blocked.some(row => row.mapRevision === 1), "the missing index or source ranges are explicit in the actual partial pass");
  const geometry = openingRows(partial, "opening-range").filter(row => row.mapRevision === 1);
  assert.ok(geometry.some(row => row.kind === "raw-map" && row.intervals.some(([from, to]) => from === 100 && to === 104)));
  assert.ok(geometry.some(row => row.kind === "merged-map" && row.intervals.some(([from, to]) => from === 100 && to === 110)));
  assert.ok(!geometry.some(row => row.kind === "completed" &&
    row.intervals.some(([from, to]) => from <= 104 && to > 104)), "a bridge in fetch geometry is not a physical read");
  const completed = row => row.event === "opening-state" ? row.state === "completed" :
    row.event === "opening-op" && (row.mark === "publish-full" || (row.phase === "end" && row.outcome === "success"));
  const p4 = openingRows(rows, "opening-op", "P4");
  assert.ok(p4.some(row => row.mapRevision === 1), "the genuinely partial map has its own P4 observation");
  assert.ok(!rows.some(row => row.row === "P4" && (row.mapRevision === 1 || row.scope?.revision === 1) && completed(row)),
    "publishing an audio-only map cannot finish P4 while the requested video still lacks an index");
  assert.ok(rows.some(row => row.row === "P4" && (row.mapRevision === 2 || row.scope?.revision === 2) && completed(row)),
    "the second actual pass can resolve both outputs and finish P4");
});

async function fallbackAcrossMapReplacement(traced) {
  const { rows, openingTrace: trace, at, clock } = recording();
  const openingTrace = traced ? trace : null;
  const trackList = [{ type: "video", trackNumber: 1, declaredIndex: 0 }];
  let timeline = new Timeline({ boundaries: [0, 4, 8], cutGrid: "keyframe" });
  let replacement;
  const sequence = [];
  const visits = [];
  const inputs = [];
  const published = [];
  const container = { supportsOriginalSourceRanges: async () => false,
    readPacketIndex: async () => { throw new Error("the direct index is not available"); } };
  const orchestrator = { known: () => container, inspect: async (params, statement) => {
    if (statement === "tracks") return { kind: "result", value: trackList };
    if (statement === "media-info") return { kind: "result", value: { startTimeSeconds: 0 } };
    if (statement === "source-navigation") return { kind: "result", value: false };
    assert.equal(statement, "packets");
    const { from, to } = params.packetInterval;
    sequence.push(["packets", params.sourceKey, params.fileIndex, from, to]);
    return { kind: "result", value: { inputFor: () => {
      if (from > 0) return { kind: "result", ranges: [[100, 103], [106, 109]] };
      sequence.push(["old packets ready"]);
      queueMicrotask(() => { at(20); replacement = cut(2); });
      return { kind: "result", ranges: [[2, 9]] };
    } } };
  } };
  const resolution = new PlaybackResolution({ openingTrace, clock, logger,
    sourceRanges: new SegmentSourceRanges({ openingTrace, orchestrator }), paramsFor: async request => request, segmentReading,
    playedOutputsOf: () => [{ outputKey: "output", timeline, choices: [{ type: "video", index: 0, mode: "copy" }],
      revision: 0, sizes: () => new Map() }], pieceLengthOf: () => 4,
    noteSegmentInput: (_source, _file, output, segment, ranges) => inputs.push([output, segment, ranges]),
    observeWait: (_source, kind, event) => {
      if (kind !== "process" || event.process !== "P4.1" || event.phase !== "end") return;
      visits.push([event.segment, event.sourceInterval, event.method, event.outcome]);
      sequence.push(["range resolved", event.segment, event.method, event.outcome]);
    }, refresh: async () => {}, turns: () => async () => {} });
  const maps = new DownloadMaps({ openingTrace, clock, resolvePlayback: map => {
    sequence.push(["map", map.revision]);
    return resolution.resolve(map);
  }, publish: map => { published.push([clock(), map.zones.map(zone => [zone.byteStart, zone.byteEnd])]); return { appliedMs: 1 }; } });
  function cut(revision, from, to) {
    return maps.playback({ ...file, durationSeconds: 8,
      ...(traced ? { openingContext: context(`fallback-${revision}`, revision) } : {}),
      zones: from === undefined ? [] : [{ from, to, priority: 100, urgent: true, deadlineAt: 10_000 }] });
  }
  at(10);
  await cut(1, 0, 4);
  assert.ok(replacement, "the already answered fallback starts a new real map before the old map can finish");
  await replacement;
  const before = rows.length;
  timeline = new Timeline({ boundaries: [0, 4, 8], cutGrid: "keyframe" });
  at(30);
  await cut(3, 0, 4);
  const after = rows.length;
  at(40);
  await cut(4, 4, 8);
  return { sequence, visits, inputs, published, historical: rows.slice(before, after), fresh: rows.slice(after) };
}

test("a fallback answered during map replacement remains usable without proving current ranges", { timeout: 5000 }, async () => {
  const untraced = await fallbackAcrossMapReplacement(false);
  const traced = await fallbackAcrossMapReplacement(true);
  assert.deepEqual(untraced.sequence, [
    ["map", 1], ["packets", sourceKey, 0, 0, 4], ["old packets ready"], ["map", 2],
    ["range resolved", 0, "packet-index", "resolved"], ["map", 3], ["range resolved", 0, "source-range-cache", "resolved"],
    ["map", 4], ["packets", sourceKey, 0, 4, 8], ["range resolved", 1, "packet-index", "resolved"],
  ], "the fallback finished after real map replacement and the next projection consumed its actual array from cache");
  assert.ok(untraced.inputs.some(([output, segment, ranges]) =>
    output === "output" && segment === 0 && ranges.some(([from, to]) => from === 2 && to === 9)));
  assert.ok(untraced.published.some(([time, ranges]) => time === 30 && ranges.some(([from, to]) => from === 2 && to === 9)));
  assert.ok(!untraced.published.some(([time, ranges]) => time === 20 && ranges.some(([from]) => from === 2)),
    "the retired map did not publish its late result");
  for (const key of ["sequence", "visits", "inputs", "published"]) assert.deepEqual(traced[key], untraced[key]);

  const relevant = row => (row.row === "P4" || row.row === "P4.1") &&
    (row.mapRevision === 3 || row.scope?.revision === 3 || row.request === "fallback-3");
  assert.ok(openingRows(traced.historical, "opening-op", "P4").some(row => row.mapRevision === 3),
    "the refreshed map must produce typed current-scope observations without crediting its historical ranges");
  assert.ok(!openingRows(traced.historical, "opening-range").some(row => relevant(row) &&
    ["raw-map", "merged-map"].includes(row.kind) && row.intervals.some(([from, to]) => from < 10 && to > 2)),
  "the historical array supplies no current map geometry");
  assert.ok(!openingRows(traced.historical, "opening-cache").some(row => relevant(row) && row.cache === "hit"),
    "a new projection cannot turn a historical physical result into a current typed cache hit");
  assert.ok(!traced.historical.some(row => relevant(row) && (row.event === "opening-state" && ["completed", "held"].includes(row.state) ||
    row.event === "opening-op" && (row.mark === "publish-full" || row.phase === "end" && row.outcome === "success") ||
    row.event === "opening-link" && ["satisfy", "retain"].includes(row.phase))),
  "ordinary cache use does not certify completion of the current segment or map");
  const geometry = openingRows(traced.fresh, "opening-range").filter(row => row.mapRevision === 4 && row.segment === 1);
  assert.ok(geometry.some(row => row.kind === "raw-map" && row.intervals.some(([from, to]) => from === 100 && to === 104)),
    "the separately completed current fallback gives real scoped raw ranges");
  assert.ok(geometry.some(row => row.kind === "merged-map" && row.intervals.some(([from, to]) => from === 100 && to === 110)),
    "the current map merges its actual fresh fallback ranges");
});
