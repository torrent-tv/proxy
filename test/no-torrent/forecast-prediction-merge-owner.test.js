import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { segmentReading } from "../../services/media/segment-reading.js";
import { PlaybackResolution } from "../../services/torrent/PlaybackResolution.js";
import { reserveOpening } from "../../utils/opening-owner.js";
import { replay } from "./helpers/forecast-prediction-fixtures.js";
import { SEEK_B, SEEK_C, withSeek } from "./helpers/viewer-seeks.js";
import { ACTION, atomsOf, beginnings, OWNER, progressScene } from "./support/forecast-prediction-owner.js";

const OTHER = Object.freeze({ page: "other-page", action: "seek-second", revision: 3, consumer: "other", seekId: SEEK_B });
const REVISION = 8;
const mergeOps = rows => rows.filter(row => row.event === "opening-op" && row.row === "Merge" && row.mapRevision === REVISION);
const binds = rows => rows.filter(row => row.event === "prediction-bind" && row.actual.row === "Merge");

async function rig(t, { onRecord } = {}) {
  const scene = await progressScene(t, { onRecord });
  const { manager, session, trace } = scene;
  const { sourceKey, fileIndex } = session.file;
  const { timeline } = session;
  const raw = { ranges: [[100, 109], [140, 149]], method: "source-range-cache" };
  const tracks = [{ type: "video", trackNumber: 1, declaredIndex: 0 }];
  const choices = [{ type: "video", index: 0, mode: "copy" }];
  const registered = [];
  let duringTurn;
  let outputKey = "raw-primer-output";
  let clockStep = 10;
  let knownRanges = raw;
  const resolution = new PlaybackResolution({
    paramsFor: async () => ({ fileSize: session.file.length }),
    sourceRanges: {
      tracksOf: async () => ({ kind: "result", trackList: tracks }),
      shiftOf: async () => ({ kind: "result", shift: 0 }),
      navigable: async () => ({ kind: "result", value: false }),
      keyOf: (_source, _file, interval) => String(interval.from),
      cached: () => knownRanges,
      resolve: async () => ({ kind: "needs-source" })
    },
    segmentReading,
    playedOutputsOf: () => [{ outputKey, timeline, choices, revision: 0, sizes: () => new Map() }],
    pieceLengthOf: () => 16,
    noteSegmentInput: (_source, _file, output, index, ranges) => registered.push({ output, index, ranges }),
    refresh: async () => {},
    observeWait() {},
    clock: () => { scene.advance(clockStep); return performance.now(); },
    turns: () => async () => { await duringTurn?.(); }
  });
  const sourceInputs = manager.sourceInputsFor;
  manager.sourceInputsFor = (output, index) => index === 0 ? null : sourceInputs(output, index);
  const observed = [];
  manager.startupWorkOf = request => {
    const work = resolution.startupWorkOf(request);
    observed.push(...work);
    return work;
  };
  function run(openingDemands, { revision = REVISION, isCurrent = () => true, turn = null } = {}) {
    duringTurn = turn;
    return resolution.resolve({ sourceKey, fileIndex, revision, isCurrent, openingDemands, openingTrace: trace.openingTrace,
      zones: [{ from: 0, to: 4, priority: 100, urgent: true, deadlineAt: Date.now() }] });
  }
  await run([], { revision: REVISION - 1 });
  assert.deepEqual(registered.map(({ output, index }) => [output, index]), [["raw-primer-output", 0]],
    "the prior service sample came from a real earlier Merge on identical raw ranges");
  outputKey = session.outputKey;
  clockStep = 31;

  async function demand(scope, request, generation = 7) {
    const viewer = manager.viewers.get(scope.consumer) ??
      withSeek(manager.viewers.selectsFile(scope.consumer, sourceKey, fileIndex), scope.seekId);
    manager.viewers.of(session, scope.consumer);
    manager.viewerRequests.noteWaitFileSnapshot({ consumerId: scope.consumer, sourceKey, fileIndex,
      fileName: session.file.name, fileLength: session.file.length, viewerToken: viewer });
    const opening = manager.viewerPlaybackState.openingFor(viewer, session.file);
    assert.ok(opening, "the current viewer's actual wait owns its demand");
    const observation = await scene.admit(request, scope, generation);
    const { openingContext } = observation;
    return { ...opening, actionId: opening.openingId, outputKey, from: 0, to: 4, firstSegmentIndex: 0,
      openingContext, openingIsCurrent: observation.isDemandCurrent,
      isCurrent: () => manager.viewerPlaybackState.openingFor(viewer, session.file) === opening };
  }
  async function forecast(request, scope = ACTION, generation = 7) {
    const start = observed.length;
    await scene.ask(request, scope, generation);
    const found = observed.slice(start).find(work => work.kind === "work" && work.id.startsWith("P4.1/"));
    assert.ok(found, "the real progress calculation asked the pending Merge owner for its first input");
    return found;
  }
  return { ...scene, run, demand, forecast, registered, uncache() { knownRanges = null; }, restoreRanges() { knownRanges = raw; } };
}

