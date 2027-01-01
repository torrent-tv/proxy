import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { reconstructActualTrace, validateActualTrace, SUBTITLE_MAX_INSTALLATION_RECORDS } from "../../contract/actual-trace.js";
import { actionLifecycle, cutMarkers } from "../../scripts/first-frame-trace/action.js";
import { admittedEvidence, evidenceIndex, markerEvidence } from "../../scripts/first-frame-trace/evidence.js";
import { createIndexedAdmission } from "../../scripts/first-frame-trace/indexed-admission.js";
import { buildPhysical } from "../../scripts/first-frame-trace/physical.js";
import { projectOperations } from "../../scripts/first-frame-trace/operations.js";
import { viewer } from "./fixtures/first-frame-trace/causal/tapes.js";

const material = "25106343-40b6-4c54-9a7a-fbef5b313535";
const owner = "75106343-40b6-4c54-9a7a-fbef5b313535";
const other = "85106343-40b6-4c54-9a7a-fbef5b313535";
const oldStamp = "A0123456789_BCDE", newStamp = "A0123456789_BCDF";
const mode = { clockWitnesses: true, subtitleProvenance: true };
const versions = { proxy: "2.123.8", contract: "0.19.0", server: "0.79.9", addon: null };
const has = (evidence, record) => evidence.some(loc => loc.owner === record.incarnation && loc.sequence === record.sequence);
const asEntries = rows => rows.flatMap(([role, records]) => records.map((record, i) => ({ record,
  source: { role, line: i + 1, owner: record.incarnation, sequence: record.sequence } })));
