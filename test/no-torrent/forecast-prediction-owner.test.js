import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import * as contract from "../../contract/envelope.js";
import { openingAlias } from "../../utils/opening-owner.js";
import { recordKey, replay } from "./helpers/forecast-prediction-fixtures.js";
import { SEEK_A, SEEK_B, withSeek } from "./helpers/viewer-seeks.js";
import { ACTION, atomsOf, beginnings, OWNER, progressScene, readiness, references } from "./support/forecast-prediction-owner.js";

const options = { timeout: 5000 };

function sealed(rows, begin) {
  const atoms = atomsOf(rows, begin.cut);
  const seal = rows.find(row => row.event === "prediction-cut" && row.phase === "seal" && row.cut === begin.cut);
  assert.equal(seal?.state, "complete", "the real model cut sealed, including explicit unknowns");
  assert.equal(begin.atoms, atoms.length);
  assert.equal(seal.atoms, atoms.length);
  assert.deepEqual(atoms.map(atom => atom.ordinal), atoms.map((_, index) => index + 1));
  assert.equal(new Set(atoms.map(atom => atom.atom)).size, atoms.length);
  for (const row of [begin, ...atoms, seal]) {
    const json = JSON.stringify(row);
    assert.ok(Buffer.byteLength(json) <= 1900);
    assert.equal(contract.validateActualTrace(JSON.parse(json)), null);
    assert.equal(row.observedAt, undefined, "capture time must not overwrite publication time");
    assert.ok(!json.includes("torrent:abc") && !json.includes("video.mkv") && !json.includes("fmt=fmp4"));
  }
  return atoms;
}

test("a fresh continuity cut keeps the model origin, capture, and the original first required schedule",
  { ...options }, async t => {
    const scene = await progressScene(t);
    const getStats = scene.manager.getSourceStats;
    scene.manager.getSourceStats = (...args) => {
      scene.advance(19);
      return getStats(...args);
    };
    const note = scene.manager.forecastDiagnostics.note;
    scene.manager.forecastDiagnostics.note = (...args) => { scene.advance(31); return note(...args); };
    const body = await scene.ask("fresh");
    const model = scene.diagnostic().firstRequiredStages[0];
    assert.ok(Number.isFinite(model.productionCompleteSeconds) && model.productionCompleteSeconds > 0,
      "the existing forecast really has a finite production completion");
    assert.ok(Number.isFinite(model.deliveryCompleteSeconds) && model.deliveryCompleteSeconds > model.productionCompleteSeconds);
    assert.equal(model.browserLoadToParseSeconds, null);
    assert.equal(model.appendRequestToAckSeconds, null);
    const [existing] = readiness(scene.rows);
    assert.equal(existing?.phase, "computed", "the real route admitted the typed request to the forecast owner");
    const cuts = beginnings(scene.rows, "proxy-continuity");
    assert.equal(cuts.length, 1, "fresh real computation must emit one continuity cut");
    const [begin] = cuts;
    assert.deepEqual(begin.scope, { ...ACTION, generation: 7, request: "fresh" });
    assert.deepEqual([begin.incarnation, begin.epoch, begin.result], [OWNER, String(performance.timeOrigin), existing.result]);
    assert.equal(begin.originAt, body.delayStatedAtProxyMs);
    assert.equal(begin.captureAt, body.snapshotAtProxyMs, "later diagnostics do not replace the input capture mark");
    assert.ok(begin.captureAt > begin.originAt && begin.captureAt <= begin.at);
    const atoms = sealed(scene.rows, begin);
    const hasFinish = (operation, seconds) => atoms.some(atom => atom.operation === operation &&
      atom.finish.state === "known" && Math.abs(atom.finish.at - (begin.originAt + 1000 * seconds)) < 1e-8);
    assert.ok(hasFinish("production", model.productionCompleteSeconds));
    assert.ok(hasFinish("delivery", model.deliveryCompleteSeconds));
    for (const [operation, reason] of [["fragment-load-to-parse", model.browserLoadToParseReason],
      ["append-to-ack", model.appendRequestToAckReason]]) {
      assert.ok(atoms.some(atom => atom.operation === operation && atom.finish.state === "unknown" &&
        (atom.finish.reason === reason || atom.service.reason === reason)),
      `${operation} may not borrow a duration from an earlier browser observation`);
    }
  });