function targetOf(rows, request) {
  const begin = beginnings(rows, "proxy-startup").find(row => row.scope.request === request);
  assert.ok(begin, `the real startup scheduler must emit its prediction for ${request}`);
  const atom = atomsOf(rows, begin.cut).find(row => row.operation === "range-merge" && row.role === "work");
  assert.ok(atom, "retain a required range merge as physical predicted work");
  return { begin, atom };
}

function admittedBinding(rows, bind, terminal, demand, atom, settlement = "satisfy") {
  assert.deepEqual([bind.producer, bind.incarnation, bind.epoch, bind.target], ["proxy", OWNER, String(performance.timeOrigin), atom.binding.target]);
  assert.deepEqual([bind.scope.page, bind.scope.action, bind.scope.revision, bind.scope.consumer, bind.scope.generation, bind.scope.request],
    ["page", "action", "revision", "consumer", "generation", "request"].map(key => demand.openingContext[key]));
  assert.equal(bind.scope.seekId, demand.seekId);
  assert.deepEqual([bind.actual.kind, bind.actual.row, bind.actual.op], ["opening", "Merge", terminal.op]);
  assert.ok(bind.sequence < terminal.sequence, "the actual owner associated its exact operation before its result was known");
  const links = rows.filter(row => row.event === "opening-link" && row.row === "Merge" && row.edge === bind.actual.edge);
  assert.deepEqual(links.map(row => row.phase), ["attach", settlement]);
  for (const link of links) {
    assert.equal(link.op, terminal.op);
    assert.equal(link.resource, terminal.resource);
    assert.equal(link.request, demand.openingContext.request);
    const { request: _request, ...scope } = demand.openingContext;
    assert.deepEqual(link.scope, scope);
  }
}