function fixture({ inherited = false, legacy = false, clock = true, install = {}, publication = {}, duplicate = false } = {}) {
  const v = viewer("sub-page", { kind: "seek", setup: { route: "hls", seek: "buffered", subtitles: "required" } });
  const { page, action, revision, consumer, seekId } = v.scope;
  const scope = { page, action, revision, consumer, seekId };
  const proxy = [];
  const write = (at, event, fields) => {
    const row = { version: 2, producer: "proxy", incarnation: owner, sequence: proxy.length + 1, at, event, ...fields };
    proxy.push(row); return row;
  };
  write(99000, "stream", { phase: "begin" });
  v.write(101, "identity", { page, action, revision, seekId, consumer, file: 0, request: "subtitle-request" });
  const choice = v.write(102, "subtitle-observation", { ...scope, phase: "selection", track: 2, fileIndex: 0,
    selection: "local-choice", outcome: "chosen", ...(inherited ? { reason: "inherited" } : {}) });
  const tuple = { ...scope, owner, epoch: "1798738331066.056", request: "subtitle-request" };
  if (clock) {
    v.write(110, "readiness-observation", { ...scope, phase: "requested", request: tuple.request, requestedAt: 110 });
    write(100010, "clock-witness", { ...tuple, phase: "accept", boundaryAt: 100000 });
  }
  const old = !legacy && write(100020, "subtitle-publication", { material, track: 2, cueRevision: 1, cueCount: 1,
    records: [[1, oldStamp]], ...publication });
  const scoped = write(100030, "subtitle-observation", { ...scope, phase: "published", request: tuple.request,
    track: 2, selection: "remote-choice", cueRevision: 1, cues: 1, ...(legacy ? {} : { material }) });
  const newer = !legacy && write(100040, "subtitle-publication", { material, track: 2, cueRevision: 2, cueCount: 1, records: [[1, newStamp]] });
  if (clock) write(100110, "clock-witness", { ...tuple, phase: "prepare", boundaryAt: 100100 });
  write(100120, "stream", { phase: "end", highWater: proxy.length + 1 });
  const installed = v.write(200, "subtitle-observation", { ...scope, phase: "installed", track: 2, fileIndex: 0, selection: "local-choice", cueCount: 1,
    ...(legacy ? {} : { changedCues: 1, unlinkedCues: 0, records: [[material, 1, oldStamp]] }), ...install });
  let clockRecord;
  if (clock) {
    v.write(3100, "clock-witness", { ...tuple, phase: "send", boundaryAt: 110 });
    v.write(3101, "clock-witness", { ...tuple, phase: "receipt", boundaryAt: 3100 });
    clockRecord = v.write(3102, "clock", { ...tuple, sentAt: 110, receivedAt: 100000, preparedAt: 100100, receiptAt: 3100,
      captureStart: 100000, captureEnd: 100100, ageMinMs: 0, ageMaxMs: 2990 });
    v.write(3103, "readiness-observation", { ...scope, phase: "received", request: tuple.request, requestedAt: 110, receivedAt: 3103 });
  }
  v.end(3500);
  v.close();
  if (duplicate) proxy.push({ version: 2, producer: "proxy", incarnation: other, sequence: 1, at: 1, event: "stream", phase: "begin" },
    { ...old, incarnation: other, sequence: 2 }, { version: 2, producer: "proxy", incarnation: other, sequence: 3, at: 100120, event: "stream", phase: "end", highWater: 3 });
  const captures = { browser: { format: "typed-v2", mode: "stream", owners: [{ incarnation: page }] },
    proxy: { format: "typed-v2", mode: "stream", owners: [{ incarnation: owner }, ...(duplicate ? [{ incarnation: other }] : [])] } };
  const entries = asEntries([["browser", v.rows], ["proxy", proxy]]);
  for (const { record } of entries) assert.equal(validateActualTrace(record), null, JSON.stringify(record));
  return { v, proxy, captures, entries, old, newer, installed, choice, scoped, clockRecord };
}
function inspect(t, entries = t.entries, prospective = false, marker = null) {
  const life = actionLifecycle(entries, t.v.selected, { prospective });
  const graph = buildPhysical(entries, { scope: life.scope, prospective, audit: true, clockWitnesses: true });
  const projected = projectOperations(entries, t.v.selected, life, graph, [], { marker, producerVersions: versions, audit: true, ...mode });
  return { graph, ...projected };
}
function delivery(result, row) {
  const found = result.operations.find(op => op.key === "SubDelivery" && has(op.evidence, row));
  assert.ok(found, "retains local install/publication occurrence");
  return found;
}
function noWork(op) { assert.deepEqual([op.work, op.service], [null, null]); }
function cuts(t) {
  const index = evidenceIndex(t.entries, { audit: true, ...mode });
  const markers = cutMarkers(actionLifecycle(markerEvidence(index, t.v.scope.page), t.v.selected, { prospective: true }));
  const cursor = createIndexedAdmission(index, t.v.selected, t.captures);
  return markers.map(marker => {
    const batch = admittedEvidence(index, t.v.selected, marker, t.captures, { audit: true });
    cursor.advance(marker);
    assert.deepEqual(cursor.materialize(), batch);
    return { marker, ...batch, ...inspect(t, batch.entries, true, marker) };
  });
}
function oracle(t) { return reconstructActualTrace(t.entries.map(entry => entry.record)); }
function exactLink(t, result) {
  const op = delivery(result, t.installed);
  assert.equal(op.state, "completed");
  assert.ok(has(op.evidence, t.old));
  assert.ok(!has(op.evidence, t.newer), "same row latest version cannot substitute exact stamp");
  noWork(op);
  assert.ok(!result.diagnostics.some(row => row.code === "unresolved-subtitle-publication" && row.source?.sequence === t.installed.sequence && row.source?.owner === t.installed.incarnation));
}

test("exact native material row and HLC resolve installation only after independently admitted publication", { timeout: 10000 }, () => {
  const t = fixture();
  const expected = oracle(t).subtitleLinks;
  assert.deepEqual(expected, [{ page: t.v.scope.page, action: t.v.scope.action, revision: 1, seekId: t.v.scope.seekId,
    sequence: t.installed.sequence, locator: [material, 1, oldStamp], owner, cueRevision: 1, publicationSequence: t.old.sequence }]);
  const prospective = cuts(t);
  const before = prospective.find(cut => cut.marker.sequence === t.installed.sequence);
  assert.ok(before);
  assert.ok(!before.entries.some(entry => entry.record.incarnation === owner));
  const after = prospective.find(cut => cut.marker.sequence === t.clockRecord.sequence);
  assert.ok(after.entries.some(entry => entry.record === t.old), "independent clock receipt admits exact publication");
  const global = inspect(t);
  exactLink(t, global);
  const scoped = delivery(global, t.scoped);
  assert.ok(has(scoped.evidence, t.old));
  noWork(scoped);
  assert.notEqual(delivery(before, t.installed).state, "completed");
  exactLink(t, after);
  const repeated = cuts(t);
  assert.deepEqual(repeated.map(cut => cut.operations), prospective.map(cut => cut.operations));
});