test("running polls and later retained replies reference the original readiness result without rewriting its cut",
  { ...options }, async t => {
    const scene = await progressScene(t, { held: true });
    const statsReached = Promise.withResolvers();
    const getStats = scene.manager.getSourceStats;
    scene.manager.getSourceStats = (...args) => { statsReached.resolve(); return getStats(...args); };
    const first = scene.ask("first");
    let during, pendingAgain, pendingTape;
    try {
      await Promise.race([statsReached.promise, first.then(() => assert.fail("the computation was not held at the fake statistics port"))]);
      scene.advance(19);
      during = await scene.ask("running-a");
      scene.advance(8);
      pendingAgain = await scene.ask("running-b");
      pendingTape = scene.rows.slice();
      assert.equal(beginnings(scene.rows, "proxy-continuity").length, 0, "input capture is not complete while statistics are held");
    } finally { scene.gate.release(); }
    const original = await first;
    const previous = JSON.stringify(scene.rows.filter(row => row.event !== "prediction-reference"));
    scene.gate.held = false;
    scene.advance(1000);
    const retained = await scene.ask("retained-a");
    scene.advance(1000);
    const retainedAgain = await scene.ask("retained-b");
    assert.equal(during.reason, "forecast-running");
    assert.equal(pendingAgain.reason, "forecast-running");
    assert.equal(scene.forecasts.length, 1);
    assert.ok(retained.stored);
    assert.ok(retainedAgain.stored);
    assert.ok(retainedAgain.delayStatedAtProxyMs > retained.delayStatedAtProxyMs &&
      retained.delayStatedAtProxyMs > original.delayStatedAtProxyMs);
    const [firstRunning, secondRunning, computed, firstRetained, secondRetained] = readiness(scene.rows);
    assert.deepEqual([firstRunning, secondRunning, firstRetained, secondRetained].map(row => row.result),
      Array(4).fill(computed.result));
    assert.deepEqual(references(scene.rows).map(row => [row.state, row.result, row.scope]), [
      ["running", computed.result, { ...ACTION, generation: 7, request: "running-a" }],
      ["running", computed.result, { ...ACTION, generation: 7, request: "running-b" }],
      ["retained", computed.result, { ...ACTION, generation: 7, request: "retained-a" }],
      ["retained", computed.result, { ...ACTION, generation: 7, request: "retained-b" }]
    ], "each pending or retained response must cite the original result with its separate request scope");
    assert.equal(beginnings(scene.rows, "proxy-continuity").length, 1);
    assert.equal(JSON.stringify(scene.rows.filter(row => row.event !== "prediction-reference").slice(0, JSON.parse(previous).length)),
      previous, "later polls may not mutate the captured records already submitted to the sink");

    const [begin] = beginnings(scene.rows, "proxy-continuity");
    const allRefs = references(scene.rows);
    assert.ok(allRefs[1].sequence < begin.sequence && begin.sequence < allRefs[2].sequence,
      "the ready result really publishes after running requests and before retained requests");
    assert.deepEqual([begin.originAt, begin.captureAt], [original.delayStatedAtProxyMs, original.snapshotAtProxyMs]);
    const selection = { kind: "proxy-continuity" };
    const pending = replay(pendingTape, selection);
    assert.equal(pending.counts.cuts, 0);
    assert.deepEqual(pending.references.map(row => [row.state, row.originCut]),
      Array(2).fill(["unresolved-origin", null]));
    const resolved = replay(scene.rows, selection);
    assert.deepEqual(resolved.cuts.map(row => row.header), [begin]);
    assert.deepEqual(resolved.references, allRefs.map(row => ({
      record: recordKey(row), originCut: ["proxy", OWNER, begin.cut], state: row.state
    })));
  });

