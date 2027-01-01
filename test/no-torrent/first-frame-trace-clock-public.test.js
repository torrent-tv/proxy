import assert from "node:assert/strict";
import { test } from "node:test";
import * as actual from "../../contract/actual-trace.js";
import * as envelope from "../../contract/envelope.js";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const { validateActualTrace } = actual;
import { actionLifecycle, cutMarkers } from "../../scripts/first-frame-trace/action.js";
import { admittedEvidence, evidenceIndex, markerEvidence } from "../../scripts/first-frame-trace/evidence.js";
import { createIndexedAdmission } from "../../scripts/first-frame-trace/indexed-admission.js";
import { projectOperations } from "../../scripts/first-frame-trace/operations.js";
import { buildPhysical } from "../../scripts/first-frame-trace/physical.js";
import { viewer } from "./fixtures/first-frame-trace/causal/tapes.js";

// Proposed normalized private adapter input; this is intentionally NOT a
// claim that the currently published contract parser accepts the new event.
const mode = { clockWitnesses: true };
const asEntries = rows => rows.flatMap(([role, records]) => records.map((record, i) => ({ record,
  source: { role, line: i + 1, owner: record.incarnation, sequence: record.sequence } })));
function fixture(request = 0) {
  const v = viewer("witness-page");
  const owner = "native-clock-proxy";
  const proxy = [];
  const write = (at, event, fields) => {
    const record = { version: 2, producer: "proxy", incarnation: owner, sequence: proxy.length + 1, at, event, ...fields };
    proxy.push(record);
    return record;
  };
  const { page, action, revision, consumer, seekId } = v.scope;
  const tuple = { page, action, revision, consumer, seekId, request, owner, epoch: "1798738331066.056" };
  const dep = { page, action, revision, jobOwner: owner, job: "read" };
  write(99000, "stream", { phase: "begin" });
  const accept = write(100010, "clock-witness", { ...tuple, phase: "accept", boundaryAt: 100000 });
  write(100500, "job", { job: "read", process: "Open", resource: "input", phase: "start" });
  write(100501, "dependency", { ...dep, phase: "attach" });
  const end = write(102000, "job", { job: "read", process: "Open", resource: "input", phase: "end", outcome: "success" });
  write(102001, "dependency", { ...dep, phase: "satisfy" });
  const prepare = write(102020, "clock-witness", { ...tuple, phase: "prepare", boundaryAt: 102000 });
  const tail = write(102021, "job", { job: "unrelated", process: "Open", resource: "extra", phase: "start" });
  write(102022, "stream", { phase: "end", highWater: proxy.length + 1 });
  v.write(101, "identity", { page, action, revision, consumer, seekId, request: tuple.request });
  const send = v.write(3100, "clock-witness", { ...tuple, phase: "send", boundaryAt: 100 });
  const receipt = v.write(3101, "clock-witness", { ...tuple, phase: "receipt", boundaryAt: 3100 });
  v.write(3102, "identity", { page, action, revision, consumer, request: "other-request" });
  const clock = v.write(3103, "clock", { ...tuple, sentAt: 100, receiptAt: 3100, receivedAt: 100000, preparedAt: 102000,
    captureStart: 100000, captureEnd: 102000, ageMinMs: 0, ageMaxMs: 3000 });
  v.end(3500);
  v.close();
  const captures = { browser: { format: "typed-v2", mode: "stream", owners: [{ incarnation: page }] },
    proxy: { format: "typed-v2", mode: "stream", owners: [{ incarnation: owner }] } };
  return { v, proxy, captures, send, receipt, accept, prepare, clock, end, tail };
}
function inspect(t, modify = entries => entries) {
  for (const record of [...t.v.rows, ...t.proxy])
    assert.equal(validateActualTrace(record), null, JSON.stringify(record));
  const entries = modify(asEntries([["browser", t.v.rows], ["proxy", t.proxy]]));
  const index = evidenceIndex(entries, { audit: true, ...mode });
  const markers = cutMarkers(actionLifecycle(markerEvidence(index, t.v.scope.page), t.v.selected, { prospective: true }));
  const cursor = createIndexedAdmission(index, t.v.selected, t.captures);
  return markers.map(marker => {
    const batch = admittedEvidence(index, t.v.selected, marker, t.captures, { audit: true });
    cursor.advance(marker);
    assert.deepEqual(cursor.materialize(), batch);
    const lifecycle = actionLifecycle(batch.entries, t.v.selected, { prospective: true });
    const graph = buildPhysical(batch.entries, { scope: lifecycle.scope, prospective: true, audit: true, ...mode });
    const operations = projectOperations(batch.entries, t.v.selected, lifecycle, graph, [],
      { marker, producerVersions: { proxy: "2.123.4", contract: "0.18.1", server: "0.79.7", addon: null }, audit: true, ...mode }).operations;
    return { marker, ...batch, graph, operations };
  });
}
const atClock = (t, cuts) => cuts.find(cut => cut.marker.sequence === t.clock.sequence);
const remote = cut => cut.entries.filter(entry => entry.source.role === "proxy");
const bounds = (graph, record) => graph.physical.nodes.find(node => node.id === JSON.stringify([record.incarnation, record.sequence]))?.bounds;