test("two independently admitted startup cuts bind to one actual physical Merge with two exact demand edges",
  { timeout: 5000 }, async t => {
    const fixture = await rig(t);
    const first = await fixture.demand(ACTION, "file-a");
    const second = await fixture.demand(OTHER, "file-b", 9);
    const pending = [];
    let snapshot;
    await fixture.run([first, second], { turn: async () => {
      pending.push(await fixture.forecast("prediction-a"), await fixture.forecast("prediction-b", OTHER, 9));
      snapshot = JSON.stringify(fixture.rows.filter(row => row.event.startsWith("prediction-")));
      assert.equal(mergeOps(fixture.rows).length, 0, "capture precedes the physical read");
    } });
    assert.equal(pending.length, 2);
    assert.equal(pending[0].operationId, pending[1].operationId, "two distinct actions request one native pending lifetime");
    assert.notEqual(pending[0].actionId, pending[1].actionId);
    assert.deepEqual(pending.map(work => [work.remainingWork.amount, work.service?.rate]), [[2, 200], [2, 200]]);
    const terminals = mergeOps(fixture.rows).filter(row => row.phase === "end" && row.outcome === "success");
    assert.equal(terminals.length, 1, "the real owner computed one Merge, not one per demand");
    const [terminal] = terminals;
    const nativeEdges = fixture.rows.filter(row => row.event === "opening-link" && row.op === terminal.op && row.phase === "satisfy");
    assert.deepEqual(nativeEdges.map(row => row.request), ["file-a", "file-b"]);
    const byRequest = new Map(binds(fixture.rows).map(bind => [bind.scope.request, bind]));
    assert.equal(byRequest.size, 2, "the actual convert owner must emit bindings for both admitted demands");
    const predictions = [targetOf(fixture.rows, "prediction-a"), targetOf(fixture.rows, "prediction-b")];
    const [left, right] = predictions.map(({ atom }) => atom.binding);
    assert.deepEqual(left, right, "the two analytical atoms point to the same physical alias");
    assert.deepEqual([left.state, left.producer, left.owner], ["target", "proxy", OWNER]);
    assert.notEqual(byRequest.get("file-a").actual.edge, byRequest.get("file-b").actual.edge);
    for (const [index, demand] of [first, second].entries()) {
      const { begin, atom } = predictions[index];
      admittedBinding(fixture.rows, byRequest.get(demand.openingContext.request), terminal, demand, atom);
      assert.deepEqual(atom.work, { state: "known", amount: 2, unit: "input-ranges" });
      assert.deepEqual(atom.finish, { state: "known", at: begin.originAt + 10 },
        "the old 2 / 200 s service remains, not the later actual service");
      assert.ok(terminal.sequence > atom.sequence);
    }
    const before = JSON.parse(snapshot);
    assert.deepEqual(fixture.rows.filter(row => row.event.startsWith("prediction-")).slice(0, before.length), before,
      "later actual evidence is separate from the previously frozen cut");
  });

test("a withdrawn Merge prediction never binds to a new pass over identical output and segment coordinates",
  { timeout: 5000 }, async t => {
    const fixture = await rig(t);
    const demand = await fixture.demand(ACTION, "file-a");
    let current = true;
    let withdrawn, replacement;
    await fixture.run([demand], { isCurrent: () => current, turn: async () => {
      withdrawn = await fixture.forecast("withdrawn");
      current = false;
    } });
    assert.equal(mergeOps(fixture.rows).length, 0, "the old pass was withdrawn before its actual merge");
    await fixture.run([demand], { turn: async () => {
      replacement = await fixture.forecast("replacement");
    } });
    assert.ok(withdrawn?.operationId && replacement?.operationId);
    assert.notEqual(withdrawn.operationId, replacement.operationId);
    assert.deepEqual([withdrawn.observation.outputKey, withdrawn.observation.segmentIndex, withdrawn.observation.revision],
      [replacement.observation.outputKey, replacement.observation.segmentIndex, replacement.observation.revision]);
    const [terminal] = mergeOps(fixture.rows).filter(row => row.phase === "end");
    assert.equal(terminal?.outcome, "success");
    assert.equal(binds(fixture.rows).length, 1, "only the second physical occurrence supplies actual binding");
    const old = targetOf(fixture.rows, "withdrawn").atom;
    const fresh = targetOf(fixture.rows, "replacement").atom;
    assert.equal(fresh.binding.state, "target");
    assert.notEqual(old.binding.target, fresh.binding.target, "same asset coordinates are not a physical lifetime");
    admittedBinding(fixture.rows, binds(fixture.rows)[0], terminal, demand, fresh);
  });

