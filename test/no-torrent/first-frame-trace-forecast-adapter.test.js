import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { validateActualTrace, FORECAST_PREDICTION_EVENTS } from "../../contract/actual-trace.js";
import { readAuditInputs, readInputs } from "../../scripts/first-frame-trace/intake.js";
import { recordRows } from "../../scripts/first-frame-trace/inventory.js";
import { checkTrace } from "../../scripts/first-frame-trace/report.js";
import { viewer } from "./fixtures/first-frame-trace/causal/tapes.js";
import { atom, unavailable, unknown, target } from "./helpers/forecast-prediction-fixtures.js";

const CHECK = { timeout: 20000 };
const proxy = "forecast-proxy", worker = "forecast-worker", page = "forecast-page";
const epoch = "1798811230.25", wepoch = "1798811243.5";
const capture = "6d55e226-f34b-4dd7-b2a7-f6287ffeebff";
const nonce = n => `50325dd2-fc14-4a63-84e8-${n.toString(16).padStart(12, "0")}`;
const material = "25106343-40b6-4c54-9a7a-fbef5b313535", stamp = "A0123456789_BCDE";
const isForecast = r => FORECAST_PREDICTION_EVENTS.includes(r.event);
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const script = fileURLToPath(new URL("../../scripts/check-first-frame-trace.mjs", import.meta.url));
const guard = fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url));
const ref = r => ({ owner: r.incarnation, sequence: r.sequence, epoch: r.epoch });
const slot = r => JSON.stringify([r.incarnation, r.sequence]);
const fixtureVersions = contract => ({ proxy: "2.124.0", contract, server: "0.79.12", addon: null });
const valid = r => assert.equal(validateActualTrace(r), null, JSON.stringify(r));