const fields = ["page", "action", "revision", "consumer", "seekId", "request", "owner", "epoch"];
const identity = row => Object.fromEntries(fields.map(key => [key, row[key]]));
const contractVersion = "0.19.0";

test("released decoder preserves numeric request zero and canonical native epoch without coercion", { timeout: 10000 }, () => {
  const numeric = fixture(0), textual = fixture("0");
  assert.equal(typeof actual.readTraceClock, "function", "requires exact immutable producer decoder overlay or official release");
  assert.equal(envelope.readTraceClock, actual.readTraceClock);
  for (const tape of [numeric, textual]) {
    const expected = identity(tape.clock);
    assert.deepEqual(actual.readTraceClock(expected), expected);
    for (const record of [...tape.v.rows, ...tape.proxy]) assert.equal(validateActualTrace(record), null, JSON.stringify(record));
    const result = atClock(tape, inspect(tape));
    assert.deepEqual(remote(result).map(entry => entry.record), tape.proxy.slice(0, tape.prepare.sequence));
    assert.deepEqual(bounds(result.graph, tape.end), { min: 2100, max: 3100 });
    assert.ok(result.operations.some(op => op.key === "Age" && op.identity.request === tape.clock.request && op.state === "completed"));
  }
  for (const tape of [numeric, textual]) {
    const result = atClock(tape, inspect(tape, entries => entries.map(entry => entry.record === tape.prepare ?
      { ...entry, record: { ...entry.record, request: tape.clock.request === 0 ? "0" : 0 } } : entry)));
    assert.equal(remote(result).length, 0, "string and numeric request are distinct exact identities");
  }
});

test("source decoder and private clock adapter reject malformed identity, role, and boundary", { timeout: 10000 }, () => {
  const t = fixture("valid-request");
  assert.equal(typeof actual.readTraceClock, "function");
  for (const patch of [{ owner: "proxy" }, { owner: "unknown" }, { epoch: "01" }, { epoch: "1.0" },
    { epoch: "native-epoch" }, { epoch: "1.1234567" }, { consumer: undefined }, { seekId: undefined }, { request: -1 }]) {
    assert.equal(actual.readTraceClock({ ...identity(t.clock), ...patch }), null, JSON.stringify(patch));
    assert.notEqual(validateActualTrace({ ...t.send, ...patch }), null);
    const result = atClock(t, inspect(t, entries => entries.map(entry =>
      ["clock", "clock-witness"].includes(entry.record.event) ? { ...entry, record: { ...entry.record, ...patch } } : entry)));
    assert.equal(remote(result).length, 0);
    assert.ok(!result.operations.some(op => op.key === "Age" && op.state === "completed"));
  }
  for (const patch of [{ producer: "worker" }, { incarnation: "wrong-page" }, { phase: "accept" }, { boundaryAt: 3101 }, { extra: true }])
    assert.notEqual(validateActualTrace({ ...t.send, ...patch }), null);
});

