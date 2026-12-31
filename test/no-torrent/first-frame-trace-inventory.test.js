import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { MAX_ACTUAL_TRACE_BYTES, OPENING_ROW_IDS, validateActualTrace } from "../../contract/actual-trace.js";
import { DELIVERY_ROW_IDS } from "../../contract/delivery-trace.js";
import { action, actionFacts, allocationRestatement, fileOpening, frameScopeQuery, magnetOpening, page, proxyOwner, record,
  relayOwner, scopeFor, seekWithAllocation, stream, tape, windowWithIndependentReceipts } from "./fixtures/first-frame-trace/inventory/tapes.js";

const script = fileURLToPath(new URL("../../scripts/check-first-frame-trace.mjs", import.meta.url));
const refusal = fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url));
const baseline = readFileSync(new URL("./fixtures/first-frame-trace/inventory/baseline.tsv", import.meta.url), "utf8")
  .trimEnd().split("\n").slice(1).map(line => {
    const [group, id, key, type, issue] = line.split("\t");
    return { key, id, group, type, producerIssue: Number(issue) };
  });
const activationCases = readFileSync(new URL("./fixtures/first-frame-trace/inventory/activation-cases.tsv", import.meta.url), "utf8")
  .trimEnd().split("\n").slice(1).map(line => {
    const [key, active, inactive, boundary, witness, control] = line.split("\t");
    return { key, active, inactive, boundary, witness, control };
  });
const archives = JSON.parse(readFileSync(new URL("./fixtures/first-frame-trace/inventory/retained-excerpts.json", import.meta.url), "utf8"));
const axes = ["logging", "measurement", "calculation", "integration"];
const strata = ["full", "partial", "missing", "unavailable", "inapplicable", "retired", "undecided"];
const bounds = { timeout: 5000 };
const normalTape = () => tape(action(), [], { proxy: [record(920, "loss", { reason: "capture-gap", count: 1 })] });
const ndjson = rows => rows.map(row => JSON.stringify(row) + "\n").join("");
const ordered = rows => [...rows].sort((a, b) => a.key.localeCompare(b.key, "en"));
const keys = rows => rows.map(row => row.key).sort();