test("unavailable source work stays unresolved even when a later Merge uses the same range coordinates",
  { timeout: 5000 }, async t => {
    const fixture = await rig(t);
    const demand = await fixture.demand(ACTION, "file-a");
    fixture.uncache();
    let unavailable;
    await fixture.run([demand], { turn: async () => { unavailable = await fixture.forecast("unavailable"); } });
    assert.equal(unavailable?.remainingWork.amount, null);
    assert.equal(mergeOps(fixture.rows).length, 0, "an unanswered source read is not a physical Merge completion");
    assert.ok(fixture.rows.some(row => row.event === "opening-op" && row.row === "P4.1" && row.outcome === "pending"));
    fixture.restoreRanges();
    await fixture.run([demand], { turn: async () => { await fixture.forecast("returned"); } });
    const terminal = mergeOps(fixture.rows).find(row => row.phase === "end");
    assert.equal(terminal?.outcome, "success");
    const missing = targetOf(fixture.rows, "unavailable").atom;
    assert.equal(missing.work.state, "unknown");
    assert.equal(missing.finish.state, "unknown");
    assert.ok(!binds(fixture.rows).some(bind => bind.target === missing.binding.target),
      "the later work must not complete the first missing input");
  });

test("the last admitted Merge edge can bind but an over-capacity demand cannot borrow it",
  { timeout: 5000 }, async t => {
    const fixture = await rig(t);
    const first = await fixture.demand(ACTION, "file-a");
    const second = await fixture.demand(OTHER, "file-b", 9);
    // Keep 61 edge slots occupied. Two real P4.1 edges leave one for the physical Merge.
    const held = Array.from({ length: 61 }, () => reserveOpening(fixture.trace.openingTrace, "edge"));
    assert.ok(held.every(Boolean));
    try {
      await fixture.run([first, second], { turn: async () => {
        await fixture.forecast("prediction-a");
        await fixture.forecast("prediction-b", OTHER, 9);
      } });
    } finally { held.forEach(release => release()); }
    const [terminal] = mergeOps(fixture.rows).filter(row => row.phase === "end");
    assert.equal(terminal?.outcome, "success");
    const edges = fixture.rows.filter(row => row.event === "opening-link" && row.op === terminal.op && row.phase === "satisfy");
    assert.deepEqual(edges.map(row => row.request), ["file-a"]);
    assert.ok(fixture.rows.some(row => row.event === "loss" && row.reason === "overflow"));
    assert.deepEqual(binds(fixture.rows).map(row => row.scope.request), ["file-a"],
      "the physical owner's surviving edge is exact; the rejected demand cannot borrow it");
    admittedBinding(fixture.rows, binds(fixture.rows)[0], terminal, first, targetOf(fixture.rows, "prediction-a").atom);
  });

