import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { validateActualTrace } from "../../contract/actual-trace.js";
import { readAuditInputs, readInputs } from "../../scripts/first-frame-trace/intake.js";
import { checkTrace, spliceMarkerScope } from "../../scripts/first-frame-trace/report.js";
import { resolvePlaylistRetentions } from "../../contract/delivery-trace-replay.js";
import { evidenceIndex, admittedEvidence, retrospectivePlaylistProofs, playlistRetentionProofs } from "../../scripts/first-frame-trace/evidence.js";
import { actionLifecycle } from "../../scripts/first-frame-trace/action.js";
import { createAuditBindingBudget } from "../../scripts/first-frame-trace/operations.js";

// Synthetic independent protected oracle, derived from actual pure contract
// fixtures. Version literal is from immutable versioned source 7ee48922;
// package publication and registry artifact parity are separate release gates.
const CHECK = { timeout: 20000 };
const raw = JSON.parse(readFileSync(new URL("./fixtures/first-frame-trace/causal/playlist-retained.json", import.meta.url)));
const hash = data => createHash("sha256").update(data).digest("hex");
const script = fileURLToPath(new URL("../../scripts/check-first-frame-trace.mjs", import.meta.url));
const guard = fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url));
const ref = row => JSON.stringify([row.owner ?? row.incarnation, row.sequence]);
const selected = raw.scenarioTemplate.actions[0];
const retained = raw.browser.find(row => row.kind === "playlist-retained");
const replacement = raw.browser.find(row => row.op === "actual-audio-replacement");
const omit = (row, fields) => Object.fromEntries(Object.entries(row).filter(([key]) => !fields.includes(key)));

