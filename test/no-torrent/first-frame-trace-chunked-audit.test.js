import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { actualTraceRecordKey, validateActualTrace } from "../../contract/actual-trace.js";
import { actionLifecycle, currentOccurrenceScope, cutMarkers, slot } from "../../scripts/first-frame-trace/action.js";
import { coverageFor } from "../../scripts/first-frame-trace/coverage.js";
import { admittedEvidence, evidenceIndex, focusedEvidence, markerEvidence } from "../../scripts/first-frame-trace/evidence.js";
import { diagnostic, readAuditInputs } from "../../scripts/first-frame-trace/intake.js";
import { inventoryForContract } from "../../scripts/first-frame-trace/inventory.js";
import { createAuditBindingBudget, projectOperations, unmappedProducers } from "../../scripts/first-frame-trace/operations.js";
import { buildPhysical, MAX_TRAVERSAL } from "../../scripts/first-frame-trace/physical.js";
import { atOnlyConflict, crossClock, ownerReceipts, transferParse, viewer } from "./fixtures/first-frame-trace/causal/tapes.js";
import { scene } from "./fixtures/first-frame-trace/integration-601/tapes.js";
import { subtitleGate } from "./fixtures/first-frame-trace/causal/subtitle-gate.js";

const script = fileURLToPath(new URL("../../scripts/check-first-frame-trace.mjs", import.meta.url));
const guard = fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url));
const sha = data => createHash("sha256").update(data).digest("hex");
const roles = ["browser", "proxy", "relay"];
const timeout = 120_000;
const stamp = ({ kind, at, sequence }) => ({ kind, at, sequence });
const textOrder = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const ndjson = rows => rows.map(row => JSON.stringify(row) + "\n").join("");
const key = (section, value) => section === "jobs" || section === "nodes" ? value.id :
  section === "edges" ? JSON.stringify([value.from, value.to, value.kind]) : JSON.stringify([value.owner, value.resource, value.epoch]);
const read = file => JSON.parse(readFileSync(file, "utf8"));

function prepare(t, tape) {
  const dir = mkdtempSync(join(tmpdir(), "first-frame-chunks-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const scenario = structuredClone(tape.scenario);
  for (const role of roles) {
    if (!tape[role]) continue;
    const rows = tape[role];
    for (const row of rows) assert.equal(validateActualTrace(row), null, role + " fixture " + row.sequence);
    scenario.captures[role].fragments = [];
    for (let offset = 0; offset < rows.length; offset += 4096) {
      const fragment = rows.slice(offset, offset + 4096);
      const content = Buffer.from(ndjson(fragment));
      const id = role + "-" + (offset / 4096 + 1), path = id + ".ndjson";
      writeFileSync(join(dir, path), content);
      scenario.captures[role].fragments.push({ id, path, bytes: content.length, records: fragment.length,
        sha256: sha(content), sourceLineStart: offset + 1 });
    }
  }
  const manifest = join(dir, "scenario.json");
  writeFileSync(manifest, JSON.stringify(scenario));
  const selected = tape.selected ?? tape.v?.selected ?? scenario.actions[0];
  return { dir, manifest, selected, scenario };
}

function invoke(prepared, output, chunk, resume = false, extra = []) {
  const args = ["--audit", "--all-cuts", "--scenario", prepared.manifest, "--page", prepared.selected.page,
    "--action", prepared.selected.action, "--output-dir", output, "--chunk-markers", String(chunk), "--chunk-ms", "120000",
    ...(resume ? ["--resume"] : []), ...extra];
  const child = spawnSync(process.execPath, ["--require", guard, script, ...args],
    { encoding: "utf8", timeout: 45_000, maxBuffer: 16 * 1024 * 1024 + 4096 });
  assert.ifError(child.error);
  assert.equal(child.signal, null);
  assert.ok(child.stdout, child.stderr);
  return { ...JSON.parse(child.stdout), status: child.status };
}

function accepted(result) {
  assert.ok([0, 1].includes(result.status), "explicit all-cut audit must enter bounded checkpoint mode");
  assert.ok(["pending", "finished"].includes(result.runStatus));
  if (result.runStatus === "pending") assert.equal(result.status, 1);
}
function committed(output, prefix = "cut") {
  return readdirSync(output, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && new RegExp("^" + prefix + "-[0-9]+$").test(entry.name))
    .map(entry => ({ directory: join(output, entry.name), ordinal: Number(entry.name.split("-").at(-1)) }))
    .sort((a, b) => a.ordinal - b.ordinal).map(entry => ({ ...entry, descriptor: read(join(entry.directory, "descriptor.json")) }));
}
function rows(directory, descriptor, section) {
  const parts = descriptor.parts.filter(part => part.section === section);
  assert.ok(parts.length > 0, section + " named exact immutable part");
  return parts.flatMap(part => {
    const file = resolve(directory, part.path);
    assert.ok(file.startsWith(directory + "/"));
    const bytes = readFileSync(file);
    assert.equal(bytes.length, part.bytes);
    assert.ok(bytes.length <= 16 * 1024 * 1024);
    assert.equal(sha(bytes), part.sha256);
    const values = bytes.toString("utf8").trimEnd().split("\n").filter(Boolean).map(line => JSON.parse(line));
    assert.equal(values.length, part.rows);
    return values;
  });
}
function finish(prepared, output, chunk, first = null) {
  let result = first ?? invoke(prepared, output, chunk);
  accepted(result);
  let previous = -1;
  for (let attempt = 0; result.runStatus === "pending" && attempt < 400; attempt++) {
    assert.ok(result.progress.processed > previous, "a pending chunk must make exact progress");
    previous = result.progress.processed;
    result = invoke(prepared, output, chunk, true);
    accepted(result);
  }
  assert.equal(result.runStatus, "finished");
  assert.equal(result.progress.processed, result.progress.total);
  return result;
}

function sortedDiagnostics(values) {
  const unique = new Map();
  for (const value of values) {
    const normalized = diagnostic(value.code, Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)));
    unique.set(JSON.stringify(normalized), normalized);
  }
  return [...unique.values()].sort((a, b) => textOrder(a.code, b.code) ||
    textOrder(a.source?.owner ?? "", b.source?.owner ?? "") || (a.source?.sequence ?? -1) - (b.source?.sequence ?? -1) ||
    textOrder(a.row ?? "", b.row ?? "") || textOrder(JSON.stringify(a.identity), JSON.stringify(b.identity)));
}
function estimate(entries, selected, scope, marker) {
  let display = null;
  for (const current of entries) {
    const row = current.record;
    if (row.producer !== "browser" || row.event !== "display-observation" || row.page !== selected.page ||
        row.action !== selected.action || row.revision !== scope.revision || row.sequence > marker.sequence ||
        !currentOccurrenceScope(row, scope)) continue;
    if (["rendered", "unshown"].includes(row.phase) || !display ||
        ["overlaySequence", "forecastRevision", "deadline"].every(field => row[field] === display.record[field])) display = current;
  }
  if (!display) return null;
  const row = display.record;
  return row.phase === "rendered" && marker.at < row.deadline ? {
    value: row.rawSeconds, unit: "seconds", reason: null, evidence: [display.source], label: row.label,
    forecastRevision: row.forecastRevision, overlaySequence: row.overlaySequence, deadline: row.deadline, paintObserved: false
  } : { value: null, unit: "seconds", reason: row.phase === "rendered" ? "expired" : row.reason ?? row.phase, evidence: [display.source] };
}
function exportGraph(graph) {
  return { ...graph, jobs: graph.jobs.map(job => job.demandHistory ? { ...job, currentDependants: job.dependants,
    dependants: [...new Map(job.demandHistory.map(demand => [JSON.stringify(demand.identity), demand.identity])).values()] } : job) };
}