test("physical Merge success cannot turn a detached demand into a successful prediction outcome",
  { timeout: 5000 }, async t => {
    let cancelDemand = () => {};
    const fixture = await rig(t, { onRecord: row => {
      if (row.event === "opening-op" && row.row === "Merge" && row.phase === "start" && row.mapRevision === REVISION) cancelDemand();
    } });
    const first = await fixture.demand(ACTION, "file-a");
    const second = await fixture.demand(OTHER, "file-b", 9);
    cancelDemand = () => withSeek(fixture.manager.viewers.get(OTHER.consumer), SEEK_C);
    await fixture.run([first, second], { turn: async () => {
      await fixture.forecast("prediction-a");
      await fixture.forecast("prediction-b", OTHER, 9);
    } });
    const [terminal] = mergeOps(fixture.rows).filter(row => row.phase === "end");
    assert.equal(terminal?.outcome, "success", "the other admitted viewer still needed the physical work");
    const links = fixture.rows.filter(row => row.event === "opening-link" && row.op === terminal.op && row.phase !== "attach");
    assert.deepEqual(links.map(row => [row.request, row.phase]), [["file-a", "satisfy"], ["file-b", "detach"]]);
    const predictions = [targetOf(fixture.rows, "prediction-a"), targetOf(fixture.rows, "prediction-b")];
    const [started] = mergeOps(fixture.rows).filter(row => row.phase === "start");
    assert.equal(started.op, terminal.op);
    const byRequest = new Map(binds(fixture.rows).map(row => [row.scope.request, row]));
    for (const [i, [request, demand]] of [["file-a", first], ["file-b", second]].entries()) {
      const bound = byRequest.get(request);
      assert.ok(bound, `the ${links[i].phase} demand must have a typed exact association`);
      assert.equal(bound.actual.edge, links[i].edge, "each demand owns its own native edge");
      admittedBinding(fixture.rows, bound, terminal, demand, predictions[i].atom, links[i].phase);
      const attach = fixture.rows.find(row => row.event === "opening-link" && row.edge === bound.actual.edge && row.phase === "attach");
      assert.ok(attach.sequence < bound.sequence && bound.sequence < started.sequence,
        "both exact native demand associations were published before the shared physical start");
    }
    assert.equal(byRequest.get("file-b").scope.seekId, SEEK_B, "later viewer state cannot relabel a captured demand");
    assert.deepEqual(predictions[0].atom.binding, predictions[1].atom.binding, "the two demands address the same physical alias");
    const report = replay(fixture.rows, { kind: "proxy-startup", owner: OWNER });
    const [successful, cancelled] = predictions.map(({ begin, atom }) =>
      report.cuts.find(cut => cut.header?.cut === begin.cut)?.atoms.find(row => row.prediction.atom === atom.atom));
    const key = ["opening", "proxy", OWNER, terminal.op];
    assert.deepEqual([successful?.binding, successful?.actualOutcome, successful?.actualKey], ["matched", "success", key]);
    assert.deepEqual([cancelled?.binding, cancelled?.actualOutcome, cancelled?.actualKey], ["matched", "cancelled", key]);
    assert.deepEqual([cancelled.attribution.totalMs, cancelled.attribution.inheritedMs, cancelled.attribution.localMs],
      [null, null, null], "a cancelled demand has no positive service score");
    assert.equal(report.actuals.filter(row => JSON.stringify(row.key) === JSON.stringify(key)).length, 1,
      "the native execution appears once in the distinct actuals");
  });

test("prediction targets have an independent 128-slot owner limit and released slots can be reused",
  { timeout: 5000 }, async t => {
    const fixture = await rig(t);
    await fixture.demand(ACTION, "file-a");
    const port = fixture.trace.openingTrace;
    const releases = [];
    const occupation = reserveOpening(port, "operation");
    const edge = reserveOpening(port, "edge");
    assert.ok(occupation && edge, "the native-operation and demand-edge pools are already in use");
    try {
      for (let i = 0; i < 128; i++) {
        const release = reserveOpening(port, "prediction");
        assert.equal(typeof release, "function", `prediction slot ${i + 1} is independently admitted`);
        releases.push(release);
      }
      const earlier = fixture.rows.filter(row => row.event === "loss").length;
      assert.equal(reserveOpening(port, "prediction"), null, "prediction slot 129 has no available physical lifetime alias");
      const loss = fixture.rows.filter(row => row.event === "loss").slice(earlier);
      assert.deepEqual(loss.map(row => [row.incarnation, row.reason, row.count]), [[OWNER, "overflow", 1]]);
      releases.pop()();
      const reused = reserveOpening(port, "prediction");
      assert.equal(typeof reused, "function");
      releases.push(reused);
    } finally {
      for (const release of releases) release();
      occupation();
      edge();
    }
  });

test("pending Merge work cannot lend its physical target to another admitted generation of the same demand",
  { timeout: 5000 }, async t => {
    const fixture = await rig(t);
    const actual = await fixture.demand(ACTION, "file-a", 7);
    assert.ok(actual.openingIsCurrent(), "the native source route first admitted generation seven");
    // This fake owner keeps the physical demand alive while the forecast request admits
    // a different generation. A vanished native edge is not a test of generation matching.
    const pending = { ...actual, openingIsCurrent: () => true };
    let work;
    await fixture.run([pending], { turn: async () => { work = await fixture.forecast("generation-eight", ACTION, 8); } });
    assert.equal(actual.openingContext.generation, 7);
    assert.ok(work?.operationId, "the forecast still examined the same pending native work");
    const terminal = mergeOps(fixture.rows).find(row => row.phase === "end");
    assert.equal(terminal?.outcome, "success");
    assert.ok(fixture.rows.some(row => row.event === "opening-link" && row.op === terminal.op &&
      row.scope.generation === 7 && row.phase === "satisfy"));
    const { begin, atom } = targetOf(fixture.rows, "generation-eight");
    assert.equal(begin.scope.generation, 8);
    assert.equal(atom.binding.state, "unmapped");
    assert.ok(!binds(fixture.rows).some(row => row.scope.generation === 8));
  });

