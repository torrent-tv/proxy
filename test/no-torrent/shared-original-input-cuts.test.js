import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import { test } from "node:test";
import { reconstructActualTrace, validateActualTrace } from "../../contract/envelope.js";
import { handleEncodeInputGet } from "../../routes/encode-input/get.js";
import { EncodeInputs } from "../../services/encode/EncodeInputs.js";
import { EncodeRuns } from "../../services/encode/EncodeRuns.js";
import { admitOriginalInput } from "../../services/encode/OriginalInput.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { SourceWaitTrace } from "../../utils/wait-trace.js";
import { fakeProcess, silentLogger } from "./helpers/encode-run.js";
import { matroskaIdOf } from "./support/codec-lookup.js";
import { checkedReply } from "./helpers/problem-answers.js";

const FILE = { sourceKey: "film", fileIndex: 0 };
const SOUND = { carries: "audio-only", transcodesAudio: false, audio: { trackIndex: 0 } };
const INPUT = Buffer.from("head-fill-film-end");

function observation(t, enabled = true) {
  const rows = [];
  const clock = { at: 100 };
  t.mock.method(Date, "now", () => clock.at);
  t.mock.method(performance, "now", () => clock.at);
  const trace = new SourceWaitTrace({ incarnation: "proxy", now: () => clock.at,
    emit: row => { if (row.version === 2) rows.push(JSON.parse(JSON.stringify(row))); } });
  if (enabled) trace.remember(FILE.sourceKey, { wait: "wait", attempt: 1,
    actual: { page: "page", action: "open", revision: 1, consumer: "viewer", seekId: null, request: "request" },
    scope: { viewer: { outputs: new Set(["picture", "sound"]) }, fileIndex: 0 } });
  return { clock, rows, observeWait: trace.source.bind(trace) };
}

function sourceFor(ranges, fileIndex = 0) {
  return { ...FILE, fileIndex, timeShiftSeconds: 0,
    input: { original: true, fileLength: INPUT.length, ranges, demuxer: "matroska",
      selections: [{ index: 0, track: { type: "audio", codecId: "ac3" } }] } };
}

function originalInputs({ clock, observeWait }, resolve, readRanges, options = {}) {
  const ready = Promise.withResolvers();
  const inputs = new EncodeInputs({ matroskaIdOf, resolve, readRanges,
    reviseBudget: async () => inputs.allow(2 * INPUT.length), now: () => clock.at, observeWait,
    changed: (_output, result) => ready.resolve(result),
    failed: (_output, error) => ready.reject(error), ...options
  });
  return { inputs, ready: ready.promise };
}