// Independent released batch oracle combines audit projection with the
// standard prior-by-sequence immutable focused proof cache.
async function oracle(prepared) {
  const { selected, manifest } = prepared;
  const input = await readAuditInputs({ scenario: manifest, page: selected.page, action: selected.action, maxRecords: 50000 });
  const { scenario, records, candidates } = input;
  const index = evidenceIndex(candidates);
  const versions = scenario.producerVersions;
  const inventory = inventoryForContract(versions.contract);
  const markers = cutMarkers(actionLifecycle(markerEvidence(index, selected.page), selected, { prospective: true }));
  const prior = new Map();
  const cuts = markers.map(marker => {
    const admitted = admittedEvidence(index, selected, marker, scenario.captures);
    const entries = admitted.entries;
    let prefix = actionLifecycle(entries, selected, { prospective: true });
    const row = marker.entry?.record;
    if (row && entries.some(entry => slot(entry.record.incarnation, entry.record.sequence) === slot(row.incarnation, row.sequence)) &&
        row.scope?.revision === prefix.scope.revision) {
      prefix = { ...prefix, scope: { ...prefix.scope, ...row.scope, ...(row.attempt === undefined ? {} : { attempt: row.attempt }) } };
    }
    const graph = buildPhysical(entries, { scope: prefix.scope, prospective: true, audit: true, maxTraversal: MAX_TRAVERSAL });
    const newProof = !prior.has(marker.sequence);
    const proof = prior.get(marker.sequence) ?? focusedEvidence(entries, selected, marker.sequence);
    prior.set(marker.sequence, proof);
    const available = [...prior.entries()].filter(([sequence]) => sequence <= marker.sequence).flatMap(([, values]) => values);
    const current = projectOperations(entries, selected, prefix, graph, available,
      { marker, producerVersions: versions, audit: true, bindingBudget: createAuditBindingBudget() });
    const path = graph.criticalPath({ ...selected, originAt: prefix.originAt, terminal: marker.kind === "terminal" ? prefix.terminal : null });
    const diagnostics = sortedDiagnostics([...prefix.diagnostics, ...current.diagnostics, ...graph.diagnostics,
      ...unmappedProducers(entries, versions), ...admitted.diagnostics]);
    const physical = exportGraph(graph.physical);
    const facts = { operations: current.operations,
      physical: { counts: Object.fromEntries(Object.entries(physical).map(([section, rows]) => [section, rows.length])), section: "cut-graph" },
      estimate: estimate(entries, selected, prefix.scope, marker), diagnostics,
      admittedSources: entries.filter(({ record }) => record.producer !== "browser").map(({ source }) => source)
        .sort((a, b) => textOrder(a.owner, b.owner) || a.sequence - b.sequence),
      coverage: coverageFor(current.operations, graph.physical, marker.kind === "terminal" ? [path] : null, inventory) };
    return { stamp: stamp(marker), cut: { ...stamp(marker), scope: prefix.scope, facts }, physical, newProof, proof,
      entries, order: entries.map(entry => [actualTraceRecordKey(entry.record), entry.source]),
      ownerOrder: [...new Set(entries.map(entry => entry.record.incarnation))] };
  });
  const lifecycle = actionLifecycle(records, selected);
  const graph = buildPhysical(records, { boundedOwners: input.boundedOwners, audit: true });
  const retrospective = focusedEvidence(records, selected);
  const final = projectOperations(records, selected, lifecycle, graph, retrospective,
    { producerVersions: versions, audit: true, bindingBudget: createAuditBindingBudget() });
  return { cuts, retrospective, final: final.operations, global: exportGraph(graph.physical) };
}