test("a Merge service sample preserves its native facts without copying its earlier lookup age into the cut",
  { timeout: 5000 }, async t => {
    const fixture = await rig(t);
    const first = await fixture.demand(ACTION, "file-a");
    const second = await fixture.demand(OTHER, "file-b", 9);
    const lookups = [];
    const read = fixture.manager.startupWorkOf;
    fixture.manager.startupWorkOf = request => {
      const work = read(request);
      for (const term of work) {
        const sample = term.service?.capture;
        if (sample?.validity === "valid") lookups.push({ sample, at: performance.now() });
      }
      fixture.advance(137);
      return work;
    };
    const priced = [];
    await fixture.run([first, second], { turn: async () => {
      priced.push(await fixture.forecast("sample-a"), await fixture.forecast("sample-b", OTHER, 9));
    } });
    const [firstSample, secondSample] = priced.map(work => work.service.capture);
    assert.equal(firstSample.id, secondSample.id, "both calculated durations used the same real earlier Merge sample");
    assert.ok(firstSample.startedAt < firstSample.completedAt);
    const [terminal] = mergeOps(fixture.rows).filter(row => row.phase === "end" && row.outcome === "success");
    assert.ok(terminal);
    assert.ok(!mergeOps(fixture.rows).some(row => row.op === terminal.op && row.phase === "acquire"),
      "the live Merge owner supplies no independent lane grant");
    const ids = [];
    for (const [i, request] of ["sample-a", "sample-b"].entries()) {
      const native = priced[i].service;
      const lookup = lookups.find(entry => entry.sample === native.capture);
      assert.ok(lookup);
      assert.equal(native.capture.ageMs, lookup.at - native.capture.completedAt);
      const { begin, atom } = targetOf(fixture.rows, request);
      assert.ok(begin.captureAt > lookup.at, "capture is strictly after the native lookup");
      const { durationMs, rate, sample, unit } = atom.service;
      assert.equal(atom.service.state, "known");
      assert.ok(durationMs === undefined || durationMs === 10);
      assert.ok(rate === undefined || rate === 200 && unit === "input-ranges");
      assert.ok(durationMs === 10 || rate === 200, "retain the original service used by the schedule");
      assert.deepEqual([sample?.validity, sample?.owner, sample?.epoch, sample?.startedAt, sample?.completedAt],
        ["valid", OWNER, begin.epoch, native.capture.startedAt, native.capture.completedAt]);
      assert.match(sample.id, /^[A-Za-z0-9_-]{1,128}$/);
      assert.match(sample.scope, /^[A-Za-z0-9_-]{1,128}$/);
      ids.push(sample.id);
      assert.deepEqual(atom.finish, { state: "known", at: begin.originAt + 10 });
      if (sample.ageMs !== undefined) assert.equal(sample.ageMs, begin.captureAt - sample.completedAt,
        "an optional age belongs to the exact cut, not the earlier sample lookup");
      const result = replay(fixture.rows, { cut: begin.cut }).cuts[0];
      const actual = result.atoms.find(row => row.prediction.atom === atom.atom);
      const total = terminal.at - atom.finish.at;
      assert.deepEqual([actual.binding, actual.actualOutcome], ["matched", "success"]);
      assert.deepEqual(actual.attribution, { state: "unallocated", totalMs: [total, total],
        inheritedMs: null, localMs: null, unallocatedMs: [total, total] });
      assert.deepEqual(result.earliestLocal, []);
    }
    assert.equal(new Set(ids).size, 1, "one original service sample keeps one opaque identity across its cuts");
  });
