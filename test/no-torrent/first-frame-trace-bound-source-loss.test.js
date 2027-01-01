import assert from "node:assert/strict";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readCaptureCheckpointReceipt, readCaptureCheckpointRef, matchesCaptureCheckpointReceipt, validateActualTrace } from "../../contract/actual-trace.js";
import * as intake from "../../scripts/first-frame-trace/intake.js";
import { actionLifecycle, cutMarkers } from "../../scripts/first-frame-trace/action.js";
import { admittedEvidence, evidenceIndex, markerEvidence } from "../../scripts/first-frame-trace/evidence.js";
import { createIndexedAdmission } from "../../scripts/first-frame-trace/indexed-admission.js";
import { buildPhysical } from "../../scripts/first-frame-trace/physical.js";
import { projectOperations } from "../../scripts/first-frame-trace/operations.js";
import { viewer } from "./fixtures/first-frame-trace/causal/tapes.js";

const capture = "6d55e226-f34b-4dd7-b2a7-f6287ffeebff";
const nonces = ["50325dd2-fc14-4a63-84e8-66f391b42774", "60325dd2-fc14-4a63-84e8-66f391b42774",
  "70325dd2-fc14-4a63-84e8-66f391b42774", "80325dd2-fc14-4a63-84e8-66f391b42774"];
