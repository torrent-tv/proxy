import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { validateActualTrace } from "../../contract/actual-trace.js";
import { ACTUAL_MARKERS, FRAGMENT_ROWS, LARGE_ROWS, bindingExpansionTape, boundaryTape, largeTape, markerRevisionTape, ownerReceipts } from "./fixtures/first-frame-trace/large-audit/tapes.js";

const script = fileURLToPath(new URL("../../scripts/check-first-frame-trace.mjs", import.meta.url));
const guard = fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url));
const digest = value => createHash("sha256").update(value).digest("hex");
const ndjson = rows => rows.map(row => JSON.stringify(row) + "\n").join("");
const roles = ["browser", "proxy", "relay"];
const timeout = 60_000; // process backstop; bounded work is asserted via counters, not elapsed time.

function prepare(t, tape, chunk = FRAGMENT_ROWS) {
  const dir = mkdtempSync(join(tmpdir(), "first-frame-audit-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, "output");
  mkdirSync(output);
  const scenario = structuredClone(tape.scenario);
  let bytes = 0, candidates = 0;
  for (const role of roles) {
    if (!tape[role]) continue;
    const rows = tape[role];
    for (const row of rows) assert.equal(validateActualTrace(row), null, role + " native sequence " + row.sequence);
    scenario.captures[role].fragments = [];
    for (let offset = 0; offset < rows.length; offset += chunk) {
      const fragment = rows.slice(offset, offset + chunk);
      const content = Buffer.from(ndjson(fragment));
      const id = role + "-" + (offset / chunk + 1);
      const path = id + ".ndjson";
      writeFileSync(join(dir, path), content);
      scenario.captures[role].fragments.push({ id, path, bytes: content.length, records: fragment.length,
        sha256: digest(content), sourceLineStart: offset + 1 });
      candidates += fragment.length;
      bytes += content.length;
    }
  }
  const manifest = join(dir, "scenario.json");
  const writeManifest = () => writeFileSync(manifest, JSON.stringify(scenario));
  writeManifest();
  return { dir, output, manifest, scenario, writeManifest, bytes, candidates };
}

function run(args) {
  const result = spawnSync(process.execPath, ["--require", guard, script, ...args],
    { encoding: "utf8", timeout: 45_000, maxBuffer: 16 * 1024 * 1024 + 4096 });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.ok(result.stdout, result.stderr);
  return { ...JSON.parse(result.stdout), status: result.status };
}

function audit(prepared, selected, flags = []) {
  prepared.writeManifest();
  return run(["--audit", "--scenario", prepared.manifest, "--page", selected.page, "--action", selected.action,
    "--output-dir", prepared.output, ...flags]);
}

function partRows(prepared, report, section) {
  const entries = report.audit.parts.filter(part => part.section === section);
  assert.ok(entries.length > 0, section + " output section exists");
  return entries.flatMap(part => {
    const file = resolve(prepared.output, part.path);
    assert.ok(file.startsWith(prepared.output + "/"));
    const bytes = readFileSync(file);
    assert.equal(bytes.length, part.bytes);
    assert.ok(bytes.length <= 16 * 1024 * 1024);
    assert.equal(digest(bytes), part.sha256);
    const rows = bytes.toString("utf8").trimEnd().split("\n").filter(Boolean).map(line => JSON.parse(line));
    assert.equal(rows.length, part.rows);
    return rows;
  });
}

function accepted(report, prepared, selected) {
  assert.ok([0, 1].includes(report.status), "explicit large audit must accept the bounded manifest");
  assert.deepEqual(report.audit.selectedAction, { page: selected.page, action: selected.action });
  assert.equal(report.audit.input.candidates, prepared.candidates);
  assert.equal(report.audit.input.bytes, prepared.bytes);
  assert.equal(report.audit.counters.indexBuilds, 1);
  assert.equal(report.audit.counters.globalGraphBuilds, 1);
  assert.ok(report.audit.counters.prefixScans <= 2);
}

function invalid(report) {
  assert.equal(report.status, 2);
  assert.equal(report.verdict.logging, "invalid");
}

const evidence = (value, row) => value !== null && typeof value === "object" &&
  (value.owner === row.incarnation && value.sequence === row.sequence ||
    Object.values(value).some(child => evidence(child, row)));

test("explicit large audit counts every native candidate and journals all original markers without copying the shared graph", { timeout }, t => {
  const sample = largeTape();
  const prepared = prepare(t, sample);
  assert.equal(prepared.candidates, LARGE_ROWS);
  assert.ok(prepared.candidates > 36000);
  assert.ok(prepared.bytes < 24 * 1024 * 1024);
  const report = audit(prepared, sample.selected);
  accepted(report, prepared, sample.selected);
  assert.equal(report.audit.input.records, LARGE_ROWS);
  assert.equal(report.status, 1, "omitted proofs cannot upgrade incomplete evidence");
  const journal = partRows(prepared, report, "journal");
  const actual = sample.browser.filter(row => row.event === "delivery-cut");
  assert.equal(actual.length, ACTUAL_MARKERS);
  for (const row of actual) {
    const key = journal.filter(mark => mark.page === sample.selected.page && mark.action === sample.selected.action &&
      mark.sequence === row.sequence && mark.kind === "evidence-change");
    assert.equal(key.length, 1);
    assert.equal(key[0].status, "not-replayed");
    assert.ok(key[0].reason);
  }
  const replayed = journal.filter(mark => mark.status === "replayed");
  assert.deepEqual(replayed.map(mark => mark.kind).sort(), ["first-second", "intent"]);
  const jobs = partRows(prepared, report, "jobs");
  assert.equal(new Set(jobs.map(job => job.id)).size, jobs.length);
  const shared = jobs.filter(job => job.owner === "shared-proxy" && job.job === "picture");
  assert.equal(shared.length, 1);
  assert.equal(shared[0].service?.value, 2.5);
  assert.deepEqual(new Set(shared[0].dependants.map(item => item.page)), new Set(["first-viewer", "second-viewer"]));
  assert.ok(!partRows(prepared, report, "cuts").some(cut => cut.facts?.physical?.jobs?.length > 0), "cuts must refer to the bounded graph, not embed copies");
  const locators = partRows(prepared, report, "locators");
  for (const [logicalLine, fragment, fragmentLine] of [[1, "proxy-1", 1], [4096, "proxy-1", 4096], [4097, "proxy-2", 1]]) {
    const locator = locators.find(row => row.role === "proxy" && row.line === logicalLine);
    assert.deepEqual([locator?.fragment, locator?.fragmentLine, locator?.sourceLine], [fragment, fragmentLine, logicalLine]);
  }
});

test("global native sequence accounting does not mistake a shard boundary or duplicate for a new owner or complete capture", { timeout }, t => {
  for (const conflict of [false, true]) {
    const sample = boundaryTape({ duplicate: !conflict, conflict, partial: true });
    const prepared = prepare(t, sample);
    const report = audit(prepared, sample.selected, ["--cut-sequence", String(sample.browser.find(row => row.page === sample.selected.page &&
      row.event === "action" && row.phase === "end").sequence), "--cut-kind", "terminal"]);
    accepted(report, prepared, sample.selected);
    assert.equal(prepared.candidates, LARGE_ROWS + 1);
    assert.equal(report.audit.input.records, conflict ? LARGE_ROWS - 1 : LARGE_ROWS);
    assert.equal(report.status, 1);
    const owner = report.audit.owners.find(row => row.owner === sample.slot.incarnation);
    assert.equal(owner.state, "partial");
    assert.ok(report.diagnostics.some(row => row.code === "missing-capture-boundary" || row.code === "truncated-stream"));
    const locators = partRows(prepared, report, "locators").filter(row => row.owner === sample.slot.incarnation && row.sequence === sample.slot.sequence);
    assert.equal(locators.length, 2);
    assert.deepEqual(locators.map(row => row.fragment).sort(), ["proxy-1", "proxy-2"]);
    const disputed = report.diagnostics.filter(row => row.code === "conflicting-duplicate");
    assert.equal(disputed.length > 0, conflict);
    if (conflict) {
      assert.ok(disputed.some(row => evidence(row, sample.slot)));
      assert.ok(disputed.some(row => JSON.stringify(row).includes("proxy-1")) && disputed.some(row => JSON.stringify(row).includes("proxy-2")));
    }
  }
});

test("an explicitly selected early cut cannot borrow the later exact worker receipt", { timeout }, t => {
  const sample = ownerReceipts();
  const selected = sample.v.selected;
  for (const [mark, available] of [[sample.early, false], [sample.planCut, true]]) {
    const prepared = prepare(t, sample);
    const report = audit(prepared, selected, ["--cut-sequence", String(mark.sequence), "--cut-kind", "evidence-change"]);
    accepted(report, prepared, selected);
    const journal = partRows(prepared, report, "journal");
    assert.equal(journal.filter(row => row.status === "replayed").length, 1);
    const cut = partRows(prepared, report, "cuts").find(row => row.sequence === mark.sequence && row.kind === "evidence-change");
    assert.ok(cut);
    assert.equal(evidence(cut.facts, sample.workerCompleted), available);
    assert.equal(evidence(cut.facts, sample.workerFuture), false);
    assert.ok(journal.every(row => row.sequence === mark.sequence && row.kind === "evidence-change" || row.status === "not-replayed"));
  }
});

test("audit fragment metadata and actual artifact must agree, with no unsafe or oversized descriptor", { timeout }, t => {
  const sample = ownerReceipts();
  const changes = [
    ["digest", first => { first.sha256 = "0".repeat(64); }],
    ["count", first => { first.records++; }],
    ["size", first => { first.bytes++; }],
    ["traversal", first => { first.path = "../" + first.path; }],
    ["absolute", (first, prepared) => { first.path = join(prepared.dir, first.path); }],
    ["symlink", (first, prepared) => { symlinkSync(join(prepared.dir, first.path), join(prepared.dir, "link.ndjson")); first.path = "link.ndjson"; }],
    ["duplicate", (first, prepared) => { prepared.scenario.captures.browser.fragments.push({ ...first }); }]
  ];
  // First establish the command accepts an authentic manifest, then exercise fail-closed paths.
  const valid = prepare(t, sample);
  accepted(audit(valid, sample.v.selected), valid, sample.v.selected);
  for (const [label, change] of changes) {
    const prepared = prepare(t, sample);
    change(prepared.scenario.captures.browser.fragments[0], prepared);
    const result = audit(prepared, sample.v.selected);
    assert.equal(result.status, 2, label);
  }
  const oversized = prepare(t, largeTape(), FRAGMENT_ROWS + 1);
  invalid(audit(oversized, oversized.scenario.actions[1]));
});

test("standard mode still refuses large tapes and can't elevate the normal max-records ceiling", { timeout }, t => {
  const sample = largeTape();
  const prepared = prepare(t, sample);
  for (const role of ["browser", "proxy"]) {
    delete prepared.scenario.captures[role].fragments;
    writeFileSync(join(prepared.dir, role + ".ndjson"), ndjson(sample[role]));
  }
  prepared.writeManifest();
  const args = ["--scenario", prepared.manifest, "--browser", join(prepared.dir, "browser.ndjson"),
    "--proxy", join(prepared.dir, "proxy.ndjson"), "--page", sample.selected.page, "--action", sample.selected.action];
  invalid(run(args));
  invalid(run([...args, "--max-records", String(LARGE_ROWS)]));
});

test("audit rejects an over-budget native binding and observation expansion before representing partial work as complete", { timeout }, t => {
  const sample = bindingExpansionTape();
  assert.equal(sample.bindings * sample.observations, 102400);
  const prepared = prepare(t, sample);
  assert.ok(prepared.candidates < 4096);
  assert.ok(prepared.bytes < 8 * 1024 * 1024);
  const report = audit(prepared, sample.selected);
  invalid(report);
  const exceeded = report.diagnostics.find(row => row.code === "limit-exceeded");
  assert.ok(exceeded, "the native join budget, not the input or missing CLI, must refuse the expansion");
  assert.ok(exceeded.field && /binding|expansion|comparison|link|traversal/.test(exceeded.field),
    "resource diagnostic must identify the exhausted expansion budget");
});

test("an unscoped first-second marker keeps its original source and the action revision at that prefix", { timeout }, t => {
  const sample = markerRevisionTape();
  assert.equal(sample.counter.scope, undefined);
  assert.equal(sample.counter.revision, undefined);
  const prepared = prepare(t, sample);
  const report = audit(prepared, sample.selected);
  accepted(report, prepared, sample.selected);
  const journal = partRows(prepared, report, "journal");
  const firstSecond = journal.find(mark => mark.kind === "first-second");
  assert.ok(firstSecond);
  assert.equal(firstSecond.at, 1002);
  assert.equal(firstSecond.sequence, sample.counter.sequence);
  assert.equal(firstSecond.revision, 1);
  assert.ok(evidence(firstSecond, sample.counter), "the native counter is the source, not a synthesized scoped record");
  const terminal = journal.find(mark => mark.kind === "terminal" && mark.sequence === sample.terminal.sequence);
  assert.equal(terminal?.revision, 2);
  assert.equal(terminal?.status, "not-replayed");
  const cut = partRows(prepared, report, "cuts").find(row => row.kind === "first-second");
  assert.equal(cut?.scope.revision, 1);
  assert.equal(evidence(cut?.facts, sample.terminal), false);
});
