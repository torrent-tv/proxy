import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { validateActualTrace } from "../../contract/actual-trace.js";
import { scene } from "./fixtures/first-frame-trace/integration-601/tapes.js";

const script = fileURLToPath(new URL("../../scripts/check-first-frame-trace.mjs", import.meta.url));
const guard = fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url));
const timeout = 10000;
const ndjson = rows => rows.map(row => JSON.stringify(row)).join("\n") + "\n";
function run(t, sample, invalid = []) {
  const temp = mkdtempSync(join(tmpdir(), "first-frame-601-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  for (const role of ["browser", "proxy"]) {
    for (const row of sample[role]) assert.equal(validateActualTrace(row)?.reason ?? null,
      invalid.includes(row) ? "invalid-fields" : null, role + " fixture " + row.sequence);
    writeFileSync(join(temp, role + ".ndjson"), ndjson(sample[role]));
  }
  writeFileSync(join(temp, "scenario.json"), JSON.stringify(sample.scenario));
  const child = spawnSync(process.execPath, ["--require", guard, script, "--scenario", join(temp, "scenario.json"),
    "--browser", join(temp, "browser.ndjson"), "--proxy", join(temp, "proxy.ndjson")],
  { encoding: "utf8", timeout: 3500, maxBuffer: 16_777_216 });
  assert.ifError(child.error);
  assert.equal(child.signal, null);
  assert.ok(child.stdout, child.stderr);
  const report = JSON.parse(child.stdout);
  assert.equal(report.version, 1);
  return { ...report, status: child.status };
}
function admitted(t, sample) {
  const result = run(t, sample);
  assert.ok([0, 1].includes(result.status), "wire-valid released 0.18.1 tape must reach evidence replay");
  assert.notEqual(result.verdict.logging, "invalid");
  assert.equal(result.coverage.all.denominator, 179);
  assert.equal(result.coverage.work.denominator, 117);
  return result;
}
const selected = report => report.actions[0];
const seen = (evidence, row) => evidence.some(loc => loc.owner === row.incarnation && loc.sequence === row.sequence);
const observation = (tape, role, family, phase, request) => tape[role].find(row => row.event === family + "-observation" &&
  row.phase === phase && (request === undefined || row.request === request));
function mapped(operations, key, row) {
  const op = operations.find(candidate => candidate.key === key && seen(candidate.evidence, row));
  assert.ok(op, key + " must retain exact " + row.phase + " evidence");
  return op;
}
const operations = report => selected(report).actual.operations;
const findings = report => [...report.diagnostics, ...selected(report).actual.diagnostics];
const unresolved = (report, key) => operations(report).some(op => op.key === key && op.applicability === "required" && op.state === "unknown" &&
  op.service === null && !!op.reason);

test("four published observation families retain their inventory and exact owners on the released contract", { timeout }, t => {
  const sample = scene({ subtitle: "required" });
  const result = admitted(t, sample);
  assert.equal(result.inventory.rows.length, 179);
  for (const [key, role, family, phase] of [
    ["C1.1", "browser", "readiness", "received"], ["P14", "proxy", "readiness", "computed"],
    ["SubPackets", "proxy", "subtitle", "list"], ["SubCues", "proxy", "subtitle", "read"],
    ["A14", "browser", "subtitle", "selection"], ["Present", "browser", "frame", "candidate"],
    ["Confirm", "browser", "frame", "confirmed"], ["Render", "browser", "display", "rendered"]
  ]) {
    const row = observation(sample, role, family, phase);
    const op = mapped(operations(result), key, row);
    assert.equal(op.identity.revision, row.revision);
    assert.equal(op.identity.page, row.page);
  }
  assert.ok(!findings(result).some(row => row.code === "unmapped-producer" && row.source &&
    [...sample.browser, ...sample.proxy].some(wire => wire.event.endsWith("-observation") && seen([row.source], wire))));
});

for (const family of ["readiness", "subtitle", "frame", "display"]) {
  test("an earlier manifest refuses the new " + family + " family", { timeout }, t => {
    const sample = scene({ subtitle: "required", families: [family] });
    sample.scenario.producerVersions.contract = "0.18.0";
    const result = run(t, sample);
    assert.equal(result.status, 2, "new observation cannot be admitted as an older version");
    assert.equal(result.verdict.logging, "invalid");
  });
}

test("an arbitrary future patch is not a published schema adapter", { timeout }, t => {
  const sample = scene();
  sample.scenario.producerVersions.contract = "0.18.2";
  assert.equal(run(t, sample).status, 2);
});

test("computed, concurrent, and re-aged readiness results expose exactly one measured interval", { timeout }, t => {
  const sample = scene();
  const result = admitted(t, sample);
  const actual = operations(result);
  const completed = observation(sample, "proxy", "readiness", "computed");
  const running = observation(sample, "proxy", "readiness", "running");
  const retained = observation(sample, "proxy", "readiness", "retained");
  const measured = mapped(actual, "P14", completed);
  assert.equal(measured.service?.value, 7);
  assert.equal(measured.service?.unit, "ms");
  assert.deepEqual([measured.service.sampleStart, measured.service.sampleEnd], [902, 909]);
  assert.equal(mapped(actual, "Busy", running).service, null);
  assert.equal(mapped(actual, "Stored", retained).service, null);
  assert.equal(result.physical.jobs.filter(job => job.owner === completed.incarnation && job.intervals.some(span => span.start === 902 && span.end === 909)).length, 1);
});

test("a retained result cannot substitute for its deleted computation origin", { timeout }, t => {
  const sample = scene({ includeOrigin: false });
  const result = admitted(t, sample);
  const retained = observation(sample, "proxy", "readiness", "retained");
  assert.equal(mapped(operations(result), "Stored", retained).service, null);
  assert.ok(findings(result).some(row => row.code === "missing-readiness-result" || row.code === "missing-dependency"));
  assert.ok(!result.physical.jobs.some(job => job.owner === retained.incarnation && job.service?.sampleStart === 902));
});

test("the render prefix cannot know the later proxy response or canonical frame confirmation", { timeout }, t => {
  const sample = scene();
  const result = admitted(t, sample);
  const display = observation(sample, "browser", "display", "rendered");
  const confirm = observation(sample, "browser", "frame", "confirmed");
  const computed = observation(sample, "proxy", "readiness", "computed");
  const render = selected(result).cuts.find(cut => cut.kind === "render" && cut.sequence === display.sequence);
  assert.ok(render);
  assert.equal(render.at, 11);
  assert.deepEqual([render.facts.estimate?.value, render.facts.estimate?.unit], [2, "seconds"]);
  assert.ok(seen(render.facts.estimate.evidence, display));
  assert.ok(!render.facts.operations.some(op => seen(op.evidence, confirm) || seen(op.evidence, computed)));
  assert.equal(selected(result).actual.criticalPath.elapsedMs, 23);
  const terminal = selected(result).cuts.find(cut => cut.kind === "terminal");
  assert.equal(terminal.at, 28);
  assert.equal(mapped(operations(result), "Confirm", confirm).service, null);
  const noNumber = observation(sample, "browser", "display", "unshown");
  const cut = selected(result).cuts.find(row => row.sequence === noNumber.sequence);
  assert.ok(cut && (cut.facts.estimate === null || cut.facts.estimate.value === null));
});

for (const frame of ["repeat", "no-candidate", "no-confirmation"]) {
  test("successful action does not certify advancing presentation from " + frame, { timeout }, t => {
    const result = admitted(t, scene({ frame }));
    assert.equal(result.status, 1);
    assert.ok(unresolved(result, "Confirm") || findings(result).some(row => ["Confirm", "Present", "C7"].includes(row.row) && row.affects.some(axis => ["outcome", "logging", "integration"].includes(axis))));
    assert.notEqual(result.verdict.readiness, "ready");
  });
}

test("seek release and acknowledgement use exact seek evidence and exclude start-gate rows", { timeout }, t => {
  const sample = scene({ kind: "seek" });
  const result = admitted(t, sample);
  const released = observation(sample, "browser", "readiness", "released");
  const ack = observation(sample, "browser", "frame", "report-acknowledged");
  assert.equal(mapped(operations(result), "S2.7", released).identity.seekId, "seek-1");
  assert.equal(mapped(operations(result), "B4.seek", ack).identity.seekId, "seek-1");
  assert.ok(!operations(result).some(op => op.key === "C1.2" && op.applicability === "required"));
  const absent = admitted(t, scene({ kind: "seek", includeAck: false }));
  assert.ok(unresolved(absent, "B4.seek"));
});

test("selected subtitle packet evidence does not turn a missing read or unlinked installation into completion", { timeout }, t => {
  const sample = scene({ subtitle: "required", includeRead: false, includePublish: false });
  const report = admitted(t, sample);
  const missing = observation(sample, "proxy", "subtitle", "missing");
  const installed = observation(sample, "browser", "subtitle", "installed");
  const read = mapped(operations(report), "SubCues", missing);
  assert.equal(read.service, null);
  assert.notEqual(read.state, "completed");
  const delivered = mapped(operations(report), "SubDelivery", installed);
  assert.equal(delivered.identity.selection, "browser-selection");
  assert.ok(findings(report).some(row => row.code === "unresolved-subtitle-publication" || (row.row === "SubDelivery" && row.affects.includes("integration"))));
  const off = admitted(t, scene());
  assert.ok(operations(off).some(op => op.key === "SubCues" && op.applicability === "excluded"));
});

test("a proxy readiness result with an unrelated request cannot supply the adopted readiness service", { timeout }, t => {
  const sample = scene();
  const computed = observation(sample, "proxy", "readiness", "computed");
  computed.request = "unrelated";
  const result = admitted(t, sample);
  assert.ok(findings(result).some(row => ["missing-identity", "stale-identity", "missing-dependency", "missing-readiness-result"].includes(row.code)));
  assert.ok(!operations(result).some(op => op.key === "P14" && op.identity.request === "first" && op.service?.value === 7));
});

test("the seek report settles the exact issued position rather than replacing the original intent", { timeout }, t => {
  const sample = scene({ kind: "seek" });
  const intent = observation(sample, "browser", "frame", "intent");
  const dispatch = observation(sample, "browser", "frame", "report-dispatched");
  const ack = observation(sample, "browser", "frame", "report-acknowledged");
  dispatch.targetSeconds = 12.2;
  ack.targetSeconds = 12.2;
  delete ack.reportRequired; // the released producer settles only the issued position and seek.
  assert.equal(intent.targetSeconds, 12);
  const completed = admitted(t, sample);
  const report = mapped(operations(completed), "B4.seek", ack);
  assert.equal(report.identity.seekId, "seek-1");
  assert.equal(report.state, "completed");
  assert.ok(seen(report.evidence, dispatch));
  // A reply naming the original target instead of the issued position is not that report.
  ack.targetSeconds = 12;
  const mismatched = admitted(t, sample);
  assert.ok(!operations(mismatched).some(op => op.key === "B4.seek" && op.state === "completed" &&
    seen(op.evidence, ack)));
  assert.ok(unresolved(mismatched, "B4.seek") || findings(mismatched).some(row => row.row === "B4.seek" && row.affects.includes("logging")));
});

function renumber(rows) {
  rows.forEach((row, index) => {
    row.sequence = index + 1;
    if (row.event === "stream" && row.phase === "end") row.highWater = rows.length;
  });
}

// Stretch only the late browser suffix so the first-second cut falls after
// ordinary readiness evidence, but before display/terminal replacement.
function displayScene(kind) {
  const sample = scene();
  for (const row of sample.browser) {
    for (const key of ["at", "observedAt", "endedAt", "frameAt", "confirmedAt", "requestedAt", "receivedAt", "evaluatedAt"]) {
      if (row[key] >= 17) row[key] += 1100;
    }
  }
  const shown = observation(sample, "browser", "display", "rendered");
  if (kind === "expired") {
    shown.rawSeconds = 0.5;
    shown.label = "0.5 seconds until playback";
    shown.deadline = 511;
    for (const row of sample.browser) if (row.event === "display-observation" && row.forecastRevision === 7) {
      row.deadline = 511;
      if (row.phase === "cleared") row.reason = "expired";
    }
  } else if (kind === "cleared" || kind === "replaced") {
    const next = { ...shown, at: 16.5, phase: "cleared", visible: false, reason: kind === "cleared" ? "hidden" : "superseded" };
    delete next.rawSeconds;
    delete next.label;
    const index = sample.browser.findIndex(row => row.at > next.at);
    const rows = [next];
    if (kind === "replaced") rows.push({ ...shown, at: next.at, forecastRevision: 8, deadline: 3016.5,
      rawSeconds: 3, label: "3 seconds until playback" });
    sample.browser.splice(index, 0, ...rows);
    sample.browser = sample.browser.filter(row => row.phase !== "cleared" || row === next);
    if (kind === "replaced") {
      const unshown = observation(sample, "browser", "display", "unshown");
      const replacement = rows[1];
      const cleared = { ...replacement, at: unshown.at, phase: "cleared", visible: false, reason: "hidden" };
      delete cleared.rawSeconds;
      delete cleared.label;
      sample.browser.splice(sample.browser.indexOf(unshown), 0, cleared);
      unshown.forecastRevision = 9;
    }
    renumber(sample.browser);
  }
  return sample;
}

test("first-second cuts retain the active rendered estimate across ordinary evidence, not across clear, replacement or expiration", { timeout }, t => {
  const variants = [["visible", 2], ["cleared", null], ["expired", null], ["replaced", 3]].map(([kind, expected]) => ({ kind, expected, sample: displayScene(kind) }));
  for (const { sample } of variants) for (const row of sample.browser) assert.equal(validateActualTrace(JSON.parse(JSON.stringify(row))), null);
  for (const { kind, expected, sample } of variants) {
    const result = admitted(t, sample);
    const cut = selected(result).cuts.find(entry => entry.kind === "first-second");
    assert.ok(cut, kind);
    assert.equal(cut.at, 1002, kind);
    const intervening = observation(sample, "browser", "readiness", "received", "concurrent");
    assert.ok(cut.sequence >= intervening.sequence, kind + " must include ordinary evidence after render");
    assert.equal(cut.facts.estimate?.value ?? null, expected, kind);
    if (expected !== null) {
      const current = sample.browser.find(row => row.event === "display-observation" && row.phase === "rendered" && row.rawSeconds === expected);
      assert.ok(seen(cut.facts.estimate.evidence, current), kind + " retains the exact visible render");
    }
  }
});

test("a stale proxy subtitle selection cannot complete the pending selection on the same track", { timeout }, t => {
  const sample = scene({ subtitle: "required" });
  const fresh = observation(sample, "proxy", "readiness", "computed", "fresh");
  fresh.ready = false;
  fresh.subtitle = { state: "pending", track: 2, selection: "new-proxy-selection" };
  const oldRead = observation(sample, "proxy", "subtitle", "read");
  const oldPublish = observation(sample, "proxy", "subtitle", "published");
  // The old packet operation is genuinely observed, but its alias is not current.
  assert.equal(oldRead.track, fresh.subtitle.track);
  assert.notEqual(oldRead.selection, fresh.subtitle.selection);
  const check = (result, key, oldRow) => {
    const due = operations(result).filter(op => op.key === key && op.applicability === "required" &&
      op.identity.selection !== oldRow.selection && op.identity.selection !== "browser-selection" &&
      op.identity.owner !== oldRow.page);
    assert.ok(due.length > 0, key + " current selection remains due");
    assert.ok(due.every(op => !["completed", "cached"].includes(op.state) && op.service === null && !seen(op.evidence, oldRow)));
    assert.ok(due.some(op => op.state === "unknown" || op.state === "blocked"));
  };
  const pending = admitted(t, sample);
  check(pending, "SubCues", oldRead);
  check(pending, "SubDelivery", oldPublish);
  // A pending reading without an alias cannot borrow the unrelated alias either.
  delete fresh.subtitle.selection;
  const unknown = admitted(t, sample);
  check(unknown, "SubCues", oldRead);
  check(unknown, "SubDelivery", oldPublish);
  const off = admitted(t, scene());
  assert.ok(operations(off).some(op => op.key === "SubCues" && op.applicability === "excluded"));
});

test("a fresh readiness result releases the gate, while a contradictory retained-ready claim never certifies release", { timeout }, t => {
  const sample = scene();
  const fresh = observation(sample, "proxy", "readiness", "computed", "fresh");
  const retained = observation(sample, "proxy", "readiness", "retained");
  const release = observation(sample, "browser", "readiness", "released");
  const accepted = admitted(t, sample);
  const service = mapped(operations(accepted), "P14", fresh).service;
  assert.deepEqual([service?.value, service?.sampleStart, service?.sampleEnd], [1, 920, 921]);
  assert.equal(mapped(operations(accepted), "Stored", retained).service, null);
  assert.equal(mapped(operations(accepted), "C1", release).state, "completed");
  retained.ready = true;
  retained.delaySeconds = 0;
  observation(sample, "browser", "readiness", "evaluated", "reused").verdict = "ready";
  release.request = "reused";
  const contradicted = run(t, sample);
  assert.notEqual(contradicted.status, 0);
  if (contradicted.status !== 2) {
    assert.ok(!operations(contradicted).some(op => op.key === "C1" && op.state === "completed" && seen(op.evidence, release)));
    assert.ok(findings(contradicted).some(row => row.affects.includes("logging") || row.affects.includes("integration")));
  }
});

const R6_FRAME = { timeout };
test("R6 original seek intent before allocation of new native seek ID is fulfilled by its exact same-target report transition", R6_FRAME, t => {
  const fixture = options => { const tape = scene({ kind: "seek", ...options }); tape.scenario.producerVersions.contract = "0.23.0"; return tape; };
  const sample = fixture();
  const intent = observation(sample, "browser", "frame", "intent"), dispatch = observation(sample, "browser", "frame", "report-dispatched"), ack = observation(sample, "browser", "frame", "report-acknowledged");
  intent.seekId = "previous-seek";
  const result = run(t, sample); assert.ok([0, 1].includes(result.status));
  assert.ok(!findings(result).some(row => row.code === "missing-operation" && row.row === "S1.1"));
  const original = mapped(operations(result), "S1.1", intent);
  assert.equal(original.identity.seekId, "previous-seek"); assert.ok(seen(original.evidence, dispatch) && seen(original.evidence, ack));
  assert.deepEqual([original.work, original.service], [null, null]);
  for (const bad of ["target", "consumer", "no-ack"]) {
    const other = fixture({ includeAck: bad !== "no-ack" });
    const old = observation(other, "browser", "frame", "intent"); old.seekId = "previous-seek";
    if (bad === "target") observation(other, "browser", "frame", "report-acknowledged").targetSeconds += 1;
    if (bad === "consumer") observation(other, "browser", "frame", "report-acknowledged").consumer = "foreign-consumer";
    const negative = run(t, other);
    assert.ok(findings(negative).some(row => row.row === "S1.1" && row.code === "missing-operation"), bad);
  }
});