const proxyOwner = "checkpoint-proxy", workerOwner = "checkpoint-worker";
const versions = { proxy: "2.123.11", contract: "0.21.0", server: "0.79.9", addon: null };
const alias = "bound-source-alias";
const mode = { nativeCheckpoints: true, clockWitnesses: true, subtitleProvenance: true };
const ref = row => ({ owner: row.incarnation, sequence: row.sequence, epoch: row.epoch });
const key = row => JSON.stringify([row.incarnation, row.sequence]);
const has = (entries, row) => entries.some(entry => entry.record === row);
function tape(options = {}) {
  const v = viewer("checkpoint-page", { kind: "seek", setup: { route: "hls", seek: "buffered" } });
  const { page, action, revision, consumer, generation, seekId } = v.scope;
  const scope = { action, revision, consumer, generation, seekId, request: 0 };
  const proxy = [], worker = [];
  const write = (rows, producer, incarnation, base, at, event, fields) => {
    const row = { version: 2, producer, incarnation, sequence: base + rows.length, at, event, ...fields };
    rows.push(row); return row;
  };
  const p = (at, event, fields) => write(proxy, "proxy", proxyOwner, 31, at, event, fields);
  const w = (at, event, fields) => write(worker, "worker", workerOwner, 17, at, event, fields);
  function pair(phase, nonce, browserAt, proxyAt, workerAt, extra = {}) {
    const body = { capture, checkpoint: nonces[nonce], page, phase, ...(phase === "sample" ? { scope: { ...scope, ...extra } } : {}) };
    const wr = w(workerAt, "capture-checkpoint", { ...body, epoch: "1798811243.5", highWater: 17 + worker.length });
    const pr = p(proxyAt, "capture-checkpoint", { ...body, epoch: "1798811230.25", highWater: 31 + proxy.length, worker: ref(wr) });
    const br = v.write(browserAt, "capture-checkpoint", { ...body, worker: ref(wr), proxy: ref(pr) });
    return { wr, pr, br, body };
  }
  const start = pair("start", 0, 110, 50000, 90000);
  v.write(120, "delivery-cut", { scope: v.scope, cut: "scope-established", kind: "buffer-observed", op: "unrelated", originAt: v.origin });
  v.write(125, "identity", { page, action, revision, consumer, seekId, request: 0 });
  const before = v.write(150, "identity", { page, action, revision, frameScope: "before-sample" });
  const pJob = p(50010, "job", { job: "proxy-work", process: "Open", resource: "proxy-resource", phase: "start" });
  const scopedObservation = p(50011, "readiness-observation", { page, action, revision, consumer, seekId, request: 0,
    phase: "computed", result: "unreceived-result", serviceStart: 50010, serviceEnd: 50011, ready: true });
  const aliasValue = options.alias ?? alias;
  const proxyWitnesses = [];
  if (!options.noProxy) {
    proxyWitnesses.push(p(50017, "identity", { page: options.wrongPage ? "foreign-page" : page, action, revision, source: aliasValue }));
    proxyWitnesses.push(p(50018, "identity", { page: options.ambiguousPage ? "foreign-page" : options.wrongPage ? "foreign-page" : page,
      action: "other-action", revision: 2, source: aliasValue }));
  }
  const wJob = options.noStart ? null : w(90010, "job", { job: "outer-map", process: options.wrongProcess ? "W8" : "W7", resource: "priority-map", phase: "start" });
  if (options.earlyEnd && wJob) w(90011, "job", { job: wJob.job, process: wJob.process, resource: wJob.resource, phase: "end", outcome: "success" });
  const workerWitnesses = [];
  const link = (at, job) => workerWitnesses.push(w(at, "work-link", { job, relation: "source", value: options.wrongAlias ? "unrelated-source" : aliasValue }));
  if (!options.noWorker && !options.late) link(90012, "outer-map");
  let nested;
  if (!options.noWorker && !options.late && !options.noStart && !options.earlyEnd && !options.wrongProcess && !options.contradictory) {
    nested = w(90013, "job", { job: "inner-map", process: "W7", resource: "priority-map", phase: "start" });
    link(90014, nested.job);
  }
  if (options.contradictory) w(90015, "work-link", { job: "outer-map", relation: "source", value: "different-source" });
  const loss = w(90016, options.discontinuity ? "discontinuity" : "loss",
    { reason: options.discontinuity ? "clock-discontinuity" : options.wrongReason ? "truncated" : "capture-gap", owner: aliasValue });
  if (options.late) link(90017, "outer-map");
  if (nested) w(90018, "job", { job: nested.job, process: nested.process, resource: nested.resource, phase: "end", outcome: "success" });
  if (wJob && !options.earlyEnd) w(90019, "job", { job: wJob.job, process: wJob.process, resource: wJob.resource, phase: "end", outcome: "success" });
  const sample = pair("sample", 1, 200, 50020, 90020);
  const after = v.write(210, "identity", { page, action, revision, frameScope: "after-sample" });
  const unchanged = v.write(220, "identity", { page, action, revision, frameScope: "unchanged" });
  const suffix = w(90030, "job", { job: "suffix-worker", process: "W8", resource: "tail-resource", phase: "start" });
  const suffixProxy = p(50030, "job", { job: "suffix-proxy", process: "Open", resource: "tail-resource", phase: "start" });
  const stale = pair("sample", 2, 300, 50040, 90040, { request: "0" });
  const afterStale = v.write(310, "identity", { page, action, revision, frameScope: "after-stale" });
  const actionEnd = v.end(350);
  const end = pair("end", 3, 400, 50050, 90050);
  v.close();
  if (options.conflict) worker.push({ ...workerWitnesses[0], value: "conflicted-source" });
  if (options.outsideProxy) {
    // A real source identity from outside the declared aperture is no proof.
    proxy.unshift({ ...proxyWitnesses[0], at: start.pr.at - 1, sequence: start.pr.sequence - 1 });
    // Keep the in-aperture statements valid but unrelated.
    for (const witness of proxyWitnesses) witness.source = "different-source";
  }
  if (options.foreignProxy) {
    proxy.push({ ...proxyWitnesses[0], incarnation: "unrelated-native-proxy", sequence: 1 });
    for (const witness of proxyWitnesses) witness.source = "different-source";
  }
  if (options.outsideWorker) {
    worker.unshift({ ...workerWitnesses[0], at: start.wr.at - 1, sequence: start.wr.sequence - 1 });
    for (const witness of workerWitnesses) witness.value = "different-source";
  }
  const entries = [["browser", v.rows], ["proxy", [...proxy, ...worker]]].flatMap(([role, rows]) => rows.map((record, i) => ({ record,
    source: { role, line: i + 1, owner: record.incarnation, sequence: record.sequence } })));
  const source = row => entries.find(entry => entry.record === row).source;
  const captures = { browser: { format: "typed-v2", mode: "stream", owners: [{ incarnation: page }] },
    proxy: { format: "typed-v2", mode: "checkpoint-window", owners: [
      { incarnation: proxyOwner, producer: "proxy", capture, page, fromSequence: start.pr.sequence, throughSequence: end.pr.sequence,
        start: source(start.br), end: source(end.br) },
      { incarnation: workerOwner, producer: "worker", capture, page, fromSequence: start.wr.sequence, throughSequence: end.wr.sequence,
        start: source(start.br), end: source(end.br) }
    ] } };
  for (const { record } of entries) assert.equal(validateActualTrace(record), null, JSON.stringify(record));
  for (const pair of [start, sample, stale, end]) {
    assert.deepEqual(readCaptureCheckpointReceipt({ ...pair.body, proxy: ref(pair.pr), worker: ref(pair.wr) }),
      { ...pair.body, proxy: ref(pair.pr), worker: ref(pair.wr) });
    assert.deepEqual(readCaptureCheckpointRef(ref(pair.wr)), ref(pair.wr));
    assert.ok(matchesCaptureCheckpointReceipt(pair.br, pair.pr, pair.wr));
  }
  const scenario = { version: 1, producerVersions: versions, captures, actions: [v.selected] };
  return { v, proxy, worker, entries, captures, scenario, start, sample, stale, end, before, after, unchanged, afterStale,
    pJob, wJob, scopedObservation, suffix, suffixProxy, actionEnd, proxyWitnesses, workerWitnesses, loss, source };
}
const remote = entries => entries.filter(entry => entry.source.role === "proxy");
function expectedPrefix(t) {
  // Native declarations are paired but the two owner-local sequences are
  // independent. A sample is not a request-response watermark.
  return remote(t.entries).filter(({ record }) =>
    record !== t.scopedObservation && (record.incarnation === proxyOwner ?
      record.sequence <= t.sample.pr.sequence : record.sequence <= t.sample.wr.sequence));
}
function inspectCuts(t, entries = t.entries, captures = t.captures) {
  const index = evidenceIndex(entries, { audit: true, ...mode });
  const markers = cutMarkers(actionLifecycle(markerEvidence(index, t.v.scope.page), t.v.selected, { prospective: true }));
  const cursor = createIndexedAdmission(index, t.v.selected, captures);
  return markers.map(marker => {
    const batch = admittedEvidence(index, t.v.selected, marker, captures, { audit: true });
    const delta = cursor.advance(marker);
    assert.deepEqual(cursor.materialize(), batch);
    return { marker, ...batch, delta };
  });
}
const markerAt = (cuts, row) => cuts.find(cut => cut.marker.sequence === row.sequence);

