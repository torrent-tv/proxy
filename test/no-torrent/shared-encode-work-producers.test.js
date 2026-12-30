import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { test } from "node:test";
import { reconstructActualTrace, validateActualTrace } from "../../contract/envelope.js";
import { copiedPictureEvidence } from "../../services/encode/copied-picture-evidence.js";
import { EncodeInputs } from "../../services/encode/EncodeInputs.js";
import { EncodeOrchestrator } from "../../services/encode/EncodeOrchestrator.js";
import { EncodeRuns } from "../../services/encode/EncodeRuns.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { MachineBudget } from "../../services/storage/MachineBudget.js";
import { SourceWaitTrace } from "../../utils/wait-trace.js";
import { fakeProcess, silentLogger } from "./helpers/encode-run.js";
import { asView } from "./helpers/packet-views.js";
import { matroskaIdOf } from "./support/codec-lookup.js";
import { RANGE_COST } from "./helpers/joined-ranges.js";

const FILE = { sourceKey: "film", fileIndex: 0 };
const INPUT = Buffer.from("head-films");
const SOUND = { carries: "audio-only", transcodesAudio: false, audio: { trackIndex: 1, fileIndex: 3 } };

function traceFor(enabled = true) {
  const rows = [];
  const clock = { at: 100 };
  const trace = new SourceWaitTrace({ incarnation: "proxy", now: () => clock.at,
    emit: row => { if (row.version === 2) rows.push(JSON.parse(JSON.stringify(row))); } });
  const start = () => trace.remember(FILE.sourceKey, { wait: "wait", attempt: 1,
    actual: { page: "page", action: "open", revision: 1, consumer: "viewer", seekId: null, request: "request" },
    scope: { viewer: { outputs: new Set(["picture", "sound", "other"]) }, fileIndex: 0 } });
  if (enabled) start();
  return { trace, rows, clock, start, observeWait: trace.source.bind(trace) };
}