test("on a retained continuity reply materially changed startup work has a new independent schedule",
  { ...options }, async t => {
    const scene = await progressScene(t);
    const { sourceKey, fileIndex } = scene.session.file;
    scene.manager.viewerRequests.noteWaitFileSnapshot({ consumerId: "viewer", sourceKey, fileIndex,
      fileName: "video.mkv", fileLength: scene.session.file.length, viewerToken: scene.viewer });
    const sourceInputs = scene.manager.sourceInputsFor;
    scene.manager.sourceInputsFor = (output, index) => index === 0 ? null : sourceInputs(output, index);
    let count = 4;
    let advanceScheduleClock = true;
    scene.manager.startupWorkOf = ({ actionId }) => {
      if (advanceScheduleClock) scene.advance(17);
      const id = "P4.1/raw-source-work";
      const operationId = "raw-source-operation";
      const amount = count;
      return [{ id, actionId, operationId, kind: "work", state: "pending", remainingWork: { amount, unit: "input-ranges" },
        service: { key: "fake-serial-lane", unit: "input-ranges", rate: 2, rateKey: "raw-sample",
          appliesTo: { id, actionId, operationId, amount, unit: "input-ranges" },
          capture: { id: "raw-sample", owner: "proxy-playback-resolution", validity: "valid", clockEpoch: performance.timeOrigin,
            startedAt: 990_000, completedAt: 992_000, ageMs: performance.now() - 992_000 } } }];
    };
    const initial = await scene.ask("initial");
    const firstWork = scene.diagnostic().startupWork.atoms[0];
    assert.deepEqual([firstWork?.state, firstWork?.finishSeconds], ["scheduled", 2], "the existing startup scheduler calculated 4 / 2");
    const before = scene.rows.filter(row => row.event.startsWith("prediction-"));
    const snapshot = JSON.stringify(before);
    scene.advance(500);
    count = 6;
    const retained = await scene.ask("different-startup");
    const secondWork = scene.diagnostic().startupWork.atoms[0];
    assert.deepEqual([secondWork?.state, secondWork?.finishSeconds], ["scheduled", 3], "the existing startup scheduler calculated 6 / 2");
    assert.ok(retained.stored);
    assert.equal(scene.forecasts.length, 1);
    const starts = beginnings(scene.rows, "proxy-startup");
    assert.equal(starts.length, 2, "changed startup work must still be captured independently of a kept continuity calculation");
    assert.notEqual(starts[0].cut, starts[1].cut);
    assert.equal(starts[0].result, undefined);
    assert.equal(starts[1].result, undefined);
    assert.ok(starts[0].originAt > initial.delayStatedAtProxyMs);
    for (const [begin, amount, ms] of [[starts[0], 4, 2000], [starts[1], 6, 3000]]) {
      const atom = sealed(scene.rows, begin).find(atom => atom.work.state === "known" && atom.work.amount === amount);
      assert.equal(atom?.work.unit, "input-ranges");
      assert.equal(atom.resource.policy, "serial");
      assert.deepEqual(atom.start, { state: "known", at: begin.originAt });
      assert.deepEqual(atom.finish, { state: "known", at: begin.originAt + ms });
      assert.ok(atom.service.state === "known" &&
        (atom.service.durationMs === ms || atom.service.rate === 2 && atom.service.unit === "input-ranges"));
    }
    advanceScheduleClock = false;
    const repeated = await scene.ask("same-startup-again");
    const repeatedWork = scene.diagnostic().startupWork.atoms[0];
    assert.ok(repeated.stored);
    assert.deepEqual(repeatedWork, secondWork, "the third route really calculated the same opening schedule");
    assert.deepEqual(beginnings(scene.rows, "proxy-startup"), starts, "unchanged startup work may not emit another cut");
    assert.equal(JSON.stringify(before), snapshot, "the later schedule cannot change the prior capture");
    assert.equal(beginnings(scene.rows, "proxy-continuity").length, 1);
  });

test("missing startup work is a complete explicit unknown, not zero work or an empty successful forecast",
  { ...options }, async t => {
    const scene = await progressScene(t);
    await scene.ask("no-startup-records");
    assert.equal(scene.diagnostic().startupWork.reason, "startup-work-records-unavailable");
    const [begin] = beginnings(scene.rows, "proxy-startup");
    assert.ok(begin, "the real missing plan must still be represented in a startup cut");
    assert.deepEqual([begin.state, begin.reason, begin.result], ["unknown", "startup-work-records-unavailable", undefined]);
    const atoms = sealed(scene.rows, begin);
    assert.ok(atoms.length > 0 && atoms.every(atom => atom.finish.state !== "known"),
      "uncalculated work cannot create a zero-duration completion");
    assert.ok(atoms.every(atom => atom.work.state === "unknown" &&
      !Object.hasOwn(atom.work, "amount")), "missing work is not a measured zero quantity");
  });

test("a superseded progress request does not emit a cut for the replacement action",
  { ...options }, async t => {
    const scene = await progressScene(t, { held: true });
    const statsReached = Promise.withResolvers();
    const getStats = scene.manager.getSourceStats;
    scene.manager.getSourceStats = (...args) => { statsReached.resolve(); return getStats(...args); };
    const old = scene.ask("old");
    let current;
    try {
      await Promise.race([statsReached.promise, old.then(() => assert.fail("the former request was not held at source statistics"))]);
      withSeek(scene.viewer, SEEK_B);
      scene.gate.held = false;
      current = await scene.ask("new", { ...ACTION, action: "seek-next", revision: 2, seekId: SEEK_B }, 8);
    } finally { scene.gate.release(); }
    await old;
    assert.ok(current);
    assert.deepEqual(readiness(scene.rows).map(row => [row.phase, row.request, row.seekId]),
      [["computed", "new", SEEK_B], ["stale", "old", SEEK_A]]);
    const cuts = beginnings(scene.rows, "proxy-continuity");
    assert.deepEqual(cuts.map(row => [row.scope.request, row.scope.action, row.scope.seekId, row.scope.generation]),
      [["new", "seek-next", SEEK_B, 8]], "an abandoned run must not become a fresh prediction for either action");
  });