function bounded(t) {
  const diagnostics = [];
  const records = intake.canonicalRecords(t.entries, diagnostics);
  return { owners: intake.captureBounds(t.scenario, records, diagnostics, { nativeCheckpoints: true, candidates: t.entries }), diagnostics };
}
function exactBounds(t, owners) {
  for (const declaration of t.captures.proxy.owners) {
    const found = owners.get(declaration.incarnation);
    assert.equal(found?.mode, "checkpoint-window");
    assert.deepEqual([found.fromSequence, found.throughSequence, found.start, found.end],
      [declaration.fromSequence, declaration.throughSequence, declaration.start, declaration.end]);
  }
  assert.equal(owners.get(t.v.scope.page)?.mode, "stream");
  assert.equal(owners.get(workerOwner).measurementComplete, false);
  assert.equal(owners.get(workerOwner).sourceMeasurementLosses, 1);
}
function exactLoss(t, diagnostics, sourceOf = t.source) {
  const loss = diagnostics.filter(row => row.code === "source-capture-gap");
  assert.equal(loss.length, 1);
  const [detail] = loss;
  assert.equal(detail.reason, "capture-gap");
  assert.equal(detail.field, "source-measurement");
  assert.deepEqual(detail.identity, { owner: workerOwner, source: alias, page: t.v.scope.page });
  assert.deepEqual(detail.affects, ["logging", "measurement", "integration"]);
  assert.deepEqual(detail.source, sourceOf(t.loss));
  assert.deepEqual(detail.workerSourceWitness, sourceOf(t.workerWitnesses.at(-1)), "nearest qualifying prior same-source link; nested W7 is not a work owner attribution");
  assert.ok(t.proxyWitnesses.some(row => isDeepStrictEqual(sourceOf(row), detail.proxySourceWitness)),
    "one exact same-page native proxy identity, not a guessed action or alias");
  assert.ok(detail.row == null && detail.action === undefined && detail.revision === undefined);
  assert.ok(!diagnostics.some(row => row.code === "missing-capture-boundary" && [proxyOwner, workerOwner].includes(row.identity?.owner)));
}