function forecastTape({ forecasts = true, native = true, actual = true, contract = "0.22.0" } = {}) {
  const v = viewer(page, { kind: "seek", setup: { route: "hls", seek: "buffered", subtitles: "required" } });
  const p = [], w = [], selected = v.selected;
  const { action, revision, consumer, generation, seekId } = v.scope;
  const ctx = { page, action, revision, consumer, seekId, request: "request-a" }, predictionScope = { ...ctx, generation };
  const write = (rows, producer, incarnation, base) => (at, event, fields) => {
    const record = { version: 2, producer, incarnation, sequence: base + rows.length, at, event, ...fields };
    rows.push(record); return record;
  };
  const pr = write(p, "proxy", proxy, native ? 31 : 1), wr = write(w, "worker", worker, native ? 17 : 1);
  function pair(phase, n, bat, pat, wat) {
    const body = { capture, checkpoint: nonce(n), page, phase, ...(phase === "sample" ? { scope: { action, revision, consumer, seekId, generation, request: ctx.request } } : {}) };
    const wm = wr(wat, "capture-checkpoint", { ...body, epoch: wepoch, highWater: 17 + w.length });
    const pm = pr(pat, "capture-checkpoint", { ...body, epoch, highWater: 31 + p.length, worker: ref(wm) });
    const br = v.write(bat, "capture-checkpoint", { ...body, worker: ref(wm), proxy: ref(pm) });
    return { wm, pm, br };
  }
  const start = native ? pair("start", 1, 110, 50000, 90000) : null;
  if (!native) { pr(50000, "stream", { phase: "begin" }); wr(90000, "stream", { phase: "begin" }); }
  v.write(120, "delivery-cut", { scope: v.scope, cut: "scope-established", kind: "buffer-observed", op: "control", originAt: 100 });
  v.write(121, "identity", ctx);
  const choice = v.write(122, "subtitle-observation", { ...ctx, phase: "selection", track: 2, fileIndex: 0, selection: "actual-choice", outcome: "chosen" });
  if (actual) v.write(125, "readiness-observation", { ...ctx, phase: "requested", requestedAt: 125 });
  if (forecasts) {
    pr(50001, "prediction-cut", { phase: "begin", cut: "proxy-cut", kind: "proxy-continuity", scope: predictionScope,
      epoch, captureAt: 50001, originAt: 50000, state: "known", atoms: 1, result: "modeled-readiness" });
    pr(50001, "prediction-atom", { cut: "proxy-cut", ordinal: 1, ...atom("predicted-atom", { row: "P4.1", binding: target("invented-target", "proxy", proxy) }) });
    pr(50001, "prediction-cut", { phase: "seal", cut: "proxy-cut", atoms: 1, state: "complete" });
    pr(50001, "prediction-bind", { target: "invented-target", epoch, scope: predictionScope, actual: { kind: "job", job: "not-observed-job" } });
    pr(50001, "prediction-reference", { kind: "proxy-continuity", state: "retained", scope: predictionScope, result: "modeled-readiness" });
    wr(90001, "prediction-bind", { target: "worker-target", epoch: wepoch, scope: predictionScope, actual: { kind: "job", job: "not-observed-worker-job" } });
    v.write(125, "prediction-cut", { phase: "begin", cut: "browser-cut", kind: "browser-frame", scope: { page, action, revision },
      epoch: "1798811200", captureAt: 125, originAt: 100, actionOriginAt: 100, forecastRevision: 1, atoms: 1,
      state: "unknown", reason: "model-unavailable", report: { state: "unknown", required: false }, endpoint: {} });
    v.write(125, "prediction-atom", { cut: "browser-cut", ordinal: 1, ...unavailable("video", "video", "model-unavailable") });
    v.write(125, "prediction-cut", { phase: "seal", cut: "browser-cut", atoms: 1, state: "incomplete", reason: "capture-gap" });
  }
  const job = pr(50010, "job", { job: "observed-job", process: "Open", resource: "native-resource", phase: "start" });
  const clockTuple = { ...ctx, owner: proxy, epoch };
  if (actual) {
    pr(50011, "clock-witness", { ...clockTuple, phase: "accept", boundaryAt: 50011 });
    pr(50012, "subtitle-publication", { material, track: 2, cueRevision: 1, cueCount: 1, records: [[1, stamp]] });
    pr(50013, "subtitle-observation", { ...ctx, phase: "published", track: 2, selection: "proxy-choice", cueRevision: 1, cues: 1, material });
    pr(50014, "readiness-observation", { ...ctx, phase: "computed", result: "real-result", serviceStart: 50012, serviceEnd: 50014, ready: true });
    pr(50015, "clock-witness", { ...clockTuple, phase: "prepare", boundaryAt: 50015 });
    v.write(140, "clock-witness", { ...clockTuple, phase: "send", boundaryAt: 125 });
    v.write(140, "clock-witness", { ...clockTuple, phase: "receipt", boundaryAt: 140 });
    v.write(140, "clock", { ...clockTuple, sentAt: 125, receiptAt: 140, receivedAt: 50011, preparedAt: 50015,
      captureStart: 50011, captureEnd: 50015, ageMinMs: 0, ageMaxMs: 15 });
    v.write(141, "readiness-observation", { ...ctx, phase: "received", requestedAt: 125, receivedAt: 141 });
    v.write(142, "readiness-observation", { ...ctx, phase: "evaluated", gate: "seek", verdict: "ready", evaluatedAt: 142 });
    v.write(143, "readiness-observation", { ...ctx, phase: "released", gate: "seek", outcome: "released" });
    v.write(144, "subtitle-observation", { ...ctx, phase: "installed", track: 2, fileIndex: 0, selection: "actual-choice",
      cueCount: 1, changedCues: 1, records: [[material, 1, stamp]], unlinkedCues: 0 });
  }
  const wJob = wr(90010, "job", { job: "observed-worker-job", process: "W8", resource: "worker-resource", phase: "start" });
  const sample = native ? pair("sample", 2, 150, 50020, 90020) : null;
  const marker = v.write(160, "identity", { page, action, revision, frameScope: "after-sample" });
  if (actual) v.end(170, "cancelled");
  const end = native ? pair("end", 3, 180, 50030, 90030) : null;
  if (!native) { pr(50030, "stream", { phase: "end", highWater: p.length + 1 }); wr(90030, "stream", { phase: "end", highWater: w.length + 1 }); }
  v.close();
  const locate = r => ({ role: "browser", line: v.rows.indexOf(r) + 1, owner: page, sequence: r.sequence });
  const captures = { browser: { format: "typed-v2", mode: "stream", owners: [{ incarnation: page }] },
    proxy: native ? { format: "typed-v2", mode: "checkpoint-window", owners: [
      { incarnation: proxy, producer: "proxy", capture, page, fromSequence: start.pm.sequence, throughSequence: end.pm.sequence, start: locate(start.br), end: locate(end.br) },
      { incarnation: worker, producer: "worker", capture, page, fromSequence: start.wm.sequence, throughSequence: end.wm.sequence, start: locate(start.br), end: locate(end.br) }
    ] } : { format: "typed-v2", mode: "stream", owners: [{ incarnation: proxy }, { incarnation: worker }] } };
  const scenario = { version: 1, producerVersions: fixtureVersions(contract), captures, actions: [selected] };
  const browser = v.rows, remote = [...p, ...w];
  for (const r of [...browser, ...remote]) valid(r);
  return { scenario, selected, browser, proxy: remote, marker, sample, job, wJob, choice };
}