function reconstruct(output, expected) {
  const session = read(join(output, "session.json"));
  const global = Object.fromEntries(Object.keys(expected.global).map(section => [section, rows(output, session, section)]));
  assert.deepEqual(global, expected.global);
  const indexed = Object.fromEntries(Object.entries(global).map(([section, values]) => [section, new Map(values.map(value => [key(section, value), value]))]));
  const commits = committed(output);
  assert.equal(commits.length, expected.cuts.length);
  const semantic = [];
  for (const [i, commit] of commits.entries()) {
    const want = expected.cuts[i], descriptor = commit.descriptor;
    assert.deepEqual(descriptor.marker, want.stamp);
    const actual = rows(commit.directory, descriptor, "cuts");
    assert.deepEqual(actual, [want.cut]);
    const graph = Object.fromEntries(Object.keys(global).map(section => [section, []]));
    for (const item of rows(commit.directory, descriptor, "cut-graph")) {
      graph[item.section].push(item.value ?? indexed[item.section].get(item.key));
    }
    assert.deepEqual(graph, want.physical);
    assert.match(descriptor.membershipDigest, /^[a-f0-9]{64}$/);
    assert.match(descriptor.orderDigest, /^[a-f0-9]{64}$/);
    assert.deepEqual(descriptor.ownerOrder, want.ownerOrder);
    const proof = rows(commit.directory, descriptor, "proofs");
    assert.deepEqual(proof, want.newProof ? want.proof : []);
    semantic.push({ marker: descriptor.marker, membershipDigest: descriptor.membershipDigest, orderDigest: descriptor.orderDigest,
      proofStatus: descriptor.proofStatus, actual, graph, proof });
  }
  const retrospective = committed(output, "proof").flatMap(commit => rows(commit.directory, commit.descriptor, "proofs"));
  assert.deepEqual(retrospective, expected.retrospective);
  const final = read(join(output, "final.json"));
  assert.deepEqual(rows(output, final, "operations"), expected.final);
  return { semantic, retrospective, operations: expected.final };
}

function expiryScene() {
  const tape = scene();
  const render = tape.browser.find(row => row.event === "display-observation" && row.phase === "rendered");
  render.deadline = 511;
  render.rawSeconds = 0.5;
  render.label = "0.5 seconds until playback";
  for (const row of tape.browser) {
    if (row.event === "display-observation" && row.forecastRevision === 7) row.deadline = 511;
    for (const key of ["at", "observedAt", "endedAt", "frameAt", "confirmedAt", "requestedAt", "receivedAt", "evaluatedAt", "dueAt"]) {
      if (row[key] > 11) row[key] += 1100;
    }
  }
  return tape;
}

test("all-cut checkpoints reconstruct exact prospective prior-focused and separate retrospective audit oracles across chunk boundaries", { timeout }, async t => {
  const prepared = prepare(t, ownerReceipts());
  const expected = await oracle(prepared);
  assert.ok(expected.cuts.some(cut => cut.newProof && cut.proof.length > 0));
  assert.ok(expected.retrospective.length > 0);
  const one = join(prepared.dir, "one"), eight = join(prepared.dir, "eight");
  const first = invoke(prepared, one, 1);
  accepted(first);
  assert.equal(first.runStatus, "pending");
  assert.equal(committed(one).length, 1);
  const firstDescriptor = join(committed(one)[0].directory, "descriptor.json");
  const frozen = readFileSync(firstDescriptor);
  const resumed = finish(prepared, one, 8, first);
  const uninterrupted = finish(prepared, eight, 800);
  assert.equal(resumed.status, uninterrupted.status);
  assert.deepEqual(readFileSync(firstDescriptor), frozen, "resume never rewrites completed proof");
  assert.deepEqual(reconstruct(one, expected), reconstruct(eight, expected));
  assert.equal(resumed.counters.globalGraphBuilds, 1);
  assert.ok(resumed.counters.globalGraphRebuilds <= 1);
  assert.equal(resumed.counters.completedCutReducerReplays, 0);
});

test("expiry with identical membership and resumed boundary reuses physical operation and coverage dependencies exactly", { timeout }, async t => {
  const prepared = prepare(t, expiryScene());
  const expected = await oracle(prepared);
  const render = expected.cuts.findIndex(cut => cut.stamp.kind === "render");
  const firstSecond = expected.cuts.findIndex(cut => cut.stamp.kind === "first-second");
  assert.equal(firstSecond, render + 1);
  assert.deepEqual(expected.cuts[render].entries, expected.cuts[firstSecond].entries);
  assert.equal(expected.cuts[render].cut.facts.estimate.value, 0.5);
  assert.equal(expected.cuts[firstSecond].cut.facts.estimate.reason, "expired");
  assert.deepEqual(expected.cuts[render].cut.facts.operations, expected.cuts[firstSecond].cut.facts.operations);
  const output = join(prepared.dir, "resume");
  const first = invoke(prepared, output, render + 1);
  accepted(first);
  assert.equal(committed(output).length, render + 1);
  const next = invoke(prepared, output, 1, true);
  accepted(next);
  const descriptor = committed(output)[firstSecond].descriptor;
  assert.equal(descriptor.membershipDigest, committed(output)[render].descriptor.membershipDigest);
  assert.equal(descriptor.orderDigest, committed(output)[render].descriptor.orderDigest);
  for (const stage of ["physical", "operations", "coverage"]) {
    assert.equal(descriptor.stages[stage].status, "reused", stage);
    assert.equal(descriptor.stages[stage].batchCalls, 0, stage);
    assert.equal(descriptor.stages[stage].rawVisits, 0, stage);
  }
  assert.equal(next.counters.completedCutReducerReplays, 0);
  const result = finish(prepared, output, 8, next);
  assert.equal(result.runStatus, "finished");
  reconstruct(output, expected);
});