test("actual paired native apertures survive positively bound source loss without recovering missing measurement", { timeout: 10000 }, () => {
  const t = tape();
  // Exact contract records prove independent native slots and same-page
  // source identity, not an assignment of loss to either active W7 job.
  assert.equal(t.workerWitnesses.length, 2);
  assert.ok(t.workerWitnesses.every(row => row.sequence < t.loss.sequence));
  assert.ok(t.proxyWitnesses.every(row => row.page === t.v.scope.page && row.source === alias));
  const result = bounded(t);
  exactBounds(t, result.owners);
  exactLoss(t, result.diagnostics);
});

test("unbound, contradictory or interrupted source losses never certify either retrospective native aperture", { timeout: 10000 }, () => {
  const cases = [{ noWorker: true }, { noProxy: true }, { wrongAlias: true }, { late: true }, { noStart: true },
    { earlyEnd: true }, { wrongProcess: true }, { contradictory: true }, { wrongPage: true }, { ambiguousPage: true },
    { outsideProxy: true }, { foreignProxy: true }, { outsideWorker: true }, { alias: workerOwner }, { alias: proxyOwner }, { alias: "checkpoint-page" }, { alias: "unknown" },
    { wrongReason: true }, { discontinuity: true }, { conflict: true }];
  for (const options of cases) {
    const t = tape(options);
    const result = bounded(t);
    assert.ok(!result.owners.has(proxyOwner) && !result.owners.has(workerOwner), JSON.stringify(options));
    assert.ok(!result.diagnostics.some(row => row.code === "source-capture-gap"), JSON.stringify(options));
    assert.ok(result.diagnostics.some(row => ["truncated-stream", "clock-epoch", "conflicting-duplicate", "missing-capture-boundary"].includes(row.code)));
  }
  const legacy = tape();
  legacy.scenario = { ...legacy.scenario, captures: { ...legacy.captures, proxy: { ...legacy.captures.proxy, mode: "window" } } };
  const oldMode = bounded(legacy);
  assert.ok(!oldMode.owners.has(proxyOwner) && !oldMode.owners.has(workerOwner));
  assert.ok(!oldMode.diagnostics.some(row => row.code === "source-capture-gap"));
});