function scene({ variant = "replacement", contract = "0.23.0", invalid = false } = {}) {
  const tape = structuredClone(raw);
  tape.browser = tape.browser.map(row => {
    if (row.sequence === replacement.sequence && variant === "held") return { ...omit(row, ["selection", "stream"]),
      row: "B11", op: "unrelated-native-metadata", kind: "metadata", player: "other-metadata-player", readyState: 1 };
    if (row.sequence === replacement.sequence && variant === "unknown") return { ...omit(row, ["stream", "outcome"]), row: "AudioList",
      op: "actual-current-unknown-inventory", kind: "inventory", phase: "observe", selection: retained.selection, audioState: "unknown", reason: "audio-unknown" };
    if (row.sequence === retained.sequence && invalid) return { ...row, predecessor: { ...row.predecessor, op: "wrong-prior-parser" } };
    return row;
  });
  const scenario = { ...tape.scenarioTemplate, producerVersions: { proxy: "2.124.2", contract, server: "0.79.13", addon: null } };
  for (const row of [...tape.browser, ...tape.proxy]) assert.equal(validateActualTrace(row), null, JSON.stringify(row));
  return { ...tape, scenario };
}
function prepare(t, tape) {
  const dir = mkdtempSync(join(tmpdir(), "playlist-retention-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const scenario = structuredClone(tape.scenario), plain = join(dir, "plain.json"), manifest = join(dir, "audit.json"), paths = {};
  writeFileSync(plain, JSON.stringify(scenario));
  for (const role of ["browser", "proxy"]) {
    const name = `${role}.ndjson`, data = Buffer.from(tape[role].map(row => JSON.stringify(row) + "\n").join(""));
    paths[role] = join(dir, name); writeFileSync(paths[role], data);
    scenario.captures[role].fragments = [{ id: role, path: name, bytes: data.length, records: tape[role].length, sha256: hash(data), sourceLineStart: 1 }];
  }
  writeFileSync(manifest, JSON.stringify(scenario));
  return { dir, scenario, manifest, standard: () => readInputs({ scenario: plain, ...paths }),
    audit: () => readAuditInputs({ scenario: manifest, page: selected.page, action: selected.action }),
    cli: (output, args) => {
      const child = spawnSync(process.execPath, ["--require", guard, script, "--audit", "--scenario", manifest, "--page", selected.page,
        "--action", selected.action, "--output-dir", join(dir, output), ...args], { encoding: "utf8", timeout: 10000, maxBuffer: 8 * 1024 * 1024 });
      assert.ifError(child.error); assert.equal(child.signal, null); assert.ok(child.stdout, child.stderr);
      return { status: child.status, report: JSON.parse(child.stdout) };
    } };
}
function rowsAt(directory, descriptor, section) {
  return descriptor.parts.filter(part => part.section === section).flatMap(part => {
    const bytes = readFileSync(join(directory, part.path));
    assert.equal(bytes.length, part.bytes); assert.equal(hash(bytes), part.sha256);
    const rows = bytes.toString("utf8").trim().split("\n").filter(Boolean).map(JSON.parse);
    assert.equal(rows.length, part.rows); return rows;
  });
}
function selectedCut(p, sequence, name = `selected-${sequence}`) {
  const run = p.cli(name, ["--cut-sequence", String(sequence), "--cut-kind", "evidence-change"]);
  assert.ok([0, 1].includes(run.status), JSON.stringify(run.report.diagnostics));
  const cut = rowsAt(join(p.dir, name), run.report.audit, "cuts")[0];
  assert.equal(cut?.sequence, sequence); assert.equal(cut.kind, "evidence-change"); return cut;
}
const operation = operations => operations.find(op => op.key === "B6.a.p" && op.identity.op === retained.op);
const cached = operations => operations.some(op => op.key === "B6.a.p" && op.identity.op === retained.op && op.state === "cached");
function assertHeld(operations, tape) {
  const op = operation(operations); assert.ok(op, "current native B6 operation exists independently of old cut");
  assert.equal(op.state, "cached"); assert.equal(op.applicability, "required");
  assert.equal(op.identity.revision, raw.scope.revision);
  assert.equal(op.identity.item, retained.item); assert.equal(op.identity.player, retained.player); assert.equal(op.identity.selection, retained.selection);
  assert.equal(op.work, null); assert.equal(op.service, null);
  assert.deepEqual(op.bounds, { start: { min: null, max: null }, end: { min: null, max: null } });
  const sources = new Set(op.evidence.map(ref));
  for (const wanted of raw.referenceProof[0].evidence) assert.ok(sources.has(ref(wanted)), `exact native source ${ref(wanted)}`);
  for (const loc of op.evidence) {
    const row = tape[loc.role][loc.line - 1];
    assert.ok(row, `real source ${JSON.stringify(loc)}`); assert.equal(ref(row), ref(loc));
  }
  assert.ok(!sources.has(ref(raw.filtered)), "filtered readiness is continuity, not transfer proof");
  assert.ok(operations.some(old => old.key === "B6.a.p" && old.identity.revision === 1), "original parser stays historical");
  return op;
}

// Pure oracle from independently constructed native transcript, not the checker.
function assertSourceProof(tape) {
  const browser = tape.browser.filter(row => row.sequence <= retained.sequence);
  const proxy = tape.proxy.filter(row => row.incarnation === "proxy-observer" && row.sequence <= 38);
  const worker = tape.proxy.filter(row => row.incarnation === "playlist-worker-owner" && row.sequence <= 18);
  const startReceipt = browser.find(row => row.event === "capture-checkpoint" && row.phase === "start"), sample = browser.find(row => row.event === "capture-checkpoint" && row.phase === "sample");
  const verifiedPrefixes = [proxy, worker].map(records => ({ owner: records[0].incarnation, fromSequence: records[0].sequence,
    throughSequence: records.at(-1).sequence, at: sample.at, records, startReceipt, proxyStart: proxy[0], workerStart: worker[0] }));
  const proof = resolvePlaylistRetentions([...browser, ...proxy.filter(row => ref(row) !== ref(raw.filtered)), ...worker],
    { scope: raw.scope, throughSequence: retained.sequence, originAt: raw.originAt, verifiedPrefixes });
  assert.deepEqual(proof, raw.referenceProof);
}

test("0.23 native playlist retained evidence is required cached without a current delivery cut or new work", CHECK, async t => {
  const tape = scene({ variant: "held" }); assertSourceProof(tape);
  assert.ok(!tape.browser.some(row => row.event === "delivery-cut" && row.scope.revision === raw.scope.revision && row.sequence <= retained.sequence));
  const p = prepare(t, tape), report = checkTrace(await p.standard(), selected);
  assertHeld(report.actions[0].actual.operations, tape);
  assert.ok(!report.physical.jobs.some(job => job.job === retained.op));
  const after = selectedCut(p, retained.sequence); assertHeld(after.facts.operations, tape);
  assert.ok(!after.facts.admittedSources.some(loc => ref(loc) === ref(raw.filtered)));
  const before = selectedCut(p, raw.sample.sequence); assert.ok(!cached(before.facts.operations));
});

test("0.23 actual replacement and current unknown retract playlist lineage; unresolved original proof cannot become cached", CHECK, async t => {
  for (const variant of ["replacement", "unknown"]) {
    const tape = scene({ variant }), p = prepare(t, tape);
    const earlier = selectedCut(p, retained.sequence); assertHeld(earlier.facts.operations, tape);
    const later = selectedCut(p, replacement.sequence);
    assert.ok(!cached(later.facts.operations));
    assert.ok(!cached(checkTrace(await p.standard(), selected).actions[0].actual.operations));
    assert.deepEqual(selectedCut(p, retained.sequence, "earlier-again"), earlier);
  }
  const tape = scene({ variant: "held", invalid: true }), p = prepare(t, tape);
  assert.ok(!cached(checkTrace(await p.standard(), selected).actions[0].actual.operations));
  const fail = selectedCut(p, retained.sequence); assert.ok(!cached(fail.facts.operations));
});

test("0.23 selected native playlist proof equals exact all-cut chunk/resume commits and preserves earlier output", CHECK, async t => {
  const tape = scene({ variant: "unknown" }), p = prepare(t, tape);
  const want = selectedCut(p, retained.sequence); assertHeld(want.facts.operations, tape);
  const retracted = selectedCut(p, replacement.sequence); assert.ok(!cached(retracted.facts.operations));
  const args = ["--all-cuts", "--chunk-markers", "2", "--chunk-ms", "120000"], root = join(p.dir, "resume");
  let run = p.cli("resume", args); assert.equal(run.report.runStatus, "pending");
  const cuts = async () => (await readdir(root)).filter(name => /^cut-\d+$/.test(name)).sort();
  const first = join(root, (await cuts())[0], "descriptor.json"), original = hash(readFileSync(first));
  const changed = structuredClone(p.scenario); changed.producerVersions.contract = "0.22.0";
  writeFileSync(p.manifest, JSON.stringify(changed)); assert.equal(p.cli("resume", [...args, "--resume"]).status, 2);
  assert.equal(hash(readFileSync(first)), original); writeFileSync(p.manifest, JSON.stringify(p.scenario));
  for (let i = 0; run.report.runStatus === "pending" && i < 30; i++) run = p.cli("resume", [...args, "--resume"]);
  assert.equal(run.report.runStatus, "finished", JSON.stringify(run.report.diagnostics));
  assert.equal(hash(readFileSync(first)), original);
  const result = (await cuts()).flatMap(name => { const dir = join(root, name); return rowsAt(dir, JSON.parse(readFileSync(join(dir, "descriptor.json"))), "cuts"); });
  const progress = run.report.progress;
  assert.equal(result.length, progress.prospectiveTotal); assert.equal(progress.prospectiveProcessed, progress.prospectiveTotal);
  assert.equal(progress.retrospectiveProofProcessed, progress.retrospectiveProofTotal);
  assert.equal(progress.total, progress.prospectiveTotal + progress.retrospectiveProofTotal + 1);
  assert.equal(progress.processed, progress.total);
  for (const cut of [want, retracted]) {
    const resumed = result.find(candidate => candidate.sequence === cut.sequence && candidate.kind === cut.kind);
    assert.ok(resumed);
    assert.deepEqual([resumed.kind, resumed.at, resumed.sequence, resumed.scope], [cut.kind, cut.at, cut.sequence, cut.scope]);
    assert.deepEqual(resumed.facts.admittedSources, cut.facts.admittedSources);
    assert.deepEqual(resumed.facts.physical, cut.facts.physical);
    assert.deepEqual(resumed.facts.estimate, cut.facts.estimate);
    const current = operation(cut.facts.operations);
    assert.ok(current, "current retained disposition remains represented after retraction");
    assert.deepEqual(operation(resumed.facts.operations), current, "same exact current B6 identity, evidence, applicability and measurements");
    const identity = JSON.stringify([current.key, current.identity]);
    for (const axis of ["logging", "measurement", "calculation", "integration"]) {
      assert.equal(resumed.facts.coverage.applicable[axis].missing.includes(identity), cut.facts.coverage.applicable[axis].missing.includes(identity));
    }
  }
  // Selected state observations intentionally do not evaluate unrelated old
  // native focused cuts. All-cuts genuinely evaluated the earlier body cut;
  // neither mode may invent or suppress that historical proof distinction.
  const resumedHeld = result.find(cut => cut.sequence === retained.sequence && cut.kind === want.kind);
  const oldParser = operations => operations.find(op => op.key === "B6.a.p" && op.identity.op === "load-old-audio-transport");
  const oldDrain = operations => operations.find(op => op.key === "Drain" && op.identity.op === "old-audio-transport" && op.identity.owner === retained.incarnation);
  for (const find of [oldParser, oldDrain]) {
    const omitted = find(want.facts.operations), evaluated = find(resumedHeld.facts.operations);
    assert.equal(omitted?.reason, "focused-cut-proof-not-evaluated");
    assert.equal(omitted?.state, "unknown");
    assert.equal(evaluated?.state, "completed");
  }
  assert.ok(oldDrain(resumedHeld.facts.operations)?.work || oldDrain(resumedHeld.facts.operations)?.service,
    "genuinely evaluated historical transfer retains its actual measured fact");
  assert.equal(result.filter(cut => cut.sequence === retained.sequence).length, 1, "retained observation no second native focused cut");
});

test("0.23 literal version is not a range: unknown future contract rejects standard and fragment audit", { timeout: 10000 }, async t => {
  const p = prepare(t, scene({ contract: "0.23.1" }));
  for (const run of [p.standard, p.audit]) await assert.rejects(run(), err => err.diagnostics?.some(f => f.code === "invalid-input" && !f.source));
});

const R6_REUSE = { timeout: 10000 };
test("R6 identical terminal retrospective and selected playlist query reuses witnessed proof, different horizon remains independent", R6_REUSE, t => {
  const tape = scene({ variant: "held" }), p = prepare(t, tape);
  const terminal = tape.browser.find(row => row.event === "action" && row.phase === "end");
  const run = (name, sequence, kind) => {
    const result = p.cli(name, ["--cut-sequence", String(sequence), "--cut-kind", kind]);
    assert.ok([0, 1].includes(result.status), JSON.stringify(result.report.diagnostics));
    return { cut: rowsAt(join(p.dir, name), result.report.audit, "cuts")[0], counters: result.report.audit.counters };
  };
  const same = run("terminal", terminal.sequence, "terminal"), different = run("retained", retained.sequence, "evidence-change");
  assertHeld(same.cut.facts.operations, tape); assertHeld(different.cut.facts.operations, tape);
  assert.deepEqual(operation(same.cut.facts.operations), operation(different.cut.facts.operations));
  assert.ok(same.counters.bindingExpansions + 50 < different.counters.bindingExpansions,
    `same exact terminal view must avoid repeated lineage work; same=${same.counters.bindingExpansions}, distinct=${different.counters.bindingExpansions}`);
  const changed = scene({ variant: "unknown" }), q = prepare(t, changed);
  const before = selectedCut(q, retained.sequence), after = selectedCut(q, replacement.sequence);
  assertHeld(before.facts.operations, changed); assert.ok(!cached(after.facts.operations));
});

function realCrossAction() {
  const tape = scene({ variant: "held" });
  const prior = "previous-open", origin = 6;
  const renamed = row => row.scope?.revision === 1 ? { ...row, scope: { ...row.scope, action: prior } } :
    row.revision === 1 && row.action ? { ...row, action: prior } : row;
  const next = tape.browser.find(row => row.event === "action" && row.phase === "revise");
  const gesture = { version: 2, producer: "browser", incarnation: selected.page, sequence: next.sequence,
    at: origin, event: "input", phase: "begin", page: selected.page, input: "next-native-gesture", kind: "open", originAt: origin };
  const begin = { ...next, sequence: next.sequence + 1, phase: "begin", kind: "open", originAt: origin };
  const linked = { version: 2, producer: "browser", incarnation: selected.page, sequence: next.sequence + 2, at: origin,
    event: "identity", page: selected.page, action: selected.action, revision: raw.scope.revision, input: gesture.input };
  tape.browser = tape.browser.flatMap(row => {
    if (row === next) return [gesture, begin, linked];
    if (row.sequence < next.sequence) return [renamed(row)];
    return [{ ...row, sequence: row.sequence + 2, ...(row.highWater === undefined ? {} : { highWater: row.highWater + 2 }),
      ...(row.originAt === undefined ? {} : { originAt: origin }) }];
  });
  tape.proxy = tape.proxy.map(renamed);
  for (const owner of tape.scenario.captures.proxy.owners) owner.end = { ...owner.end, line: owner.end.line + 2, sequence: owner.end.sequence + 2 };
  for (const row of [...tape.browser, ...tape.proxy]) assert.equal(validateActualTrace(row), null, JSON.stringify(row));
  return tape;
}
const r6Entries = tape => ["browser", "proxy"].flatMap(role => tape[role].map((record, i) => ({ record,
  source: { role, line: i + 1, owner: record.incarnation, sequence: record.sequence } })));
const r6Mode = { audit: true, playlistRetention: true, nativeCheckpoints: true, clockWitnesses: true, subtitleProvenance: true };
test("R6 exact canonical parser from a different actual action stays unknown without a retrospective remote proof traversal", R6_REUSE, () => {
  const tape = realCrossAction(), entries = r6Entries(tape);
  const claim = tape.browser.find(row => row.kind === "playlist-retained"), past = tape.browser.find(row => row.sequence === claim.predecessor.sequence);
  assert.notEqual(past.scope.action, claim.scope.action); assert.equal(past.kind, "parse-playlist");
  const life = actionLifecycle(entries, selected), actualEnd = life.end;
  assert.equal(life.diagnostics.length, 0); assert.ok(actualEnd);
  const marker = { kind: "terminal", at: actualEnd.record.at, sequence: actualEnd.record.sequence, entry: actualEnd };
  const oracleIndex = evidenceIndex(entries, r6Mode), view = admittedEvidence(oracleIndex, selected, marker, tape.scenario.captures, { audit: true });
  assert.ok(view.entries.some(e => e.record.producer === "proxy"), "real native aperture could otherwise admit old peer");
  const oracle = resolvePlaylistRetentions(view.entries.map(e => e.record), { scope: claim.scope, throughSequence: marker.sequence, originAt: life.originAt });
  assert.deepEqual(oracle, [{ owner: claim.incarnation, sequence: claim.sequence, scope: claim.scope, state: "unknown", reason: "missing-predecessor", evidence: [{ owner: claim.incarnation, sequence: claim.sequence }] }]);
  const index = evidenceIndex(entries, r6Mode), budget = createAuditBindingBudget();
  const proof = retrospectivePlaylistProofs(index, selected, life, tape.scenario.captures, budget, true);
  assert.deepEqual(proof.get(ref(claim)), { state: oracle[0].state, reason: oracle[0].reason,
    evidence: [entries.find(e => e.record === claim).source] });
  assert.equal(index.audit.used, 0, "impossible prior action identity must not trigger remote prefix proof work");
});

test("R6 shared resolver skips already-monotone owner sorts with exact fallback parity", R6_REUSE, () => {
  const tape = scene({ variant: "held" }), entries = r6Entries(tape), index = evidenceIndex(entries, r6Mode);
  const target = entries.find(e => e.record.sequence === retained.sequence && e.record.incarnation === selected.page);
  const view = admittedEvidence(index, selected, { kind: "evidence-change", sequence: retained.sequence, at: retained.at, entry: target }, tape.scenario.captures, { audit: true });
  const { starts, prefixes } = view.playlistApertures;
  const proxy = starts.get("proxy-observer"), worker = starts.get("playlist-worker-owner");
  const verifiedPrefixes = [proxy, worker].map(start => {
    const records = prefixes.get(start.startMarker.record.incarnation).map(e => e.record);
    return { owner: records[0].incarnation, fromSequence: records[0].sequence, throughSequence: records.at(-1).sequence,
      at: retained.at, records, startReceipt: start.startReceipt.record, proxyStart: proxy.startMarker.record, workerStart: worker.startMarker.record };
  });
  const records = view.entries.map(e => e.record);
  const run = value => {
    let comparisons = 0;
    const proof = resolvePlaylistRetentions(value, { scope: raw.scope, throughSequence: retained.sequence,
      originAt: raw.originAt, verifiedPrefixes, charge: n => { comparisons += n; } });
    return { proof, comparisons };
  };
  const ordered = run(records), reversed = run(records.toReversed());
  assert.deepEqual(ordered.proof, raw.referenceProof); assert.deepEqual(reversed.proof, ordered.proof);
  const duplicate = records.find(row => ref(row) === ref(retained));
  assert.deepEqual(run([...records, { ...duplicate }]).proof, ordered.proof, "identical late duplicate must preserve canonical result");
  const conflict = { ...duplicate, item: "contradictory-native-item" };
  const disputed = run([...records, conflict]); assert.ok(!disputed.proof.some(row => row.state === "held"));
  const minimumSortWork = records.length - new Set(records.map(row => row.incarnation)).size;
  assert.ok(reversed.comparisons - ordered.comparisons >= minimumSortWork,
    `sorted owner streams should avoid actual fallback sort comparisons; ordered=${ordered.comparisons}, reversed=${reversed.comparisons}, native slots=${records.length}`);
});

function scaledR6Source(size, tape = scene({ variant: "held" })) {
  const browser = tape.browser.filter(row => row.sequence <= retained.sequence);
  const proxy = tape.proxy.filter(row => row.incarnation === "proxy-observer" && row.sequence <= 38);
  const worker = tape.proxy.filter(row => row.incarnation === "playlist-worker-owner" && row.sequence <= 18);
  const startReceipt = browser.find(row => row.event === "capture-checkpoint" && row.phase === "start");
  const oldReceipt = browser.find(row => row.event === "capture-checkpoint" && row.phase === "sample");
  const sample = proxy.at(-1), before = proxy.at(-2);
  const padding = Array.from({ length: size }, (_, i) => ({ version: 2, producer: "proxy", incarnation: sample.incarnation,
    sequence: sample.sequence + i, at: before.at, event: "job", job: `irrelevant-job-${i}`, process: "Open", resource: "irrelevant-resource", phase: "start" }));
  const newSample = { ...sample, sequence: sample.sequence + size, highWater: sample.highWater + size };
  const receipt = { ...oldReceipt, proxy: { ...oldReceipt.proxy, sequence: newSample.sequence } };
  const proxyRaw = [...proxy.slice(0, -1), ...padding, newSample];
  const admittedBrowser = browser.map(row => row === oldReceipt ? receipt : row);
  const logical = [...admittedBrowser, ...proxyRaw.filter(row => ref(row) !== ref(raw.filtered)), ...worker];
  const verifiedPrefixes = [proxyRaw, worker].map(records => ({ owner: records[0].incarnation, fromSequence: records[0].sequence,
    throughSequence: records.at(-1).sequence, at: retained.at, records, startReceipt, proxyStart: proxyRaw[0], workerStart: worker[0] }));
  for (const row of [...admittedBrowser, ...proxyRaw, ...worker]) assert.equal(validateActualTrace(row), null, JSON.stringify(row));
  const want = structuredClone(raw.referenceProof);
  for (const loc of want[0].evidence) if (ref(loc) === ref(sample)) loc.sequence = newSample.sequence;
  return { logical, verifiedPrefixes, want, padding, newSample, proxyRaw };
}

test("R6 same-action retention visits added irrelevant native slots once for canonical intake and once for raw continuity, retaining exact logical equality", R6_REUSE, () => {
  const run = (fixture, logical = fixture.logical, verifiedPrefixes = fixture.verifiedPrefixes) => {
    let charged = 0;
    const proof = resolvePlaylistRetentions(logical, { scope: raw.scope, throughSequence: retained.sequence,
      originAt: raw.originAt, verifiedPrefixes, charge: n => { charged += n; } });
    return { proof, charged };
  };
  const small = scaledR6Source(0), added = 500, large = scaledR6Source(added);
  const smallRun = run(small), largeRun = run(large);
  assert.deepEqual(smallRun.proof, small.want); assert.deepEqual(largeRun.proof, large.want);
  assert.deepEqual(run(large, large.logical.toReversed()).proof, large.want, "unsorted input retains exact fallback parity");
  const job = large.padding[0], conflict = { ...job, job: "different-logical-native-job" };
  const extra = { ...job, sequence: large.newSample.sequence + 1, at: large.newSample.at };
  const oldPeer = large.proxyRaw.find(row => row.kind === "done-marker" && row.phase === "dispatch");
  const replaceProxyRaw = rows => large.verifiedPrefixes.map(prefix => prefix.owner === job.incarnation ? { ...prefix, records: rows } : prefix);
  for (const [label, rows, authority] of [
    ["missing actual logical old peer despite raw continuity", large.logical.filter(row => ref(row) !== ref(oldPeer)), large.verifiedPrefixes],
    ["logical extra outside verified raw aperture", [...large.logical, extra], large.verifiedPrefixes],
    ["conflicting exact logical slot", [...large.logical, conflict], large.verifiedPrefixes],
    ["changed canonical logical slot", large.logical.map(row => ref(row) === ref(job) ? conflict : row), large.verifiedPrefixes],
    ["raw slot disagrees with logical canonical record", large.logical, replaceProxyRaw(large.proxyRaw.map(row => row === job ? conflict : row))],
    ["raw continuity missing interior slot", large.logical, replaceProxyRaw(large.proxyRaw.filter(row => row !== job))]
  ]) assert.ok(!run(large, rows, authority).proof.some(row => row.state === "held"), label);
  // Each added slot is visited for canonical intake and checked raw continuity.
  // Retain a modest fixed margin for index bookkeeping, not a second full
  // historical cohort scan or separate full logical-equality pass.
  assert.ok(largeRun.charged - smallRun.charged <= added * 2 + 40,
    `added ${added} irrelevant native slots cost ${largeRun.charged - smallRun.charged}, not two redundant complete scans`);
});

test("R6 checker passes the actual scaled admitted entry view without duplicate logical and raw prefix traversal", R6_REUSE, () => {
  const run = size => {
    const tape = scene({ variant: "unknown" }), scaled = scaledR6Source(size, tape);
    const priorReceipt = scaled.logical.find(row => row.incarnation === selected.page && row.event === "capture-checkpoint" && row.phase === "sample");
    const proxyOwner = scaled.newSample.incarnation;
    tape.browser = tape.browser.map(row => row.event === "capture-checkpoint" && row.phase === "sample" ? priorReceipt :
      row.event === "capture-checkpoint" && row.phase === "end" ? { ...row, proxy: { ...row.proxy, sequence: row.proxy.sequence + size } } : row);
    const proxyEnd = tape.proxy.find(row => row.incarnation === proxyOwner && row.event === "capture-checkpoint" && row.phase === "end");
    tape.proxy = [...scaled.proxyRaw, { ...proxyEnd, sequence: proxyEnd.sequence + size, highWater: proxyEnd.highWater + size },
      ...tape.proxy.filter(row => row.incarnation !== proxyOwner)];
    tape.scenario.captures.proxy.owners.find(owner => owner.incarnation === proxyOwner).throughSequence += size;
    for (const row of [...tape.browser, ...tape.proxy]) assert.equal(validateActualTrace(row), null, JSON.stringify(row));
    const entries = r6Entries(tape), index = evidenceIndex(entries, r6Mode);
    const at = row => {
      const target = entries.find(entry => entry.record.incarnation === selected.page && entry.record.sequence === row.sequence);
      const marker = { kind: "evidence-change", at: target.record.at, sequence: target.record.sequence, entry: target };
      const view = admittedEvidence(index, selected, marker, tape.scenario.captures, { audit: true });
      const life = spliceMarkerScope(actionLifecycle(view.entries, selected, { prospective: true }), marker, view.entries);
      const budget = createAuditBindingBudget();
      const proof = playlistRetentionProofs(index, view.entries, life, view.playlistApertures, budget, marker.sequence);
      return { proof: proof.get(ref(retained)), charged: budget.used, view };
    };
    const held = at(retained), later = at(replacement), again = at(retained);
    assert.equal(held.proof.state, "held"); assert.equal(held.proof.reason, "retained-page");
    assert.deepEqual(held.proof.evidence.map(ref).sort(), scaled.want[0].evidence.map(ref).sort());
    for (const loc of held.proof.evidence) assert.equal(ref(tape[loc.role][loc.line - 1]), ref(loc), "exact original source line");
    assert.ok(!held.view.entries.some(entry => ref(entry.record) === ref(raw.filtered)));
    assert.equal(later.proof.state, "unknown", "distinct selected horizon must evaluate actual unknown inventory");
    assert.deepEqual(again.proof, held.proof, "different horizon does not rewrite earlier claim");
    return held.charged;
  };
  const added = 500, small = run(0), large = run(added);
  assert.ok(large - small <= added * 2 + 60,
    `actual admitted checker entry view added ${added} native slots at charge ${large - small}; no duplicate record conversion scans`);
});