test("a disabled or unadmitted request does not allocate trace aliases, write predictions, or add forecast timers",
  { ...options }, async t => {
    const off = await progressScene(t);
    const timers = ["setTimeout", "setInterval"].map(name => t.mock.method(globalThis, name));
    const marker = openingAlias(off.trace.openingTrace, {});
    assert.equal(marker, "read-1");
    const untraced = (await off.manager.viewerRequests.getSessionProgress(off.session.id, "viewer")).playbackReadiness;
    const timerCalls = timers.map(method => method.mock.callCount());
    const next = openingAlias(off.trace.openingTrace, {});
    assert.equal(next, "read-2", "untraced forecast does not consume any lifetime aliases");
    assert.deepEqual(timerCalls, [0, 0], "no additional forecast timer while tracing is disabled");
    assert.equal(off.rows.length, 0);
    const rejected = await off.ask("wrong-consumer", { ...ACTION, consumer: "not-the-viewer" });
    assert.equal(typeof rejected.ready, "boolean", "rejected trace admission does not fail ordinary progress");
    assert.equal(references(off.rows).length, 0, "failed admission cannot cite a retained result");
    assert.equal(beginnings(off.rows, "proxy-continuity").length, 0);
    const on = await progressScene(t, { enableTimers: false });
    const traced = await on.ask("admitted");
    assert.deepEqual([traced.ready, traced.delaySeconds, traced.reason], [untraced.ready, untraced.delaySeconds, untraced.reason]);
    assert.equal(beginnings(on.rows, "proxy-continuity").length, 1, "only the genuinely admitted control emits a cut");
  });

test("an interrupted live cut is diagnosed as incomplete, not a fully captured prediction",
  { ...options }, async t => {
    let omitted;
    const seen = new Map();
    const scene = await progressScene(t, { onRecord: row => {
      if (row.event !== "prediction-atom") return;
      seen.set(row.cut, (seen.get(row.cut) ?? 0) + 1);
      if (!omitted && seen.get(row.cut) === 2) {
        omitted = row;
        throw new Error("the diagnostic sink dropped one submitted record");
      }
    } });
    const answer = await scene.ask("interrupted");
    assert.equal(answer.ready, false, "a diagnostic output fault does not fail playback progress");
    assert.equal(readiness(scene.rows)[0]?.phase, "computed");
    assert.ok(omitted, "the native forecast really submitted an atom to the interrupted sink");
    assert.ok(!scene.rows.some(row => row.sequence === omitted.sequence), "the sink omitted the entire row, never part of it");
    const begin = scene.rows.find(row => row.event === "prediction-cut" && row.phase === "begin" && row.cut === omitted.cut);
    assert.ok(begin && begin.sequence < omitted.sequence);
    const seal = scene.rows.find(row => row.event === "prediction-cut" && row.phase === "seal" && row.cut === begin.cut);
    const submitted = atomsOf(scene.rows, begin.cut);
    assert.equal(omitted.ordinal, 2, "one atom had already been accepted before the sink refusal");
    assert.ok(begin.atoms > submitted.length && submitted.length > 0);
    assert.deepEqual([seal?.state, seal?.reason, seal?.atoms], ["incomplete", "capture-gap", submitted.length]);
    assert.ok(scene.rows.some(row => row.event === "loss" && row.incarnation === begin.incarnation &&
      row.sequence > omitted.sequence && row.sequence < seal.sequence && row.reason === "capture-gap" && row.count === 1));
    const report = contract.replayForecastPredictions(scene.rows, { owner: OWNER, cut: omitted.cut });
    assert.equal(report.cuts[0]?.completeness, "incomplete", "the offline reader must see the real producer's lost capture");
    assert.equal(report.counts.completeCuts, 0);
  });