test("source-scoped loss remains observable prospectively without extending native causal authority", { timeout: 10000 }, () => {
  const t = tape(), cuts = inspectCuts(t);
  for (const cut of cuts) {
    assert.deepEqual(remote(cut.entries), cut.marker.sequence < t.sample.br.sequence ? [] : expectedPrefix(t));
  }
  const sample = markerAt(cuts, t.sample.br);
  assert.ok(has(sample.entries, t.loss));
  const life = actionLifecycle(sample.entries, t.v.selected, { prospective: true });
  const graph = buildPhysical(sample.entries, { scope: life.scope, prospective: true, audit: true, ...mode });
  const node = graph.physical.nodes.find(row => row.id === key(t.wJob));
  assert.ok(node);
  assert.deepEqual(node.bounds, { min: null, max: null });
  assert.ok(!graph.physical.edges.some(edge => edge.from === node.id && !graph.physical.nodes.find(row => row.id === edge.to)?.jobId));
  const projected = projectOperations(sample.entries, t.v.selected, life, graph, [], { marker: sample.marker, producerVersions: versions, audit: true, ...mode });
  assert.ok(!projected.operations.some(op => op.key === "Age" && op.state === "completed"));
});

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
function preparePublic(context, t) {
  const dir = mkdtempSync(join(tmpdir(), "bound-source-loss-"));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const scenario = structuredClone(t.scenario);
  scenario.producerVersions = versions;
  const paths = {};
  for (const [role, rows] of [["browser", t.v.rows], ["proxy", [...t.proxy, ...t.worker]]]) {
    const data = Buffer.from(rows.map(row => JSON.stringify(row) + "\n").join(""));
    const name = role + ".ndjson";
    paths[role] = join(dir, name);
    writeFileSync(paths[role], data);
    scenario.captures[role].fragments = [{ id: role, path: name, bytes: data.length, records: rows.length, sha256: hash(data), sourceLineStart: 1 }];
  }
  const auditManifest = join(dir, "audit.json"), standardManifest = join(dir, "standard.json");
  writeFileSync(auditManifest, JSON.stringify(scenario));
  for (const capture of Object.values(scenario.captures)) delete capture.fragments;
  writeFileSync(standardManifest, JSON.stringify(scenario));
  const script = fileURLToPath(new URL("../../scripts/check-first-frame-trace.mjs", import.meta.url));
  const guard = fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url));
  function run(args) {
    const child = spawnSync(process.execPath, ["--require", guard, script, ...args],
      { encoding: "utf8", timeout: 10000, maxBuffer: 8 * 1024 * 1024 });
    assert.ifError(child.error); assert.equal(child.signal, null); assert.ok(child.stdout, child.stderr);
    return { status: child.status, report: JSON.parse(child.stdout) };
  }
  const captured = Object.fromEntries(Object.entries(paths).map(([role, file]) => [role,
    readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line))]));
  return { dir, captured, standard: () => run(["--scenario", standardManifest, "--browser", paths.browser, "--proxy", paths.proxy]),
    audit: (output, args = []) => run(["--audit", "--scenario", auditManifest, "--page", t.v.scope.page, "--action", t.v.scope.action,
      "--output-dir", join(dir, output), ...args]) };
}
function partRows(directory, descriptor, section) {
  const parts = descriptor.parts.filter(part => part.section === section);
  assert.ok(parts.length, section + " exact part");
  return parts.flatMap(part => {
    const bytes = readFileSync(join(directory, part.path));
    assert.equal(bytes.length, part.bytes);
    assert.equal(hash(bytes), part.sha256);
    const rows = bytes.toString("utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
    assert.equal(rows.length, part.rows);
    return rows;
  });
}
function commonLocations(value, captured) {
  if (Array.isArray(value)) return value.map(child => commonLocations(child, captured));
  if (!value || typeof value !== "object") return value;
  if (Object.hasOwn(value, "role") && Number.isSafeInteger(value.line) && value.line > 0 &&
      Object.hasOwn(value, "owner") && Object.hasOwn(value, "sequence")) {
    const { fragment, fragmentLine, sourceLine, ...native } = value;
    assert.equal(fragment, native.role);
    assert.equal(fragmentLine, native.line);
    assert.equal(sourceLine, fragmentLine);
    const source = captured[native.role][fragmentLine - 1];
    assert.ok(source);
    assert.deepEqual([native.owner, native.sequence], [source.incarnation, source.sequence]);
    return native;
  }
  return Object.fromEntries(Object.entries(value).map(([name, child]) => [name, commonLocations(child, captured)]));
}
const graphKey = (section, value) => section === "nodes" || section === "jobs" ? value.id :
  section === "edges" ? JSON.stringify([value.from, value.to, value.kind]) : JSON.stringify([value.owner, value.resource, value.epoch]);
function graphAt(cutRows, globalDirectory, globalDescriptor) {
  const sections = ["jobs", "nodes", "edges", "resources"];
  const graph = Object.fromEntries(sections.map(section => [section, []]));
  const global = Object.fromEntries(sections.map(section => [section,
    new Map(partRows(globalDirectory, globalDescriptor, section).map(row => [graphKey(section, row), row]))]));
  for (const row of cutRows) {
    const value = row.value ?? global[row.section].get(row.key);
    assert.ok(value, "exact global native row reference");
    graph[row.section].push(value);
  }
  return graph;
}

test("released public reports retain native aperture and exact source loss across fragment and resume boundaries", { timeout: 120000 }, async context => {
  const t = tape(), p = preparePublic(context, t);
  const standard = p.standard();
  assert.equal(standard.status, 1);
  assert.equal(standard.report.verdict.logging, "incomplete");
  exactLoss(t, standard.report.diagnostics);
  const std = standard.report.actions[0].cuts.find(cut => cut.sequence === t.sample.br.sequence);
  assert.ok(std);
  assert.deepEqual(std.facts.admittedSources, expectedPrefix(t).map(entry => entry.source));
  const chosen = p.audit("selected", ["--cut-sequence", String(t.sample.br.sequence), "--cut-kind", "evidence-change"]);
  assert.equal(chosen.status, 1);
  assert.equal(chosen.report.verdict.logging, "incomplete");
  assert.ok(chosen.report.coverage.all.measurement.counts.full < chosen.report.coverage.all.denominator);
  const selected = chosen.report.audit, selectedDir = join(p.dir, "selected");
  const enriched = row => {
    const source = t.source(row);
    return { ...source, fragment: source.role, fragmentLine: source.line, sourceLine: source.line };
  };
  exactLoss(t, chosen.report.diagnostics, enriched);
  for (const nativeOwner of [proxyOwner, workerOwner]) assert.equal(selected.owners.find(row => row.owner === nativeOwner).state, "checkpoint-window");
  const worker = selected.owners.find(row => row.owner === workerOwner);
  assert.equal(worker.losses, 1);
  assert.equal(worker.bounds.measurementComplete, false);
  assert.equal(worker.bounds.sourceMeasurementLosses, 1);
  const selectedCuts = partRows(selectedDir, selected, "cuts");
  assert.equal(selectedCuts.length, 1);
  assert.deepEqual(commonLocations(selectedCuts[0].facts.admittedSources, p.captured), std.facts.admittedSources);
  const selectedGraph = graphAt(partRows(selectedDir, selected, "cut-graph"), selectedDir, selected);
  const workerNode = selectedGraph.nodes.find(row => row.id === key(t.wJob));
  assert.deepEqual(workerNode?.bounds, { min: null, max: null });

  async function replay(output, chunk) {
    const args = ["--all-cuts", "--chunk-markers", chunk, "--chunk-ms", "120000"];
    const root = join(p.dir, output);
    let result = p.audit(output, args);
    if (chunk === "1") assert.equal(result.report.runStatus, "pending");
    for (let i = 0; result.report.runStatus === "pending" && i < 50; i++) result = p.audit(output, [...args, "--resume"]);
    assert.equal(result.report.runStatus, "finished", JSON.stringify(result.report.diagnostics));
    assert.equal(result.status, 1);
    assert.equal(result.report.verdict.logging, "incomplete");
    const final = JSON.parse(readFileSync(join(root, "final.json")));
    exactLoss(t, final.diagnostics, enriched);
    const session = JSON.parse(readFileSync(join(root, "session.json")));
    const names = (await readdir(root)).filter(name => /^cut-\d+$/.test(name)).sort();
    const semantic = names.map(name => {
      const dir = join(root, name), d = JSON.parse(readFileSync(join(dir, "descriptor.json")));
      const values = partRows(dir, d, "cuts");
      for (const cut of values) assert.deepEqual(commonLocations(cut.facts.admittedSources, p.captured),
        cut.sequence < t.sample.br.sequence ? [] : expectedPrefix(t).map(entry => entry.source));
      return { marker: d.marker, membershipDigest: d.membershipDigest, orderDigest: d.orderDigest, values,
        graph: graphAt(partRows(dir, d, "cut-graph"), root, session) };
    });
    return { semantic, diagnostics: final.diagnostics, operations: partRows(root, final, "operations") };
  }
  const whole = await replay("whole", "128"), resumed = await replay("resumed", "1");
  assert.deepEqual(whole, resumed);
  const at = resumed.semantic.find(cut => cut.marker.sequence === t.sample.br.sequence);
  assert.deepEqual(at.values, selectedCuts);
  assert.deepEqual(at.graph, selectedGraph);
});