function soundRun(t, { observeWait }, encodeInputs, boundaries) {
  const output = { id: "sound", outputKey: "sound", output: {}, spec: SOUND,
    file: { ...FILE, durationSeconds: boundaries.at(-1), media: { audioCodec: "ac3" } },
    timeline: new Timeline({ boundaries, cutGrid: "keyframe" }),
    segmentFormat: { ...fmp4Format, id: "unjudged", mediaRangeSteps: undefined }
  };
  const child = fakeProcess({ exitsWhenKilled: false });
  const published = [];
  let token;
  let started;
  t.mock.method(childProcess, "spawn", (path, args) => {
    assert.equal(path, "/nonexistent/ttv-598/no-encoder");
    assert.equal(started, undefined, "expected one fake encoder");
    const url = args.find(arg => typeof arg === "string" && arg.includes("/encode-input/"));
    token = Number(new URL(url).pathname.split("/")[2]);
    assert.ok(Number.isSafeInteger(token));
    started = true;
    return child;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const host = {
    encodeInputs, outputs: new Map([[output.id, output]]), observeWait,
    runningOutputs: () => started ? ["sound"] : [],
    encodeOrchestrator: {
      runsOn: () => [], wantedSegmentsOn: () => [{ from: 0, to: boundaries.length - 2 }],
      noteEnded() {}, stateOf: () => "idle", errorOf: () => ""
    },
    outputTimes: { segmentStartTime: (_output, index) => output.timeline.publishedStartOf(index) },
    segmentFiles: {
      initOf: () => null, directoryFor: () => ".",
      publish(_address, name) {
        const served = fmp4Format.servedNameOf(name);
        published.push(served);
        return served;
      }
    },
    invalidateWaits() {}, productionFailed() {}, logger: silentLogger,
    localBaseUrl: "http://127.0.0.1", servesAudioSeparately: () => true,
    videoEncoder: { kind: "software", name: "libx264" }, ffmpegBin: "/nonexistent/ttv-598/no-encoder"
  };
  const runs = new EncodeRuns(host);
  return { output, published, start() {
    const run = runs.makeRunOrRefusal("sound", 0, boundaries.length - 2, "wanted output");
    assert.equal(run.process, child, run.refused);
    t.after(() => { if (run.isAlive) run.stop("viewer withdrew"); child.exit(null, "SIGTERM"); });
    return { run, token, runs,
      piece: index => child.stdio[3].write(`making-0r${token}-${String(index).padStart(5, "0")}.mp4\n`) };
  } };
}

function requestBytes({ token, runs }, start) {
  const req = { method: "GET", params: { token: String(token), fileIndex: "0" },
    headers: { range: `bytes=${start}-` }, raw: { socket: { remoteAddress: "127.0.0.1" } } };
  const reply = checkedReply({ raw: new EventEmitter(), headers: {}, status: null, body: null,
    header(name, value) { this.headers[name] = value; return this; },
    code(status) { this.status = status; return this; },
    send(body) { this.body = Buffer.isBuffer(body) ? body.toString() : body; return this; }
  });
  const answered = handleEncodeInputGet(req, reply, {
    inputOf: runToken => runs.originalInputOf(runToken),
    noteFirstInputBytes: (...fields) => runs.noteFirstInputBytes(...fields)
  }).finally(() => reply.raw.emit("close"));
  return { reply, answered };
}

async function readThroughCopy(t, enabled) {
  const seen = observation(t, enabled);
  const { clock, rows } = seen;
  const releaseCopy = Promise.withResolvers();
  const source = sourceFor([[0, 3], [5, 13]]);
  const reads = [];
  const { inputs, ready } = originalInputs(seen, async () => ({ kind: "result", sources: [source] }),
    (_source, ranges) => {
      reads.push(...ranges);
      const bytes = ranges.map(([from, to]) => INPUT.subarray(from, to + 1));
      return ranges[0][0] === 0 ? bytes : releaseCopy.promise.then(() => bytes);
    });
  const fixture = soundRun(t, seen, inputs, [0, 4]);
  assert.equal(inputs.take(fixture.output, 0, 0), null);
  const admitted = await ready;
  assert.equal(admitted.kind, "result");
  const running = fixture.start();
  const { run } = running;
  assert.equal(running.runs.originalInputOf(running.token), admitted);

  clock.at = 150;
  const header = await requestBytes(running, 0).answered;
  assert.equal(header.status, 206);
  assert.equal(header.body, "head");
  assert.equal(admitted.copySettled, false);

  clock.at = 200;
  const first = requestBytes(running, 5);
  await Promise.resolve();
  const firstCut = [...rows];
  assert.equal(first.reply.status, null);

  clock.at = 260;
  const second = requestBytes(running, 6);
  await Promise.resolve();
  const secondCut = [...rows];
  assert.equal(second.reply.status, null);
  assert.equal(run.clock.waitingForInput, false, "copy observation does not change the run clock");

  clock.at = 300;
  const refused = await requestBytes(running, 4).answered;
  assert.equal(refused.status, 503);

  clock.at = 500;
  releaseCopy.resolve();
  const [stretch, overlap] = await Promise.all([first.answered, second.answered]);
  assert.equal(await admitted.whole, true);
  clock.at = 600;
  const again = await requestBytes(running, 5).answered;
  const answers = [header, stretch, overlap, again].map(reply =>
    [reply.status, reply.headers["Content-Range"], reply.body]);
  assert.deepEqual(answers, [
    [206, "bytes 0-3/18", "head"],
    [206, "bytes 5-13/18", "fill-film"],
    [206, "bytes 6-13/18", "ill-film"],
    [206, "bytes 5-13/18", "fill-film"]
  ]);
  assert.deepEqual(reads, [[0, 3], [5, 13]], "HTTP reads share the copy that was already in flight");
  assert.equal(run.clock.workingMs(), 500, "the original-input HTTP wait is not subtracted from RunClock");
  return { firstCut, secondCut, rows: rows.slice(), answers };
}

function waitStarts(rows) {
  return reconstructActualTrace(rows).jobs.flatMap(job => job.events.filter(row =>
    row.phase === "start" && row.reason && row.at >= 150 && row.at <= 600));
}

test("encode-input observes both unresolved stretch reads at their own edges without changing the run clock",
  { timeout: 5000 }, async t => {
    const cases = [];
    for (const enabled of [false, true]) {
      await t.test(enabled ? "tracing on" : "tracing off", async sub => { cases.push(await readThroughCopy(sub, enabled)); });
    }
    assert.equal(cases.length, 2, "both route controls ran successfully");
    const [off, on] = cases;
    assert.deepEqual(off.rows, []);
    assert.deepEqual(on.answers, off.answers);
    assert.ok(on.rows.every(row => validateActualTrace(row) === null));
    const first = waitStarts(on.firstCut);
    const both = waitStarts(on.secondCut);
    assert.deepEqual(first.map(row => row.at), [200], "the first unresolved HTTP read is already observable at the first cut");
    assert.deepEqual(both.map(row => row.at), [200, 260], "an overlapping read is another blocker, not another copy");
    assert.equal(new Set(both.map(row => row.job)).size, 2);
    assert.deepEqual(waitStarts(on.rows).map(row => row.at), [200, 260], "ready and refused reads never enter the wait");
    const open = on.rows.find(row => row.event === "job" && row.process === "Open" && row.phase === "start");
    assert.ok(open);
    const links = reconstructActualTrace(on.secondCut).work.filter(row => row.event === "work-link");
    const run = links.find(row => row.job === open.job && row.relation === "run");
    assert.ok(run);
    for (const row of both) {
      assert.ok(links.some(link => link.job === row.job && (link.relation === "run" && link.value === run.value ||
        link.relation === "envelope" && link.relatedJob === open.job && link.relatedJobOwner === open.incarnation)),
      "each live blocker already refers to the actual run");
      assert.equal(on.secondCut.some(edge => edge.job === row.job && edge.phase === "end"), false);
      assert.deepEqual(on.rows.filter(edge => edge.job === row.job && edge.event === "job" && edge.phase === "end")
        .map(edge => [edge.at, edge.outcome]), [[500, "success"]]);
    }
    assert.equal(on.rows.some(row => row.event === "work-member" && row.kind === "active" &&
      both.some(wait => wait.job === row.job)), false, "a pending read is not active work");
    const activity = on.rows.filter(row => row.event === "work-member" && row.kind === "active" && row.job === open.job &&
      row.at >= 200 && row.at <= 500);
    if (activity.length) assert.deepEqual(activity.map(row => [row.at, row.phase]), [[200, "leave"], [500, "join"]],
      "overlapping HTTP reads cannot count the same idle membership twice");
  });

function measuredCopy(rows) {
  const { work, jobs } = reconstructActualTrace(rows);
  const transfers = new Set(jobs.filter(job => ["Header", "Stretch"].includes(job.process) &&
    work.some(row => row.job === job.job && row.event === "work-range" && row.phase === "demand-add")).map(job => job.job));
  return work.filter(row => row.event === "work-service" && row.resource === "torrent-thread-reads" &&
    row.unit === "bytes" && row.provenance === "measured" && row.done > 0 && row.sampleStart < row.sampleEnd &&
    // A transfer's known quantity is not a rate. Positive per-transfer active
    // time would itself be a second claimed service sample.
    (!transfers.has(row.job) || row.activeMs > 0 ||
      work.some(link => link.relation === "sample" && link.value === row.sample && link.job !== row.job)));
}

test("two overlapping admissions expose one completed copy-service busy period and its real participants",
  { timeout: 5000 }, async t => {
    const seen = observation(t);
    const { clock, rows } = seen;
    const picture = { id: "picture", outputKey: "picture", file: FILE };
    const sound = { id: "sound", outputKey: "sound", file: FILE, spec: SOUND };
    const sources = new Map([
      [picture, sourceFor([[0, 3], [5, 13]])],
      [sound, sourceFor([[0, 1], [10, 17]], 1)]
    ]);
    const pending = [Promise.withResolvers(), Promise.withResolvers()];
    const copied = [];
    const { inputs } = originalInputs(seen, async output => ({ kind: "result", sources: [sources.get(output)] }),
      (source, ranges) => {
        const bytes = ranges.map(([from, to]) => INPUT.subarray(from, to + 1));
        const finish = () => { copied.push([source.fileIndex, ...bytes.map(buffer => buffer.length)]); return bytes; };
        return ranges[0][0] === 0 ? finish() : pending[source.fileIndex].promise.then(finish);
      });

    const first = await inputs.acquire(picture, 0, 0);
    clock.at = 180;
    const second = await inputs.acquire(sound, 0, 0);
    assert.ok(first && second);
    assert.deepEqual([first.copySettled, second.copySettled], [false, false]);
    clock.at = 320;
    pending[0].resolve();
    assert.equal(await first.whole, true);
    const prefix = rows.slice();
    assert.equal(second.copySettled, false);
    assert.equal(inputs.stretchTerms().copyBytesPerMs, null, "there is no completed busy period yet");
    clock.at = 500;
    pending[1].resolve();
    assert.equal(await second.whole, true);
    assert.deepEqual(copied, [[0, 4], [1, 2], [0, 9], [1, 8]]);
    assert.equal(inputs.stretchTerms().copyBytesPerMs, 23 / 400, "the existing copy sizing uses the busy-period aggregate");
    await Promise.all([first.release(), second.release()]);

    assert.deepEqual(measuredCopy(prefix), [], "the first completion is not a completed copy-service sample");
    const samples = measuredCopy(rows);
    assert.deepEqual(samples.map(row => [row.sampleStart, row.sampleEnd, row.done]), [[100, 500, 23]],
      "one completed aggregate covers both admissions, not two measured transfer durations");
    const [sample] = samples;
    const { work, jobs } = reconstructActualTrace(rows);
    const linked = new Set(work.filter(row => row.event === "work-link" && row.relation === "sample" &&
      row.value === sample.sample && (row.sampleOwner ?? row.incarnation) === sample.incarnation).map(row => row.job));
    if (sample.job) {
      for (const row of work) {
        if (row.event !== "work-link" || row.relation !== "envelope") continue;
        if (row.job === sample.job) linked.add(row.relatedJob);
        if (row.relatedJob === sample.job) linked.add(row.job);
      }
    }
    const participants = jobs.filter(job => linked.has(job.job));
    assert.equal(participants.length, linked.size, "each participant reference resolves to real work");
    assert.ok(participants.length >= 2);
    assert.ok(participants.every(job => job.resource === sample.resource ||
      ["P8.a", "P8.v"].includes(job.process) && work.some(link => link.relation === "envelope" &&
        link.relatedJob === job.job && jobs.some(copy => copy.job === link.job && copy.resource === sample.resource))),
    "sample references point to the work using that copy resource");
    const outputOf = job => work.find(row => row.event === "work-link" && row.relation === "output" && row.job === job)?.value;
    const actualOutputs = [...new Set(participants.map(job => outputOf(job.job)))].sort();
    const expectedOutputs = jobs.filter(job => job.process === "P8.a" || job.process === "P8.v")
      .map(job => outputOf(job.job)).sort();
    assert.equal(new Set(expectedOutputs).size, 2, "the fixture really admitted distinct picture and sound work");
    assert.deepEqual(actualOutputs, expectedOutputs, "both admitted jobs refer to the one physical copy service sample");
  });

test("a finite original stretch replays only its safe media quantity at each cut",
  { timeout: 5000 }, async t => {
    const seen = observation(t);
    const { clock, rows } = seen;
    const input = await admitOriginalInput({
      sources: [sourceFor([[0, 3]])], reserve: async () => () => {},
      readRanges: async (_source, ranges) => ranges.map(([from, to]) => INPUT.subarray(from, to + 1)),
      now: () => clock.at
    });
    assert.equal(input.kind, "result");
    assert.equal(await input.whole, true);
    Object.assign(input, { from: 0, to: 1 });
    const fixture = soundRun(t, seen, { take: () => input, retain() {}, failureOf: () => null }, [0, 2, 7]);
    const running = fixture.start();
    assert.equal(running.run.to, 1);
    const before = rows.slice();
    clock.at = 600;
    running.piece(0);
    const partial = rows.slice();
    assert.equal(fixture.published.length, 1);
    clock.at = 1400;
    running.piece(1);
    assert.equal(fixture.published.length, 2);

    const raw = rows.filter(row => row.event === "quantity" && row.unit === "seconds");
    assert.deepEqual(raw.map(row => [row.at, row.total, row.done, row.remaining]),
      [[600, 7, 2, 5], [1400, 7, 7, 0]], "the actual safe piece closures produced two distinct quantities");
    const open = rows.find(row => row.event === "job" && row.process === "Open" && row.phase === "start");
    assert.ok(raw.every(row => row.job === open.job && row.activeMs === 0 &&
      row.sampleStart === row.at && row.sampleEnd === row.at));
    const quantities = replay => replay.quantities ?? [];
    assert.deepEqual(quantities(reconstructActualTrace(before)), []);
    const full = reconstructActualTrace(rows.slice().reverse());
    const cut = reconstructActualTrace(partial);
    assert.deepEqual(quantities(cut), raw.slice(0, 1), "the cut retains the owner-observed partial quantity, never future progress");
    assert.deepEqual(quantities(full), raw, "replay returns retained quantities in owner sequence order");
    for (const replay of [cut, full]) {
      assert.equal(replay.work.some(row => row.event === "quantity"), false);
      assert.equal(replay.work.some(row => row.kind === "processing" && row.total === 7), false,
        "commanded remaining work is not processing service");
    }
  });

async function readSharedSuffix(t, enabled) {
  const seen = observation(t, enabled);
  const { clock, rows } = seen;
  const copyStarted = Promise.withResolvers();
  const runReady = Promise.withResolvers();
  const finishCopy = Promise.withResolvers();
  t.after(() => finishCopy.resolve());
  const seedOwner = { id: "picture", outputKey: "picture", file: FILE };
  const sharedSource = ranges => {
    const source = sourceFor(ranges);
    source.input.commonRanges = [];
    return source;
  };
  const reads = [];
  const { inputs } = originalInputs(seen, async output => ({ kind: "result",
    sources: [sharedSource(output === seedOwner ? [[12, 13]] : [[0, 3], [5, 13]])] }),
  async (_source, ranges) => {
    reads.push(...ranges);
    if (ranges[0][0] === 5) {
      copyStarted.resolve();
      await finishCopy.promise;
    }
    return ranges.map(([from, to]) => INPUT.subarray(from, to + 1));
  }, { changed(output, result) { if (output !== seedOwner) runReady.resolve(result); },
    failed(_output, error) { runReady.reject(error); } });
  const seed = await inputs.acquire(seedOwner, 0, 0);
  assert.equal(await seed.whole, true);
  assert.equal(seed.read(0, 12, 13).bytes.toString(), "lm", "the seed lease holds the actual suffix bytes");
  t.after(() => seed.release());

  const fixture = soundRun(t, seen, inputs, [0, 4]);
  assert.equal(inputs.take(fixture.output, 0, 0), null);
  const [, admitted] = await Promise.all([copyStarted.promise, runReady.promise]);
  const running = fixture.start();
  const { run } = running;
  assert.equal(running.runs.originalInputOf(running.token), admitted);
  assert.notEqual(admitted.hold, seed.hold, "each live input owns its own lease");
  assert.equal(admitted.sharedBytes, 2);

  clock.at = 200;
  const request = requestBytes(running, 12);
  await Promise.resolve();
  const cut = rows.slice();
  assert.deepEqual([request.reply.status, request.reply.body], [null, null],
    "the real route awaits the whole copy even though the requested suffix is resident");
  assert.equal(admitted.copySettled, false);
  clock.at = 260;
  assert.equal(admitted.waitedBefore(clock.at), 60, "the original input accounts for an actual pending read");
  const before = {
    held: inputs.held(), ledger: inputs.memoryOf().ledger,
    waiting: run.clock.waitingForInput, workingMs: run.clock.workingMs()
  };
  assert.equal(before.held, 13, "the resident suffix is not allocated twice");
  const parts = before.ledger.parts.slice().sort((left, right) => left.first - right.first);
  assert.deepEqual(parts.map(part => [part.first, part.last, part.loading, [...part.pins].sort()]), [
    [0, 3, false, [admitted.hold]], [5, 11, true, [admitted.hold]], [12, 13, false, [seed.hold, admitted.hold].sort()]
  ], "the new lease pins the already copied suffix but is still loading the adjoining part");

  clock.at = 500;
  finishCopy.resolve();
  const reply = await request.answered;
  assert.equal(await admitted.whole, true);
  clock.at = 550;
  const again = await requestBytes(running, 12).answered;
  const replies = [reply, again].map(answer => [answer.status, answer.headers["Content-Range"], answer.body]);
  assert.deepEqual(replies, [[206, "bytes 12-13/18", "lm"], [206, "bytes 12-13/18", "lm"]]);
  assert.deepEqual(reads, [[12, 13], [0, 3], [5, 11]], "the route starts no extra copy");
  const after = {
    held: inputs.held(), ledger: inputs.memoryOf().ledger,
    waiting: run.clock.waitingForInput, workingMs: run.clock.workingMs()
  };
  assert.deepEqual([before.waiting, before.workingMs, after.waiting, after.workingMs], [false, 160, false, 450]);
  assert.equal(after.held, 13);
  return { cut, rows: rows.slice(), behavior: { before, after, replies, reads } };
}

test("encode-input traces the actual pending read of an already resident shared suffix",
  { timeout: 5000 }, async t => {
    const cases = [];
    for (const enabled of [false, true]) {
      await t.test(enabled ? "tracing on" : "tracing off", async sub => { cases.push(await readSharedSuffix(sub, enabled)); });
    }
    assert.equal(cases.length, 2, "both route controls ran successfully");
    const [off, on] = cases;
    assert.deepEqual(off.rows, []);
    assert.deepEqual(on.behavior, off.behavior);
    assert.ok(on.rows.every(row => validateActualTrace(row) === null));
    const [wait, ...others] = waitStarts(on.cut);
    assert.deepEqual([wait?.at, ...others.map(row => row.at)], [200],
      "the unresolved HTTP read of the resident suffix must already be observable at the cut");
    assert.equal(on.cut.some(row => row.job === wait.job && row.event === "job" && row.phase === "end"), false);
    const { work, jobs } = reconstructActualTrace(on.cut);
    const open = jobs.find(job => job.process === "Open");
    const token = work.find(row => row.event === "work-link" && row.job === open.job && row.relation === "run")?.value;
    assert.ok(work.some(row => row.event === "work-link" && row.job === wait.job &&
      (row.relation === "envelope" && row.relatedJob === open.job && row.relatedJobOwner === open.owner ||
        row.relation === "run" && token !== undefined && row.value === token)), "the live HTTP wait belongs to the actual run");
    assert.deepEqual(waitStarts(on.rows).map(row => row.at), [200], "the later ready read does not enter a wait");
    assert.deepEqual(on.rows.filter(row => row.job === wait.job && row.event === "job" && row.phase === "end")
      .map(row => [row.at, row.outcome]), [[500, "success"]]);
  });

function aggregateCopy(rows) {
  return rows.filter(row => row.event === "work-service" && row.resource === "torrent-thread-reads" &&
    row.kind === "stretch-copy" && row.job === undefined);
}

async function copyWithTwoClocks(t, { enabled = true, headerFails = false, policyElapsed = 150,
  seen = observation(t, enabled), traceStart = 100 } = {}) {
  const { clock, rows } = seen;
  const offset = traceStart - 100;
  clock.at = traceStart;
  const policy = { at: 1000 };
  const picture = { id: "picture", outputKey: "picture", file: FILE };
  const sound = { id: "sound", outputKey: "sound", file: FILE, spec: SOUND };
  const sources = new Map([
    [picture, sourceFor([[0, 3], [5, 13]])],
    [sound, sourceFor([[0, 1], [10, 17]], 1)]
  ]);
  const pictureStretch = Promise.withResolvers();
  const soundReadStarted = Promise.withResolvers();
  const soundRead = Promise.withResolvers();
  t.after(() => { pictureStretch.resolve(); soundRead.resolve(); });
  const calls = [];
  const { inputs } = originalInputs(seen, async output => ({ kind: "result", sources: [sources.get(output)] }),
    async (source, ranges) => {
      const [from] = ranges[0];
      calls.push([source.fileIndex, ...ranges]);
      if (source.fileIndex === 0 && from !== 0) await pictureStretch.promise;
      if (source.fileIndex === 1 && (from !== 0 || headerFails)) {
        soundReadStarted.resolve();
        await soundRead.promise;
        if (headerFails) return null;
      }
      return ranges.map(([start, end]) => INPUT.subarray(start, end + 1));
    }, { now: () => policy.at, openOf: () => ({ seconds: 0.2, measured: true }) });

  const a = await inputs.acquire(picture, 0, 0);
  assert.ok(a);
  assert.equal(a.copySettled, false);
  clock.at = 180 + offset;
  const admittingSound = inputs.acquire(sound, 0, 0);
  if (headerFails) {
    await soundReadStarted.promise;
    clock.at = 240 + offset;
    soundRead.resolve();
  }
  const b = await admittingSound;
  assert.equal(b === null, headerFails, "the second admission preserves the real header read outcome");

  clock.at = (headerFails ? 500 : 320) + offset;
  if (headerFails) policy.at += policyElapsed;
  const prefix = headerFails ? rows.slice() : null;
  assert.equal(a.copySettled, false);
  pictureStretch.resolve();
  assert.equal(await a.whole, true);
  const firstCompletion = prefix ?? rows.slice();
  assert.equal(inputs.stretchTerms().copyBytesPerMs, headerFails ? 13 / policyElapsed : null);
  assert.equal(b?.copySettled ?? false, false);
  if (b) {
    clock.at = 500 + offset;
    policy.at += policyElapsed;
    soundRead.resolve();
    assert.equal(await b.whole, true);
  }
  const decision = { rate: inputs.stretchTerms().copyBytesPerMs, stretch: inputs.stretchFor(picture) };
  const copied = [a.copiedBytes, b?.copiedBytes ?? 0];
  await Promise.all([a.release(), b?.release()]);
  return { firstCompletion, rows: rows.slice(), decision, copied, calls };
}

const copyResourceJobs = jobs => jobs.filter(job => job.resource === "torrent-thread-reads" &&
  ["Header", "Stretch"].includes(job.process));

function assertCopyParticipants(work, jobs, sample) {
  const linked = work.filter(row => row.event === "work-link" && row.relation === "sample" && row.value === sample.sample &&
    (row.sampleOwner ?? row.incarnation) === sample.incarnation);
  const identity = (owner, job) => JSON.stringify([owner, job]);
  assert.deepEqual(linked.map(row => identity(row.incarnation, row.job)).sort(),
    jobs.map(job => identity(job.owner, job.job)).sort(),
    "exactly the actual physical Header and Stretch contenders must be linked");
}

test("a real failed header contender cannot disappear from a qualifying copy-service scope",
  { timeout: 5000 }, async t => {
    const cases = [];
    for (const enabled of [false, true]) {
      await t.test(enabled ? "tracing on" : "tracing off", async sub => {
        cases.push(await copyWithTwoClocks(sub, { enabled, headerFails: true }));
      });
    }
    assert.equal(cases.length, 2, "both failed-header controls ran successfully");
    const [off, on] = cases;
    assert.deepEqual(off.rows, []);
    assert.deepEqual(on.calls, off.calls);
    assert.deepEqual(on.calls, [[0, [0, 3]], [0, [5, 13]], [1, [0, 1]]]);
    assert.deepEqual(on.copied, off.copied);
    assert.deepEqual(on.copied, [13, 0]);
    assert.deepEqual(on.decision, off.decision);
    assert.deepEqual(on.decision, { rate: 13 / 150, stretch: { bytes: 17, openMeasured: true } });

    assert.deepEqual(aggregateCopy(on.firstCompletion), [], "the failed header does not finish the pending period");
    const before = copyResourceJobs(reconstructActualTrace(on.firstCompletion).jobs);
    assert.deepEqual(before.map(job => [job.process, job.outcome]),
      [["Header", "success"], ["Stretch", undefined], ["Header", "failed"]],
      "the failed physical header precedes the still-pending stretch's completion");
    assert.deepEqual(before.at(-1).events.map(row => [row.phase, row.at]), [["start", 180], ["end", 240]]);
    const { work, jobs } = reconstructActualTrace(on.rows);
    const samples = aggregateCopy(work);
    assert.deepEqual(samples.map(row => [row.sampleStart, row.sampleEnd]), [[100, 500]],
      "the qualifying sizing period has one bounded aggregate observation");
    const [sample] = samples;
    if (sample.provenance === "unavailable") {
      assert.ok(sample.reason, "an unavailable aggregate must give a bounded reason");
    } else {
      assert.equal(sample.provenance, "measured");
      assert.deepEqual([sample.total, sample.done, sample.remaining], [13, 13, 0],
        "the failed header contributes no bytes to the original successful counter");
      assertCopyParticipants(work, copyResourceJobs(jobs), sample);
      assert.equal(sample.periodMs, 150, "the failed contender does not change the original sizing period");
    }
  });

test("a copy aggregate retains the policy period and exact physical participants, separately from trace time",
  { timeout: 5000 }, async t => {
    const cases = [];
    for (const options of [{ enabled: false }, { policyElapsed: 0 }, {}]) {
      await t.test(options.enabled === false ? "tracing off"
        : options.policyElapsed === 0 ? "zero policy elapsed" : "tracing on",
      async sub => { cases.push(await copyWithTwoClocks(sub, options)); });
    }
    assert.equal(cases.length, 3, "all policy clock controls ran successfully");
    const [off, zero, on] = cases;
    assert.deepEqual(off.rows, []);
    assert.deepEqual(on.calls, off.calls);
    assert.deepEqual(on.calls, [[0, [0, 3]], [0, [5, 13]], [1, [0, 1]], [1, [10, 17]]]);
    assert.deepEqual(on.copied, off.copied);
    assert.deepEqual(on.copied, [13, 10]);
    assert.deepEqual(on.decision, off.decision);
    assert.deepEqual(on.decision, { rate: 23 / 150, stretch: { bytes: 30, openMeasured: true } });
    assert.deepEqual(zero.calls, on.calls);
    assert.deepEqual(zero.copied, on.copied);
    assert.deepEqual(zero.decision, { rate: null, stretch: null });
    assert.equal(aggregateCopy(zero.rows).some(row => row.provenance === "measured"), false,
      "a positive trace bracket cannot qualify a zero policy duration for sizing");
    assert.deepEqual(aggregateCopy(on.firstCompletion), [], "one completed admission does not finish the shared period");

    const { work, jobs } = reconstructActualTrace(on.rows);
    const samples = aggregateCopy(work);
    assert.deepEqual(samples.map(row => [row.sampleStart, row.sampleEnd, row.provenance, row.total, row.done, row.remaining]),
      [[100, 500, "measured", 23, 23, 0]], "replay keeps the original bytes in the independent observation bracket");
    const [sample] = samples;
    const contenders = copyResourceJobs(jobs);
    assert.deepEqual(contenders.map(job => [job.process, job.outcome]),
      [["Header", "success"], ["Stretch", "success"], ["Header", "success"], ["Stretch", "success"]]);
    assertCopyParticipants(work, contenders, sample);
    assert.equal(sample.periodMs, 150, "replay needs the actual positive sizing denominator, not the monotonic bracket");
    assert.equal(sample.activeMs, undefined, "elapsed sizing time does not measure active copy time");
    assert.equal(sample.done / sample.periodMs, on.decision.rate);
  });

const sampleLinks = (rows, sample) => rows.filter(row => row.event === "work-link" && row.relation === "sample" &&
  row.value === sample.sample && (row.sampleOwner ?? row.incarnation) === sample.incarnation);

function copyReading(replay, sample) {
  return aggregateCopy(replay.work).filter(row => row.incarnation === sample.incarnation && row.sample === sample.sample);
}

function assertUnavailableCopy(replays, sample, message) {
  const readings = replays.map(replay => copyReading(replay, sample));
  assert.deepEqual(readings.map(reading => reading.map(row => [row.provenance, row.sampleStart, row.sampleEnd, row.done, row.periodMs])),
    replays.map(() => [["unavailable", sample.sampleStart, sample.sampleEnd, undefined, undefined]]), message);
  for (const [reading] of readings) {
    assert.equal(validateActualTrace(reading), null, "the unavailable reading has a bounded reason and no numeric estimate");
  }
}

async function twoCopyPeriods(t) {
  const seen = observation(t);
  const first = await copyWithTwoClocks(t, { seen });
  const second = await copyWithTwoClocks(t, { seen, traceStart: 600, policyElapsed: 200 });
  const rows = second.rows;
  const samples = aggregateCopy(rows);
  assert.deepEqual(samples.map(row => [row.incarnation, row.provenance, row.sampleStart, row.sampleEnd, row.done, row.periodMs]),
    [["proxy", "measured", 100, 500, 23, 150], ["proxy", "measured", 600, 1000, 23, 200]]);
  assert.notEqual(samples[0].sample, samples[1].sample, "the two periods have independent physical scopes on the same owner");
  assert.deepEqual(first.decision, { rate: 23 / 150, stretch: { bytes: 30, openMeasured: true } });
  assert.equal(second.decision.rate, 23 / 200);
  const [target, independent] = samples;
  const honest = reconstructActualTrace(rows);
  assert.deepEqual(copyReading(honest, target), [target]);
  assert.deepEqual(copyReading(honest, independent), [independent]);
  return { rows, target, independent };
}

test("a real copy aggregate stays unavailable at each live prefix until its fourth participant link",
  { timeout: 5000 }, async t => {
    const { rows, decision } = await copyWithTwoClocks(t);
    const samples = aggregateCopy(rows);
    assert.equal(samples.length, 1);
    const [sample] = samples;
    const links = sampleLinks(rows, sample);
    assert.equal(links.length, 4);
    assert.ok(links.every(row => row.incarnation === sample.incarnation && row.sequence > sample.sequence));
    const { work, jobs } = reconstructActualTrace(rows);
    assertCopyParticipants(work, copyResourceJobs(jobs), sample);

    const boundaries = [sample.sequence, ...links.map(row => row.sequence)];
    const cuts = boundaries.map(end => reconstructActualTrace(rows.filter(row => row.sequence <= end)));
    assert.deepEqual(cuts.map(cut => sampleLinks(cut.work, sample)), boundaries.map((_, index) => links.slice(0, index)),
      "replay may not borrow a participant link after the inclusive owner sequence cut");
    const measured = cuts.at(-1);
    assert.deepEqual(copyReading(measured, sample), [sample], "the fourth link makes the original measurement usable");
    assert.deepEqual([sample.sampleStart, sample.sampleEnd, sample.total, sample.done, sample.remaining, sample.periodMs],
      [100, 500, 23, 23, 0, 150]);
    assert.equal(sample.done / sample.periodMs, decision.rate);
    assertUnavailableCopy(cuts.slice(0, -1), sample,
      "the sample must not expose a usable measured rate at any cut before the fourth link");
    assert.equal(sample.participantCount, 4, "the producer declares its exact distinct physical participant count");
  });

for (const sameSequence of [true, false]) {
  const deliveryTime = sameSequence ? "the same sequence" : "a later sequence";
  test(`conflicting participant authority at ${deliveryTime} invalidates only its real copy aggregate`,
    { timeout: 5000 }, async t => {
      const { rows, target, independent } = await twoCopyPeriods(t);
      const [participant] = sampleLinks(rows, target);
      const terminal = rows.find(row => row.event === "job" && row.incarnation === participant.incarnation &&
        row.job === participant.job && row.phase === "end");
      assert.ok(terminal, "the contradiction concerns a real, completed copy participant");
      const last = rows.at(-1);
      const stamp = sameSequence ? {} : { sequence: last.sequence + 1, at: last.at };
      const conflict = { ...terminal, ...stamp, resource: "other-copy-resource" };
      assert.equal(validateActualTrace(conflict), null);

      const earlier = reconstructActualTrace(rows);
      assert.deepEqual(copyReading(earlier, target), [target], "before conflicting delivery the target is usable");
      const forward = [...rows, conflict];
      const reads = [forward, forward.toReversed()].map(delivery => reconstructActualTrace(delivery));
      for (const read of reads) {
        assert.deepEqual(copyReading(read, independent), [independent], "the other measured period must stay usable");
        assert.ok(read.reasons.includes("conflicting-job"), "replay notices the authoritative lifecycle contradiction");
      }
      assertUnavailableCopy(reads, target, "conflicting participant authority must withhold the affected measured rate");
    });

  test(`different policy periods at ${deliveryTime} never select a measured winner`,
    { timeout: 5000 }, async t => {
      const { rows, target, independent } = await twoCopyPeriods(t);
      const last = rows.at(-1);
      const stamp = sameSequence ? {} : { sequence: last.sequence + 1, at: last.at };
      const duplicate = { ...target, ...stamp };
      const conflict = { ...duplicate, periodMs: target.periodMs + 1 };
      assert.equal(validateActualTrace(conflict), null);

      const identical = [...rows, duplicate];
      const incompatible = [...rows, conflict];
      const honestCut = reconstructActualTrace(rows.filter(row => row.sequence <= last.sequence));
      assert.deepEqual(copyReading(honestCut, target), [target], "the unchanged earlier cut retains its measured value");
      for (const delivery of [identical, identical.toReversed()]) {
        const replay = reconstructActualTrace(delivery);
        assert.equal(copyReading(replay, target).length, 1, "an exact duplicate is one usable sample");
        const [reading] = copyReading(replay, target);
        assert.deepEqual([reading.provenance, reading.done, reading.periodMs], ["measured", target.done, target.periodMs]);
        assert.deepEqual(copyReading(replay, independent), [independent]);
      }
      const reads = [incompatible, incompatible.toReversed()].map(delivery => reconstructActualTrace(delivery));
      for (const read of reads) {
        assert.deepEqual(copyReading(read, independent), [independent], "the other measured period must stay usable");
      }
      assertUnavailableCopy(reads, target, "incompatible periods with an agreed bracket must not expose a numeric winner");
    });
}