function fixture(t, { enabled = true, transcodesAudio = false, boundaries = [0, 4, 8] } = {}) {
  const observation = traceFor(enabled);
  const { clock } = observation;
  const children = new Map();
  const commands = new Map();
  const outputs = new Map();
  const running = new Set();
  const publications = [];
  let admitsInput = true;
  t.mock.method(childProcess, "spawn", (_path, args, options) => {
    assert.equal(options.cwd, ".");
    const child = fakeProcess({ exitsWhenKilled: false });
    const sourceUrl = args.find(arg => typeof arg === "string" && arg.includes("/encode-input/"));
    const token = Number(new URL(sourceUrl).pathname.split("/")[2]);
    assert.ok(Number.isSafeInteger(token));
    children.set(token, child);
    commands.set(token, args);
    return child;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  t.mock.method(Date, "now", () => clock.at + 1);
  t.mock.method(performance, "now", () => clock.at);
  const segmentFormat = { ...fmp4Format, id: "unjudged", mediaRangeSteps: undefined };
  for (const name of ["sound", "other"]) {
    outputs.set(name, { id: name, outputKey: name, output: {},
      spec: { ...SOUND, transcodesAudio },
      file: { ...FILE, durationSeconds: boundaries.at(-1), media: { audioCodec: "opus" } },
      timeline: new Timeline({ boundaries, cutGrid: "keyframe" }), segmentFormat });
  }
  const store = {
    initOf: () => null, directoryFor: () => ".",
    publish(address, name) {
      publications.push([clock.at, address, fmp4Format.servedNameOf(name)]);
      return fmp4Format.servedNameOf(name);
    }
  };
  function inputFor(to) {
    return { original: true, fingerprint: "sound", to, release() {},
      sources: [{ sourceKey: FILE.sourceKey, fileIndex: 3, timeShiftSeconds: 0,
        input: { demuxer: "matroska", selections: [{ index: 1, track: { type: "audio", codecId: "ac3" } }] } }] };
  }
  const host = {
    runningOutputs: () => [...running].filter(run => run.isAlive && !run.isSuspended).map(run => run.address),
    outputs, observeWait: observation.observeWait,
    encodeInputs: { retain() {}, take: (_output, _from, to) => admitsInput ? inputFor(to) : null, failureOf: () => null },
    encodeOrchestrator: {
      runsOn: address => [...running].filter(run => run.address === address),
      wantedSegmentsOn: () => [], noteEnded: ({ run }) => running.delete(run), stateOf: () => "idle", errorOf: () => ""
    },
    outputTimes: { segmentStartTime: (output, index) => output.timeline.publishedStartOf(index) },
    invalidateWaits() {}, productionFailed() {}, segmentFiles: store,
    logger: silentLogger, localBaseUrl: "http://127.0.0.1", servesAudioSeparately: () => true,
    videoEncoder: { kind: "software", name: "libx264" }, ffmpegBin: "/nonexistent/ttv-598/no-encoder"
  };
  const runs = new EncodeRuns(host);
  return { ...observation, host, runs, commands, children, publications,
    pendingInput() { admitsInput = false; },
    readyInput() { admitsInput = true; },
    startRun(address = "sound", to = boundaries.length - 2) {
      const run = runs.makeRunOrRefusal(address, 0, to, "wanted output");
      assert.equal(run.refused, undefined, run.refused);
      const token = [...children.keys()].at(-1);
      const child = children.get(token);
      assert.equal(run.process, child);
      running.add(run);
      return { run, token, child,
        piece: index => child.stdio[3].write(`making-0r${token}-${String(index).padStart(5, "0")}.mp4\n`),
        stop() { run.stop("viewer withdrew"); child.exit(null, "SIGTERM"); }
      };
    }
  };
}

function processingOf(rows, from, to) {
  return rows.filter(row => row.event === "work-service" && row.kind === "processing" &&
    row.sampleStart === from && row.sampleEnd === to);
}

test("a competing run that joins and leaves between two closures cannot masquerade as an unchanged processing scope", t => {
  const { rows, clock, host, startRun } = fixture(t, { boundaries: [0, 1, 2, 11, 12] });
  const sound = startRun();
  clock.at = 1000;
  sound.piece(0);
  clock.at = 2000;
  sound.piece(1);
  const stable = processingOf(rows, 1000, 2000);
  assert.deepEqual(stable.map(row => [row.done, row.activeMs, row.model]), [[1, 1000, "effective"]]);
  clock.at = 2300;
  const other = startRun("other");
  assert.deepEqual(host.runningOutputs(), ["sound", "other"]);
  clock.at = 3200;
  other.stop();
  assert.deepEqual(host.runningOutputs(), ["sound"]);
  clock.at = 5000;
  sound.piece(2);
  assert.equal(sound.run.speedReading.speed, 3);
  assert.deepEqual(processingOf(rows, 2000, 5000).map(row => [row.provenance, Boolean(row.reason), row.activeMs]),
    [["unavailable", true, undefined]],
    "the second interval must not label the measured aggregate with the stable endpoint set");
});

test("a cut during overlapping pause and starvation already carries both blocker starts and one membership gap", t => {
  const { rows, clock, runs, startRun } = fixture(t);
  const sound = startRun();
  const open = rows.find(row => row.event === "job" && row.process === "Open" && row.phase === "start");
  assert.ok(open);
  clock.at = 500;
  runs.noteInputWaiting(sound.token, true);
  clock.at = 750;
  assert.equal(sound.run.pause("processor allocated elsewhere"), true);
  clock.at = 900;
  const prefix = [...rows];
  assert.deepEqual(prefix.filter(row => row.event === "work-member" && row.job === open.job)
    .map(row => [row.at, row.phase]), [[100, "join"], [500, "leave"]]);
  assert.ok(prefix.every(row => validateActualTrace(row) === null));
  const edges = prefix.filter(row => row.job === open.job || (row.event === "job" && row.process === "Stopped"));
  assert.deepEqual(["starved", "paused"].map(reason => edges.find(row => row.reason === reason)?.at),
    [500, 750], "both blockers have an observation at their real start, before either can finish");
});

for (const transcodesAudio of [false, true]) {
  test(`processing identifies ${transcodesAudio ? "AAC output from a selected AC-3 sidecar" : "the AC-3 codec copied from the selected sidecar"}`, t => {
    const { rows, clock, commands, startRun } = fixture(t, { transcodesAudio });
    const sound = startRun();
    const args = commands.get(sound.token);
    assert.ok(args.some(arg => arg.endsWith(`/encode-input/${sound.token}/3`)), "read the sidecar, not the base file");
    assert.equal(args[args.indexOf("-map") + 1], "0:a:1?");
    assert.equal(args[args.indexOf("-c:a") + 1], transcodesAudio ? "aac" : "copy");
    clock.at = 1000;
    sound.piece(0);
    clock.at = 4000;
    const before = reconstructActualTrace(rows).work;
    assert.equal(before.some(row => row.kind === "processing" && row.sampleEnd === clock.at), false);
    sound.piece(1);
    const [sample] = processingOf(reconstructActualTrace(rows).work, 1000, 4000);
    assert.ok(sample);
    assert.deepEqual([sample.path, sample.codec, sample.configuration],
      transcodesAudio ? ["encode", "aac", "software"] : ["copy", "ac3", "copy"]);
  });
}

test("a machine-budget claim stays open across its held lifetime and distinguishes zero from unknown", { timeout: 5000 }, async () => {
  const { rows, clock, observeWait } = traceFor();
  const allocations = [];
  let free = 0;
  const budget = new MachineBudget({ observeWait });
  budget.defineResource({ name: "memory", readFree: () => free });
  budget.register({ name: "inputs", resource: "memory", held: () => 0, wanted: () => 8,
    allow: amount => allocations.push(amount) });
  await budget.revise();
  assert.equal(budget.allowedFor("inputs"), 0);
  clock.at = 400;
  free = null;
  await budget.revise();
  assert.equal(budget.allowedFor("inputs"), null);
  assert.deepEqual(allocations, [0, 0]);
  const memory = rows.filter(row => row.event === "work-claim" && row.kind === "memory");
  assert.deepEqual(memory.filter(row => row.phase === "granted").map(row => row.amount), [0]);
  assert.deepEqual(memory.filter(row => row.phase === "unknown").map(row => [row.amount, Boolean(row.reason)]),
    [[undefined, true]]);
  const known = memory.find(row => row.phase === "granted");
  const release = memory.find(row => row.claim === known.claim && row.phase === "released");
  assert.equal(release?.at, 400);
  const terminal = rows.find(row => row.event === "job" && row.job === known.job && row.phase === "end");
  assert.ok(!terminal || terminal.sequence >= release.sequence, "the claim must not end before its actual release");
});

test("tracing joins an existing readable part once, and withdrawal follows the actual eviction", { timeout: 5000 }, async () => {
  const { rows, clock, start, observeWait } = traceFor(false);
  const source = { ...FILE, input: { original: true, fileLength: INPUT.length,
    ranges: [[0, 3]], commonRanges: [[0, 3]], selections: [] } };
  const output = id => ({ id, outputKey: id, file: FILE, ...(id === "sound" ? { spec: SOUND } : {}) });
  const reads = [];
  const inputs = new EncodeInputs({
    matroskaIdOf, resolve: async () => ({ kind: "result", sources: [source] }),
    readRanges: async (_source, ranges) => {
      reads.push(ranges);
      return ranges.map(([from, to]) => INPUT.subarray(from, to + 1));
    },
    reviseBudget: async () => inputs.allow(INPUT.length), changed() {}, failed: (_output, error) => { throw error; },
    now: () => clock.at, observeWait
  });
  const beforeTrace = await inputs.acquire(output("picture"), 0, 0);
  assert.equal(await beforeTrace.whole, true);
  await beforeTrace.release();
  assert.equal(inputs.held(), 4);
  clock.at = 200;
  start();
  const picture = await inputs.acquire(output("picture"), 0, 0);
  assert.equal(await picture.whole, true);
  clock.at = 300;
  const sound = await inputs.acquire(output("sound"), 0, 0);
  assert.equal(await sound.whole, true);
  assert.deepEqual(reads, [[[0, 3]]]);
  clock.at = 400;
  await picture.release();
  assert.equal(inputs.held(), 4);
  assert.equal(sound.read(0, 0, 3).bytes.toString(), "head");
  clock.at = 500;
  await sound.release();
  assert.equal(inputs.held(), 4, "an unpinned common part remains readable until it is discarded");
  clock.at = 600;
  inputs.allow(0);
  assert.equal(inputs.held(), 0);
  const claims = rows.filter(row => row.event === "work-claim" && row.kind === "memory" && row.amount === 4);
  const shared = claims.filter(row => row.phase === "reused");
  assert.deepEqual(shared.map(row => row.at), [200, 300], "both acquiring leases refer to existing held memory");
  assert.equal(new Set(shared.map(row => row.claim)).size, 1);
  assert.deepEqual(claims.filter(row => row.claim === shared[0].claim && ["withdrawn", "released"].includes(row.phase))
    .map(row => [row.phase, row.at]), [["withdrawn", 400], ["withdrawn", 500], ["released", 600]]);
  const eviction = rows.filter(row => row.event === "work-range" && row.phase === "withdrawn" && row.demand === undefined);
  assert.deepEqual(eviction.map(row => [row.at, row.coordinate, row.file, row.from, row.to]), [[600, "file", 0, 0, 4]]);
});

function reconcileAdmission(t, enabled) {
  const own = fixture(t, { enabled });
  const { clock, host, runs, children } = own;
  const decisions = [];
  let capacity = 0;
  const orchestrator = new EncodeOrchestrator({
    observeSlot: runs.observeSlot.bind(runs),
    admission: { placesFor: () => ({ runs: capacity, because: "processor full" }) },
    maxRunsFor: () => 1, startingSpeedFor: () => 2,
    segmentSeconds: 4, now: () => clock.at, logger: silentLogger,
    makeRun({ address, from, to, because }) {
      const result = runs.makeRunOrRefusal(address, from, to, because);
      decisions.push([address, from, result.refused ?? "started"]);
      return result;
    }
  });
  host.encodeOrchestrator = orchestrator;
  host.runningOutputs = () => orchestrator.runningOutputs();
  orchestrator.setSegmentCount("sound", 2);
  orchestrator.notePriorityMap("sound", [{ from: 0, to: 1, priority: 1, urgent: true, withinSeconds: 0 }]);
  orchestrator.reconcile();
  assert.deepEqual(decisions, [], "the real capacity gate must not call the run builder");
  assert.deepEqual(orchestrator.runningOutputs(), []);
  clock.at = 200;
  capacity = 1;
  own.pendingInput();
  orchestrator.reconcile();
  assert.deepEqual(decisions, [["sound", 0, "its input is being prepared"]]);
  assert.equal(children.size, 0);
  clock.at = 300;
  own.readyInput();
  orchestrator.reconcile();
  assert.deepEqual(decisions, [["sound", 0, "its input is being prepared"], ["sound", 0, "started"]]);
  assert.deepEqual(orchestrator.runningOutputs(), ["sound"]);
  clock.at = 400;
  orchestrator.notePriorityMap("sound", []);
  orchestrator.reconcile();
  const [child] = children.values();
  assert.ok(child.signals.includes("SIGTERM"));
  child.exit(null, "SIGTERM");
  assert.deepEqual(orchestrator.runningOutputs(), []);
  return { rows: own.rows, decisions };
}

test("a wanted output refused before the builder is called leaves bounded capacity evidence", t => {
  const { rows } = reconcileAdmission(t, true);
  const denial = rows.find(row => row.at === 100 && row.event === "work-claim" &&
    row.kind === "slot" && row.phase === "refused");
  assert.ok(denial?.reason, "the real scheduler sees denial even though no run is built");
  assert.equal(rows.some(row => row.claim === denial.claim && row.phase === "granted"), false);
});

test("pending input on an allowed plan cannot count as an encoder capacity refusal", t => {
  const { rows } = reconcileAdmission(t, true);
  const claims = rows.filter(row => row.event === "work-claim" && row.kind === "slot");
  assert.deepEqual(claims.filter(row => row.at === 200 && row.phase === "refused"), []);
  const accepted = claims.find(row => row.at === 300 && row.phase === "granted");
  assert.ok(accepted);
  assert.deepEqual(claims.filter(row => row.claim === accepted.claim && row.phase === "released").map(row => row.at), [400]);
});

test("stable processing intervals yield an effective 2.5x from their combined observed work", t => {
  const { rows, clock, startRun } = fixture(t, { boundaries: [0, 1, 2, 11, 12] });
  const sound = startRun();
  for (const [at, piece] of [[1000, 0], [2000, 1], [5000, 2]]) {
    clock.at = at;
    sound.piece(piece);
  }
  const slices = [...processingOf(rows, 1000, 2000), ...processingOf(rows, 2000, 5000)];
  assert.deepEqual(slices.map(row => [row.done, row.activeMs, row.model]), [[1, 1000, "effective"], [9, 3000, "effective"]]);
  assert.equal(slices.reduce((total, row) => total + row.done, 0) /
    (slices.reduce((ms, row) => ms + row.activeMs, 0) / 1000), 2.5);
});

test("a real stopped run's successor retains its predecessor and distinct identity", t => {
  const { rows, clock, startRun } = fixture(t);
  const first = startRun();
  clock.at = 200;
  first.stop();
  clock.at = 300;
  startRun();
  const [previous, next] = rows.filter(row => row.event === "job" && row.process === "Open" && row.phase === "start");
  assert.ok(next);
  assert.notEqual(previous.job, next.job);
  const link = rows.find(row => row.event === "work-link" && row.relation === "predecessor" && row.job === next.job);
  assert.equal(link?.relatedJob, previous.job);
  const end = rows.find(row => row.event === "job" && row.job === previous.job && row.phase === "end");
  assert.deepEqual([end?.reason, end?.at], ["stopped", 200]);
});

test("observing admission preserves the reconcile decisions", async t => {
  const decisions = [];
  for (const enabled of [false, true]) {
    await t.test(enabled ? "tracing on" : "tracing off", sub => {
      const result = reconcileAdmission(sub, enabled);
      if (!enabled) assert.deepEqual(result.rows, []);
      decisions.push(result.decisions);
    });
  }
  assert.deepEqual(decisions[0], decisions[1]);
});

for (const copyAt of [4000, 9000]) {
  test(`deferred copy and the first-output bracket keep separate owner evidence (copy at ${copyAt} ms)`,
    { timeout: 5000 }, async t => {
      const { rows, clock, observeWait, host, runs, startRun, publications } = fixture(t, { boundaries: [0, 4] });
      const copy = Promise.withResolvers();
      const reading = Promise.withResolvers();
      const ready = Promise.withResolvers();
      const source = { ...FILE, timeShiftSeconds: 0, input: { original: true, fileLength: INPUT.length,
        ranges: [[0, 3], [5, 9]], commonRanges: [[0, 3]], demuxer: "matroska",
        selections: [{ index: 0, track: { type: "audio", codecId: "ac3" } }] } };
      const output = host.outputs.get("sound");
      const inputs = new EncodeInputs({
        resolve: async () => ({ kind: "result", sources: [source] }), matroskaIdOf,
        readRanges(_source, ranges) {
          const data = ranges.map(([from, to]) => INPUT.subarray(from, to + 1));
          if (ranges[0][0] === 0) return data;
          reading.resolve();
          return copy.promise.then(() => data);
        },
        reviseBudget: async () => inputs.allow(INPUT.length),
        changed: () => ready.resolve(),
        failed: (_output, error) => ready.reject(error), now: () => clock.at, observeWait
      });
      host.encodeInputs = inputs;
      host.encodeOrchestrator.wantedSegmentsOn = () => [{ from: 0, to: 0 }];
      clock.at = 1000;
      assert.equal(inputs.take(output, 0, 0), null);
      await ready.promise;
      await reading.promise;
      const sound = startRun();
      const admitted = runs.originalInputOf(sound.token);
      assert.equal(admitted.read(0, 0, 3).bytes.toString(), "head");
      clock.at = 2000;
      runs.noteFirstInputBytes(sound.token, 0, 4);
      const prefix = rows.slice();
      assert.deepEqual(prefix.filter(row => row.event === "job" && row.process === "F1.a" && row.phase === "end")
        .map(row => row.at), [2000]);
      assert.equal(reconstructActualTrace(prefix).work.some(row =>
        row.kind === "publication" || row.kind === "processing" || (row.kind === "stretch-copy" && row.done === 5)), false);
      const firstOutput = () => {
        clock.at = 7000;
        sound.piece(0);
      };
      if (copyAt > 7000) firstOutput();
      clock.at = copyAt;
      copy.resolve();
      assert.equal(await admitted.whole, true);
      assert.equal(admitted.read(0, 5, 9).bytes.toString(), "films");
      if (copyAt < 7000) firstOutput();
      assert.deepEqual(publications.map(([at, address]) => [at, address]), [[7000, "sound"]]);
      assert.deepEqual(rows.filter(row => row.event === "job" && row.process === "F2.a" && row.phase === "end")
        .map(row => [row.at, row.outcome]), [[7000, "success"]]);
      const work = reconstructActualTrace(rows).work;
      const opening = work.find(row => row.kind === "open" && row.provenance === "unavailable");
      assert.deepEqual([opening?.sampleStart, opening?.sampleEnd, Boolean(opening?.reason)], [1000, 7000, true]);
      assert.equal(work.some(row => row.kind === "open" && row.provenance === "measured"), false,
        "a first-output edge cannot measure decoder readiness");
      const stretches = work.filter(row => row.kind === "stretch-copy" && row.sampleStart === 1000 && row.sampleEnd === copyAt);
      assert.ok(stretches.length > 0);
      assert.equal(stretches.some(row => row.provenance === "measured" && row.activeMs === copyAt - 1000 && row.blockedMs === 0), false,
        "time spent awaiting the deferred read is not measured active service and cannot price the overlap");
    });
}

for (const proved of [true, false]) {
  const after = proved ? "what is kept of it for the proof of a copied picture, then none" : "none";
  test(`the memory claims of a packet input follow what is held: the whole of it, then ${after}`, { timeout: 5000 }, async () => {
    const { rows, observeWait } = traceFor();
    // Two bytes of pictures, and 17 bytes of evidence for each.
    const source = { ...FILE, input: { ranges: [[0, 1]], tracks: [{
      track: { type: "video", codecId: "vp8", width: 64, height: 64 }, mode: "copy",
      packets: asView([{ pts: 0.96, duration: 0.04, keyframe: true, ranges: [[0, 0]] },
        { pts: 1, duration: 0.04, keyframe: false, ranges: [[1, 1]] }]) }] } };
    const ready = Promise.withResolvers();
    const inputs = new EncodeInputs({
      matroskaIdOf, resolve: async () => ({ kind: "result", sources: [source] }),
      readRanges: async () => [INPUT.subarray(0, 2)], reviseBudget: async () => inputs.allow(36 + RANGE_COST),
      changed: () => ready.resolve(), failed: (_output, error) => ready.reject(error), observeWait
    });
    const output = { id: "picture", outputKey: "picture", file: FILE };
    assert.equal(inputs.take(output, 0, 0), null);
    await ready.promise;
    const admitted = inputs.take(output, 0, 0);
    const evidence = proved ? copiedPictureEvidence(admitted, { from: 1, to: 2, origin: 0.95, index: 1, address: "picture",
      run: "run", hasNextCut: true }) : null;
    const edges = () => {
      const claims = rows.filter(row => row.event === "work-claim" && row.resource === "input-memory");
      const order = [...new Set(claims.map(row => row.claim))];
      return claims.map(row => [order.indexOf(row.claim), row.phase, row.amount]);
    };
    const whole = [[0, "requested", 36 + RANGE_COST], [0, "granted", 36 + RANGE_COST]];
    assert.deepEqual(edges(), whole);
    admitted.release();
    const released = [...whole, [0, "released", 36 + RANGE_COST], ...(proved ? [[1, "held", 34]] : [])];
    assert.deepEqual(edges(), released);
    admitted.release();
    evidence?.discard();
    evidence?.discard();
    assert.deepEqual(edges(), [...released, ...(proved ? [[1, "released", 34]] : [])]);
  });
}
