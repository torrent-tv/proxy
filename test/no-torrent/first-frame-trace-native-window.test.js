import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import * as envelope from "../../contract/envelope.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readCaptureCheckpointRequest, readCaptureCheckpointReceipt, readCaptureCheckpointRef, matchesCaptureCheckpointReceipt, validateActualTrace } from "../../contract/actual-trace.js";
import * as intake from "../../scripts/first-frame-trace/intake.js";
import { actionLifecycle, cutMarkers } from "../../scripts/first-frame-trace/action.js";
import { admittedEvidence, evidenceIndex, markerEvidence } from "../../scripts/first-frame-trace/evidence.js";
import { createIndexedAdmission } from "../../scripts/first-frame-trace/indexed-admission.js";
import { buildPhysical } from "../../scripts/first-frame-trace/physical.js";
import { projectOperations, unmappedProducers } from "../../scripts/first-frame-trace/operations.js";
import { viewer } from "./fixtures/first-frame-trace/causal/tapes.js";

const capture = "6d55e226-f34b-4dd7-b2a7-f6287ffeebff";
const nonces = ["50325dd2-fc14-4a63-84e8-66f391b42774", "60325dd2-fc14-4a63-84e8-66f391b42774",
  "70325dd2-fc14-4a63-84e8-66f391b42774", "80325dd2-fc14-4a63-84e8-66f391b42774"];