test("a known continuity result whose observation cannot be enumerated retains its scoped overflow cut",
  { ...options }, async t => {
    const module = new URL("../../utils/forecast-prediction.js", import.meta.url);
    assert.ok(existsSync(module), "the native continuity owner needs a bounded publisher for an unenumerable cut");
    const { proxyPredictionOf, publishContinuityPrediction } = await import(module.href);
    const result = "original-ready-result";
    const predicted = Object.freeze({ delaySeconds: 2 });
    let captureAt;
    let originAt;
    const scene = await progressScene(t, { onAdmitted: observation => {
      assert.ok(observation.isCurrent());
      captureAt = performance.now() - 3;
      originAt = captureAt - 7;
      const prediction = proxyPredictionOf(observation, observation.seekId);
      assert.ok(prediction);
      publishContinuityPrediction(prediction, { result, originAt, captureAt, predicted, hasSubtitle: false,
        schedule: { rows: [], overflow: true } });
    } });
    await scene.admit("overflowing-result");
    const chosen = { ...ACTION, generation: 7, request: "overflowing-result" };
    const [begin] = beginnings(scene.rows, "proxy-continuity");
    assert.ok(begin, "overflow must not make the original cut invisible to scoped selectors");
    assert.deepEqual([begin.scope, begin.originAt, begin.captureAt, begin.epoch, begin.result],
      [chosen, originAt, captureAt, String(performance.timeOrigin), result]);
    assert.deepEqual([begin.state, begin.reason, begin.atoms], ["unknown", "overflow", 0]);
    const seal = scene.rows.find(row => row.event === "prediction-cut" && row.phase === "seal" && row.cut === begin.cut);
    assert.deepEqual([seal?.state, seal?.reason, seal?.atoms], ["incomplete", "overflow", 0]);
    assert.equal(atomsOf(scene.rows, begin.cut).length, 0);
    assert.ok(scene.rows.some(row => row.event === "loss" && row.incarnation === OWNER && row.reason === "overflow" &&
      row.sequence > begin.sequence && row.sequence < seal.sequence));
    const { cuts, counts } = contract.replayForecastPredictions(scene.rows,
      { action: ACTION.action, generation: 7, owner: OWNER, kind: "proxy-continuity" });
    assert.deepEqual([counts.completeCuts, counts.incompleteCuts], [0, 1]);
    assert.deepEqual([cuts[0]?.header, cuts[0]?.atoms], [begin, []]);
    assert.deepEqual(predicted, { delaySeconds: 2 }, "capture overflow does not recalculate the forecast");
  });

test("trace-off readiness still calculates real startup work without collecting the observation projection",
  { ...options }, async t => {
    const off = await progressScene(t);
    const on = await progressScene(t, { enableTimers: false });
    const id = "P4.1/projection-probe";
    const fixtureRecords = new Set();
    function equip(scene) {
      const { sourceKey, fileIndex } = scene.session.file;
      scene.manager.viewerRequests.noteWaitFileSnapshot({ consumerId: ACTION.consumer, sourceKey, fileIndex,
        fileName: scene.session.file.name, fileLength: scene.session.file.length, viewerToken: scene.viewer });
      const inputs = scene.manager.sourceInputsFor;
      scene.manager.sourceInputsFor = (output, index) => index === 0 ? null : inputs(output, index);
      scene.manager.startupWorkOf = ({ actionId }) => {
        const operationId = "projection-probe-owner";
        const unit = "input-ranges";
        const record = { id, actionId, operationId, kind: "work", state: "pending", remainingWork: { amount: 4, unit },
          service: { key: "probe-lane", unit, rate: 2, rateKey: "probe-rate",
            appliesTo: { id, actionId, operationId, amount: 4, unit },
            capture: { id: "probe-rate", owner: "proxy-playback-resolution", validity: "valid", clockEpoch: performance.timeOrigin,
              startedAt: 990_000, completedAt: 992_000, ageMs: 8_000 } } };
        fixtureRecords.add(record);
        return [record];
      };
    }
    equip(off);
    equip(on);
    const set = Map.prototype.set;
    const projection = [];
    t.mock.method(Map.prototype, "set", function (key, value) {
      // The scheduler indexes the native input itself separately from its observation-only schedule projection.
      if (key === id && value && typeof value === "object" && !fixtureRecords.has(value)) projection.push(value);
      return set.call(this, key, value);
    });
    const untraced = await off.ask(null);
    const offProjected = projection.splice(0);
    const traced = await on.ask("admitted");
    const [begin] = beginnings(on.rows, "proxy-startup");
    assert.ok(begin, "the admitted route published captured startup work");
    assert.ok(atomsOf(on.rows, begin.cut).some(atom => atom.work.amount === 4 && atom.finish.at === begin.originAt + 2000));
    assert.deepEqual([untraced.ready, untraced.delaySeconds, untraced.reason], [traced.ready, traced.delaySeconds, traced.reason]);
    assert.ok(fixtureRecords.size >= 2, "both routes consulted the real startup scheduler");
    assert.ok(projection.length > 0, "the observer was able to distinguish the traced positive projection");
    assert.equal(offProjected.length, 0, "trace-off readiness must not gather observation-only startup schedule facts");
  });