function prepared(testContext, t, version) {
  const dir = mkdtempSync(join(tmpdir(), "clock-public-"));
  testContext.after(() => rmSync(dir, { recursive: true, force: true }));
  const captures = structuredClone(t.captures);
  const scenario = { version: 1, producerVersions: { proxy: "2.123.4", contract: version, server: "0.79.7", addon: null },
    captures, actions: [t.v.selected] };
  const manifest = join(dir, "scenario.json"), paths = {};
  for (const [role, records] of [["browser", t.v.rows], ["proxy", t.proxy]]) {
    const data = records.map(record => JSON.stringify(record) + "\n").join("");
    const name = role + ".ndjson";
    paths[role] = join(dir, name);
    writeFileSync(paths[role], data);
    captures[role].fragments = [{ id: role, path: name, bytes: Buffer.byteLength(data), records: records.length,
      sha256: createHash("sha256").update(data).digest("hex"), sourceLineStart: 1 }];
  }
  writeFileSync(manifest, JSON.stringify(scenario));
  const standardManifest = join(dir, "standard.json");
  for (const capture of Object.values(captures)) delete capture.fragments;
  writeFileSync(standardManifest, JSON.stringify(scenario));
  const script = fileURLToPath(new URL("../../scripts/check-first-frame-trace.mjs", import.meta.url));
  const guard = fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url));
  function run(args) {
    const child = spawnSync(process.execPath, ["--require", guard, script, ...args], { encoding: "utf8", timeout: 10000, maxBuffer: 8 * 1024 * 1024 });
    assert.ifError(child.error); assert.equal(child.signal, null); assert.ok(child.stdout, child.stderr);
    return { status: child.status, report: JSON.parse(child.stdout) };
  }
  return { dir, standard: () => run(["--scenario", standardManifest, "--browser", paths.browser, "--proxy", paths.proxy]),
    audit: (output, args = []) => run(["--audit", "--scenario", manifest, "--page", t.v.scope.page, "--action", t.v.scope.action,
      "--output-dir", join(dir, output), ...args]) };
}
test("old manifests reject widened clock schema and unsupported neighbors remain invalid", { timeout: 20000 }, testContext => {
  const t = fixture("valid-request");
  const widened = { ...t, v: { ...t.v, rows: structuredClone(t.v.rows) }, proxy: structuredClone(t.proxy) };
  // Keep contiguous native slots and the old positive clock arithmetic, replacing
  // new witnesses with ordinary known legacy records to isolate the widened field.
  for (const rows of [widened.v.rows, widened.proxy]) for (const row of rows) if (row.event === "clock-witness") {
    const { version, producer, incarnation, sequence, at } = row;
    Object.keys(row).forEach(key => delete row[key]);
    Object.assign(row, { version, producer, incarnation, sequence, at, event: "loss", reason: "capture-gap", count: 1 });
  }
  for (const version of ["0.18.0", "0.18.1"]) for (const tape of [t, widened]) {
    const input = prepared(testContext, tape, version);
    assert.equal(input.standard().status, 2);
    assert.equal(input.audit("rejected").status, 2);
  }
  for (const version of ["0.18.2", "0.19.1", "0.20.0"]) {
    const input = prepared(testContext, t, version);
    assert.equal(input.standard().status, 2);
    assert.equal(input.audit("rejected").status, 2);
  }
});

// The immutable 0.19.0 artifact hashes remain release evidence in
// clock-witness-public-integration.md. The bundled source can evolve additively.
test("current bundled decoder exports and named checker files are package members", () => {
  const root = new URL("../../", import.meta.url);
  const contract = JSON.parse(readFileSync(new URL("contract/package.json", root)));
  const proxy = JSON.parse(readFileSync(new URL("package.json", root)));
  assert.equal(contract.exports["./actual-trace.js"], "./actual-trace.js");
  assert.equal(contract.exports["./envelope.js"], "./envelope.js");
  assert.equal(envelope.readTraceClock, actual.readTraceClock);
  assert.equal(typeof envelope.readTraceClock, "function");
  for (const file of ["contract/actual-trace.js", "contract/envelope.js"]) {
    assert.ok(proxy.files.includes(file) && existsSync(new URL(file, root)), file);
  }
  for (const file of ["scripts/check-first-frame-trace.mjs", ...[
    "action", "activation", "coverage", "evidence", "intake", "inventory", "operations", "physical-graph", "physical-utils",
    "physical-work", "physical", "report", "indexed-admission", "indexed-admission-proofs", "indexed-admission-remote",
    "chunk-dependencies", "chunked-audit"
  ].map(name => "scripts/first-frame-trace/" + name + ".js")]) {
    assert.ok(proxy.files.includes(file) && existsSync(new URL(file, root)), file);
  }
});
// The historical manifest owns its event dictionary even as the shared
// bundled decoder gains additive capabilities. Each case is otherwise a
// valid 0.19.0 capture with the same exact native clock evidence.
const subtitleMaterial = "25106343-40b6-4c54-9a7a-fbef5b313535";
const subtitleStamp = "A0123456789_BCDE";
function subtitleRecord(t, role, fields) {
  const rows = role === "browser" ? t.v.rows : t.proxy;
  const last = rows.pop();
  const record = { version: 2, producer: role, incarnation: last.incarnation, sequence: last.sequence,
    at: last.at, ...fields };
  rows.push(record, { ...last, sequence: last.sequence + 1, highWater: last.highWater + 1 });
  return record;
}
function rejectHistoricalSubtitle(testContext, t, role, record) {
  assert.equal(validateActualTrace(record), null, "valid additive contract record");
  const input = prepared(testContext, t, contractVersion);
  for (const result of [input.standard(), input.audit("rejected")]) {
    assert.equal(result.status, 2, "historical manifest must reject a widened event dictionary");
    assert.ok(result.report.diagnostics.some(finding => finding.code === "invalid-input" &&
      finding.source?.role === role && finding.source?.sequence === record.sequence), JSON.stringify(result.report.diagnostics));
  }
}