test("resume rejects tampered committed parts or changed input and never counts an incomplete staging directory", { timeout }, async t => {
  const prepared = prepare(t, atOnlyConflict(true));
  const expected = await oracle(prepared);
  assert.ok(expected.cuts.some(cut => cut.cut.facts.diagnostics.some(row => row.code === "conflicting-duplicate")));
  const output = join(prepared.dir, "tamper");
  const initial = invoke(prepared, output, 1);
  accepted(initial);
  assert.equal(initial.runStatus, "pending");
  const [cut] = committed(output);
  const part = cut.descriptor.parts.find(row => row.section === "cuts");
  const filename = join(cut.directory, part.path), original = readFileSync(filename);
  writeFileSync(filename, Buffer.concat([original, Buffer.from(" ") ]));
  const refused = invoke(prepared, output, 8, true);
  assert.equal(refused.status, 2);
  assert.equal(committed(output).length, 1);
  assert.deepEqual(readFileSync(filename), Buffer.concat([original, Buffer.from(" ")]), "tamper cannot be silently overwritten");
  writeFileSync(filename, original);
  const scenarioBytes = readFileSync(prepared.manifest);
  writeFileSync(prepared.manifest, Buffer.concat([scenarioBytes, Buffer.from(" ")]));
  assert.equal(invoke(prepared, output, 8, true).status, 2);
  writeFileSync(prepared.manifest, scenarioBytes);
  const ordinalWidth = cut.directory.split("-").at(-1).length;
  const staging = join(output, "pending-" + String(cut.ordinal + 1).padStart(ordinalWidth, "0"));
  mkdirSync(staging);
  writeFileSync(join(staging, "cuts-1.ndjson"), "{");
  assert.equal(committed(output).length, 1, "staging does not publish an ordinal");
  const result = finish(prepared, output, 8, invoke(prepared, output, 8, true));
  assert.equal(result.runStatus, "finished");
  assert.ok(!existsSync(staging), "isolated checker-owned crash staging is reconciled");
  assert.deepEqual(readFileSync(filename), original);
  reconstruct(output, expected);
});

function longTape() {
  const v = viewer("chunk-budget-page");
  for (let i = 0; i < 800; i++) v.write(110, "delivery-counter", { layer: "native-aggregate", mark: "sample",
    counter: "counter-" + i, bytes: i, direction: "down", association: "association" });
  for (let i = 0; i < 130; i++) v.write(120 + i, "delivery-cut", { scope: v.scope, cut: "cut-" + i,
    kind: "buffer-observed", originAt: v.origin, op: "unrelated" });
  v.end(400, "failed");
  v.close();
  const proxy = [{ version: 2, producer: "proxy", incarnation: "empty-proxy", sequence: 1, at: 1, event: "stream", phase: "begin" },
    { version: 2, producer: "proxy", incarnation: "empty-proxy", sequence: 2, at: 2, event: "stream", phase: "end", highWater: 2 }];
  return { browser: v.rows, proxy, selected: v.selected, scenario: { version: 1,
    producerVersions: { proxy: "2.123.4", contract: "0.18.1", server: "0.79.7", addon: null },
    captures: { browser: { format: "typed-v2", mode: "stream", owners: [{ incarnation: v.incarnation }] },
      proxy: { format: "typed-v2", mode: "stream", owners: [{ incarnation: "empty-proxy" }] } }, actions: [v.selected] } };
}

test("a deterministic many-marker session exceeds the old cumulative prefix product without waiving any individual query limit", { timeout }, async t => {
  const tape = longTape();
  const prepared = prepare(t, tape);
  const expected = await oracle(prepared);
  assert.ok(expected.cuts.length > 128);
  assert.ok(expected.cuts.reduce((count, cut) => count + cut.entries.length, 0) > 100000);
  assert.ok(expected.cuts.every(cut => cut.entries.length < 4096));
  const output = join(prepared.dir, "long");
  const result = finish(prepared, output, 200);
  assert.equal(result.runStatus, "finished");
  assert.equal(committed(output).length, expected.cuts.length);
  assert.equal(result.counters.completedCutReducerReplays, 0);
  assert.ok(result.counters.globalGraphRebuilds <= 1);
  const dirty = committed(output).filter(commit => commit.descriptor.stages.physical.status !== "reused");
  assert.ok(dirty.length < expected.cuts.length, "genuinely unchanged model inputs do not rebuild graph for native proof-only markers");
  reconstruct(output, expected);
});

function ownerOrderTape() {
  const tape = ownerReceipts();
  const prepare = tape.proxy.find(row => row.incarnation === "receipt-proxy" &&
    row.event === "opening-witness" && row.phase === "prepare");
  const ownerRows = tape.proxy.filter(row => row.incarnation === "receipt-proxy" && row !== prepare);
  const accept = ownerRows.findIndex(row => row.event === "opening-witness" && row.phase === "accept");
  prepare.at = 1000;
  ownerRows.splice(accept + 1, 0, prepare);
  ownerRows.forEach((row, i) => {
    row.sequence = i + 1;
    if (row.event === "stream" && row.phase === "end") row.highWater = ownerRows.length;
  });
  tape.proxy = [...ownerRows, ...tape.proxy.filter(row => row.incarnation !== "receipt-proxy")];
  const clock = tape.browser.find(row => row.event === "clock");
  clock.captureEnd = 1000;
  clock.preparedAt = 1000;
  return tape;
}