const proxyOwner = "checkpoint-proxy", workerOwner = "checkpoint-worker";
const versions = { proxy: "2.123.9", contract: "0.20.0", server: "0.79.9", addon: null };
const mode = { nativeCheckpoints: true, clockWitnesses: true, subtitleProvenance: true };
const ref = row => ({ owner: row.incarnation, sequence: row.sequence, epoch: row.epoch });
const key = row => JSON.stringify([row.incarnation, row.sequence]);
const has = (entries, row) => entries.some(entry => entry.record === row);
function tape({ sampleScope = {}, loss = null, conflictingReceipt = false } = {}) {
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
  const wJob = w(90010, "job", { job: "worker-work", process: "W8", resource: "worker-resource", phase: "start" });
  if (loss) w(90011, "loss", { reason: "capture-gap", count: 1, owner: loss });
  const scopedObservation = p(50011, "readiness-observation", { page, action, revision, consumer, seekId, request: 0,
    phase: "computed", result: "unreceived-result", serviceStart: 50010, serviceEnd: 50011, ready: true });
  const sample = pair("sample", 1, 200, 50020, 90020, sampleScope);
  const after = v.write(210, "identity", { page, action, revision, frameScope: "after-sample" });
  const unchanged = v.write(220, "identity", { page, action, revision, frameScope: "unchanged" });
  const suffix = w(90030, "job", { job: "suffix-worker", process: "W8", resource: "tail-resource", phase: "start" });
  const suffixProxy = p(50030, "job", { job: "suffix-proxy", process: "Open", resource: "tail-resource", phase: "start" });
  const stale = pair("sample", 2, 300, 50040, 90040, { request: "0" });
  const afterStale = v.write(310, "identity", { page, action, revision, frameScope: "after-stale" });
  const actionEnd = v.end(350);
  const end = pair("end", 3, 400, 50050, 90050);
  v.close();
  if (conflictingReceipt) {
    // At-only later assertion (grammar has no observedAt). An independent
    // earlier browser marker still sees the first receipt before publication.
    const variant = { ...sample.br, at: 305, proxy: { ...sample.br.proxy, sequence: sample.br.proxy.sequence + 1 } };
    v.rows.splice(v.rows.indexOf(afterStale), 0, variant);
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
    pJob, wJob, scopedObservation, suffix, suffixProxy, actionEnd };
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
function verifyNoCausality(t, cut) {
  const life = actionLifecycle(cut.entries, t.v.selected, { prospective: true });
  const graph = buildPhysical(cut.entries, { scope: life.scope, prospective: true, audit: true, ...mode });
  for (const row of [t.pJob, t.wJob]) {
    const node = graph.physical.nodes.find(candidate => candidate.id === key(row));
    assert.ok(node, "real remote native work remains observable");
    assert.deepEqual(node.bounds, { min: null, max: null });
    assert.ok(!graph.physical.edges.some(edge => edge.from === node.id || edge.to === node.id), "sample has no causal edge authority");
  }
  const projected = projectOperations(cut.entries, t.v.selected, life, graph, [], { marker: cut.marker, producerVersions: versions,
    audit: true, ...mode });
  assert.ok(!projected.operations.some(op => op.key === "Age" && op.state === "completed"));
  const checkpoints = cut.entries.filter(entry => entry.record.event === "capture-checkpoint");
  assert.ok(!unmappedProducers(cut.entries, versions, mode).some(finding =>
    checkpoints.some(entry => entry.source.owner === finding.source?.owner && entry.source.sequence === finding.source?.sequence)),
    "checkpoint is supporting evidence, not an unmapped operation");
  assert.ok(!projected.operations.some(op => op.evidence.some(loc => loc.owner === proxyOwner && loc.sequence === t.scopedObservation.sequence)));
}

test("paired checkpoint receipt grants only the current native observational aperture, not causal watermark", { timeout: 10000 }, () => {
  const t = tape();
  const result = inspectCuts(t);
  for (const cut of result.filter(cut => cut.marker.sequence < t.sample.br.sequence)) assert.equal(remote(cut.entries).length, 0);
  const after = markerAt(result, t.after);
  assert.deepEqual(remote(after.entries), expectedPrefix(t));
  assert.ok(has(after.entries, t.pJob) && has(after.entries, t.wJob));
  assert.ok(!has(after.entries, t.scopedObservation));
  for (const cut of result.filter(cut => cut.marker.sequence >= t.after.sequence)) {
    assert.deepEqual(remote(cut.entries), expectedPrefix(t));
    assert.ok(!has(cut.entries, t.suffix) && !has(cut.entries, t.suffixProxy));
  }
  verifyNoCausality(t, after);
  const unchanged = markerAt(result, t.unchanged);
  assert.equal(unchanged.delta.counters.fullPrefixScans, 0);
  assert.equal(unchanged.delta.counters.ownerMembershipAdds, after.delta.counters.ownerMembershipAdds);
  assert.equal(unchanged.delta.counters.receiptKeyRecomputes, after.delta.counters.receiptKeyRecomputes,
    "unrelated identity marker cannot recompute unchanged native receipt contribution");
  const fresh = inspectCuts(t);
  assert.deepEqual(fresh.map(cut => [cut.delta.membershipDigest, cut.delta.orderDigest]), result.map(cut => [cut.delta.membershipDigest, cut.delta.orderDigest]));
});

test("checkpoint sample cannot grant mismatched, lost or ambiguous paired native prefix", { timeout: 10000 }, () => {
  const variants = [tape({ sampleScope: { request: "0" } }), tape({ sampleScope: { consumer: "stale-consumer" } }),
    tape({ sampleScope: { generation: 2 } }), tape({ loss: workerOwner })];
  const normal = tape();
  const missingWorker = normal.entries.filter(entry => entry.record !== normal.sample.wr);
  const alteredReceipt = normal.entries.map(entry => entry.record === normal.sample.br ?
    { ...entry, record: { ...entry.record, worker: { ...entry.record.worker, epoch: "1798811244" } } } : entry);
  const wrong = alteredReceipt.find(entry => entry.source.sequence === normal.sample.br.sequence && entry.source.role === "browser").record;
  assert.equal(validateActualTrace(wrong), null);
  assert.equal(matchesCaptureCheckpointReceipt(wrong, normal.sample.pr, normal.sample.wr), false);
  for (const variant of variants) assert.equal(remote(markerAt(inspectCuts(variant), variant.after).entries).length, 0);
  for (const entries of [missingWorker, alteredReceipt])
    assert.equal(remote(markerAt(inspectCuts(normal, entries), normal.after).entries).length, 0);
  const alias = tape({ loss: "source-resource-alias" });
  const admittedAlias = markerAt(inspectCuts(alias), alias.after);
  assert.deepEqual(remote(admittedAlias.entries), expectedPrefix(alias), "source loss is retained, not a missing native sequence");
  assert.ok(admittedAlias.entries.some(entry => entry.record.event === "loss" && entry.record.owner === "source-resource-alias"));
  const conflict = tape({ conflictingReceipt: true });
  const conflicted = inspectCuts(conflict);
  assert.deepEqual(remote(markerAt(conflicted, conflict.after).entries), expectedPrefix(conflict));
  const later = markerAt(conflicted, conflict.afterStale);
  assert.equal(remote(later.entries).length, 0, "visible disputed sample retracts both owner contributions");
  assert.ok(later.delta.removed.some(entry => entry.record === conflict.pJob));
  assert.ok(later.delta.removed.some(entry => entry.record === conflict.wJob));
});

test("exact retrospective native checkpoint bounds require both declared owners and real browser readback", { timeout: 10000 }, () => {
  const t = tape();
  function bounds(tapeValue, entries = tapeValue.entries, scenario = tapeValue.scenario) {
    const diagnostics = [];
    const canonical = intake.canonicalRecords(entries, diagnostics);
    assert.equal(typeof intake.captureBounds, "function", "private exact capture bounds seam");
    const result = intake.captureBounds(scenario, canonical, diagnostics, { nativeCheckpoints: true, candidates: entries });
    return { result, diagnostics };
  }
  const positive = bounds(t);
  for (const declaration of t.captures.proxy.owners) {
    const actual = positive.result.get(declaration.incarnation);
    assert.equal(actual?.mode, "checkpoint-window");
    assert.deepEqual([actual.fromSequence, actual.throughSequence, actual.start, actual.end],
      [declaration.fromSequence, declaration.throughSequence, declaration.start, declaration.end]);
  }
  assert.equal(positive.result.get(t.v.scope.page)?.mode, "stream");
  const invalidScenarios = [
    scenario => { scenario.captures.proxy.owners[1].producer = "proxy"; },
    scenario => { scenario.captures.proxy.owners[1].start.line++; },
    scenario => { scenario.captures.proxy.owners[0].throughSequence--; }
  ];
  for (const mutate of invalidScenarios) {
    const scenario = structuredClone(t.scenario); mutate(scenario);
    const invalid = bounds(t, t.entries, scenario);
    assert.ok(!invalid.result.has(proxyOwner) && !invalid.result.has(workerOwner));
  }
  for (const entries of [t.entries.filter(entry => entry.record !== t.end.wr),
    t.entries.filter(entry => !(entry.record.producer === "browser" && entry.record.event === "stream" && entry.record.phase === "end"))]) {
    const invalid = bounds(t, entries);
    assert.ok(!invalid.result.has(proxyOwner) && !invalid.result.has(workerOwner));
  }
  const alias = tape({ loss: "source-resource-alias" });
  const incomplete = bounds(alias);
  assert.ok(!incomplete.result.has(workerOwner) && !incomplete.result.has(proxyOwner), "native continuity does not erase source measurement loss or certify a failed pair");
  assert.ok(incomplete.diagnostics.some(row => row.source?.owner === workerOwner &&
    alias.worker.find(record => record.event === "loss").sequence === row.source.sequence));
});

test("historical public manifests reject checkpoint mode and widened event with actual source validator", { timeout: 10000 }, context => {
  const t = tape(), dir = mkdtempSync(join(tmpdir(), "native-checkpoint-history-"));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = fileURLToPath(new URL("../../scripts/check-first-frame-trace.mjs", import.meta.url));
  const guard = fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url));
  const paths = {};
  for (const [role, rows] of [["browser", t.v.rows], ["proxy", [...t.proxy, ...t.worker]]]) {
    paths[role] = join(dir, role + ".ndjson");
    writeFileSync(paths[role], rows.map(row => JSON.stringify(row) + "\n").join(""));
  }
  const manifest = join(dir, "scenario.json");
  function run(scenario) {
    writeFileSync(manifest, JSON.stringify(scenario));
    const child = spawnSync(process.execPath, ["--require", guard, script, "--scenario", manifest, "--browser", paths.browser, "--proxy", paths.proxy],
      { encoding: "utf8", timeout: 5000, maxBuffer: 8 * 1024 * 1024 });
    assert.ifError(child.error); assert.equal(child.signal, null); assert.ok(child.stdout, child.stderr);
    return { status: child.status, report: JSON.parse(child.stdout) };
  }
  for (const contract of ["0.18.1", "0.19.0", "0.20.0"]) {
    const historical = structuredClone(t.scenario);
    historical.producerVersions.contract = contract;
    assert.equal(run(historical).status, 2);
    historical.captures.proxy.mode = "window";
    const widenedOwners = run(historical);
    assert.equal(widenedOwners.status, 2);
    assert.ok(widenedOwners.report.diagnostics.some(row => row.code === "invalid-input" && row.field === "owners"));
    historical.captures.proxy = { format: "typed-v2", mode: "partial", owners: [{ incarnation: proxyOwner }, { incarnation: workerOwner }] };
    const rejected = run(historical);
    assert.equal(rejected.status, 2);
    assert.ok(rejected.report.diagnostics.some(row => row.code === "invalid-input" && row.source?.owner === t.start.br.incarnation &&
      row.source?.sequence === t.start.br.sequence));
  }
});