test("historical clock manifest still accepts its original subtitle observations", { timeout: 20000 }, testContext => {
  const t = fixture(0), { page, action, revision, consumer, seekId } = t.v.scope;
  const installed = subtitleRecord(t, "browser", { event: "subtitle-observation", phase: "installed", page, action, revision,
    seekId, track: 2, selection: "local-choice", cueCount: 1 });
  const published = subtitleRecord(t, "proxy", { event: "subtitle-observation", phase: "published", page, action, revision,
    consumer, seekId, request: 0, track: 2, selection: "read-a", cues: 1, cueRevision: 1 });
  assert.equal(validateActualTrace(installed), null);
  assert.equal(validateActualTrace(published), null);
  const input = prepared(testContext, t, contractVersion);
  assert.ok([0, 1].includes(input.standard().status));
  assert.ok([0, 1].includes(input.audit("accepted").status));
});

test("historical clock manifest rejects native subtitle publication events", { timeout: 20000 }, testContext => {
  const t = fixture(0);
  const record = subtitleRecord(t, "proxy", { event: "subtitle-publication", material: subtitleMaterial, track: 2,
    cueRevision: 1, cueCount: 1, records: [[1, subtitleStamp]] });
  rejectHistoricalSubtitle(testContext, t, "proxy", record);
});
test("historical clock manifest rejects widened installed subtitle fields", { timeout: 20000 }, testContext => {
  const t = fixture(0), { page, action, revision, seekId } = t.v.scope;
  const record = subtitleRecord(t, "browser", { event: "subtitle-observation", phase: "installed", page, action, revision,
    seekId, track: 2, selection: "local-choice", cueCount: 1, changedCues: 2, unlinkedCues: 1,
    records: [[subtitleMaterial, 1, subtitleStamp]], truncated: true });
  rejectHistoricalSubtitle(testContext, t, "browser", record);
});
test("historical clock manifest rejects material identity on a packet publication", { timeout: 20000 }, testContext => {
  const t = fixture(0), { page, action, revision, consumer, seekId } = t.v.scope;
  const record = subtitleRecord(t, "proxy", { event: "subtitle-observation", phase: "published", page, action, revision,
    consumer, seekId, request: 0, track: 2, selection: "read-a", cues: 1, cueRevision: 1, material: subtitleMaterial });
  rejectHistoricalSubtitle(testContext, t, "proxy", record);
});

