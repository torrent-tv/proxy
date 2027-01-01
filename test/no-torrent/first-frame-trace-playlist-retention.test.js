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
import { checkTrace } from "../../scripts/first-frame-trace/report.js";
import { resolvePlaylistRetentions } from "../../contract/delivery-trace-replay.js";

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