test("a later exact clock changes owner order even when the admitted remote membership is unchanged", { timeout }, async t => {
  const tape = ownerOrderTape();
  const prepared = prepare(t, tape);
  const expected = await oracle(prepared);
  const signal = expected.cuts.find(cut => cut.stamp.sequence === tape.signalCut.sequence);
  const plan = expected.cuts.find(cut => cut.stamp.sequence === tape.planCut.sequence);
  const remoteSlots = cut => cut.entries.filter(entry => entry.record.producer !== "browser")
    .map(entry => slot(entry.record.incarnation, entry.record.sequence)).sort();
  assert.deepEqual(remoteSlots(signal), remoteSlots(plan), "same remote native membership, changed receipt family precedence");
  assert.deepEqual(signal.ownerOrder.slice(1), ["receipt-relay", "receipt-proxy"]);
  assert.deepEqual(plan.ownerOrder.slice(1), ["receipt-proxy", "receipt-relay"]);
  const output = join(prepared.dir, "owner-order");
  const result = finish(prepared, output, 8);
  assert.equal(result.runStatus, "finished");
  reconstruct(output, expected);
  const commits = committed(output);
  const a = commits.find(commit => commit.descriptor.marker.sequence === tape.signalCut.sequence);
  const b = commits.find(commit => commit.descriptor.marker.sequence === tape.planCut.sequence);
  assert.notEqual(a.descriptor.orderDigest, b.descriptor.orderDigest);
  assert.ok(b.descriptor.stages.physical.dirtyKeys?.length || b.descriptor.stages.operations.dirtyKeys?.length,
    "actual ordered dependency change must be named, not hidden behind reusable membership");
});

test("one exact over-budget query is blocked without discarding earlier committed cuts", { timeout }, async t => {
  const prepared = prepare(t, crossClock());
  const expected = await oracle(prepared);
  assert.ok(expected.cuts.some(cut => cut.stamp.kind === "terminal" && cut.physical.edges.length > 1));
  const output = join(prepared.dir, "blocked");
  let result = invoke(prepared, output, 1, false, ["--max-traversal", "1"]);
  accepted(result);
  let progress = committed(output).length;
  assert.ok(progress > 0);
  for (let attempt = 0; result.runStatus === "pending" && attempt < expected.cuts.length + 3; attempt++) {
    result = invoke(prepared, output, 1, true, ["--max-traversal", "1"]);
    if (result.runStatus !== "blocked") accepted(result);
    progress = committed(output).length;
  }
  assert.equal(result.runStatus, "blocked");
  assert.equal(result.status, 2);
  assert.ok(result.diagnostics.some(row => row.code === "limit-exceeded" && row.field));
  assert.ok(progress > 0 && progress < expected.cuts.length);
  const frozen = committed(output).map(commit => sha(readFileSync(join(commit.directory, "descriptor.json"))));
  const refused = invoke(prepared, output, 8, true, ["--max-traversal", "1"]);
  assert.equal(refused.runStatus, "blocked");
  assert.deepEqual(committed(output).map(commit => sha(readFileSync(join(commit.directory, "descriptor.json")))), frozen);
});

function ambiguousNativeTape() {
  const v = viewer("ambiguous-proof-page");
  const fields = { scope: v.scope, cut: "same-cut", kind: "buffer-observed", originAt: v.origin, op: "unrelated" };
  const first = v.write(120, "delivery-cut", fields);
  const second = v.write(130, "delivery-cut", fields);
  v.end(150, "failed");
  v.close();
  const proxy = [{ version: 2, producer: "proxy", incarnation: "empty-proxy", sequence: 1, at: 1, event: "stream", phase: "begin" },
    { version: 2, producer: "proxy", incarnation: "empty-proxy", sequence: 2, at: 2, event: "stream", phase: "end", highWater: 2 }];
  return { browser: v.rows, proxy, selected: v.selected, first, second, scenario: { version: 1,
    producerVersions: { proxy: "2.123.4", contract: "0.18.1", server: "0.79.7", addon: null },
    captures: { browser: { format: "typed-v2", mode: "stream", owners: [{ incarnation: v.incarnation }] },
      proxy: { format: "typed-v2", mode: "stream", owners: [{ incarnation: "empty-proxy" }] } }, actions: [v.selected] } };
}

test("an admitted ambiguous native selector with no actual contract proof is omitted, not evaluated", { timeout }, async t => {
  const tape = ambiguousNativeTape();
  const prepared = prepare(t, tape);
  const expected = await oracle(prepared);
  const first = expected.cuts.find(cut => cut.stamp.sequence === tape.first.sequence);
  const second = expected.cuts.find(cut => cut.stamp.sequence === tape.second.sequence);
  assert.equal(first.proof.length, 1, "first selector is unambiguous in its own admitted prefix");
  assert.ok(second.entries.some(entry => entry.record.sequence === tape.second.sequence && entry.record.event === "delivery-cut"));
  assert.deepEqual(second.proof, [], "the second admitted native selector has no actual proof");
  assert.deepEqual(expected.retrospective, [], "final ambiguous native selectors cannot borrow the earlier prospective proof");
  const output = join(prepared.dir, "ambiguous");
  const result = finish(prepared, output, 8);
  assert.equal(result.status, 1);
  const commits = committed(output);
  const omitted = commits.find(commit => commit.descriptor.marker.sequence === tape.second.sequence);
  assert.equal(omitted.descriptor.proofStatus, "proof-omitted");
  assert.equal(omitted.descriptor.proofCoverage, false);
  assert.deepEqual(rows(omitted.directory, omitted.descriptor, "proofs"), []);
  assert.deepEqual(rows(omitted.directory, omitted.descriptor, "cuts"), [second.cut]);
});