// Immutable versioned producer source e4598826, contract 0.21.0.
// The public acceptance gate remains red until the official artifact and
// source parity are verified and the exact literal is enabled by review.
const officialContract = "0.21.0";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
function preparePublic(context, t) {
  const dir = mkdtempSync(join(tmpdir(), "checkpoint-public-"));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const scenario = structuredClone(t.scenario);
  scenario.producerVersions = { ...versions, proxy: "2.123.10", contract: officialContract };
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
function assertNoCausalWork(t, facts, graph) {
  for (const row of [t.pJob, t.wJob]) {
    const node = graph.nodes.find(candidate => candidate.id === key(row));
    assert.ok(node);
    assert.deepEqual(node.bounds, { min: null, max: null });
    assert.ok(!graph.edges.some(edge => edge.from === node.id || edge.to === node.id));
  }
  assert.ok(!facts.operations.some(op => op.key === "Age" && op.state === "completed"));
  assert.ok(!facts.operations.some(op => op.evidence.some(loc => loc.owner === proxyOwner && loc.sequence === t.scopedObservation.sequence)));
  const checkpointSlots = new Set(t.entries.filter(entry => entry.record.event === "capture-checkpoint").map(entry => key(entry.record)));
  assert.ok(!graph.nodes.some(node => checkpointSlots.has(node.id)), "checkpoint receipt is not a physical work node");
  assert.ok(!facts.operations.some(op => (op.work !== null || op.service !== null) &&
    op.evidence.some(loc => checkpointSlots.has(JSON.stringify([loc.owner, loc.sequence])))),
    "checkpoint receipt is not measured service or work");
}
function exactPublicPrefix(t, cut, captured) {
  const expected = cut.sequence < t.sample.br.sequence ? [] : expectedPrefix(t).map(entry => entry.source);
  const actual = captured ? commonLocations(cut.facts.admittedSources, captured) : cut.facts.admittedSources;
  assert.deepEqual(actual, expected);
}

test("literal 0.21.0 public checkpoint aperture agrees across standard, selected audit and resumed chunks", { timeout: 120000 }, async context => {
  const t = tape(), p = preparePublic(context, t);
  const standard = p.standard();
  assert.ok([0, 1].includes(standard.status), JSON.stringify(standard.report.diagnostics));
  const cuts = standard.report.actions[0].cuts;
  for (const cut of cuts) exactPublicPrefix(t, cut);
  const std = cuts.find(cut => cut.sequence === t.sample.br.sequence);
  assert.ok(std, "actual browser sample publication is the marker");
  assertNoCausalWork(t, std.facts, std.facts.physical);
  const chosen = p.audit("selected", ["--cut-sequence", String(t.sample.br.sequence), "--cut-kind", "evidence-change"]);
  assert.ok([0, 1].includes(chosen.status));
  const selectedDir = join(p.dir, "selected"), selected = chosen.report.audit;
  assert.equal(selected.owners.length, 3);
  assert.equal(selected.owners.find(row => row.owner === t.v.scope.page).state, "stream");
  for (const declaration of t.captures.proxy.owners) {
    const found = selected.owners.find(row => row.owner === declaration.incarnation);
    assert.equal(found?.state, "checkpoint-window");
    assert.equal(found.role, "proxy");
    assert.deepEqual([found.fromSequence, found.throughSequence, found.bounds.start, found.bounds.end],
      [declaration.fromSequence, declaration.throughSequence, declaration.start, declaration.end]);
  }
  const selectedCuts = partRows(selectedDir, selected, "cuts");
  assert.equal(selectedCuts.length, 1);
  exactPublicPrefix(t, selectedCuts[0], p.captured);
  assert.deepEqual(commonLocations(selectedCuts[0].facts.operations, p.captured), std.facts.operations);
  const selectedGraph = graphAt(partRows(selectedDir, selected, "cut-graph"), selectedDir, selected);
  assertNoCausalWork(t, selectedCuts[0].facts, selectedGraph);

  // The actual fragment coordinates are part of the native membership/
  // order digest; compare against the existing independent batch+index oracle.
  const auditEntries = t.entries.map(entry => ({ ...entry, source: { ...entry.source,
    fragment: entry.source.role, fragmentLine: entry.source.line, sourceLine: entry.source.line } }));
  const oracle = inspectCuts(t, auditEntries);
  async function replay(output, chunk) {
    const args = ["--all-cuts", "--chunk-markers", chunk, "--chunk-ms", "120000"];
    const root = join(p.dir, output);
    let result = p.audit(output, args);
    let frozen;
    if (chunk === "1") {
      assert.equal(result.report.runStatus, "pending");
      const first = (await readdir(root)).find(name => /^cut-\d+$/.test(name));
      assert.ok(first);
      frozen = { path: join(root, first, "descriptor.json"), digest: hash(readFileSync(join(root, first, "descriptor.json"))) };
    }
    for (let i = 0; result.report.runStatus === "pending" && i < 50; i++) result = p.audit(output, [...args, "--resume"]);
    assert.equal(result.report.runStatus, "finished", JSON.stringify(result.report.diagnostics));
    if (frozen) assert.equal(hash(readFileSync(frozen.path)), frozen.digest);
    assert.equal(result.report.counters.globalGraphBuilds, 1);
    assert.equal(result.report.counters.completedCutReducerReplays, 0);
    assert.equal(result.report.counters.admission.fullPrefixScans, 0);
    const session = JSON.parse(readFileSync(join(root, "session.json")));
    const names = (await readdir(root)).filter(name => /^cut-\d+$/.test(name)).sort();
    assert.equal(names.length, oracle.length);
    const semantic = names.map((name, i) => {
      const dir = join(root, name), d = JSON.parse(readFileSync(join(dir, "descriptor.json")));
      const want = oracle[i];
      assert.deepEqual(d.marker, { kind: want.marker.kind, at: want.marker.at, sequence: want.marker.sequence });
      assert.deepEqual([d.membershipDigest, d.orderDigest, d.ownerOrder, d.membershipCount],
        [want.delta.membershipDigest, want.delta.orderDigest, want.delta.ownerOrder, want.delta.membershipCount]);
      const values = partRows(dir, d, "cuts");
      for (const cut of values) exactPublicPrefix(t, cut, p.captured);
      return { marker: d.marker, membershipDigest: d.membershipDigest, orderDigest: d.orderDigest, ownerOrder: d.ownerOrder,
        proofStatus: d.proofStatus, values, graph: graphAt(partRows(dir, d, "cut-graph"), root, session), proof: partRows(dir, d, "proofs") };
    });
    const final = JSON.parse(readFileSync(join(root, "final.json")));
    return { semantic, operations: partRows(root, final, "operations") };
  }
  const full = await replay("full", "128"), resumed = await replay("resumed", "1");
  assert.deepEqual(resumed, full);
  const at = resumed.semantic.find(cut => cut.marker.sequence === t.sample.br.sequence);
  assert.deepEqual(at.values, selectedCuts);
  assert.deepEqual(at.graph, selectedGraph);
});

test("public checkpoint alias loss remains genuine incomplete capture while exact native sample is observed", { timeout: 20000 }, context => {
  const t = tape({ loss: "source-resource-alias" }), p = preparePublic(context, t);
  const chosen = p.audit("selected", ["--cut-sequence", String(t.sample.br.sequence), "--cut-kind", "evidence-change"]);
  assert.equal(chosen.status, 1, JSON.stringify(chosen.report.diagnostics));
  assert.equal(chosen.report.verdict.logging, "incomplete");
  assert.ok(chosen.report.coverage.all.measurement.counts.full < chosen.report.coverage.all.denominator);
  const audit = chosen.report.audit;
  for (const nativeOwner of [proxyOwner, workerOwner]) assert.equal(audit.owners.find(row => row.owner === nativeOwner).state, "partial");
  assert.equal(audit.owners.find(row => row.owner === workerOwner).losses, 1);
  const loss = t.worker.find(row => row.event === "loss");
  assert.ok(chosen.report.diagnostics.some(row => row.source?.owner === workerOwner && row.source.sequence === loss.sequence));
  const dir = join(p.dir, "selected"), cut = partRows(dir, audit, "cuts")[0];
  exactPublicPrefix(t, cut, p.captured);
  assert.ok(cut.facts.admittedSources.some(loc => loc.owner === workerOwner && loc.sequence === loss.sequence));
  assertNoCausalWork(t, cut.facts, graphAt(partRows(dir, audit, "cut-graph"), dir, audit));
});

test("native checkpoint shared decoder exports and named runtime checker modules are packaged", () => {
  const root = new URL("../../", import.meta.url);
  const contract = JSON.parse(readFileSync(new URL("contract/package.json", root)));
  const proxy = JSON.parse(readFileSync(new URL("package.json", root)));
  for (const name of ["actual-trace", "envelope", "validators-inside"]) assert.equal(contract.exports["./" + name + ".js"], "./" + name + ".js");
  assert.equal(envelope.readCaptureCheckpointRequest, readCaptureCheckpointRequest);
  assert.equal(envelope.readCaptureCheckpointRef, readCaptureCheckpointRef);
  assert.equal(envelope.readCaptureCheckpointReceipt, readCaptureCheckpointReceipt);
  assert.equal(envelope.matchesCaptureCheckpointReceipt, matchesCaptureCheckpointReceipt);
  for (const file of ["contract/actual-trace.js", "contract/envelope.js", "contract/asyncapi.json", "contract/validators-inside.js",
    "scripts/check-first-frame-trace.mjs", ...["action", "activation", "coverage", "evidence", "intake", "inventory", "operations",
      "physical-graph", "physical-utils", "physical-work", "physical", "report", "indexed-admission", "indexed-admission-proofs",
      "indexed-admission-remote", "chunk-dependencies", "chunked-audit"].map(name => "scripts/first-frame-trace/" + name + ".js")])
    assert.ok(proxy.files.includes(file) && existsSync(new URL(file, root)), file);
});
