import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { reconstructActualTrace, validateActualTrace } from "../../contract/actual-trace.js";
import { canonicalRecords } from "../../scripts/first-frame-trace/intake.js";
import { actionLifecycle } from "../../scripts/first-frame-trace/action.js";
import { buildPhysical } from "../../scripts/first-frame-trace/physical.js";
import { projectOperations } from "../../scripts/first-frame-trace/operations.js";
import { viewer } from "./fixtures/first-frame-trace/causal/tapes.js";

const owner = "75106343-40b6-4c54-9a7a-fbef5b313535";
const material = "25106343-40b6-4c54-9a7a-fbef5b313535";
const stamp = "A0123456789_BCDE";
const versions = { proxy: "2.123.8", contract: "0.19.0", server: "0.79.9", addon: null };
const seen = (evidence, record) => evidence.some(loc => loc.owner === record.incarnation && loc.sequence === record.sequence);
function tape({ prior = "chosen", conflict = "current" } = {}) {
  const v = viewer("choice-page", { kind: "seek", setup: { route: "hls", seek: "buffered", subtitles: "required" } });
  const { page, action, revision, consumer, seekId } = v.scope;
  const scope = { page, action, revision, consumer, seekId };
  const proxy = [];
  const write = (at, event, fields) => {
    const row = { version: 2, producer: "proxy", incarnation: owner, sequence: proxy.length + 1, at, event, ...fields };
    proxy.push(row); return row;
  };
  write(99000, "stream", { phase: "begin" });
  v.write(101, "identity", { ...scope, file: 0, request: "transport-request" });
  const priorChoice = v.write(102, "subtitle-observation", { ...scope, phase: "selection", fileIndex: 0, selection: "old-choice",
    outcome: prior, ...(prior === "chosen" ? { track: 2 } : {}) });
  const tuple = { ...scope, owner, epoch: "1798738331066.056", request: "transport-request" };
  write(100010, "clock-witness", { ...tuple, phase: "accept", boundaryAt: 100000 });
  const publication = write(100020, "subtitle-publication", { material, track: 2, cueRevision: 1, cueCount: 1, records: [[1, stamp]] });
  write(100110, "clock-witness", { ...tuple, phase: "prepare", boundaryAt: 100100 });
  write(100120, "stream", { phase: "end", highWater: proxy.length + 1 });
  v.write(3100, "clock-witness", { ...tuple, phase: "send", boundaryAt: 110 });
  v.write(3101, "clock-witness", { ...tuple, phase: "receipt", boundaryAt: 3100 });
  v.write(3102, "clock", { ...tuple, sentAt: 110, receivedAt: 100000, preparedAt: 100100, receiptAt: 3100,
    captureStart: 100000, captureEnd: 100100, ageMinMs: 0, ageMaxMs: 2990 });
  let disputed;
  if (conflict !== "none") {
    const selectionScope = { ...scope, ...(conflict === "stale" ? { consumer: "stale-consumer" } : {}) };
    disputed = v.write(3200, "subtitle-observation", { ...selectionScope, phase: "selection", fileIndex: 0,
      selection: "new-choice", outcome: "none" });
    v.rows.push({ ...disputed, outcome: "chosen", track: 3 });
  }
  const install = v.write(3300, "subtitle-observation", { ...scope, phase: "installed", track: 2, fileIndex: 0,
    selection: "old-choice", cueCount: 1, changedCues: 1, unlinkedCues: 0, records: [[material, 1, stamp]] });
  // viewer.write numbers by physical length; a disputed pair is one native
  // sequence, so restore contiguous subsequent native slots.
  if (disputed) install.sequence -= 1;
  const end = v.end(3500);
  const close = v.close();
  if (disputed) { end.sequence -= 1; close.sequence -= 1; close.highWater -= 1; }
  const entries = [["browser", v.rows], ["proxy", proxy]].flatMap(([role, rows]) => rows.map((record, i) => ({ record,
    source: { role, line: i + 1, owner: record.incarnation, sequence: record.sequence } })));
  for (const { record } of entries) assert.equal(validateActualTrace(record), null, JSON.stringify(record));
  const captures = { browser: { format: "typed-v2", mode: "stream", owners: [{ incarnation: page }] },
    proxy: { format: "typed-v2", mode: "stream", owners: [{ incarnation: owner }] } };
  return { v, proxy, entries, captures, priorChoice, disputed, publication, install };
}
function inspect(t) {
  const life = actionLifecycle(t.entries, t.v.selected);
  return projectOperations(t.entries, t.v.selected, life, buildPhysical(t.entries, { scope: life.scope, clockWitnesses: true, audit: true }), [],
    { producerVersions: versions, clockWitnesses: true, subtitleProvenance: true, audit: true });
}
function oracle(t) {
  const reconstructed = reconstructActualTrace(t.entries.map(entry => entry.record));
  if (t.disputed) {
    assert.ok(reconstructed.reasons.includes("conflicting-duplicate"));
    assert.ok(!reconstructed.observations.some(row => row.incarnation === t.disputed.incarnation && row.sequence === t.disputed.sequence));
    const diagnostics = [];
    const canonical = canonicalRecords(t.entries, diagnostics);
    assert.ok(!canonical.some(entry => entry.record.incarnation === t.disputed.incarnation && entry.record.sequence === t.disputed.sequence));
    assert.ok(diagnostics.some(row => row.code === "conflicting-duplicate" && row.source.sequence === t.disputed.sequence));
  }
  assert.ok(reconstructed.observations.some(row => row.sequence === t.priorChoice.sequence && row.incarnation === t.priorChoice.incarnation));
  assert.deepEqual(reconstructed.subtitleLinks.map(link => [link.owner, link.publicationSequence, link.sequence, link.locator]),
    [[owner, t.publication.sequence, t.install.sequence, [material, 1, stamp]]], "content lineage alone is not current selection");
}
const branches = ["C3", "SubPackets", "SubCues", "SubDelivery", "SubVeto"];
function noOff(result) {
  for (const key of branches) {
    const rows = result.operations.filter(op => op.key === key);
    if (["SubPackets", "SubCues", "SubDelivery"].includes(key))
      assert.ok(rows.length && rows.some(op => op.applicability !== "excluded"), key + " must retain required/undecided branch");
    assert.ok(!rows.some(op => op.applicability === "excluded"), key + " disputed current selection is not explicit off");
  }
}
function noInstall(result, t) {
  const local = result.operations.find(op => op.key === "SubDelivery" && seen(op.evidence, t.install));
  assert.ok(local, "local installation effect remains observed");
  assert.notEqual(local.state, "completed", "older matching selection cannot certify current disputed installation");
  assert.deepEqual([local.work, local.service], [null, null]);
}
test("later disputed current choice retracts obsolete explicit off but stale-scope conflict does not", { timeout: 10000 }, () => {
  for (const conflict of ["none", "stale"]) {
    const control = tape({ prior: "none", conflict });
    oracle(control);
    const result = inspect(control);
    assert.ok(result.operations.some(op => op.key === "SubCues" && op.applicability === "excluded"));
  }
  const t = tape({ prior: "none" });
  oracle(t);
  const result = inspect(t);
  noOff(result);
  noInstall(result, t);
});
test("later disputed current choice does not certify old-track installation despite exact content link", { timeout: 10000 }, () => {
  for (const conflict of ["none", "stale"]) {
    const control = tape({ conflict });
    oracle(control);
    const result = inspect(control);
    const local = result.operations.find(op => op.key === "SubDelivery" && seen(op.evidence, control.install));
    assert.equal(local?.state, "completed");
    assert.ok(seen(local.evidence, control.publication));
  }
  const t = tape();
  oracle(t);
  noInstall(inspect(t), t);
});