test("reusing the immutable physical model never shares mutable clock query accounting across cut boundaries", { timeout }, async t => {
  const tape = crossClock();
  const prepared = prepare(t, tape);
  const input = await readAuditInputs({ scenario: prepared.manifest, page: prepared.selected.page,
    action: prepared.selected.action, maxRecords: 50000 });
  const selected = tape.v.scope;
  const fresh = () => buildPhysical(input.records, { scope: selected, prospective: true, audit: true });
  const model = fresh();
  const end = input.records.find(entry => entry.record.incarnation === tape.farEnd.incarnation &&
    entry.record.sequence === tape.farEnd.sequence);
  const evidence = [end.source];
  const expected = fresh().operationFacts(evidence);
  assert.deepEqual(expected.bounds.end, { min: 2100, max: 3100 });
  assert.equal(typeof model.createQuery, "function", "cached immutable physical model needs a fresh per-cut query");
  // Two endpoint bound lookups each examine the one witnessed remote
  // bracket. 30,000 queries per cut are below 100k; two separate cuts
  // total 120k and must not poison one another.
  for (let cut = 0; cut < 2; cut++) {
    const uninterrupted = model.createQuery();
    const resumed = fresh().createQuery();
    let left, right;
    for (let i = 0; i < 30000; i++) {
      left = uninterrupted.operationFacts(evidence);
      right = resumed.operationFacts(evidence);
    }
    assert.deepEqual(left, expected);
    assert.deepEqual(left, right, "resuming with a fresh immutable model is semantically identical");
    assert.ok(!uninterrupted.diagnostics.some(row => row.code === "limit-exceeded"));
    assert.deepEqual(uninterrupted.diagnostics, resumed.diagnostics);
  }
  const overloaded = model.createQuery();
  let refused;
  for (let i = 0; i < 50001; i++) refused = overloaded.operationFacts(evidence);
  assert.ok(overloaded.diagnostics.some(row => row.code === "limit-exceeded" && row.field === "clock-constraints"));
  assert.deepEqual(refused.bounds.end, { min: null, max: null });
  const next = model.createQuery();
  assert.deepEqual(next.operationFacts(evidence), expected, "an over-budget query cannot poison the next fresh query");
});

test("resume restarts the uncommitted global phase after a dead initialization lock and refuses unrelated content", { timeout }, async t => {
  const prepared = prepare(t, ownerReceipts());
  const expected = await oracle(prepared);
  // A child that has already exited supplies a verified dead process ID;
  // no active process is killed or timed against a race.
  const child = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8", timeout: 5000 });
  assert.ifError(child.error);
  assert.equal(child.status, 0);
  const pid = Number(child.stdout);
  assert.ok(Number.isSafeInteger(pid) && pid > 0);
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  const output = join(prepared.dir, "initialization");
  mkdirSync(output);
  writeFileSync(join(output, "lock.json"), JSON.stringify({ pid }), { mode: 0o600 });
  assert.equal(committed(output).length, 0);
  assert.ok(!existsSync(join(output, "session.json")));

  const unrelated = join(output, "unrelated.txt");
  const original = Buffer.from("keep this unrelated file");
  writeFileSync(unrelated, original);
  const mismatch = invoke(prepared, output, 1, true);
  assert.equal(mismatch.status, 2);
  assert.deepEqual(readFileSync(unrelated), original);
  assert.equal(committed(output).length, 0);
  assert.ok(!existsSync(join(output, "session.json")));
  rmSync(unrelated);
  // Recovery may have released the stale lock during validation; simulate
  // the same interrupted initialization again if it was already removed.
  if (!existsSync(join(output, "lock.json"))) writeFileSync(join(output, "lock.json"), JSON.stringify({ pid }), { mode: 0o600 });

  const resumed = invoke(prepared, output, 1, true);
  accepted(resumed);
  assert.equal(resumed.runStatus, "pending");
  assert.equal(committed(output).length, 1);
  assert.equal(resumed.counters.globalGraphBuilds, 1);
  assert.equal(resumed.counters.completedCutReducerReplays, 0);
  const final = finish(prepared, output, 8, resumed);
  assert.equal(final.runStatus, "finished");
  reconstruct(output, expected);
});