function run(t, sample, { flags = [], files = {}, invalidWire = [], privateMarkers = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "first-frame-inventory-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = {};
  for (const role of ["scenario", "browser", "proxy", "relay"]) {
    if (sample[role] === undefined && files[role] === undefined) continue;
    const value = sample[role];
    if (Array.isArray(value) && !invalidWire.includes(role)) {
      for (const row of value) {
        assert.equal(validateActualTrace(row), null, role + " fixture must be valid at " + row.sequence);
      }
    }
    path[role] = join(dir, role + (role === "scenario" ? ".json" : ".ndjson"));
    writeFileSync(path[role], files[role] ?? (role === "scenario" ? JSON.stringify(value) : ndjson(value)));
  }
  // With no checker at the baseline, there is no CLI status or result yet.
  // Never run an unrelated runtime to manufacture a fallback report.
  if (!existsSync(script)) return { status: undefined, report: undefined };
  const names = Object.entries(path).flatMap(([role, file]) => ["--" + role, file]);
  const child = spawnSync(process.execPath, ["--require", refusal, script, ...names, ...flags], {
    encoding: "utf8",
    timeout: 2500,
    maxBuffer: 8 * 1024 * 1024
  });
  assert.ifError(child.error);
  assert.equal(child.signal, null, "bounded offline checker must exit normally");
  for (const marker of privateMarkers) {
    assert.ok(!(child.stdout + child.stderr).includes(marker), "rejected payload must not appear in output");
  }
  return { status: child.status, report: child.stdout ? JSON.parse(child.stdout) : undefined, stderr: child.stderr };
}

function report(result, status, evidence) {
  assert.equal(result.status, status, evidence);
  assert.equal(result.report?.version, 1, "one version-1 JSON report must be written");
  assert.equal(result.report.verdict.logging, ["complete", "incomplete", "invalid"][status]);
  assert.ok(["ready", "unavailable", "incomplete"].includes(result.report.verdict.readiness));
  for (const field of ["inventory", "actions", "physical", "coverage", "diagnostics"]) assert.ok(field in result.report, field);
  return result.report;
}

function admitted(result, evidence) {
  assert.ok(result.status === 0 || result.status === 1, evidence);
  return report(result, result.status, evidence);
}

function diagnostics(result, code) {
  return result.diagnostics.filter(finding => finding.code === code);
}

function operation(reportValue, key, applicability) {
  const found = reportValue.actions[0].actual.operations.find(op => op.key === key &&
    (applicability === undefined || op.applicability === applicability));
  assert.ok(found, key + " must have an exact " + (applicability ?? "scoped") + " inventory projection");
  return found;
}

function allFindings(result) {
  return [...result.diagnostics, ...result.actions.flatMap(entry => entry.actual.diagnostics)];
}

function missing(result, key) {
  const findings = allFindings(result).filter(detail => detail.code === "missing-operation");
  const found = findings.find(detail => detail.row === key);
  assert.ok(found, key + " missing-operation finding");
  assert.ok(found.affects.includes("logging"), "missing required evidence affects logging");
  return found;
}

test("all historical inventory rows retain their exact contextual keys, types, and producer issues", bounds, t => {
  assert.equal(baseline.length, 179);
  assert.equal(new Set(baseline.map(row => row.id)).size, 178);
  assert.equal(new Set(baseline.map(row => row.key)).size, 179);
  assert.equal(baseline.filter(row => row.group === "original").length, 121);
  assert.equal(baseline.filter(row => row.group === "supplement").length, 58);
  assert.equal(baseline.filter(row => row.type === "W").length, 117);
  const scene = normalTape();
  scene.browser = [];
  scene.proxy = [];
  const checked = report(run(t, scene), 1, "the empty-capture report must retain the independent 179-row inventory");
  const actual = checked.inventory.rows.map(({ key, id, group, type, producerIssue }) =>
    ({ key, id, group, type, producerIssue: Number(String(producerIssue).replace(/^#/, "")) }));
  assert.deepEqual(ordered(actual), ordered(baseline));
  assert.deepEqual(keys(actual), keys(activationCases));
  assert.equal(new Set(activationCases.flatMap(entry => [entry.active, entry.inactive])).size, 358);
  for (const entry of activationCases) {
    assert.ok(entry.boundary && entry.witness && entry.control, entry.key + " must have an independently specified boundary and both cases");
  }
  assert.equal(activationCases.filter(entry => actual.find(row => row.key === entry.key).producerIssue === 601).length, 51);
  for (const axis of axes) assert.equal(checked.coverage.all[axis].counts.full, 0, "an empty tape cannot satisfy a baseline row");
  assert.deepEqual(keys(actual.filter(row => row.id === "B4")), ["B4.alloc", "B4.seek"]);
  assert.ok(Array.isArray(checked.inventory.extensions));
  assert.ok(checked.inventory.extensions.every(extension => !actual.some(row => row.key === extension.key)));
});

test("the historical inventory covers each live opening and delivery wire row without an orphan requirement", bounds, t => {
  const opening = baseline.filter(row => row.producerIssue === 597);
  const delivery = baseline.filter(row => row.producerIssue === 600);
  assert.deepEqual(keys(opening), [...OPENING_ROW_IDS].sort());
  assert.deepEqual(keys(delivery.filter(row => row.id !== "SessionRetry")), [...DELIVERY_ROW_IDS].sort());
  assert.deepEqual([opening.length, delivery.length], [62, 38]);
  const scene = normalTape();
  const checked = report(run(t, scene), 1, "a missing runtime occurrence must not remove or orphan its requirement mapping");
  assert.deepEqual(diagnostics(checked, "orphan-requirement"), []);
  assert.ok(checked.inventory.rows.some(row => row.key === "SessionRetry" && row.type === "W"));
  for (const [family, registry] of [["opening", OPENING_ROW_IDS], ["delivery", DELIVERY_ROW_IDS]]) {
    const mapped = checked.inventory.rows.filter(row => registry.includes(row.key));
    const selectors = row => row.mapping.selectors.filter(selector =>
      selector.event.some(event => event.startsWith(family + "-")) && selector.owner.length > 0);
    assert.deepEqual(keys(mapped.filter(row => selectors(row).length)), [...registry].sort(),
      family + " registry rows must retain their released producer selectors");
  }
});

test("a surviving source adoption leaves a whole deleted file-read stage required in a closed tape", bounds, t => {
  const withRead = fileOpening();
  const withoutRead = fileOpening(false);
  assert.deepEqual(withRead.browser.filter(row => row.row === "A0.1").map(row => row.event),
    ["opening-op", "opening-link", "opening-work", "opening-op", "opening-link"]);
  assert.deepEqual(withoutRead.browser.map(row => row.sequence), Array.from({ length: withoutRead.browser.length }, (_, i) => i + 1));
  assert.equal(withoutRead.browser.at(-1).highWater, withoutRead.browser.length);
  const completeRead = report(run(t, withRead), 1, "the checker must admit the observed browser file-read stage");
  const observed = operation(completeRead, "A0.1", "required");
  assert.equal(observed.state, "completed");
  const checked = report(run(t, withoutRead), 1, "deleting a required stage cannot become a closed-evidence pass");
  const missingRead = operation(checked, "A0.1", "required");
  assert.deepEqual([missingRead.state, missingRead.reason, missingRead.work, missingRead.service],
    ["unknown", "missing-operation", null, null]);
  const finding = missing(checked, "A0.1");
  assert.equal(finding.identity.page, page);
  assert.equal(finding.source.role, "browser");
  const witness = withoutRead.browser[finding.source.line - 1];
  assert.ok(["A0.2", "A1"].includes(witness?.row) || witness?.source === "parsed-source", "cite a surviving parse/adoption witness");
  assert.equal(diagnostics(checked, "missing-capture-boundary").length, 0);
  assert.equal(diagnostics(checked, "truncated-stream").length, 0);
});

test("a verified magnet path excludes local file reading rather than marking it missing", bounds, t => {
  const checked = report(run(t, magnetOpening()), 1, "the witnessed magnet branch must expose explicit exclusions");
  const read = operation(checked, "A0.1", "excluded");
  assert.equal(read.state, "not-applicable");
  assert.equal(read.work, null);
  assert.equal(read.service, null);
  assert.ok(read.reason);
  assert.equal(diagnostics(checked, "missing-operation").some(finding => finding.row === read.key), false);
  assert.equal(operation(checked, "Magnet", "required").state, "completed");
});

test("an unknown intake branch cannot be silently excluded as a magnet or an already-read file", bounds, t => {
  const selected = action("open", { inputKind: "unknown", source: "unknown" });
  const scene = tape(selected);
  scene.scenario.captures.browser.mode = "partial";
  scene.browser = scene.browser.slice(0, 4);
  const checked = report(run(t, scene), 1, "missing branch selection must stay distinguishable from a positive exclusion");
  for (const key of ["A0.1", "Magnet"]) {
    const unresolved = operation(checked, key, "undecided");
    assert.ok(unresolved.reason);
    assert.equal(unresolved.service, null);
  }
});

test("retained setup alone cannot stand in for proof of a returned source or a completed connection", bounds, t => {
  const selected = action("open", { inputKind: "torrent", source: "retained", connection: "retained" });
  const scene = tape(selected, [record(10, "identity", { page, action: selected.action, revision: 1, source: "opaque-source" })]);
  const checked = report(run(t, scene), 1, "expected cache preparation is not a cache witness");
  for (const key of ["A2", "A4"]) {
    const state = operation(checked, key);
    assert.notEqual(state.state, "cached");
    assert.notEqual(state.applicability, "excluded");
    assert.equal(state.service, null);
  }
});

test("allocation positioning is not a required unbuffered seek report on the current producer pair", bounds, t => {
  const scene = seekWithAllocation();
  const allocationLine = scene.browser.findIndex(row => row.row === "B4.alloc") + 1;
  const checked = report(run(t, scene), 1, "released allocation evidence must not make an unobserved #601 report pass");
  const allocation = operation(checked, "B4.alloc");
  assert.ok(allocation.evidence.some(witness => witness.role === "browser" && witness.line === allocationLine));
  const sought = operation(checked, "B4.seek", "required");
  assert.equal(sought.identity.seekId, "explicit-seek");
  assert.equal(sought.state, "unknown");
  assert.equal(sought.service, null);
  assert.equal(sought.evidence.some(witness => witness.role === "browser" && witness.line === allocationLine), false);
  assert.equal(sought.reason, "blocked-by-version");
  const gap = missing(checked, "B4.seek");
  assert.equal(sought.producerIssue ?? gap.producerIssue ?? checked.inventory.rows.find(row => row.key === sought.key).producerIssue, 601);
  assert.notEqual(checked.verdict.readiness, "ready");
});

test("a retired numeric revision and an unobserved optional scope query have different dispositions", bounds, t => {
  const checked = report(run(t, normalTape()), 1, "P15 retirement must not absorb optional FrameScope evidence");
  const retired = operation(checked, "P15", "retired");
  assert.deepEqual([retired.state, retired.work, retired.service], ["not-applicable", null, null]);
  const scope = operation(checked, "FrameScope");
  assert.notEqual(scope.applicability, "retired");
  assert.notEqual(scope.applicability, "required", "no query was selected for this action");
  assert.ok(!allFindings(checked).some(finding => finding.row === "FrameScope" && finding.affects.includes("logging")));
  assert.notEqual(scope.state, "completed");
  assert.equal(scope.service, null);
});

function sessionRetryTape() {
  const selected = action();
  const fields = { row: "SessionRetry", op: "retired-retry", kind: "retry-timer", scope: scopeFor(selected), reason: "retry-timer" };
  return tape(selected, [record(10, "delivery-edge", { ...fields, phase: "queue", dueAt: 12 }),
    record(12, "delivery-edge", { ...fields, phase: "end", outcome: "success" })]);
}

test("a retired SessionRetry edge cannot masquerade as current schema evidence", bounds, t => {
  const scene = sessionRetryTape();
  const sameShape = { ...scene.browser[4], row: "PlaylistRetry" };
  assert.equal(validateActualTrace(sameShape), null, "timer queue shape remains valid apart from the retired row");
  assert.ok(validateActualTrace(scene.browser[4]), "retirement must not be reversed in the released wire validator");
  const checked = report(run(t, scene, { invalidWire: ["browser"] }), 2, "current typed capture must reject the retired wire row");
  assert.ok(diagnostics(checked, "invalid-input").length || diagnostics(checked, "unmapped-producer").length);
});

test("the published pre-retirement dictionary preserves a historical SessionRetry occurrence", bounds, t => {
  const scene = sessionRetryTape();
  scene.scenario.producerVersions = { proxy: "2.120.12", contract: "0.15.0", server: "0.78.1" };
  const checked = report(run(t, scene, { invalidWire: ["browser"] }), 1, "old valid timer evidence must not be rejected by the current dictionary");
  const retry = operation(checked, "SessionRetry");
  assert.notEqual(retry.applicability, "retired");
  assert.ok(retry.evidence.some(witness => witness.role === "browser" && witness.line === 5 && witness.owner === page));
  assert.equal(diagnostics(checked, "invalid-input").length, 0);
  assert.equal(diagnostics(checked, "unmapped-producer").some(finding => finding.row === "SessionRetry"), false);
});

test("an otherwise valid emitted process without an inventory role is exposed by the reverse map", bounds, t => {
  const selected = action();
  const common = { process: "P9", job: "unregistered-process", resource: "proxy-work" };
  const scene = tape(selected, [], { proxy: [
    record(910, "job", { ...common, phase: "start" }),
    record(911, "dependency", { jobOwner: proxyOwner, job: common.job, page, action: selected.action, revision: 1, phase: "attach" }),
    record(912, "job", { ...common, phase: "end", outcome: "success" })
  ] });
  const checked = report(run(t, scene), 1, "a schema-valid unseen process must not be silently mapped or ignored");
  const finding = diagnostics(checked, "unmapped-producer").find(item => item.source?.role === "proxy");
  assert.ok(finding);
  assert.equal(finding.source.line, 2);
  assert.equal(finding.source.owner, proxyOwner);
});

test("an empty paired capture is diagnostic, not equivalent to a closed stream", bounds, t => {
  const scene = normalTape();
  scene.browser = [];
  scene.proxy = [];
  const checked = report(run(t, scene), 1, "empty named streams must not be a successful replay");
  const gaps = diagnostics(checked, "missing-stream");
  assert.ok(gaps.length);
  assert.ok(gaps.every(finding => finding.source === null || finding.source.line === null));
  assert.equal(checked.actions[0].actual.outcome, "unknown");
});

for (const [failure, mutate, code] of [
  ["missing beginning", browser => browser.slice(1), "missing-capture-boundary"],
  ["dropped terminal tail", browser => browser.slice(0, -1), "truncated-stream"],
  ["hole below an intact high-water", browser => browser.filter(row => row.sequence !== 4), "truncated-stream"]
]) {
  test("a closed declaration exposes a " + failure, bounds, t => {
    const scene = normalTape();
    scene.browser = mutate(scene.browser);
    const checked = report(run(t, scene), 1, failure + " must not count as a complete stream");
    assert.ok(diagnostics(checked, code).some(finding =>
      finding.affects.includes("capture") && (finding.source?.owner === page || finding.identity?.owner === page)));
  });
}

test("a declared partial owner stays partial even if its available rows happen to close", bounds, t => {
  const scene = tape(action());
  scene.scenario.captures.browser.mode = "partial";
  for (const [rows, owner] of [[scene.browser, page], [scene.proxy, proxyOwner]]) {
    const begin = rows[0], end = rows.at(-1);
    assert.deepEqual([begin.incarnation, begin.event, begin.phase, begin.sequence], [owner, "stream", "begin", 1]);
    assert.deepEqual([end.incarnation, end.event, end.phase, end.highWater], [owner, "stream", "end", rows.length]);
    assert.ok(rows.every((row, i) => row.sequence === i + 1 && row.event !== "loss"));
  }
  const checked = report(run(t, scene), 1, "partial capture cannot become complete from a natural begin and end");
  assert.ok(diagnostics(checked, "missing-capture-boundary").some(finding =>
    refersTo(finding, page) && finding.affects.includes("capture")));
  assert.ok(!checked.diagnostics.some(finding => refersTo(finding, proxyOwner) && finding.affects.includes("capture")),
    "the separate, normally closed proxy must not be the source of a capture gap");
});

function witnessedWindow(scene) {
  scene.browser = scene.browser.slice(1, 6);
  scene.scenario.captures.browser = {
    format: "typed-v2",
    mode: "window",
    owners: [{
      incarnation: page,
      fromSequence: 2,
      throughSequence: 6,
      start: { role: "browser", line: 1, owner: page, sequence: 2 },
      end: { role: "browser", line: 5, owner: page, sequence: 6 }
    }]
  };
  return scene;
}

test("an independently bounded live window does not need a synthesized stream end", bounds, t => {
  const scene = windowWithIndependentReceipts();
  const result = run(t, scene);
  assert.ok(result.status === 0 || result.status === 1, "a bounded live window must be analyzed, not refused");
  const checked = report(result, result.status, "a true window accepts independent bounds without a stream end");
  assert.equal(diagnostics(checked, "missing-capture-boundary").some(finding => refersTo(finding, proxyOwner)), false);
  assert.equal(diagnostics(checked, "truncated-stream").some(finding => refersTo(finding, proxyOwner)), false);
  assert.equal(checked.actions[0].actual.outcome, "failed");
});

function refersTo(finding, owner) {
  return finding.source?.owner === owner || finding.identity?.owner === owner;
}

test("a negative cross-role observation is not an independent end watermark", bounds, t => {
  const scene = windowWithIndependentReceipts();
  const receipt = scene.browser[5];
  scene.browser[5] = { version: 2, producer: "browser", incarnation: page, sequence: receipt.sequence,
    at: receipt.at, event: "loss", reason: "capture-gap", owner: proxyOwner, count: 1 };
  const checked = report(run(t, scene), 1, "a negative observation with the same locator cannot attest the window");
  assert.ok(diagnostics(checked, "missing-capture-boundary").some(finding => refersTo(finding, proxyOwner)));
});

test("ordinary first and last rows cannot verify a self-declared window", bounds, t => {
  const scene = witnessedWindow(normalTape());
  const checked = report(run(t, scene), 1, "matching caller locators and contiguous rows do not witness capture bounds");
  assert.ok(diagnostics(checked, "missing-capture-boundary").some(finding => refersTo(finding, page)));
});

test("observed minimum and maximum sequences cannot replace a missing window boundary", bounds, t => {
  const scene = witnessedWindow(normalTape());
  Object.assign(scene.scenario.captures.browser.owners[0], { throughSequence: null, end: null });
  const checked = report(run(t, scene), 1, "a final retained line is not independent end-boundary evidence");
  assert.ok(diagnostics(checked, "missing-capture-boundary").length);
});

test("resequencing a trimmed window does not recreate its external endpoint", bounds, t => {
  const scene = windowWithIndependentReceipts();
  scene.proxy = [scene.proxy[1]].map(row => ({ ...row, sequence: 2 }));
  const capture = scene.scenario.captures.proxy.owners[0];
  capture.throughSequence = 2;
  const checked = report(run(t, scene), 1, "trimming and resequencing cannot repair the immutable original observations");
  assert.ok(diagnostics(checked, "missing-capture-boundary").some(finding => refersTo(finding, proxyOwner)));
});

test("a partial declaration does not upgrade merely because external receipts remain", bounds, t => {
  const scene = windowWithIndependentReceipts();
  scene.scenario.captures.proxy.mode = "partial";
  const checked = report(run(t, scene), 1, "metadata must not promote a partial capture into a complete window");
  assert.ok(checked.diagnostics.some(finding => finding.affects.includes("capture") && refersTo(finding, proxyOwner)));
});

test("capture loss in one owner does not give a different closed owner a capture gap", bounds, t => {
  const scene = tape(action(), [], { relay: [], proxy: [record(920, "loss", { reason: "capture-gap", count: 1 })] });
  const checked = report(run(t, scene), 1, "proxy loss must retain its scope despite the intact browser and relay streams");
  const gaps = checked.diagnostics.filter(finding => finding.affects.includes("capture"));
  assert.ok(gaps.some(finding => refersTo(finding, proxyOwner)));
  assert.ok(!gaps.some(finding => refersTo(finding, page) || refersTo(finding, relayOwner)));
});

test("relay evidence keeps its own role and is not borrowed from the proxy capture", bounds, t => {
  const scene = tape(action("open", { connection: "new" }), [], { relay: [
    record(610, "opening-witness", { row: "Signal", phase: "signal-forward", link: "relay-link" })
  ] });
  assert.equal(scene.scenario.captures.relay.owners[0].incarnation, relayOwner);
  const wrapped = "\n" + "[wait-trace] " + JSON.stringify(scene.relay[0]) + "\n" +
    JSON.stringify({ msg: "[wait-trace] " + JSON.stringify(scene.relay[1]) }) + "\n" +
    "[wait-trace] " + JSON.stringify(scene.relay[2]) + "\n";
  const result = run(t, scene, { files: { relay: wrapped } });
  assert.ok(result.status === 0 || result.status === 1, "marker and sink-wrapped relay capture must be admitted");
  const checked = report(result, result.status, "the owner and sequence of a wrapped relay record survive extraction");
  assert.equal(diagnostics(checked, "invalid-input").length, 0);
  assert.equal(diagnostics(checked, "missing-stream").some(finding => finding.identity?.owner === relayOwner), false);
});

test("exact duplicate wire identity is idempotent and owner sequencing survives file reversal", bounds, t => {
  const scene = fileOpening();
  const original = report(run(t, scene), 1, "canonical source tape must produce a stable report");
  const variant = { ...scene, browser: [...scene.browser].reverse().concat(structuredClone(scene.browser[5])),
    proxy: [...scene.proxy].reverse() };
  const duplicate = report(run(t, variant), 1, "file ordering and an exact repeat do not create lifecycle or capture errors");
  assert.deepEqual(duplicate.verdict, original.verdict);
  assert.deepEqual(duplicate.coverage, original.coverage);
  assert.equal(duplicate.actions[0].actual.outcome, original.actions[0].actual.outcome);
  for (const code of ["duplicate-counter", "invalid-order", "truncated-stream", "missing-capture-boundary"]) {
    assert.equal(diagnostics(duplicate, code).length, diagnostics(original, code).length, code);
  }
  assert.ok(duplicate.diagnostics.some(finding => finding.code.includes("duplicate")), "an idempotent record repeat is still reported");
});

test("a conflicting duplicate is not resolved by first-arrival order", bounds, t => {
  const scene = normalTape();
  const prior = scene.browser[1];
  scene.browser.push({ ...prior, originAt: prior.originAt + 1 });
  const result = run(t, scene);
  assert.ok(result.status === 1 || result.status === 2, "same owner/sequence with different facts must be refused");
  const checked = report(result, result.status, "the duplicate conflict must be actionable");
  assert.ok(checked.diagnostics.some(finding => finding.source?.owner === page &&
    (finding.source?.sequence === prior.sequence || finding.identity?.owner === page)));
  assert.notEqual(checked.verdict.logging, "complete");
});

test("a valid terminal record that precedes its begin is contradictory evidence, not malformed usage", bounds, t => {
  const selected = action();
  const scene = tape(selected);
  const facts = actionFacts(selected);
  const end = { ...facts[3], at: 2, endedAt: 2 };
  scene.browser = stream("browser", page, [facts[0], end, facts[1], facts[2], facts[4]]);
  const checked = report(run(t, scene), 1, "well-formed events with an impossible lifecycle must exit incomplete");
  assert.ok(diagnostics(checked, "invalid-order").length);
});

const credential = "synthetic-password-never-display";
const media = "https://private.example.test/opaque-media-with-secret";
const identifier = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const malformedCases = [
  ["malformed manifest JSON", { scenario: "{x" }, "scenario", null],
  ["malformed NDJSON", { browser: "\n\n{\"private\":" + credential }, "browser", 3],
  ["malformed marker JSON", { browser: "\n\n[wait-trace] {\"private\":" + credential }, "browser", 3],
  ["malformed sink marker", { browser: "\n\n" + JSON.stringify({ msg: "[wait-trace] {" + credential }) }, "browser", 3],
  ["malformed UTF-8 bytes", { browser: Buffer.concat([Buffer.from("\n\n[wait-trace] "), Buffer.from([0xc3, 0x28])]) }, "browser", 3]
];

for (const [failure, files, role, line] of malformedCases) {
  test(failure + " has an invalid-input result and never echoes content", bounds, t => {
    const checked = report(run(t, normalTape(), { files, privateMarkers: [credential] }), 2,
      failure + " must be refused, not silently skipped");
    const findings = diagnostics(checked, "invalid-input");
    assert.ok(findings.length);
    if (role !== "scenario") assert.ok(findings.some(finding => finding.source?.role === role && finding.source.line === line));
  });
}

for (const [failure, mutate, field] of [
  ["unsupported wire version", row => ({ ...row, version: 99 }), "version"],
  ["wrong-role producer", row => ({ ...row, producer: "proxy", incarnation: proxyOwner }), "producer"],
  ["unrecognized event family", row => ({ ...row, event: "invented-event" }), "event"],
  ["prohibited fields and payloads", row => ({ ...row, credential, url: media, infoHash: identifier }), null],
  ["unsafe magic property", row => ({ ...row, ["__proto__"]: { secret: credential } }), "__proto__"]
]) {
  test(failure + " is rejected with a safe physical input locator", bounds, t => {
    const scene = normalTape();
    scene.browser[0] = mutate(scene.browser[0]);
    const checked = report(run(t, scene, { invalidWire: ["browser"], privateMarkers: [credential, media, identifier] }), 2,
      failure + " must not be accepted as evidence");
    const findings = diagnostics(checked, "invalid-input");
    assert.ok(findings.some(finding => finding.source?.role === "browser" && finding.source.line === 1));
    if (field && failure !== "unsafe magic property" && failure !== "unrecognized event family") {
      assert.ok(findings.some(finding => finding.field === field), field + " should identify the rejected contract field");
    }
  });
}

for (const [failure, mutate] of [
  ["unknown manifest version", value => { value.version = 2; }],
  ["zero file count", value => { value.actions[0].setup.fileCount = 0; }],
  ["negative media target", value => { value.actions[0].setup.targetSeconds = -1; }],
  ["fictional completion or duration", value => { value.actions[0].setup.expectedVerdict = "complete"; value.actions[0].setup.durationMs = 0; }]
]) {
  test("the scenario rejects " + failure, bounds, t => {
    const scene = normalTape();
    mutate(scene.scenario);
    const checked = report(run(t, scene), 2, failure + " cannot be trusted as scenario input");
    assert.ok(diagnostics(checked, "invalid-input").length);
  });
}

for (const [failure, flags] of [
  ["unknown flag", ["--not-a-checker-flag"]],
  ["unpaired page", ["--page", page]],
  ["unpaired action", ["--action", "inventory-action"]],
  ["zero record bound", ["--max-records", "0"]],
  ["fractional record bound", ["--max-records", "1.5"]],
  ["unsafe record bound", ["--max-records", "9007199254740992"]],
  ["attempt to raise the built-in bound", ["--max-records", "9007199254740991"]]
]) {
  test("invalid usage exits 2 for " + failure, bounds, t => {
    const result = run(t, normalTape(), { flags });
    assert.equal(result.status, 2, failure + " must be refused before analysis");
    if (result.report) {
      assert.ok(diagnostics(report(result, 2, failure), "invalid-input").length);
    } else if (failure === "fractional record bound") {
      assert.match(result.stderr, /invalid-input|positive.integer/i, "fractional arguments cannot be rounded and treated as an exhaustion");
    }
  });
}

test("a selector requires and uses both page and action even when action names repeat", bounds, t => {
  const scene = normalTape();
  const first = scene.scenario.actions[0];
  const second = action("open", {}, first.action, "another-page");
  scene.scenario.actions.push(second);
  scene.scenario.captures.browser.owners.push({ incarnation: second.page });
  scene.browser.push(...stream("browser", second.page, actionFacts(second)));
  const all = report(run(t, scene), 1, "same-named actions count per page by default");
  assert.deepEqual(all.actions.map(entry => entry.page).sort(), [second.page, first.page].sort());
  const selected = report(run(t, scene, { flags: ["--page", second.page, "--action", second.action] }), 1,
    "paired selectors must select the exact scoped action");
  assert.deepEqual(selected.actions.map(entry => [entry.page, entry.action]), [[second.page, second.action]]);
});

test("a lowered record bound admits its exact boundary and refuses the very next record", bounds, t => {
  const scene = normalTape();
  const max = scene.browser.length + scene.proxy.length;
  const admitted = report(run(t, scene, { flags: ["--max-records", String(max)] }), 1, "the exact record bound is inclusive");
  assert.equal(diagnostics(admitted, "limit-exceeded").length, 0);
  const refused = report(run(t, scene, { flags: ["--max-records", String(max - 1)] }), 2,
    "a record just beyond the bound cannot become a successful prefix");
  assert.ok(diagnostics(refused, "limit-exceeded").length);
});

test("one is a valid lowered record bound, distinct from a usage error", bounds, t => {
  const scene = normalTape();
  scene.browser = scene.browser.slice(0, 1);
  scene.proxy = [];
  const checked = report(run(t, scene, { flags: ["--max-records", "1"] }), 1, "one record at the minimum limit can be analyzed");
  assert.equal(diagnostics(checked, "limit-exceeded").length, 0);
});

test("a single oversized marker line is refused without displaying any of it", bounds, t => {
  const line = "[wait-trace] " + JSON.stringify({ private: credential.repeat(MAX_ACTUAL_TRACE_BYTES) });
  const refused = report(run(t, normalTape(), { files: { browser: line }, privateMarkers: [credential] }), 2,
    "oversized input must hit a byte bound before it can be treated as a normal trace line");
  assert.ok(diagnostics(refused, "limit-exceeded").length);
});

test("the checker accepts local regular input files only", bounds, t => {
  const scene = normalTape();
  if (!existsSync(script)) assert.fail("non-regular inputs must exit invalid through the offline checker");
  const dir = mkdtempSync(join(tmpdir(), "first-frame-regular-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const scenario = join(dir, "scenario.json");
  const proxy = join(dir, "proxy.ndjson");
  writeFileSync(scenario, JSON.stringify(scene.scenario));
  writeFileSync(proxy, ndjson(scene.proxy));
  const child = spawnSync(process.execPath, ["--require", refusal, script, "--scenario", scenario, "--browser", dir, "--proxy", proxy], {
    encoding: "utf8", timeout: 2500
  });
  assert.ifError(child.error);
  assert.equal(child.status, 2, "a directory is not a regular capture file");
});

function assertCoverage(coverage) {
  assert.equal(coverage.all.denominator, 179);
  assert.equal(coverage.work.denominator, 117);
  for (const name of ["all", "work", "applicable"]) {
    const population = coverage[name];
    assert.ok(Number.isInteger(population.denominator) && population.denominator >= 0);
    for (const axis of axes) {
      const bucket = population[axis];
      assert.deepEqual(Object.keys(bucket.counts).sort(), [...strata].sort(), name + "/" + axis);
      const numbers = Object.values(bucket.counts);
      assert.ok(numbers.every(count => Number.isInteger(count) && count >= 0), name + "/" + axis);
      assert.equal(numbers.reduce((sum, count) => sum + count, 0), population.denominator, name + "/" + axis);
      assert.equal(bucket.missing.length, bucket.counts.missing, name + "/" + axis);
      assert.equal(new Set(bucket.missing).size, bucket.missing.length, name + "/" + axis);
    }
  }
}

test("the four coverage axes retain historical denominators and split retirement from missing evidence", bounds, t => {
  const empty = normalTape();
  empty.browser = [];
  empty.proxy = [];
  for (const scene of [empty, fileOpening(false), fileOpening()]) {
    const checked = report(run(t, scene), 1, "coverage must not use event or produced-job counts as its denominator");
    assertCoverage(checked.coverage);
    for (const axis of axes) {
      assert.equal(checked.coverage.all[axis].counts.retired, 2, axis + " must retain P15 and historical SessionRetry");
      assert.equal(checked.coverage.work[axis].counts.retired, 1, axis + " must retain historical W SessionRetry");
      assert.equal(checked.coverage.all[axis].missing.includes("P15"), false);
      assert.equal(checked.coverage.work[axis].missing.includes("SessionRetry"), false);
    }
  }
});

test("observing and completing an unmeasurable read improves logging but cannot manufacture a calculation", bounds, t => {
  const missingRead = report(run(t, fileOpening(false)), 1, "the missing read is a logging gap");
  const observed = report(run(t, fileOpening()), 1, "an observed read with unavailable device service is not missing");
  const read = operation(observed, "A0.1", "required");
  assert.equal(read.state, "completed");
  assert.equal(read.service, null);
  assert.ok(read.evidence.some(witness => witness.role === "browser" && witness.line !== null));
  assert.ok(missingRead.coverage.work.logging.missing.includes("A0.1"));
  assert.equal(observed.coverage.work.logging.missing.includes("A0.1"), false);
  assert.ok(observed.coverage.work.logging.counts.full > missingRead.coverage.work.logging.counts.full);
  assert.equal(observed.coverage.work.measurement.counts.full, missingRead.coverage.work.measurement.counts.full);
  assert.ok(observed.coverage.work.measurement.counts.unavailable > missingRead.coverage.work.measurement.counts.unavailable);
  assert.equal(observed.coverage.work.calculation.counts.full, missingRead.coverage.work.calculation.counts.full);
  assert.equal(observed.coverage.work.integration.counts.full, missingRead.coverage.work.integration.counts.full);
  assert.notEqual(observed.verdict.readiness, "ready");
  assert.equal(observed.actions[0].actual.outcome, "failed");
});

test("an explicit cancellation before any due acquisition can be complete without a numerical result", bounds, t => {
  const selected = action("open", { controls: ["cancel"] });
  const scene = tape(selected);
  scene.browser = stream("browser", page, actionFacts(selected, [], "cancelled", 2));
  const checked = report(run(t, scene), 0, "an independently witnessed immediate cancellation is an outcome, not corruption");
  assert.equal(checked.actions[0].actual.outcome, "cancelled");
  assert.equal(checked.verdict.readiness, "unavailable");
  for (const key of ["S0", "C1.4"]) {
    assert.ok(!checked.actions[0].actual.operations.some(row => row.key === key && row.applicability === "required"),
      "pre-acquisition cancellation cannot independently activate " + key);
  }
});

test("a confirmed absent soundtrack excludes separate audio delivery but a selected separate soundtrack does not", bounds, t => {
  const absent = seekWithAllocation({ audio: "none" });
  const separate = seekWithAllocation({ audio: "separate" });
  for (const scene of [absent, separate]) {
    const selected = scene.scenario.actions[0];
    const scope = scopeFor(selected, "explicit-seek");
    const facts = scene.browser.slice(4, -3).map(({ version: _version, producer: _producer,
      incarnation: _incarnation, sequence: _sequence, ...row }) => row);
    scene.browser = stream("browser", page, actionFacts(selected, [
      ...facts,
      record(20, "delivery-edge", { row: "B5", op: "parsed-level", kind: "parse-playlist",
        phase: "end", scope, outcome: "success" }),
      record(30, "delivery-edge", { row: "B11", op: "media-metadata", kind: "metadata",
        phase: "ready", scope, readyState: 1, width: 640, height: 360 })
    ], "success"));
  }
  const videoOnly = report(run(t, absent), 1, "the owner-reported no-audio path excludes a separate rendition");
  const both = report(run(t, separate), 1, "a selected separate soundtrack remains a dependency when its records are absent");
  const skipped = operation(videoOnly, "B6.a.p", "excluded");
  assert.deepEqual([skipped.state, skipped.work, skipped.service], ["not-applicable", null, null]);
  const required = operation(both, "B6.a.p", "required");
  assert.equal(required.state, "unknown");
  missing(both, "B6.a.p");
});

test("a valid typed record at the wire byte limit is not treated as an oversized sink line", bounds, t => {
  const long = "x".repeat(128);
  const scene = normalTape();
  const near = { ...scene.proxy[1], event: "opening-link", row: "P4.1", op: long, resource: long, edge: long,
    phase: "attach", scope: { page: long, action: long, revision: 1, generation: long, consumer: long },
    request: long, peer: long, file: long, output: long, selection: long, segment: 0,
    role: "required", mapRevision: 1000000000, pass: 10 };
  delete near.count;
  delete near.reason;
  const bytesBefore = Buffer.byteLength(JSON.stringify(near));
  near.peer = long.slice(0, MAX_ACTUAL_TRACE_BYTES - bytesBefore + near.peer.length);
  assert.equal(Buffer.byteLength(JSON.stringify(near)), MAX_ACTUAL_TRACE_BYTES);
  assert.equal(validateActualTrace(near), null);
  scene.proxy[1] = near;
  const accepted = report(run(t, scene), 1, "wire limit includes the exact boundary");
  assert.equal(diagnostics(accepted, "limit-exceeded").length, 0);
  assert.equal(diagnostics(accepted, "invalid-input").length, 0);
  const oversized = { ...near, peer: near.peer + "x" };
  assert.equal(Buffer.byteLength(JSON.stringify(oversized)), MAX_ACTUAL_TRACE_BYTES + 1);
  assert.equal(validateActualTrace(oversized)?.reason, "size");
  scene.proxy[1] = oversized;
  const refused = report(run(t, scene, { invalidWire: ["proxy"] }), 2, "one byte over the wire limit cannot be accepted");
  assert.ok(diagnostics(refused, "limit-exceeded").length || diagnostics(refused, "invalid-input").length);
});

function sparseText(entries) {
  const lines = Array.from({ length: Math.max(0, ...Object.keys(entries).map(Number)) }, () => "");
  for (const [line, value] of Object.entries(entries)) lines[Number(line) - 1] = value;
  return lines.join("\n") + "\n";
}

function archivalInput(name) {
  const { scenario, browser, proxy } = archives[name];
  return { scenario: structuredClone(scenario), files: { browser: sparseText(browser), proxy: sparseText(proxy) } };
}

function historicalFrame(checked, line, revision) {
  const selected = checked.actions[0];
  const observed = selected.actual.operations.find(op => op.identity?.revision === revision && op.evidence.some(witness =>
    witness.role === "browser" && witness.line === line && witness.owner == null && witness.sequence == null));
  assert.ok(observed, `historical browser:${line} revision ${revision} must retain its actual observation without a typed owner`);
  assert.notEqual(observed.identity.owner, selected.page, "an archival basename is not a producer incarnation");
}

for (const [name, malformed, endpoint] of [["262-synthetic", [260, 280], 1577], ["262-boundary", [260, 274], 1693]]) {
  test(`${name} diagnoses every original truncated wrapper at its unchanged physical line`, bounds, t => {
    const { scenario, files } = archivalInput(name);
    const selected = scenario.actions[1];
    const result = run(t, { scenario }, { files, flags: ["--page", selected.page, "--action", selected.action] });
    assert.ok(result.status === 1 || result.status === 2, "the incomplete archived wrappers never produce exit 0");
    const checked = report(result, result.status, "both historical malformed wrappers must be diagnosed, not repaired or ignored");
    assert.equal(diagnostics(checked, "limit-exceeded").length, 0);
    for (const line of malformed) {
      assert.ok(allFindings(checked).some(finding => (finding.code === "invalid-input" || /malform|truncat/.test(finding.code)) &&
        finding.source?.role === "browser" && finding.source.line === line), `archive ${name} browser:${line}`);
    }
    if (result.status === 1) {
      assert.deepEqual(checked.actions.map(({ page: scope, action: id }) => [scope, id]), [[selected.page, selected.action]]);
      historicalFrame(checked, endpoint, 0);
      assert.notEqual(checked.verdict.readiness, "ready");
    }
  });
}

test("the #263 browser basename selects the recorded historical action and preserves its observed revision and locator", bounds, t => {
  const { scenario, files } = archivalInput("263-run7");
  for (const [index, endpoint, revision] of [[0, 194, 4], [1, 500, 0]]) {
    const selected = scenario.actions[index];
    const checked = report(run(t, { scenario }, { files, flags: ["--page", selected.page, "--action", selected.action] }), 1,
      "archived endpoint observations are accepted without upgrading the paired partial capture");
    assert.deepEqual(checked.actions.map(({ page: scope, action: id }) => [scope, id]), [[selected.page, selected.action]]);
    historicalFrame(checked, endpoint, revision);
    assert.equal(diagnostics(checked, "invalid-input").length, 0);
    assert.notEqual(checked.verdict.readiness, "ready");
  }
});

test("v1 action observations cannot borrow v2 stream boundaries to become a typed intent or terminal", bounds, t => {
  const selected = action("seek", {}, "frame-2");
  const scene = tape(selected);
  const wrapper = archives["262-synthetic"].browser[1579];
  assert.equal(JSON.parse(wrapper.slice(wrapper.indexOf("{")).trim()).action.id, selected.action);
  const wrapped = ndjson([scene.browser[0]]) + wrapper + "\n" + ndjson([{ ...scene.browser.at(-1), sequence: 2, highWater: 2 }]);
  const result = run(t, scene, { files: { browser: wrapped } });
  assert.ok(result.status === 1 || result.status === 2, "mixing wire generations cannot certify a complete action");
  const checked = report(result, result.status, "v1 evidence remains a historical observation, not current typed proof");
  if (result.status === 1) {
    const actual = checked.actions[0].actual;
    assert.equal(actual.outcome, "unknown");
    assert.equal(actual.originAt, null);
    assert.equal(actual.terminal, null);
  }
});

test("legacy physical sizes are admitted before an explicitly lowered record budget is enforced", bounds, t => {
  const capture = archives["262-synthetic"];
  const scenario = structuredClone(capture.scenario);
  const browser = sparseText(Object.fromEntries([1576, 1577, 1578, 1579, 1581].map(line => [line, capture.browser[line]])));
  const files = { browser };
  const worker = archives["262-synthetic"].proxy[1];
  const main = archives["262-synthetic"].proxy[3];
  const prefix = "[proxy-client] [13:19:49.601] playback readiness ";
  const retainedLength = 45081;
  const longUnselected = prefix + " ".repeat(retainedLength - Buffer.byteLength(prefix));
  const many = Array.from({ length: 7056 }, (_, index) => index % 2 ? worker : main);
  const proxy = `${longUnselected}\n${many.join("\n")}\n${"\n".repeat(8568 - many.length - 1)}`;
  assert.equal(Buffer.byteLength(longUnselected), retainedLength);
  assert.equal(proxy.split("\n").length - 1, 8568);
  const selected = scenario.actions[1];
  const flags = ["--page", selected.page, "--action", selected.action];
  const checked = report(run(t, { scenario }, { files: { ...files, proxy }, flags }), 1,
    "physical proxy size and its valid historical records fit the retained format rather than the typed bound");
  assert.equal(diagnostics(checked, "limit-exceeded").length, 0);
  assert.equal(diagnostics(checked, "invalid-input").length, 0);
  historicalFrame(checked, 1577, 0);
  const limited = report(run(t, { scenario }, { files: { ...files, proxy }, flags: [...flags, "--max-records", "4096"] }), 2,
    "an explicitly lowered bound refuses the same input without a successful prefix");
  assert.ok(diagnostics(limited, "limit-exceeded").length);
});

test("the route, not the decoder itself, makes address decoding due only for a torrent address payload", bounds, t => {
  const routes = [
    ["address-payload", "torrent", "required"], ["local-file", "torrent", "excluded"],
    ["magnet-url", "magnet", "excluded"], ["unknown", "torrent", "undecided"]
  ];
  for (const [inputRoute, inputKind, expected] of routes) {
    const scene = inputKind === "magnet" ? magnetOpening() : fileOpening();
    Object.assign(scene.scenario.actions[0].setup, { inputRoute });
    assert.ok(scene.browser.every(row => row.row !== "A0.0"));
    const checked = report(run(t, scene), 1, `${inputRoute} requires its actual address-decoder disposition`);
    assert.equal(operation(checked, "A0.0", expected).service, null);
    if (expected === "required") missing(checked, "A0.0");
  }
});

test("a changed position actually adopted during allocation keeps B4.alloc required after its whole family disappears", bounds, t => {
  const full = allocationRestatement();
  const deleted = allocationRestatement({ restated: false });
  const steady = allocationRestatement({ changed: false, restated: false });
  for (const rows of [deleted.browser, deleted.proxy]) {
    assert.ok(rows.every(row => row.row !== "B4.alloc"));
    assert.equal(rows.at(-1).highWater, rows.length);
    assert.ok(rows.every((row, i) => row.sequence === i + 1));
  }
  const browserDispatch = scene => scene.browser.find(row => row.row === "B1" && row.phase === "dispatch");
  const anchor = browserDispatch(deleted);
  const witnessed = full.browser.find(row => row.row === "B4.alloc" && row.kind === "allocation-seek");
  assert.deepEqual(anchor, browserDispatch(full), "deleting B4.alloc leaves its B1 witness intact");
  assert.deepEqual(anchor.predecessor, { owner: witnessed.incarnation, sequence: witnessed.sequence, op: witnessed.op, phase: witnessed.phase });
  assert.deepEqual(anchor.scope, witnessed.scope);
  const retained = report(run(t, full), 1, "the actual allocated-position evidence retains the independent changed report scope");
  assert.ok(operation(retained, "B4.alloc", "required").evidence.some(witness => witness.role === "browser" &&
    witness.owner === witnessed.incarnation && witness.sequence === witnessed.sequence));
  const removed = report(run(t, deleted), 1, "the surviving browser B1 predecessor makes the missing allocation operation due");
  const due = operation(removed, "B4.alloc", "required");
  assert.deepEqual([due.state, due.reason], ["unknown", "missing-operation"]);
  const gap = missing(removed, "B4.alloc");
  for (const [key, value] of Object.entries(anchor.scope)) assert.equal(gap.identity[key], value, key);
  assert.deepEqual([gap.source.role, gap.source.owner, gap.source.sequence, deleted.browser[gap.source.line - 1]],
    ["browser", anchor.incarnation, anchor.sequence, anchor], "the gap is traced to the actual surviving browser allocation dispatch");
  const unchanged = report(run(t, steady), 1, "a positively witnessed unchanged scope is the independent negative restatement decision");
  assert.equal(operation(unchanged, "B4.alloc", "excluded").state, "not-applicable");
});

test("a due open stage without its own terminal remains a gap after explicit playback failure", bounds, t => {
  const scene = fileOpening();
  const unclosed = scene.browser.filter(row => row.row !== "A0.1" || !["end", "satisfy"].includes(row.phase));
  scene.browser = unclosed.map((row, i) => ({ ...row, sequence: i + 1,
    ...(row.highWater === undefined ? {} : { highWater: unclosed.length }) }));
  const checked = report(run(t, scene), 1, "a playback-failed outcome must not close an independent open operation");
  assert.equal(checked.actions[0].actual.outcome, "failed");
  const read = operation(checked, "A0.1", "required");
  assert.ok(!["failed", "completed"].includes(read.state));
  assert.ok(allFindings(checked).some(finding => finding.code === "missing-terminal" && finding.row === read.key && finding.affects.includes("logging")));
});

test("an exact deferred FrameScope query with a reasoned unknown has logging without a numeric result", bounds, t => {
  const answered = admitted(run(t, frameScopeQuery()), "the released exact matching query and answer are admissible evidence");
  const unanswered = report(run(t, frameScopeQuery({ answer: false })), 1, "a sent query alone does not log its answer");
  const nonQuery = admitted(run(t, frameScopeQuery({ query: false })), "an ordinary request clock does not select an optional FrameScope query");
  const observed = operation(answered, "FrameScope", "required");
  assert.equal(observed.state, "unknown");
  assert.equal(observed.reason, "not-observed");
  assert.deepEqual([observed.work, observed.service], [null, null]);
  assert.ok(observed.evidence.some(witness => witness.role === "browser" && witness.line === 7));
  assert.equal(operation(unanswered, "FrameScope", "required").state, "unknown");
  assert.notEqual(operation(nonQuery, "FrameScope").applicability, "required");
  assert.ok(!allFindings(answered).some(finding => finding.row === "FrameScope" && finding.affects.includes("logging") &&
    ["missing-operation", "missing-terminal"].includes(finding.code)));
  for (const checked of [answered, unanswered, nonQuery]) {
    assertCoverage(checked.coverage);
    const requires = checked.actions[0].actual.operations.filter(op => op.applicability === "required");
    assert.equal(checked.coverage.applicable.denominator, requires.length);
  }
  assert.equal(answered.coverage.applicable.denominator, unanswered.coverage.applicable.denominator);
  assert.ok(answered.coverage.applicable.logging.counts.full > unanswered.coverage.applicable.logging.counts.full);
  for (const axis of ["measurement", "calculation"]) {
    assert.equal(answered.coverage.applicable[axis].counts.full, unanswered.coverage.applicable[axis].counts.full);
    assert.ok(answered.coverage.applicable[axis].counts.unavailable > unanswered.coverage.applicable[axis].counts.unavailable);
  }
  assert.notEqual(answered.verdict.readiness, "ready");
});

function blockedVersion(checked, key) {
  const due = operation(checked, key, "required");
  assert.deepEqual([due.state, due.reason, due.work, due.service], ["unknown", "blocked-by-version", null, null]);
  const finding = allFindings(checked).find(gap => gap.row === key && gap.affects.includes("logging"));
  assert.ok(finding, key + " must produce a logging gap");
  assert.equal(due.producerIssue ?? finding.producerIssue ?? checked.inventory.rows.find(row => row.key === key).producerIssue, 601);
}

test("a due readiness request without #601 is blocked by its producer version", bounds, t => {
  const selected = action("open", { route: "hls", source: "cold" });
  const scope = scopeFor(selected);
  const request = "readiness-poll";
  const scene = tape(selected, [
    record(5, "delivery-edge", { row: "B1", op: "allocated", kind: "allocation", phase: "end", scope, request: "allocation", outcome: "success", output: "output" }),
    record(10, "delivery-edge", { row: "B2", op: "poll", kind: "progress-poll", phase: "dispatch", scope, request }),
    record(10, "identity", { page, action: selected.action, revision: 1, seekId: null, request, frameScope: request }),
    record(16, "delivery-edge", { row: "B2", op: "poll", kind: "progress-adopted", phase: "end", scope, request, outcome: "success" })
  ]);
  const previous = report(run(t, scene), 1, "a successful progress transport does not supply the required producer readiness evidence");
  blockedVersion(previous, "P14");
});

test("scoped overlay publication cannot fill the missing #601 visibility or render", bounds, t => {
  const selected = action("open", { route: "hls" });
  const scene = tape(selected, [record(10, "identity", { page, action: selected.action, revision: 1, overlaySequence: 11 })]);
  const checked = report(run(t, scene), 1, "exact wait-overlay ownership makes the waiting visibility/render boundary due but does not measure it");
  blockedVersion(checked, "Visibility");
  blockedVersion(checked, "Render");
});

test("released Recovery remains observed even when its distinct downstream #601 seek report is missing", bounds, t => {
  const scene = seekWithAllocation();
  const selected = scene.scenario.actions[0];
  selected.setup.controls.push("reconnect");
  const deliveryScope = scopeFor(selected, "explicit-seek");
  const { seekId: _seekId, ...scope } = deliveryScope;
  const fields = { row: "Recovery", op: "try-next-connection", resource: "page-thread" };
  const link = { ...fields, scope, edge: "retry-demand", attempt: "opening-attempt" };
  const retry = { ...fields, attempt: "opening-attempt", reason: "connect-failed" };
  const prior = scene.browser.slice(4, -3).map(({ version: _version, producer: _producer,
    incarnation: _incarnation, sequence: _sequence, ...fields }) => fields);
  scene.browser = stream("browser", page, actionFacts(selected, [
    ...prior,
    record(15, "delivery-edge", { row: "B1", op: "allocation-refused", kind: "allocation", phase: "end",
      scope: deliveryScope, request: "denied-request", outcome: "refused", reason: "transport-lost" }),
    record(16, "opening-op", { ...fields, phase: "start" }),
    record(16, "opening-link", { ...link, phase: "attach" }),
    record(17, "opening-retry", { ...retry, phase: "arm" }),
    record(18, "opening-retry", { ...retry, phase: "wake" }),
    record(19, "opening-retry", { ...retry, phase: "dispatch" }),
    record(20, "opening-op", { ...fields, phase: "end", outcome: "success" }),
    record(20, "opening-link", { ...link, phase: "satisfy" })
  ]));
  const checked = report(run(t, scene), 1, "the released restart work and absent readiness/release evidence are separate obligations");
  const recovery = operation(checked, "Recovery", "required");
  assert.equal(recovery.state, "completed");
  assert.ok(recovery.evidence.some(witness => witness.role === "browser" && scene.browser[witness.line - 1]?.row === "Recovery"));
  blockedVersion(checked, "B4.seek");
});

test("reversing conflicting outcomes cannot change the reported action or provide a terminal", bounds, t => {
  const selected = action();
  const scene = tape(selected);
  const end = scene.browser.find(row => row.event === "action" && row.phase === "end");
  const variant = { ...end, outcome: "cancelled" };
  const prefix = scene.browser.slice(0, end.sequence - 1);
  const originalHighWater = scene.browser.at(-1);
  const conflicts = [];
  for (const pair of [[end, variant], [variant, end]]) {
    scene.browser = [...prefix, ...pair, { ...originalHighWater, sequence: end.sequence + 1, highWater: end.sequence + 1 }];
    const result = run(t, scene);
    assert.ok(result.status === 1 || result.status === 2, "disagreement must not become a complete playback outcome");
    const checked = report(result, result.status, "each order must reject the disputed browser terminal");
    for (const actionEntry of checked.actions) {
      assert.equal(actionEntry.actual.outcome, "unknown");
      assert.equal(actionEntry.actual.terminal, null);
    }
    const findings = allFindings(checked).filter(gap => gap.source?.owner === page && gap.source.sequence === end.sequence);
    assert.ok(findings.length, "the conflict names its disputed owner and sequence");
    conflicts.push(findings.map(({ code, row, field }) => [code, row, field]));
  }
  assert.deepEqual(conflicts[0], conflicts[1], "source ordering does not choose a different conflict or evidence winner");
});

test("malformed bytes cannot be replaced inside otherwise valid JSON before trace validation", bounds, t => {
  const scene = normalTape();
  const marker = "UTF8-SENTINEL";
  const wrapped = JSON.stringify({ logger: marker, msg: "[wait-trace] " + JSON.stringify(scene.browser[0]) });
  const rest = "\n" + ndjson(scene.browser.slice(1));
  const good = report(run(t, scene, { files: { browser: wrapped + rest } }), 1, "the same JSON sink record with normal bytes is admitted");
  assert.equal(diagnostics(good, "invalid-input").length, 0);
  const [before, after] = wrapped.split(marker);
  const malformed = Buffer.concat([Buffer.from(before), Buffer.from([0xc3, 0x28]), Buffer.from(after + rest)]);
  const lossy = JSON.parse(malformed.toString("utf8").split("\n")[0]);
  assert.match(lossy.logger, /\uFFFD/);
  assert.equal(validateActualTrace(JSON.parse(lossy.msg.slice("[wait-trace] ".length))), null);
  const checked = report(run(t, scene, { files: { browser: malformed } }), 2,
    "fatal UTF-8 validation rejects bytes even when replacement would leave valid JSON and a valid trace payload");
  assert.ok(diagnostics(checked, "invalid-input").some(finding => finding.source?.role === "browser" && finding.source.line === 1));
});

test("pair filtering on an unchanged page does not keep every action on that page", bounds, t => {
  const first = action();
  const second = action("open", {}, "later-action");
  const scene = tape(first, [], { proxy: [record(920, "loss", { reason: "capture-gap", count: 1 })] });
  const later = actionFacts(second).map(row => ({ ...row, at: row.at + 50,
    ...(row.originAt === undefined ? {} : { originAt: row.originAt + 50 }),
    ...(row.endedAt === undefined ? {} : { endedAt: row.endedAt + 50 }),
    ...(row.input === undefined ? {} : { input: "viewer-intent-later" }) }));
  scene.scenario.actions.push(second);
  scene.browser = stream("browser", page, [...actionFacts(first), ...later], 1, 100);
  const all = report(run(t, scene), 1, "both distinct actions exist on this browser incarnation");
  assert.deepEqual(all.actions.map(entry => entry.action).sort(), [first.action, second.action].sort());
  const one = report(run(t, scene, { flags: ["--page", page, "--action", second.action] }), 1,
    "the action filter is not just a page filter");
  assert.deepEqual(one.actions.map(entry => [entry.page, entry.action]), [[page, second.action]]);
});