test("official published clock manifest agrees across standard, audit and resumed chunks", {
  timeout: 120000
}, testContext => {
  const t = fixture(0);
  for (const row of [...t.v.rows, ...t.proxy]) assert.equal(validateActualTrace(row), null);
  const p = prepared(testContext, t, contractVersion);
  const standard = p.standard();
  assert.ok([0, 1].includes(standard.status));
  assert.deepEqual(standard.report.physical.nodes.find(node => node.id === JSON.stringify([t.end.incarnation, t.end.sequence])).bounds, { min: 2100, max: 3100 });
  const selected = p.audit("selected", ["--cut-sequence", String(t.clock.sequence), "--cut-kind", "evidence-change"]);
  assert.ok([0, 1].includes(selected.status));
  const standardCuts = standard.report.actions[0].cuts;
  const stdCut = standardCuts.find(cut => cut.sequence === t.clock.sequence);
  assert.ok(stdCut.facts.operations.some(op => op.key === "Age" && op.identity.request === 0 && op.state === "completed"));
  assert.deepEqual(stdCut.facts.physical.nodes.find(node => node.id === JSON.stringify([t.end.incarnation, t.end.sequence])).bounds,
    { min: 2100, max: 3100 });
  for (const cut of standardCuts.filter(cut => cut.sequence < t.clock.sequence)) assert.equal(cut.facts.admittedSources.length, 0);
  const partRows = (dir, descriptor, section) => descriptor.parts.filter(part => part.section === section).flatMap(part =>
    readFileSync(join(dir, part.path), "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line)));
  const selectedDir = join(p.dir, "selected");
  const selectedCuts = partRows(selectedDir, selected.report.audit, "cuts");
  function cutNodeBounds(cutRows, globalNodes) {
    const full = new Map(globalNodes.map(node => [node.id, node]));
    const row = cutRows.find(item => item.section === "nodes" && item.key === JSON.stringify([t.end.incarnation, t.end.sequence]));
    assert.ok(row, "exact remote node in selected cut");
    return (row.value ?? full.get(row.key)).bounds;
  }
  const selectedGraph = partRows(selectedDir, selected.report.audit, "cut-graph");
  assert.deepEqual(cutNodeBounds(selectedGraph, partRows(selectedDir, selected.report.audit, "nodes")), { min: 2100, max: 3100 });
  assert.equal(selectedCuts.length, 1);
  // The standard manifest has logical role lines only; audit adds the
  // mandatory physical fragment and original source coordinates. Verify
  // every such audit locator against the exact captured record before
  // comparing the otherwise unchanged operation/locator values.
  const captured = Object.fromEntries(["browser", "proxy"].map(role => [role,
    readFileSync(join(p.dir, role + ".ndjson"), "utf8").trim().split("\n").map(line => JSON.parse(line))
  ]));
  function commonNativeLocations(value) {
    if (Array.isArray(value)) return value.map(commonNativeLocations);
    if (!value || typeof value !== "object") return value;
    if (Object.hasOwn(value, "role") && Object.hasOwn(value, "line") &&
        Object.hasOwn(value, "owner") && Object.hasOwn(value, "sequence") &&
        Number.isSafeInteger(value.line) && value.line > 0) {
      const { fragment, fragmentLine, sourceLine, ...native } = value;
      assert.ok(Object.hasOwn(captured, native.role), "known captured role");
      // This fixture has exactly one named fragment per role, sourceLineStart=1.
      assert.equal(fragment, native.role);
      assert.equal(fragmentLine, native.line);
      assert.equal(sourceLine, fragmentLine);
      const original = captured[native.role][fragmentLine - 1];
      assert.ok(original, "original fragment row exists");
      assert.deepEqual([native.owner, native.sequence], [original.incarnation, original.sequence]);
      return native;
    }
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, commonNativeLocations(child)]));
  }
  assert.deepEqual(commonNativeLocations(selectedCuts[0].facts.admittedSources), stdCut.facts.admittedSources);
  assert.deepEqual(commonNativeLocations(selectedCuts[0].facts.operations), stdCut.facts.operations);
  function commits(output) {
    const root = join(p.dir, output);
    return readdirSync(root).filter(name => /^cut-\d+$/.test(name)).map(name => {
      const dir = join(root, name);
      const descriptor = JSON.parse(readFileSync(join(dir, "descriptor.json")));
      const values = partRows(dir, descriptor, "cuts");
      const graph = {};
      for (const row of partRows(dir, descriptor, "cut-graph")) (graph[row.section] ??= []).push(row);
      return { marker: descriptor.marker, digest: descriptor.membershipDigest, order: descriptor.orderDigest, values, graph };
    }).sort((a, b) => a.marker.at - b.marker.at || a.marker.sequence - b.marker.sequence);
  }
  for (const [output, count] of [["uninterrupted", "128"], ["resumed", "1"]]) {
    const args = ["--all-cuts", "--chunk-markers", count, "--chunk-ms", "120000"];
    let result = p.audit(output, args);
    for (let i = 0; result.report.runStatus === "pending" && i < 30; i++) result = p.audit(output, [...args, "--resume"]);
    assert.equal(result.report.runStatus, "finished");
  }
  assert.deepEqual(commits("resumed"), commits("uninterrupted"));
  const at = commits("resumed").find(commit => commit.marker.sequence === t.clock.sequence);
  assert.ok(at?.values.some(value => value.facts.operations.some(op => op.key === "Age" && op.identity.request === 0 && op.state === "completed")));
  assert.deepEqual(at.values, selectedCuts);
  const resumedDir = join(p.dir, "resumed");
  const session = JSON.parse(readFileSync(join(resumedDir, "session.json")));
  assert.deepEqual(cutNodeBounds(at.graph.nodes, partRows(resumedDir, session, "nodes")), { min: 2100, max: 3100 });
  for (const commit of commits("resumed").filter(commit => commit.marker.sequence < t.clock.sequence))
    assert.ok(commit.values.every(value => value.facts.admittedSources.length === 0));
});