test("resuming a physically inert parsed cut rehydrates the same ordered graph sections for its newly dirty proof", { timeout }, async t => {
  const tape = transferParse();
  const prepared = prepare(t, tape);
  const expected = await oracle(prepared);
  const parsed = tape.browser.find(row => row.event === "delivery-cut" && row.kind === "parsed");
  const parsedIndex = expected.cuts.findIndex(cut => cut.stamp.sequence === parsed.sequence && cut.stamp.kind === "evidence-change");
  assert.ok(parsedIndex > 0);
  const before = expected.cuts[parsedIndex - 1], after = expected.cuts[parsedIndex];
  assert.equal(before.stamp.sequence, tape.parsed.sequence);
  assert.deepEqual(before.physical, after.physical, "native parsed selector is not a new physical event");
  for (const section of ["jobs", "nodes", "edges", "resources"]) assert.ok(after.physical[section].length, section);
  assert.ok(after.newProof && after.proof.length > 0, "native parsed selector adds real focused proof");
  assert.notDeepEqual(before.cut.facts.operations, after.cut.facts.operations, "new proof genuinely changes operation projection");

  const resumedOutput = join(prepared.dir, "resolver-resumed");
  const uninterruptedOutput = join(prepared.dir, "resolver-uninterrupted");
  const prefix = invoke(prepared, resumedOutput, parsedIndex);
  accepted(prefix);
  assert.equal(prefix.runStatus, "pending");
  const earlier = committed(resumedOutput);
  assert.equal(earlier.length, parsedIndex);
  assert.deepEqual(earlier.at(-1).descriptor.marker, before.stamp);
  const immutable = earlier.map(commit => sha(readFileSync(join(commit.directory, "descriptor.json"))));

  // Unlike a harmless object property order, an altered native graph row
  // is a real difference and cannot silently be accepted by recovery.
  const prior = earlier.at(-1);
  const graphPart = prior.descriptor.parts.find(part => part.section === "cut-graph" && part.rows > 0);
  assert.ok(graphPart);
  const graphFile = join(prior.directory, graphPart.path);
  const original = readFileSync(graphFile);
  const changedRows = original.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  changedRows[0].key = "altered-graph-key";
  writeFileSync(graphFile, ndjson(changedRows));
  assert.equal(invoke(prepared, resumedOutput, 1, true).status, 2);
  assert.equal(committed(resumedOutput).length, parsedIndex);
  assert.deepEqual(readFileSync(graphFile), Buffer.from(ndjson(changedRows)));
  writeFileSync(graphFile, original);

  const resumed = invoke(prepared, resumedOutput, 1, true);
  accepted(resumed);
  const next = committed(resumedOutput);
  assert.equal(next.length, parsedIndex + 1);
  assert.deepEqual(next.at(-1).descriptor.marker, after.stamp);
  const previousPhysical = earlier.at(-1).descriptor.stages.physical;
  const resumedPhysical = next.at(-1).descriptor.stages.physical;
  // Across process restart the dirty operation/proof needs the immutable
  // physical resolver once. Count that real rehydration, but do not claim
  // a changed physical graph or replay of an already committed cut.
  assert.equal(resumedPhysical.status, "dirty-recomputed");
  assert.equal(resumedPhysical.batchCalls, 1);
  assert.equal(resumedPhysical.rehydrations, 1);
  assert.equal(resumedPhysical.rawVisits, after.entries.length);
  assert.ok(previousPhysical.token);
  assert.equal(resumedPhysical.token, previousPhysical.token);
  const graphRows = commit => {
    const sections = {};
    for (const { sequence: _sequence, kind: _kind, ...row } of rows(commit.directory, commit.descriptor, "cut-graph")) {
      (sections[row.section] ??= []).push(row);
    }
    return sections;
  };
  assert.deepEqual(graphRows(next.at(-1)), graphRows(earlier.at(-1)));
  assert.notEqual(next.at(-1).descriptor.stages.operations.status, "reused");
  assert.deepEqual(rows(next.at(-1).directory, next.at(-1).descriptor, "cuts"), [after.cut]);
  assert.deepEqual(next.slice(0, -1).map(commit => sha(readFileSync(join(commit.directory, "descriptor.json")))), immutable);

  const resumedFinal = finish(prepared, resumedOutput, 8, resumed);
  const uninterruptedFinal = finish(prepared, uninterruptedOutput, 800);
  assert.equal(resumedFinal.status, uninterruptedFinal.status);
  assert.deepEqual(reconstruct(resumedOutput, expected), reconstruct(uninterruptedOutput, expected));
});