// Official contract bytes are already verified by the coordinator, but this
// protected public gate awaits the narrowly authorized literal adapter pin.
test("0.20.0 public canonical disputed selection keeps ambiguity instead of resurrecting an earlier choice", { timeout: 15000 }, context => {
  const script = fileURLToPath(new URL("../../scripts/check-first-frame-trace.mjs", import.meta.url));
  const guard = fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url));
  for (const prior of ["none", "chosen"]) for (const conflict of ["current", "stale"]) {
    const t = tape({ prior, conflict });
    oracle(t);
    const dir = mkdtempSync(join(tmpdir(), "subtitle-choice-conflict-"));
    context.after(() => rmSync(dir, { recursive: true, force: true }));
    const paths = {};
    for (const [role, rows] of [["browser", t.v.rows], ["proxy", t.proxy]]) {
      paths[role] = join(dir, role + ".ndjson");
      writeFileSync(paths[role], rows.map(row => JSON.stringify(row) + "\n").join(""));
    }
    const manifest = join(dir, "scenario.json");
    writeFileSync(manifest, JSON.stringify({ version: 1, producerVersions: { ...versions, contract: "0.20.0" },
      captures: t.captures, actions: [t.v.selected] }));
    const child = spawnSync(process.execPath, ["--require", guard, script, "--scenario", manifest, "--browser", paths.browser, "--proxy", paths.proxy],
      { encoding: "utf8", timeout: 5000, maxBuffer: 8 * 1024 * 1024 });
    assert.ifError(child.error); assert.equal(child.signal, null); assert.ok(child.stdout, child.stderr);
    const report = JSON.parse(child.stdout);
    assert.equal(child.status, 1, JSON.stringify(report.diagnostics));
    assert.ok(report.diagnostics.some(row => row.code === "conflicting-duplicate" && row.source.sequence === t.disputed.sequence));
    const action = report.actions[0];
    const after = action.cuts.find(cut => cut.sequence === t.install.sequence);
    assert.ok(after, "first later undisputed installation marker");
    for (const result of [action.actual, after.facts]) {
      if (conflict === "current") {
        if (prior === "none") noOff(result);
        noInstall(result, t);
      } else if (prior === "none") assert.ok(result.operations.some(op => op.key === "SubCues" && op.applicability === "excluded"));
      else assert.ok(result.operations.some(op => op.key === "SubDelivery" && seen(op.evidence, t.install) && op.state === "completed"));
    }
    const before = action.cuts.find(cut => cut.sequence === t.priorChoice.sequence);
    assert.ok(before);
    if (prior === "none") assert.ok(before.facts.operations.some(op => op.key === "SubCues" && op.applicability === "excluded"));
  }
});