function prepare(t, tape) {
  const dir = mkdtempSync(join(tmpdir(), "forecast-adapter-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const scenario = structuredClone(tape.scenario);
  const plain = join(dir, "plain.json"), manifest = join(dir, "audit.json");
  writeFileSync(plain, JSON.stringify(scenario));
  const paths = {};
  for (const role of ["browser", "proxy"]) {
    const content = Buffer.from(tape[role].map(r => JSON.stringify(r) + "\n").join(""));
    const name = role + ".ndjson";
    paths[role] = join(dir, name);
    writeFileSync(paths[role], content);
    scenario.captures[role].fragments = [{ id: role, path: name, bytes: content.length, records: tape[role].length,
      sha256: sha(content), sourceLineStart: 1 }];
  }
  writeFileSync(manifest, JSON.stringify(scenario));
  const selected = { page, action: tape.selected.action };
  return { dir, plain, manifest, scenario, paths, selected,
    standard: () => readInputs({ scenario: plain, ...paths }),
    audit: () => readAuditInputs({ scenario: manifest, ...selected }),
    cli: (output, args = []) => {
      const result = spawnSync(process.execPath, ["--require", guard, script, "--audit", "--scenario", manifest,
        "--page", page, "--action", selected.action, "--output-dir", join(dir, output), ...args],
        { encoding: "utf8", timeout: 10000, maxBuffer: 8 * 1024 * 1024 });
      assert.ifError(result.error); assert.equal(result.signal, null); assert.ok(result.stdout, result.stderr);
      return { status: result.status, report: JSON.parse(result.stdout) };
    }
  };
}
const locatorIs = (finding, row, role, line) => finding.code === "invalid-input" && finding.source?.owner === row.incarnation &&
  finding.source.sequence === row.sequence && finding.source.role === role && finding.source.line === line;
const assertRejectedAt = async (promise, row, role, line, field = null) =>
  assert.rejects(promise, error => error.diagnostics?.some(f => locatorIs(f, row, role, line) && (!field || f.field === field)),
    `${row.event} exact original ${role} line/owner/sequence`);

test("historical exact 0.21.0 wire dictionary rejects each new forecast family at exact locator in standard and audit input", CHECK, async t => {
  const sample = forecastTape({ native: false });
  const all = sample.proxy.filter(isForecast);
  assert.deepEqual(new Set(all.map(r => r.event)), new Set(FORECAST_PREDICTION_EVENTS));
  const rows = all.filter(r => r.producer === "proxy");
  for (const contract of ["0.21.0", "0.18.1"]) {
    for (const original of rows) {
      // A stream with just that individually legal new variant and existing
      // genuine browser actions. Historical decoding must reject the event.
      const base = forecastTape({ forecasts: false, native: false, contract });
      base.proxy = [{ version: 2, producer: "proxy", incarnation: proxy, sequence: 1, at: 50000, event: "stream", phase: "begin" },
        { ...original, sequence: 2, at: 50001 },
        { version: 2, producer: "proxy", incarnation: proxy, sequence: 3, at: 50002, event: "stream", phase: "end", highWater: 3 }];
      base.scenario.captures.proxy = { format: "typed-v2", mode: "stream", owners: [{ incarnation: proxy }] };
      base.browser = base.browser.filter(r => !["clock-witness", "clock", "subtitle-observation"].includes(r.event))
        .map((r, i, records) => ({ ...r, sequence: i + 1, ...(r.event === "stream" && r.phase === "end" ? { highWater: records.length } : {}) }));
      valid(base.proxy[1]);
      const p = prepare(t, base);
      await assertRejectedAt(p.standard(), base.proxy[1], "proxy", 2, "event");
      await assertRejectedAt(p.audit(), base.proxy[1], "proxy", 2, "event");
      assert.equal(recordRows(base.proxy[1], contract), null);
    }
  }
});

function semantics(report) {
  const actual = report.actions[0].actual;
  return { outcome: actual.outcome, operations: actual.operations.map(({ key, state, applicability, reason, work, service }) =>
    ({ key, state, applicability, reason, work: work && { ...work, evidence: undefined }, service: service && { ...service, evidence: undefined } })),
    jobs: report.physical.jobs.map(({ owner, job, resource, state, work, service }) =>
      ({ owner, job, resource, state, work: work && { ...work, evidence: undefined }, service: service && { ...service, evidence: undefined } })),
    cuts: report.actions[0].cuts.map(({ at, kind }) => ({ at, kind })) };
}

test("literal 0.22 native clocks, subtitle provenance, readiness and aperture agree with or without forecast-only metadata", CHECK, async t => {
  const control = forecastTape({ forecasts: false, contract: "0.21.0" });
  const c = prepare(t, control);
  const baseline = checkTrace(await c.standard(), c.selected);
  for (const forecasts of [false, true]) {
    const tape = forecastTape({ forecasts });
    const p = prepare(t, tape), input = await p.standard(), audit = await p.audit();
    assert.equal(input.boundedOwners.get(proxy)?.mode, "checkpoint-window");
    assert.equal(input.boundedOwners.get(worker)?.mode, "checkpoint-window");
    assert.equal(audit.boundedOwners.get(proxy)?.mode, "checkpoint-window");
    const result = checkTrace(input, p.selected);
    assert.deepEqual(semantics(result), semantics(baseline), "forecast metadata has no new observed timing, readiness, work or cut");
    const forecastRows = [...tape.browser, ...tape.proxy].filter(isForecast);
    assert.equal(input.candidates.filter(e => isForecast(e.record)).length, forecastRows.length, "do not filter or renumber native trace");
    assert.equal(audit.candidates.filter(e => isForecast(e.record)).length, forecastRows.length);
    for (const r of forecastRows) assert.deepEqual(recordRows(r, "0.22.0"), []);
    const ids = new Set(forecastRows.map(slot));
    assert.ok(!result.diagnostics.some(d => d.code === "unmapped-producer" && ids.has(JSON.stringify([d.source?.owner, d.source?.sequence]))));
    assert.ok(!result.physical.nodes.some(n => ids.has(n.id)));
    assert.ok(!result.actions[0].actual.operations.some(op => op.evidence.some(loc => ids.has(JSON.stringify([loc.owner, loc.sequence])))));
  }
});

test("valid forecast model and target binding cannot fabricate actual missing readiness, terminal, displayed value or work", CHECK, async t => {
  const tape = forecastTape({ actual: false }), p = prepare(t, tape);
  const result = checkTrace(await p.standard(), p.selected);
  const prior = prepare(t, forecastTape({ actual: false, forecasts: false, contract: "0.21.0" }));
  const control = checkTrace(await prior.standard(), prior.selected);
  assert.deepEqual(semantics(result), semantics(control));
  assert.notEqual(result.actions[0].actual.outcome, "success");
  assert.ok(!result.physical.jobs.some(j => ["not-observed-job", "not-observed-worker-job"].includes(j.job)));
  assert.ok(!result.actions[0].actual.operations.some(op => op.key === "Age" && op.state === "completed"));
  assert.ok(!result.actions[0].actual.operations.some(op => op.key === "Display" && (op.work || op.service)));
});

test("0.22 malformed forecast role/nested scope/epoch/unknown amount and variant refuse at exact source locator, future manifest unsupported", CHECK, async t => {
  const tape = forecastTape({ native: false });
  const begin = tape.proxy.find(r => r.event === "prediction-cut" && r.phase === "begin");
  const atomRow = tape.proxy.find(r => r.event === "prediction-atom");
  for (const row of [{ ...begin, producer: "worker" }, { ...begin, scope: { ...begin.scope, request: undefined } },
    { ...begin, epoch: "unknown" }, { ...begin, unexpected: true },
    { ...atomRow, work: { ...unknown("unavailable"), amount: 0 } }, { ...atomRow, role: "invented" }]) {
    assert.ok(validateActualTrace(row)?.reason);
    const changed = { ...tape, proxy: tape.proxy.map(r => r.incarnation === row.incarnation && r.sequence === row.sequence ? row : r) };
    const p = prepare(t, changed), line = changed.proxy.indexOf(row) + 1;
    await assertRejectedAt(p.standard(), row, "proxy", line);
    await assertRejectedAt(p.audit(), row, "proxy", line);
  }
  const future = prepare(t, forecastTape({ forecasts: false, native: false, contract: "0.22.1" }));
  await assert.rejects(future.standard(), err => err.diagnostics?.some(f => f.code === "invalid-input" && !f.source));
  await assert.rejects(future.audit(), err => err.diagnostics?.some(f => f.code === "invalid-input" && !f.source));
});

function partRows(root, descriptor, section) {
  return descriptor.parts.filter(part => part.section === section).flatMap(part => {
    const data = readFileSync(join(root, part.path));
    assert.equal(data.length, part.bytes); assert.equal(sha(data), part.sha256);
    const rows = data.toString("utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
    assert.equal(rows.length, part.rows); return rows;
  });
}
async function cutDirs(root) { return (await readdir(root)).filter(name => /^cut-\d+$/.test(name)).sort(); }
test("0.22 exact fragment selected audit and chunk/resume retain actual aperture/marker/operation proof and reject modified version", CHECK, async t => {
  const tape = forecastTape(), p = prepare(t, tape);
  const result = p.cli("selected", ["--cut-sequence", String(tape.sample.br.sequence), "--cut-kind", "evidence-change"]);
  assert.ok([0, 1].includes(result.status), JSON.stringify(result.report.diagnostics));
  const selectedRoot = join(p.dir, "selected");
  const selected = partRows(selectedRoot, result.report.audit, "cuts")[0];
  assert.ok(selected);
  assert.equal(result.report.audit.owners.find(o => o.owner === proxy).state, "checkpoint-window");
  assert.equal(result.report.audit.owners.find(o => o.owner === worker).state, "checkpoint-window");
  const slots = new Set([...tape.browser, ...tape.proxy].filter(isForecast).map(slot));
  assert.ok(!selected.facts.operations.some(op => op.evidence.some(loc => slots.has(JSON.stringify([loc.owner, loc.sequence])))));
  for (const loc of selected.facts.admittedSources) {
    const row = tape[loc.role][loc.line - 1];
    assert.deepEqual([loc.owner, loc.sequence], [row.incarnation, row.sequence]);
  }
  const args = ["--all-cuts", "--chunk-markers", "2", "--chunk-ms", "120000"];
  let run = p.cli("resume", args);
  assert.equal(run.report.runStatus, "pending");
  const root = join(p.dir, "resume"), first = join(root, (await cutDirs(root))[0], "descriptor.json"), preserved = sha(readFileSync(first));
  const modified = structuredClone(p.scenario);
  modified.producerVersions.contract = "0.21.0";
  writeFileSync(p.manifest, JSON.stringify(modified));
  const rejected = p.cli("resume", [...args, "--resume"]);
  assert.equal(rejected.status, 2, "old contract cannot reinterpret an existing forecast capture session");
  assert.equal(sha(readFileSync(first)), preserved);
  writeFileSync(p.manifest, JSON.stringify(p.scenario));
  for (let i = 0; run.report.runStatus === "pending" && i < 30; i++) run = p.cli("resume", [...args, "--resume"]);
  assert.equal(run.report.runStatus, "finished", JSON.stringify(run.report.diagnostics));
  assert.equal(run.report.progress.processed, run.report.progress.total);
  assert.equal(sha(readFileSync(first)), preserved);
  const resumed = (await cutDirs(root)).flatMap(name => {
    const location = join(root, name), desc = JSON.parse(readFileSync(join(location, "descriptor.json")));
    return partRows(location, desc, "cuts");
  });
  const { progress } = run.report;
  assert.equal(resumed.length, progress.prospectiveTotal);
  assert.equal(progress.prospectiveProcessed, progress.prospectiveTotal);
  const proofDirs = (await readdir(root)).filter(name => /^proof-\d+$/.test(name));
  assert.equal(proofDirs.length, 1, "the fixture has one retrospective native delivery-cut proof");
  assert.equal(progress.retrospectiveProofTotal, proofDirs.length);
  assert.equal(progress.retrospectiveProofProcessed, progress.retrospectiveProofTotal);
  assert.equal(progress.total, progress.prospectiveTotal + progress.retrospectiveProofTotal + 1);
  assert.deepEqual(JSON.parse(readFileSync(join(root, "final.json"))).verdict, run.report.verdict);
  const exact = resumed.find(cut => cut.sequence === selected.sequence && cut.kind === selected.kind);
  assert.deepEqual(exact, selected);
});

const PLAYLIST_FENCE = { timeout: 10000 };
test("historical 0.21 and 0.22 reject the additive playlist-retained kind at its exact native source locator", PLAYLIST_FENCE, async t => {
  const failures = [];
  for (const contract of ["0.21.0", "0.22.0"]) {
    const tape = forecastTape({ forecasts: contract === "0.22.0", native: true, contract });
    const control = prepare(t, tape);
    // Existing accepted native aperture, clock/subtitle/readiness and, on
    // 0.22 only, forecast material must remain legal at the old exact versions.
    await control.standard();
    await control.audit();
    const scope = tape.browser.find(row => row.event === "delivery-cut").scope;
    const { sequence, at, incarnation, producer, version } = tape.marker;
    const fields = { sequence, at, incarnation, producer, version, event: "delivery-edge", scope,
      row: "B6.a.p", kind: "playlist-retained", op: "native-playlist-observation", player: "native-player", selection: "native-audio-selection", stream: "alt-audio" };
    for (const record of [
      { ...fields, phase: "end", item: "native-playlist-item", outcome: "success", reason: "retained-page",
        predecessor: { owner: incarnation, op: "prior-native-parser", phase: "end", sequence: tape.choice.sequence } },
      { ...fields, phase: "observe", reason: "missing-predecessor" }
    ]) {
      valid(record); // Bundled shared superset accepts grammar; historical manifest must not.
      const browser = tape.browser.map(row => row === tape.marker ? record : row);
      const line = browser.indexOf(record) + 1;
      const fixture = prepare(t, { ...tape, browser });
      for (const [mode, run] of [["standard", fixture.standard], ["fragment-audit", fixture.audit]]) {
        try {
          await assertRejectedAt(run(), record, "browser", line, "event");
        } catch (error) {
          failures.push(`${contract} ${mode} ${record.phase}: ${error.message}`);
        }
      }
    }
  }
  assert.deepEqual(failures, [], "historical captures must never reinterpret the additive playlist-retained event");
});