test("partial, wrong-scope, duplicate and unlinked native installs never become complete", { timeout: 10000 }, () => {
  const variants = [
    { install: { changedCues: 2, unlinkedCues: 1, truncated: true }, linked: true },
    { install: { records: [[material, 1, "A0123456789_BCDG"]] }, linked: false },
    { publication: { track: 3 }, linked: false },
    { duplicate: true, linked: false },
    { install: { consumer: "wrong-consumer" }, linked: true },
    { install: { seekId: "wrong-seek" }, linked: true },
    { legacy: true, linked: false }
  ];
  const tapes = variants.map(({ linked, ...options }) => ({ t: fixture(options), linked, options }));
  for (const { t, linked } of tapes) assert.equal(oracle(t).subtitleLinks.length, linked ? 1 : 0);
  for (const { t, options } of tapes) {
    const result = inspect(t);
    const op = result.operations.find(candidate => candidate.key === "SubDelivery" && has(candidate.evidence, t.installed));
    if (options.install?.consumer || options.install?.seekId) {
      assert.notEqual(op?.state, "completed", JSON.stringify(options));
      continue; // a stale occurrence may be rejected instead of mapped
    }
    assert.ok(op);
    assert.notEqual(op.state, "completed", JSON.stringify(options));
    if (options.install?.truncated) assert.ok(has(op.evidence, t.old), "retain exact resolved subset");
    noWork(op);
  }
  assert.equal(SUBTITLE_MAX_INSTALLATION_RECORDS, 3);
  const t = fixture();
  const invalid = { ...t.installed, changedCues: 4, records: Array.from({ length: 4 }, (_, i) => [material, i, oldStamp]) };
  assert.notEqual(validateActualTrace(invalid), null);
});

test("inherited current selected track activates subtitle demand without a new A14 operation", { timeout: 10000 }, () => {
  const t = fixture({ inherited: true });
  const checked = inspect(t);
  assert.ok(!checked.operations.some(op => op.key === "A14" && has(op.evidence, t.choice)));
  assert.ok(checked.operations.some(op => op.key === "SubDelivery" && op.applicability === "required" && has(op.evidence, t.installed)));
  const changed = fixture();
  assert.ok(inspect(changed).operations.some(op => op.key === "A14" && has(op.evidence, changed.choice)));
});

function prepare(testContext, t, contract) {
  const dir = mkdtempSync(join(tmpdir(), "subtitle-adapter-"));
  testContext.after(() => rmSync(dir, { recursive: true, force: true }));
  const captures = structuredClone(t.captures);
  const scenario = { version: 1, producerVersions: { ...versions, contract }, captures, actions: [t.v.selected] };
  const paths = {};
  for (const [role, rows] of [["browser", t.v.rows], ["proxy", t.proxy]]) {
    const data = rows.map(row => JSON.stringify(row) + "\n").join(""), name = role + ".ndjson";
    paths[role] = join(dir, name);
    writeFileSync(paths[role], data);
    captures[role].fragments = [{ id: role, path: name, bytes: Buffer.byteLength(data), records: rows.length,
      sha256: createHash("sha256").update(data).digest("hex"), sourceLineStart: 1 }];
  }
  const audit = join(dir, "audit.json"), standard = join(dir, "standard.json");
  writeFileSync(audit, JSON.stringify(scenario));
  for (const capture of Object.values(captures)) delete capture.fragments;
  writeFileSync(standard, JSON.stringify(scenario));
  const script = fileURLToPath(new URL("../../scripts/check-first-frame-trace.mjs", import.meta.url));
  const guard = fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url));
  function run(args) {
    const child = spawnSync(process.execPath, ["--require", guard, script, ...args], { encoding: "utf8", timeout: 10000, maxBuffer: 8 * 1024 * 1024 });
    assert.ifError(child.error); assert.equal(child.signal, null); assert.ok(child.stdout, child.stderr);
    return { status: child.status, report: JSON.parse(child.stdout) };
  }
  return { dir, standard: () => run(["--scenario", standard, "--browser", paths.browser, "--proxy", paths.proxy]),
    audit: (output, args = []) => run(["--audit", "--scenario", audit, "--page", t.v.scope.page, "--action", t.v.scope.action,
      "--output-dir", join(dir, output), ...args]) };
}