test("late old-scope native cut invalidates immutable input carry across a resumed lifecycle-only change", { timeout }, async t => {
  const v = viewer("chunk-continued-input", { setup: { inputKind: "torrent", source: "cold", connection: "new" }, deferred: true });
  const { seekId: _seekId, ...openingScope } = v.scope;
  const op = { row: "A0.1", op: "read-file", resource: v.gesture.input };
  const link = { ...op, scope: openingScope, attempt: "input-attempt", edge: "native-read" };
  v.write(104, "opening-op", { ...op, phase: "start" });
  v.write(104, "opening-link", { ...link, phase: "attach" });
  const readEnd = v.write(105, "opening-op", { ...op, phase: "end", outcome: "success" });
  v.write(105, "opening-link", { ...link, phase: "satisfy" });
  v.write(111, "input", { ...v.gesture, phase: "end", outcome: "success", endedAt: 111 });
  v.write(112, "opening-cut", { scope: openingScope, attempt: link.attempt, kind: "early", originAt: v.origin });
  v.write(113, "delivery-cut", { scope: v.scope, cut: "stale-native", kind: "buffer-observed",
    originAt: v.origin, op: "stale-append" });
  v.write(120, "action", { ...v.intent, revision: 2, phase: "revise" });
  const prior = v.write(121, "identity", { page: v.scope.page, action: v.scope.action, revision: 2, input: v.gesture.input });
  // A delayed native assertion names the superseded revision and a different
  // consumer. It cannot change current scope or prove a current transport.
  const late = v.write(122, "delivery-cut", { scope: { ...v.scope, consumer: "other-consumer" }, cut: "stale-native", kind: "buffer-observed",
    originAt: v.origin, op: "stale-append" });
  v.end(150, "failed", { revision: 2 });
  v.close();
  const base = ambiguousNativeTape();
  const tape = { ...base, browser: v.rows, selected: v.selected, scenario: { ...base.scenario,
    producerVersions: { proxy: "2.123.11", contract: "0.21.0", server: "0.79.13", addon: null },
    captures: { ...base.scenario.captures, browser: { ...base.scenario.captures.browser, owners: [{ incarnation: v.incarnation }] } },
    actions: [v.selected] } };
  const prepared = prepare(t, tape), expected = await oracle(prepared);
  const index = expected.cuts.findIndex(cut => cut.stamp.sequence === late.sequence);
  const before = expected.cuts[index - 1], after = expected.cuts[index];
  assert.equal(before.stamp.sequence, prior.sequence);
  assert.deepEqual(before.cut.scope, after.cut.scope);
  assert.deepEqual(after.proof, []);
  const current = cut => cut.cut.facts.operations.find(value => value.key === op.row && value.identity.revision === 2);
  assert.equal(current(before), undefined);
  assert.equal(current(after)?.state, "eligible");
  assert.equal(current(after)?.applicability, "required");
  const intent = v.rows.find(row => row.event === "action" && row.phase === "begin");
  assert.deepEqual(current(after).evidence, [{ role: "browser", line: intent.sequence, owner: v.incarnation,
    sequence: intent.sequence, fragment: "browser-1", fragmentLine: intent.sequence, sourceLine: intent.sequence }]);
  assert.ok(after.cut.facts.operations.some(value => value.key === op.row &&
    value.evidence.some(loc => loc.owner === readEnd.incarnation && loc.sequence === readEnd.sequence)));
  const output = join(prepared.dir, "resumed-lifecycle"), whole = join(prepared.dir, "whole-lifecycle");
  const prefix = invoke(prepared, output, index);
  accepted(prefix);
  const next = invoke(prepared, output, 1, true);
  accepted(next);
  const cuts = committed(output);
  const a = cuts[index - 1].descriptor, b = cuts[index].descriptor;
  assert.deepEqual(a.dependencyTokens.slice(0, 2), b.dependencyTokens.slice(0, 2));
  assert.notEqual(a.dependencyTokens[2], b.dependencyTokens[2]);
  assert.equal(a.stages.physical.token, b.stages.physical.token);
  assert.notEqual(a.stages.operations.token, b.stages.operations.token);
  assert.equal(b.stages.operations.batchCalls, 1);
  assert.deepEqual(rows(cuts[index].directory, b, "cuts"), [after.cut]);
  finish(prepared, output, 8, next);
  finish(prepared, whole, 800);
  assert.deepEqual(reconstruct(output, expected), reconstruct(whole, expected));
});

const R6_CHUNK = { timeout };
for (const label of ["seek", "subtitle"]) test("R6 compact resumed native action prefix retains exact " + label + " proof", R6_CHUNK, t => {
  const seek = scene({ kind: "seek" });
  seek.scenario.producerVersions.contract = "0.23.0";
  const intent = seek.browser.find(row => row.event === "frame-observation" && row.phase === "intent");
  const ack = seek.browser.find(row => row.event === "frame-observation" && row.phase === "report-acknowledged");
  intent.seekId = "previous-seek";
  const s = subtitleGate(), browser = s.rows.filter(row => row.producer === "browser"), proxy = s.rows.filter(row => row.producer === "proxy");
  const capture = records => ({ format: "typed-v2", mode: "stream", owners: [{ incarnation: records[0].incarnation }] });
  const subtitle = { browser, proxy, scenario: { version: 1, producerVersions: { proxy: "2.124.2", contract: "0.23.0", server: "0.79.13", addon: null },
    captures: { browser: capture(browser), proxy: capture(proxy) }, actions: [s.v.selected] } };
  const seen = (op, row) => op.evidence.some(loc => loc.owner === row.incarnation && loc.sequence === row.sequence);
  {
    const tape = label === "seek" ? seek : subtitle;
    const prepared = prepare(t, tape), output = join(prepared.dir, label);
    const first = invoke(prepared, output, 3);
    accepted(first); assert.equal(first.runStatus, "pending");
    const initial = committed(output)[0], digest = sha(readFileSync(join(initial.directory, "descriptor.json")));
    const final = finish(prepared, output, 8, first);
    assert.equal(sha(readFileSync(join(initial.directory, "descriptor.json"))), digest);
    const cuts = committed(output).flatMap(commit => rows(commit.directory, commit.descriptor, "cuts"));
    assert.equal(cuts.length, final.progress.prospectiveTotal);
    const terminal = cuts.find(cut => cut.kind === "terminal");
    assert.ok(terminal, label);
    if (label === "seek") {
      const earlier = cuts.find(cut => cut.sequence === intent.sequence);
      assert.ok(earlier && !earlier.facts.operations.some(op => op.key === "S1.1" && seen(op, ack)));
      const original = terminal.facts.operations.find(op => op.key === "S1.1" && seen(op, intent));
      assert.ok(original && seen(original, ack)); assert.equal(original.identity.seekId, "previous-seek");
      assert.deepEqual([original.work, original.service], [null, null]);
    } else {
      const earlier = cuts.find(cut => cut.sequence === s.first.evaluated.sequence);
      assert.ok(earlier && !earlier.facts.operations.some(op => ["C3", "SubVeto"].includes(op.key) && op.applicability === "excluded"));
      for (const key of ["C3", "SubVeto"]) {
        const excluded = terminal.facts.operations.find(op => op.key === key && op.applicability === "excluded");
        assert.ok(excluded, key); assert.deepEqual([excluded.work, excluded.service], [null, null]);
        assert.ok(seen(excluded, s.ready.evaluated));
      }
    }
  }
});