test("historical 0.18.1 and 0.19.0 manifests stay strict while old local installation remains unresolved", { timeout: 20000 }, testContext => {
  for (const version of ["0.18.1", "0.19.0"]) {
    for (const kind of ["event", "installed", "published"]) {
      const newer = fixture({ legacy: true, clock: false });
      let widened;
      if (kind === "event") {
        const end = newer.proxy.pop();
        widened = { ...fixture({ clock: false }).old, sequence: end.sequence, at: end.at - 1 };
        newer.proxy.push(widened, { ...end, sequence: end.sequence + 1, highWater: end.highWater + 1 });
      } else if (kind === "installed") {
        widened = Object.assign(newer.installed, { changedCues: 1, unlinkedCues: 0, records: [[material, 1, oldStamp]] });
      } else widened = Object.assign(newer.scoped, { material });
      assert.equal(validateActualTrace(widened), null);
      const input = prepare(testContext, newer, version);
      for (const rejected of [input.standard(), input.audit("rejected")]) {
        assert.equal(rejected.status, 2);
        assert.ok(rejected.report.diagnostics.some(row => row.code === "invalid-input" &&
          row.source?.owner === widened.incarnation && row.source?.sequence === widened.sequence));
      }
    }
    const legacy = fixture({ legacy: true, clock: false });
    const result = prepare(testContext, legacy, version).standard();
    assert.ok([0, 1].includes(result.status), JSON.stringify(result.report.diagnostics));
    assert.ok(result.report.actions[0].actual.diagnostics.some(row => row.code === "unresolved-subtitle-publication"));
  }
});

// Source version is immutable ddab32d6. Public acceptance remains an
// outstanding protected gate until coordinator verifies official npm bytes.
test("literal 0.20.0 public subtitle manifest agrees across standard, audit and resumed chunks", { timeout: 120000 }, async testContext => {
  const t = fixture(), input = prepare(testContext, t, "0.20.0");
  const standard = input.standard();
  assert.ok([0, 1].includes(standard.status));
  const checked = standard.report.actions[0];
  exactLink(t, { operations: checked.actual.operations, diagnostics: checked.actual.diagnostics });
  const early = checked.cuts.find(cut => cut.sequence === t.installed.sequence);
  const late = checked.cuts.find(cut => cut.sequence === t.clockRecord.sequence);
  assert.notEqual(delivery(early.facts, t.installed).state, "completed");
  exactLink(t, late.facts);
  const chosen = input.audit("selected", ["--cut-sequence", String(t.clockRecord.sequence), "--cut-kind", "evidence-change"]);
  assert.ok([0, 1].includes(chosen.status));
  const sections = (directory, descriptor, section) => descriptor.parts.filter(part => part.section === section).flatMap(part =>
    readFileSync(join(directory, part.path), "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line)));
  const selectedCuts = sections(join(input.dir, "selected"), chosen.report.audit, "cuts");
  exactLink(t, selectedCuts[0].facts);
  const linked = delivery(selectedCuts[0].facts, t.installed).evidence.find(loc => loc.owner === owner && loc.sequence === t.old.sequence);
  assert.deepEqual([linked.fragment, linked.fragmentLine, linked.sourceLine], ["proxy", t.old.sequence, t.old.sequence]);
  async function replay(output, chunk) {
    let result = input.audit(output, ["--all-cuts", "--chunk-markers", chunk]);
    for (let i = 0; result.report.runStatus === "pending" && i < 30; i++)
      result = input.audit(output, ["--all-cuts", "--chunk-markers", chunk, "--resume"]);
    assert.equal(result.report.runStatus, "finished");
    const dir = join(input.dir, output);
    const names = (await readdir(dir)).filter(name => /^cut-\d+$/.test(name)).sort();
    return names.map(name => {
      const cutDir = join(dir, name), descriptor = JSON.parse(readFileSync(join(cutDir, "descriptor.json")));
      return { marker: descriptor.marker, digest: descriptor.membershipDigest, order: descriptor.orderDigest,
        values: sections(cutDir, descriptor, "cuts") };
    });
  }
  const full = await replay("full", "128"), resumed = await replay("resumed", "1");
  assert.deepEqual(resumed, full);
  assert.deepEqual(resumed.find(cut => cut.marker.sequence === t.clockRecord.sequence).values, selectedCuts);
});
