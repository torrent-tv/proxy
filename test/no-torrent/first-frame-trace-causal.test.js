import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { validateActualTrace } from "../../contract/actual-trace.js";
import { atOnlyConflict, changingObservations, crossClock, envelopeAudit, framePublication, lateSampleLink, observedFailure, occupancyEpochs, openingSamples,
  openingTimeline, ownerReceipts, parseCompletionScope, point, publishedConflict, releasedMedia, retainedExcerpt, retryLifecycle, sameOwnerOrder,
  sameOwnerPredecessors, sharedWork, transferParse } from "./fixtures/first-frame-trace/causal/tapes.js";

const cli = fileURLToPath(new URL("../../scripts/check-first-frame-trace.mjs", import.meta.url));
const guard = fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url));
const timeout = 10000;
const ndjson = rows => rows.map(row => JSON.stringify(row)).join("\n") + "\n";
const roles = tape => ["browser", "proxy", ...(tape.relay ? ["relay"] : [])];

function validateTape(tape, malformed = []) {
  // The missing baseline command is not allowed to mask bad test setup.
  for (const role of roles(tape)) for (const row of tape[role]) {
    assert.equal(validateActualTrace(row)?.reason ?? null, malformed.includes(row) ? "invalid-fields" : null,
      `fixture wire shape: ${role}/${row.incarnation}/${row.sequence}`);
  }
}

function run(tape, requirement, malformed = [], flags = []) {
  validateTape(tape, malformed);
  assert.ok(existsSync(cli), `missing AC behavior: the offline checker must report ${requirement} for this wire-valid tape`);
  const temp = mkdtempSync(join(tmpdir(), "first-frame-causal-"));
  try {
    const path = name => join(temp, name);
    writeFileSync(path("scenario.json"), JSON.stringify(tape.scenario));
    for (const role of roles(tape)) writeFileSync(path(`${role}.ndjson`), ndjson(tape[role]));
    const inputs = roles(tape).flatMap(role => [`--${role}`, path(`${role}.ndjson`)]);
    const result = spawnSync(process.execPath, ["--require", guard, cli, "--scenario", path("scenario.json"), ...inputs, ...flags],
      { encoding: "utf8", timeout: 3500, maxBuffer: 16_777_216 });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.ok(result.stdout, `no report for ${requirement} (exit ${result.status}, ${result.stderr})`);
    const output = JSON.parse(result.stdout);
    assert.equal(output.version, 1);
    return { ...output, status: result.status };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

const change = (tape, record, replacement) => ({ ...tape, ...Object.fromEntries(roles(tape).map(role =>
  [role, tape[role].flatMap(row => row === record ? replacement : [row])])) });
const patch = (tape, record, fields) => change(tape, record, [{ ...record, ...fields }]);
const action = (report, page, id = "viewer-action") => {
  const selected = report.actions.find(entry => entry.page === page && entry.action === id);
  assert.ok(selected, `no selected action ${page}/${id}`);
  return selected;
};
const seen = (locators, record) => locators.some(loc => loc.owner === record.incarnation && loc.sequence === record.sequence);
function hasEvidence(value, record) {
  if (value === null || typeof value !== "object") return false;
  if (value.owner === record.incarnation && value.sequence === record.sequence) return true;
  return Object.values(value).some(child => hasEvidence(child, record));
}
const nodeFor = (report, record) => report.physical.nodes.find(node => seen(node.evidence, record));
function exactEdge(report, from, to) {
  const source = nodeFor(report, from);
  const target = nodeFor(report, to);
  return source && target && report.physical.edges.find(edge => edge.kind === "dependency" && edge.from === source.id && edge.to === target.id);
}
const atSeq = (selected, seq) => {
  const cut = selected.cuts.find(value => value.sequence === seq && value.kind === "evidence-change");
  assert.ok(cut, `missing evidence-change cut at sequence ${seq}`);
  return cut;
};
const rounded = value => Number(value.toFixed(1));
const reports = report => [...report.diagnostics, ...report.actions.flatMap(entry => entry.actual.diagnostics)];
function diagnostic(report, code, record) {
  const found = reports(report).find(entry => entry.code === code && (!record || entry.source && seen([entry.source], record)));
  assert.ok(found, `expected diagnostic ${code}${record ? ` for ${record.incarnation}/${record.sequence}` : ""}`);
  return found;
}

for (const [name, copyEnds, elapsed, last] of [["inside", 4000, 8000, "open"], ["after", 9000, 10000, "deferred"]]) {
  test(`deferred copy ending ${name} opening never adds overlapping or envelope time`, { timeout }, () => {
    const t = openingTimeline(copyEnds);
    const report = run(t, `the hand-calculated ${elapsed} ms input/open/copy/processing timeline`);
    const selected = action(report, t.v.scope.page);
    const { criticalPath } = selected.actual;
    assert.equal(criticalPath.elapsedMs, elapsed);
    assert.deepEqual(criticalPath.coveredMs, { min: elapsed, max: elapsed });
    assert.deepEqual(criticalPath.unexplainedMs, { min: 0, max: 0 });
    const chosen = t.edges.find(row => row.job === "process" && row.relatedJob === last);
    const other = t.edges.find(row => row.job === "process" && row.relatedJob !== last);
    assert.ok(criticalPath.edges.some(edge => edge.kind === "dependency" && seen(edge.evidence, chosen)));
    assert.ok(!criticalPath.edges.some(edge => seen(edge.evidence, other)), "a strictly earlier overlapping path is not a last predecessor");
    assert.ok(report.physical.edges.some(edge => edge.kind === "envelope"));
    assert.ok(!criticalPath.edges.some(edge => edge.kind === "envelope"));
  });
}

test("unequal effective processing episodes weigh useful work by active time, not by episode count", { timeout }, () => {
  const t = sharedWork();
  const report = run(t, "the weighted 2.5 media-seconds/s rate from one second plus nine media seconds");
  const picture = report.physical.jobs.find(job => job.owner === t.p.incarnation && job.job === "picture");
  assert.ok(picture);
  assert.equal(picture.service.value, 2.5);
  assert.equal(picture.service.unit, "media-seconds/s");
  assert.equal(picture.service.provenance, "measured");
  assert.ok(seen(picture.evidence, t.firstSample) && seen(picture.evidence, t.secondSample));
  const active = picture.intervals.filter(interval => interval.state === "executing").map(({ start, end }) => [start, end]);
  assert.equal(active[0]?.[0], 50000);
  assert.equal(active.at(-1)?.[1], 56200);
  assert.equal(active.reduce((sum, [start, end]) => sum + end - start, 0), 4200);
  assert.ok(active.every(([start, end]) => end <= 54000 || start >= 56000));
  assert.ok(picture.intervals.some(interval => interval.state === "paused" && interval.start === 54000 && interval.end === 56000));
});

test("one canceled demand does not interrupt the single physical job still serving another viewer", { timeout }, () => {
  const t = sharedWork();
  const report = run(t, "one shared job, separate viewer cancellation, and resilient resource membership");
  const picture = report.physical.jobs.filter(job => job.job === "picture");
  assert.equal(picture.length, 2, "same name in two owner incarnations is not one physical instance");
  assert.equal(new Set(picture.map(job => job.id)).size, 2);
  const current = picture.find(job => job.owner === t.p.incarnation);
  assert.deepEqual(current.dependants.map(entry => entry.page), [t.b.scope.page]);
  assert.equal(action(report, t.a.scope.page).actual.outcome, "cancelled");
  assert.equal(action(report, t.b.scope.page).actual.outcome, "success");
  const memory = report.physical.resources.find(resource => resource.owner === t.p.incarnation && resource.resource === "memory");
  assert.ok(memory);
  assert.equal(memory.unionMs, 6200, "one grant, reused while the competing claim is refused");
  assert.ok(!memory.intervals.some(interval => interval.amount > 8));
});

for (const [first, second, elapsed] of [["sound", "picture", 11000], ["picture", "sound", 11000], ["picture", null, 2000]]) {
  test(`the shared link counts only its released ${second ? `${first} then ${second}` : first} transfers`, { timeout }, () => {
    const t = releasedMedia(first, second);
    const report = run(t, `the ${elapsed} ms #259 chronology with ${first}${second ? ` and ${second}` : " only"}`);
    const { actual } = action(report, t.v.scope.page);
    assert.equal(actual.criticalPath.elapsedMs, elapsed);
    const last = t.tracks.at(-1);
    assert.ok(hasEvidence(actual.operations, last.received));
    const link = report.physical.resources.find(resource => resource.owner === t.v.scope.page && ["shared-link", "media-lane"].includes(resource.resource));
    assert.ok(link);
    assert.equal(link.unionMs, second ? 2000 : 1000);
    const busy = link.intervals.filter(interval => interval.end !== null && interval.end > interval.start &&
      t.tracks.some(track => seen(interval.evidence, track.received) || interval.start === track.dispatch.at))
      .map(({ start, end }) => [start, end]);
    assert.deepEqual(busy, second ? [[1000, 2000], [10000, 11000]] : [[1000, 2000]]);
    if (!second) assert.ok(!actual.operations.some(row => row.identity.track === "sound-track" && row.applicability === "required"));
  });
}

test("two seconds of exact transfer precede one second of its parse", { timeout }, () => {
  const t = transferParse();
  const report = run(t, "the #260 exact transfer-to-parse dependency and 3000 ms elapsed");
  assert.ok(exactEdge(report, t.received, t.parse));
  assert.ok(exactEdge(report, t.parse, t.parsed));
  assert.ok(!exactEdge(report, t.decoy, t.parse));
  assert.equal(action(report, t.v.scope.page).actual.criticalPath.elapsedMs, 3000);
});

for (const [label, predecessor, code] of [
  ["wrong incarnation", t => ({ ...point(t.received), owner: "other-browser" }), "missing-dependency"],
  ["wrong operation in the right slot", t => ({ ...point(t.received), op: "other-transfer" }), "missing-dependency"],
  ["same-time obsolete generation and track", t => point(t.decoy), "stale-identity"],
  ["deleted edge despite the same events", () => undefined, "missing-dependency"]
]) {
  test(`a parse cannot obtain a causal predecessor from ${label}`, { timeout }, () => {
    const t = transferParse();
    const mutant = patch(t, t.parse, { predecessor: predecessor(t) });
    const report = run(mutant, `${code} for ${label}, without a synthetic neighboring edge`);
    assert.equal(report.status, 1);
    assert.ok(!exactEdge(report, t.received, t.parse));
    assert.ok(!exactEdge(report, t.decoy, t.parse));
    const found = diagnostic(report, code, t.parse);
    assert.ok(found.affects.includes("integration"));
  });
}

test("the #262 parser and append envelopes have a 72.7 ms raw sum and 45.6 ms union, but no CPU service", { timeout }, () => {
  const t = envelopeAudit();
  const report = run(t, "the #262 measured envelope union, without an invented active processor duration");
  const envelopes = report.physical.resources.filter(resource => resource.owner === t.v.scope.page && resource.sumMs !== null && resource.unionMs !== null);
  assert.ok(envelopes.some(resource => rounded(resource.sumMs) === 72.7 && rounded(resource.unionMs) === 45.6));
  const operations = action(report, t.v.scope.page).actual.operations.filter(row => ["parse-zero", "append-init", "append-media"].includes(row.identity.op));
  assert.equal(new Set(operations.map(row => row.identity.op)).size, 3);
  assert.ok(operations.every(row => row.service === null && row.reason !== null));
});

for (const [mode, bounds, choices] of [["asymmetric", { min: 2100, max: 3100 }, 2], ["tight", { min: 2100, max: 2100 }, 0]]) {
  test(`cross-clock ${mode} evidence preserves exactly the possible last predecessors`, { timeout }, () => {
    const t = crossClock({ tight: mode === "tight" });
    const report = run(t, `conservative cross-clock placement and ${choices} unresolved last-predecessor alternatives`);
    const actual = action(report, t.v.scope.page).actual;
    const local = nodeFor(report, t.localEnd);
    const far = nodeFor(report, t.farEnd);
    const join = nodeFor(report, t.join);
    assert.ok(local && far && join);
    assert.deepEqual(local.bounds, { min: 2600, max: 2600 });
    assert.deepEqual(far.bounds, bounds);
    const choice = actual.criticalPath.alternatives.find(entry => entry.node === join.id);
    if (choices) assert.deepEqual(new Set(choice?.predecessors), new Set([far.id, local.id]));
    else assert.equal(choice, undefined);
    assert.ok(actual.criticalPath.unexplainedMs.max > 0, "clock placement does not explain an otherwise unobserved portion");
  });
}

test("a clock epoch without authority cannot yield a synthesized point alignment", { timeout }, () => {
  const t = crossClock({ unknown: true });
  const report = run(t, "an epoch diagnostic and non-point placement for a remote predecessor");
  const far = nodeFor(report, t.farEnd);
  assert.ok(far);
  assert.ok(far.bounds.min === null || far.bounds.max === null || far.bounds.min !== far.bounds.max);
  diagnostic(report, "clock-epoch", t.clock);
});

test("an exact repeated counter record is idempotent while a second assertion for the same counter bracket is not", { timeout }, () => {
  const t = transferParse();
  const repeated = change(t, t.last, [t.last, structuredClone(t.last)]);
  const duplicate = change(t, t.accepted, [{ ...t.last, sequence: t.accepted.sequence }]);
  const original = run(t, "the first immutable physical counter increment");
  const unchanged = run(repeated, "unchanged quantities from exact repeat delivery");
  assert.deepEqual(unchanged.physical.resources.map(resource => [resource.owner, resource.resource, resource.sumMs, resource.unionMs]),
    original.physical.resources.map(resource => [resource.owner, resource.resource, resource.sumMs, resource.unionMs]));
  assert.ok(!reports(unchanged).some(entry => entry.code === "duplicate-counter"));
  const counter = run(duplicate, "duplicate-counter from a second sequence slot with the same counter bracket");
  assert.equal(counter.status, 1);
  diagnostic(counter, "duplicate-counter");
});

test("a cumulative counter falling within the same resource and epoch never creates a negative measurement", { timeout }, () => {
  const t = transferParse();
  const report = run(patch(t, t.last, { bytes: 24 }), "invalid-order for a decreasing cumulative counter");
  assert.equal(report.status, 1);
  diagnostic(report, "invalid-order");
});

for (const [field, code] of [["unit", "missing-unit"], ["resource", "missing-resource"]]) {
  test(`a scoped service observation lacking its ${field} cannot be used for a calculation`, { timeout }, () => {
    const t = sharedWork();
    const invalid = { ...t.firstSample };
    delete invalid[field];
    const report = run(change(t, t.firstSample, [invalid]), `invalid-input and ${code} on the specific observation`, [invalid]);
    assert.equal(report.status, 2);
    const error = diagnostic(report, code, invalid);
    assert.equal(error.field, field);
    diagnostic(report, "invalid-input");
  });
}

test("a direct predecessor cycle is diagnosed even with complete physical owner sequences", { timeout }, () => {
  const t = openingTimeline(4000);
  const edge = t.edges.find(row => row.job === "open" && row.relatedJob === "input");
  const report = run(patch(t, edge, { job: "open", relatedJob: "process" }), "dependency-cycle for open -> processing -> open");
  assert.equal(report.status, 1);
  diagnostic(report, "dependency-cycle");
});

test("decreasing browser observation order does not become an earlier retrospective event", { timeout }, () => {
  const t = framePublication();
  const report = run(patch(t, t.end, { observedAt: 1098 }), "invalid-order when publication regresses in owner sequence");
  assert.equal(report.status, 1);
  diagnostic(report, "invalid-order");
});

test("a missing action terminal is not repaired by preserving complete browser stream closure", { timeout }, () => {
  const t = observedFailure();
  const neutral = { version: 2, producer: "browser", incarnation: t.end.incarnation, sequence: t.end.sequence, at: t.end.at,
    event: "opening-state", row: "A0.0", scope: { page: t.v.scope.page, action: t.v.scope.action, revision: 1, consumer: t.v.scope.consumer, generation: 1 },
    state: "unknown", reason: "not-observed" };
  const report = run(change(t, t.end, [neutral]), "missing-terminal despite a contiguous and closed producer stream");
  assert.equal(report.status, 1);
  assert.equal(action(report, t.v.scope.page).actual.outcome, "unknown");
  diagnostic(report, "missing-terminal");
});

test("a bounded-looking window without independent closure cannot certify pre-existing retained work", { timeout }, () => {
  const t = sharedWork();
  const opened = change(t, t.p.rows[0], []);
  opened.scenario = structuredClone(t.scenario);
  opened.scenario.captures.proxy.mode = "window";
  const report = run(opened, "missing-capture-boundary for the retained owner's unproved pre-window history");
  assert.equal(report.status, 1);
  diagnostic(report, "missing-capture-boundary");
});

test("retry retains its original action clock and a late old-revision observation cannot complete the retry", { timeout }, () => {
  const t = retryLifecycle();
  const report = run(t, "original origin and failed retry independent of an earlier revision's available media");
  const actual = action(report, t.v.scope.page).actual;
  assert.equal(actual.originAt, 100);
  assert.equal(actual.outcome, "failed");
  assert.equal(actual.criticalPath.elapsedMs, 300);
  assert.ok(!actual.operations.some(row => row.identity.revision === 2 && seen(row.evidence, t.old)));
  assert.ok(actual.operations.some(row => row.identity.revision === 1 && seen(row.evidence, t.old)) ||
    reports(report).some(row => row.code === "stale-identity" && row.source && seen([row.source], t.old)));
});

test("an exact retained picture target and a target at the exclusive range endpoint are different seek evidence", { timeout }, () => {
  const prepared = framePublication();
  const miss = framePublication({ seek: "unbuffered", target: 14 });
  const a = action(run(prepared, "the positively witnessed retained prepared seek"), prepared.v.scope.page);
  const b = action(run(miss, "no cached seek proof at the exclusive upper endpoint"), miss.v.scope.page);
  const accepted = op => ["completed", "cached"].includes(op.state) && op.identity.buffer === "existing-buffer";
  assert.ok(a.actual.operations.some(op => accepted(op) && seen(op.evidence, prepared.retention)));
  assert.ok(!b.actual.operations.some(op => accepted(op) && seen(op.evidence, miss.retention)));
  assert.ok(!a.actual.operations.some(op => ["B7.v", "B8.v", "B12.v"].includes(op.key) && op.applicability === "required" && op.identity.seekId === "exact-seek"));
});

test("requiring subtitles cannot be certified by a current picture or by missing unreleased subtitle selection evidence", { timeout }, () => {
  const t = transferParse();
  t.scenario.actions[0].setup.subtitles = "required";
  const report = run(t, "unresolved required subtitle readiness without a fabricated published subtitle veto or decision");
  const actual = action(report, t.v.scope.page).actual;
  const subtitles = actual.operations.filter(op => ["C3", "SubPackets", "SubCues", "SubDelivery", "SubVeto"].includes(op.key));
  assert.ok(subtitles.some(op => ["required", "undecided"].includes(op.applicability)));
  assert.ok(subtitles.every(op => !["completed", "cached"].includes(op.state) && op.service === null));
  assert.ok(!subtitles.some(op => seen(op.evidence, t.decoy)));
  assert.notEqual(report.verdict.readiness, "ready");
});

test("a delayed frame observation changes retrospective facts but leaves the full first-second cut invariant", { timeout }, () => {
  const t = framePublication();
  const without = change(t, t.end, []);
  const replaced = patch(t, t.end, { outcome: "no-frame" });
  const repeated = change(t, t.end, [t.end, structuredClone(t.end)]);
  const get = tape => action(run(tape, "the first-second cut and independent witnessed frame publication"), t.v.scope.page);
  const base = get(t);
  const cut = base.cuts.find(row => row.kind === "first-second");
  assert.equal(cut?.at, 1100);
  assert.equal(cut.sequence, t.atDeadline.sequence);
  assert.equal(cut.facts.estimate, null);
  assert.ok(!hasEvidence(cut.facts, t.end));
  for (const suffix of [without, replaced, repeated]) assert.deepEqual(get(suffix).cuts.find(row => row.kind === "first-second"), cut);
  assert.equal(base.actual.terminal.at, 1095);
  assert.equal(base.actual.terminal.observedAt, 1150);
  const terminalCut = base.cuts.find(row => row.kind === "terminal");
  assert.equal(terminalCut?.at, 1150);
  assert.equal(terminalCut.sequence, t.end.sequence);
  assert.equal(get(without).actual.outcome, "unknown");
  assert.equal(get(replaced).actual.outcome, "no-frame");
});

test("a late participant link cannot turn a shared copy sample into early compatible service", { timeout }, () => {
  const t = lateSampleLink();
  const get = tape => action(run(tape, "a shared copy sample admitted only with all in-prefix participants"), t.v.scope.page);
  const selected = get(t);
  const current = atSeq(selected, t.cut.sequence);
  assert.ok(!hasEvidence(current.facts, t.late));
  const isRate = row => row.service?.resource === "copy-device" && row.service?.value === 10000 && row.service?.unit === "bytes/s";
  assert.ok(![...current.facts.operations, ...current.facts.physical.jobs].some(isRate));
  const replaced = patch(t, t.late, { job: "header-copy" });
  const removed = change(t, t.late, []);
  for (const variant of [replaced, removed, change(t, t.late, [t.late, { ...t.late, job: "header-copy" }])]) {
    assert.deepEqual(atSeq(get(variant), t.cut.sequence), current);
  }
});

test("the real R10 send cut is unchanged when its not-yet-received remote acceptance is removed or disputed", { timeout }, () => {
  const t = retainedExcerpt();
  const accept = t.proxy.find(row => row.sequence === 21);
  const prepare = t.proxy.find(row => row.sequence === 26);
  const sent = t.browser.find(row => row.sequence === 288);
  const receipt = t.browser.find(row => row.sequence === 305);
  const frame = t.browser.find(row => row.sequence === 2194);
  const dispatch = t.browser.find(row => row.sequence === 289);
  const get = tape => action(run(tape, "real R10 send/cut/receipt isolation and retrospective physical-vs-observation marks"), t.page, t.action);
  const base = get(t);
  const first = atSeq(base, dispatch.sequence);
  assert.equal(first.at, dispatch.at);
  assert.ok(hasEvidence(first.facts, sent));
  for (const late of [accept, prepare, receipt, frame]) assert.ok(!hasEvidence(first.facts, late));
  const replacement = { ...accept, op: "replacement-remote-op" };
  for (const suffix of [change(t, accept, []), change(t, accept, [replacement]), change(t, accept, [accept, replacement]), change(t, receipt, [])]) {
    assert.deepEqual(atSeq(get(suffix), dispatch.sequence), first);
  }
  assert.equal(base.actual.terminal.at, 43809.7);
  assert.equal(rounded(base.actual.terminal.observedAt - base.actual.terminal.at), 42.2);
  assert.equal(base.cuts.find(row => row.kind === "terminal")?.at, frame.observedAt);
});

test("a fully observed failed intent can be trace-complete with unavailable work and no numeric estimate", { timeout }, () => {
  const t = observedFailure();
  const report = run(t, "complete logging despite explicit failure and authoritative no-number evidence");
  const selected = action(report, t.v.scope.page);
  assert.equal(report.status, 0);
  assert.equal(selected.actual.outcome, "failed");
  assert.deepEqual(selected.verdict, { logging: "complete", readiness: "unavailable" });
  const unavailable = selected.actual.operations.find(row => row.key === "A0.0" && seen(row.evidence, t.observed));
  assert.ok(unavailable);
  assert.equal(unavailable.service, null);
  assert.equal(unavailable.work, null);
  assert.equal(unavailable.reason, "workload-unknown");
  assert.equal(selected.cuts.find(row => row.kind === "terminal")?.facts.estimate, null);
  assert.ok(report.coverage.applicable.measurement.counts.unavailable > 0);
  assert.ok(report.coverage.applicable.calculation.counts.unavailable > 0);
});

function locator(tape, role, record) {
  const line = tape[role].indexOf(record) + 1;
  assert.ok(line > 0);
  return { role, line, owner: record.incarnation, sequence: record.sequence };
}

const withLocator = (evidence, expected) => evidence.some(loc => loc.role === expected.role && loc.line === expected.line &&
  loc.owner === expected.owner && loc.sequence === expected.sequence);

function assertExactSource(diagnostics, code, source, message) {
  const found = diagnostics.find(row => row.code === code && row.source && withLocator([row.source], source));
  assert.ok(found, message ?? `expected ${code} at ${source.role}:${source.line}`);
  return found;
}

function terminalAt(selected, sequence) {
  const found = selected.cuts.find(cut => cut.kind === "terminal" && cut.sequence === sequence);
  assert.ok(found, `missing terminal cut at sequence ${sequence}`);
  return found;
}

function linkedEdge(report, record, kind) {
  return report.physical.edges.find(edge => edge.kind === kind && seen(edge.evidence, record));
}

test("a contradiction published later in an already admitted slot leaves the entire terminal cut unchanged", { timeout }, () => {
  const t = publishedConflict();
  const finalIdentity = t.browser.at(-2);
  const amended = change(t, finalIdentity, [t.later, finalIdentity]);
  const normal = run(t, "the failure witnessed at terminal publication time 200");
  const retrospect = run(amended, "the same immutable terminal cut and a later contradictory assertion of its slot");
  const before = terminalAt(action(normal, t.v.scope.page), t.end.sequence);
  const after = terminalAt(action(retrospect, t.v.scope.page), t.end.sequence);
  assert.equal(before.at, 200);
  assert.ok(hasEvidence(before, t.end));
  assert.deepEqual(after, before);
  assert.equal(retrospect.status, 1);
  const finding = reports(retrospect).find(row => row.code === "conflicting-duplicate" && row.source && seen([row.source], t.end));
  assert.ok(finding, "the exact conflicting owner and sequence survive in the retrospective report");
});

test("a later observedAt cannot erase an at-only observation from an intervening terminal cut", { timeout }, () => {
  const clean = atOnlyConflict();
  const disputed = atOnlyConflict(true);
  validateTape(disputed);
  const before = terminalAt(action(run(clean, "the at-only job start at the intervening terminal cut"), clean.v.scope.page),
    clean.end.sequence);
  const report = run(disputed, "the same cut facts when that slot is disputed only at 260");
  const after = terminalAt(action(report, disputed.v.scope.page), disputed.end.sequence);
  assert.equal(before.at, 230);
  assert.ok(hasEvidence(before.facts.physical.jobs, clean.observation), "the ordinary record contributes an admissible cut fact");
  assert.deepEqual(after, before);
  diagnostic(report, "conflicting-duplicate", disputed.later);
});

test("only a positive exact IPC receipt admits the worker prefix through its reply sequence", { timeout }, () => {
  const t = ownerReceipts();
  const get = tape => action(run(tape, "the exact worker admission through its successful IPC reply"), t.v.scope.page);
  const positive = get(t);
  const early = atSeq(positive, t.early.sequence);
  const afterSignal = atSeq(positive, t.signalCut.sequence);
  const admitted = atSeq(positive, t.planCut.sequence);
  for (const cut of [early, afterSignal]) {
    assert.ok(!hasEvidence(cut.facts, t.workerCompleted));
    assert.ok(!hasEvidence(cut.facts, t.workerReply));
  }
  assert.ok(hasEvidence(positive.actual, t.workerCompleted));
  assert.ok(hasEvidence(admitted.facts, t.workerCompleted));
  assert.ok(hasEvidence(admitted.facts, t.workerReply));
  assert.ok(!hasEvidence(admitted.facts, t.workerFuture));
  const denied = [patch(t, t.acceptIpc, { phase: "reject", reason: "stale-result" }),
    patch(t, t.acceptIpc, { phase: "accept" }), patch(t, t.acceptIpc, { request: "another-request" }),
    patch(t, t.acceptIpc, { scope: { ...t.acceptIpc.scope, generation: 0 } }), ownerReceipts({ splitWorker: true })];
  for (const variant of denied) {
    const selected = get(variant);
    assert.deepEqual(atSeq(selected, t.early.sequence), early);
    const cut = atSeq(selected, t.planCut.sequence);
    assert.ok(!hasEvidence(cut.facts, t.workerCompleted));
    assert.ok(!hasEvidence(cut.facts, variant.workerReply ?? t.workerReply));
  }
});

test("only a current positive Signal receipt admits the relay path through its exact answer", { timeout }, () => {
  const t = ownerReceipts();
  const get = tape => action(run(tape, "the current relay Signal receipt and exact relay witness prefix"), t.v.scope.page);
  const selected = get(t);
  const early = atSeq(selected, t.early.sequence);
  const later = atSeq(selected, t.planCut.sequence);
  assert.ok(!hasEvidence(early.facts, t.relayForward));
  assert.ok(!hasEvidence(early.facts, t.relayAnswer));
  assert.ok(hasEvidence(later.facts, t.relayForward));
  assert.ok(hasEvidence(later.facts, t.relayAnswer));
  assert.ok(!hasEvidence(later.facts, t.relayFuture));
  const alternatives = [patch(t, t.acceptSignal, { phase: "reject", reason: "stale-result" }),
    patch(t, t.acceptSignal, { link: "unrelated-signal" }), patch(t, t.acceptSignal, { attempt: "previous-attempt" })];
  for (const variant of alternatives) {
    const denied = get(variant);
    assert.deepEqual(atSeq(denied, t.early.sequence), early);
    const cut = atSeq(denied, t.planCut.sequence);
    assert.ok(!hasEvidence(cut.facts, t.relayForward));
    assert.ok(!hasEvidence(cut.facts, t.relayAnswer));
  }
});

test("incompatible proven cross-owner bounds reject the exact proposed predecessor but unknown clocks do not", { timeout }, () => {
  const t = crossClock({ impossible: true });
  const report = run(t, "invalid-order when a remote completion cannot precede the joined work's start");
  const link = t.edges.find(link => link.relatedJobOwner === t.remote.incarnation);
  assert.equal(report.status, 1);
  assert.deepEqual(nodeFor(report, t.join)?.bounds, { min: 3200, max: 3200 });
  assert.deepEqual(nodeFor(report, t.farEnd)?.bounds, { min: 3300, max: 3400 });
  assert.ok(!exactEdge(report, t.farEnd, t.join));
  assert.ok(!linkedEdge(report, link, "dependency"));
  const found = assertExactSource(reports(report), "invalid-order", locator(t, "proxy", link));
  assert.ok(found.affects.includes("integration"));
  const unknown = crossClock({ impossible: true, unknown: true });
  const farReceipt = unknown.browser.find(row => row.event === "opening-witness" && row.phase === "receipt" && row.request === unknown.clock.request);
  const noBracket = change(unknown, farReceipt, [{ version: 2, producer: "browser", incarnation: farReceipt.incarnation,
    sequence: farReceipt.sequence, at: farReceipt.at, event: "identity", page: unknown.v.scope.page, action: unknown.v.scope.action,
    revision: unknown.v.scope.revision, request: farReceipt.request }]);
  const unaligned = run(noBracket, "the same raw marks without a valid matching clock bracket and no fabricated order contradiction");
  diagnostic(unaligned, "clock-epoch", unknown.clock);
  const unknownLink = unknown.edges.find(link => link.relatedJobOwner === unknown.remote.incarnation);
  const source = locator(unknown, "proxy", unknownLink);
  assert.ok(!reports(unaligned).some(row => row.code === "invalid-order" && row.source && withLocator([row.source], source)));
});

test("same-owner local completion after the dependent starts is an order error even without any browser receipt", { timeout }, () => {
  const t = sameOwnerOrder();
  const report = run(t, "exact same-owner order error without any browser-to-proxy clock bracket");
  assert.equal(report.status, 1);
  assert.ok(!exactEdge(report, t.predecessor, t.successor));
  assert.ok(!linkedEdge(report, t.link, "dependency"));
  const found = assertExactSource(reports(report), "invalid-order", locator(t, "proxy", t.link));
  assert.ok(found.affects.includes("integration"));
});

test("one continuous owner locally orders the last predecessor without browser-clock bounds", { timeout }, () => {
  const t = sameOwnerPredecessors();
  const report = run(t, "one locally last predecessor, not two alternatives without a clock projection");
  const earlier = exactEdge(report, t.earlier, t.join);
  const later = exactEdge(report, t.later, t.join);
  assert.ok(earlier && later, "both causal links are actual and only their last-predecessor ranking differs");
  for (const boundary of [t.earlier, t.later, t.join]) {
    assert.deepEqual(nodeFor(report, boundary).bounds, { min: null, max: null });
  }
  const { criticalPath } = action(report, t.v.scope.page).actual;
  const contains = edge => criticalPath.edges.some(row => row.kind === edge.kind && row.from === edge.from && row.to === edge.to);
  assert.ok(contains(later), "1050 is the latest finish on the same uninterrupted owner clock");
  assert.ok(!contains(earlier), "1040 is not a last predecessor");
  assert.ok(!criticalPath.alternatives.some(row => row.node === later.to && row.predecessors.includes(earlier.from)),
    "unknown browser bounds cannot make the earlier owner-local finish a possible last predecessor");
});

test("opening service cannot charge witnessed suspended wall time as active work", { timeout }, () => {
  const t = openingSamples();
  const control = run(t, "measured opening active time excluding the 20 ms pause");
  const correct = action(control, t.v.scope.page).actual.operations.find(op => op.identity.op === t.op.op);
  assert.ok(correct?.service, "the measurement with exact active time is usable");
  const invalid = patch(t, t.second, { activeMs: 60 });
  const report = run(invalid, "a supposed 60 ms active sample straddling a 20 ms pause");
  const operation = action(report, t.v.scope.page).actual.operations.find(op => op.identity.op === t.op.op);
  assert.ok(operation);
  assert.ok(!operation.service || operation.service.sampleEnd < t.second.sampleEnd);
  assert.ok(!report.physical.jobs.some(job => job.job === t.op.op && job.service?.sampleEnd === t.second.sampleEnd));
});

test("a decreasing opening-work counter in the same epoch cannot supply a numeric latest sample", { timeout }, () => {
  const t = openingSamples();
  const modified = { ...t.second, done: 20, remaining: 40 };
  const invalid = change(t, t.second, [modified]);
  const report = run(invalid, "invalid-order and no new service from a decreasing opening-work counter");
  assert.equal(report.status, 1);
  const found = assertExactSource(reports(report), "invalid-order", locator(invalid, "browser", modified));
  assert.ok(found.affects.includes("measurement") || found.affects.includes("calculation"));
  const measured = action(report, t.v.scope.page).actual.operations.find(op => op.identity.op === t.op.op);
  assert.ok(measured);
  assert.notEqual(measured.work?.done, 20);
  assert.ok(!measured.service || measured.service.sampleEnd < t.second.sampleEnd);
});

test("one resource observed across a clock discontinuity has separate occupancy intervals and unions", { timeout }, () => {
  const t = occupancyEpochs();
  const report = run(t, "separate 30 ms and 20 ms same-resource occupancy on each side of the discontinuity");
  const resources = report.physical.resources.filter(row => row.owner === t.p.incarnation && row.resource === t.resource);
  const timed = resources.filter(row => row.unionMs !== null && row.unionMs > 0);
  assert.deepEqual(timed.map(row => row.unionMs).sort((a, b) => a - b), [20, 30]);
  assert.equal(new Set(timed.map(row => row.epoch)).size, 2);
  const before = timed.find(row => hasEvidence(row, t.before));
  const after = timed.find(row => hasEvidence(row, t.after));
  assert.ok(before && after && before !== after);
  assert.equal(before.unionMs, 30);
  assert.equal(after.unionMs, 20);
  assert.ok(!timed.some(row => row.intervals.some(interval => interval.start < t.mark.at && (interval.end ?? Infinity) > t.mark.at)));
});

for (const [which, replace] of [
  ["attempt", row => ({ ...row, attempt: 1 })],
  ["consumer", row => ({ ...row, scope: { ...row.scope, consumer: "retired-consumer" } })],
  ["seek", row => ({ ...row, scope: { ...row.scope, seekId: "previous-seek" } })],
  ["request", row => ({ ...row, request: "prior-request" })]
]) {
  test(`a current parse cannot consume an otherwise identical transfer from a stale ${which}`, { timeout }, () => {
    const t = transferParse({ seek: true });
    assert.ok(exactEdge(run(t, "the exact same-scope current seek transfer-to-parse edge"), t.received, t.parse));
    const report = run(change(t, t.received, [replace(t.received)]), `the parse refusing a stale ${which} at the exact predecessor slot`);
    assert.equal(report.status, 1);
    assert.ok(!exactEdge(report, t.received, t.parse));
    const reported = reports(report).find(row => ["stale-identity", "missing-dependency"].includes(row.code) &&
      row.source && withLocator([row.source], locator(t, "browser", t.parse)) && row.affects.includes("integration"));
    assert.ok(reported, "the current parse names its rejected predecessor, without satisfying from old work");
  });
}

for (const coordinate of ["attempt", "consumer", "seek"]) {
  test(`an old ${coordinate} terminal leaves the independently due current picture parse unfinished`, { timeout }, () => {
    const current = parseCompletionScope();
    const stale = parseCompletionScope(coordinate);
    validateTape(stale);
    const matches = identity => identity?.op === current.parse.op &&
      ["page", "action", "revision", "generation", "consumer", "seekId"].every(key => identity[key] === current.parse.scope[key]) &&
      identity.attempt === current.parse.attempt && identity.request === current.parse.request;
    const operation = report => action(report, current.v.scope.page).actual.operations.find(row => row.key === "B8.v" && matches(row.identity));
    const positive = operation(run(current, "the current picture parse completion with exact current scope"));
    assert.deepEqual([positive?.applicability, positive?.state], ["required", "completed"]);
    const report = run(stale, `the required current B8.v occurrence left unfinished by the old ${coordinate} terminal`);
    const due = operation(report);
    assert.equal(due?.applicability, "required");
    assert.notEqual(due?.state, "completed");
    assert.ok(seen(due.evidence, stale.parse), "the independently due current dispatch survives");
    assert.ok(reports(report).some(row => row.row === "B8.v" && matches(row.identity) &&
      ["missing-operation", "missing-terminal"].includes(row.code) && row.affects.includes("logging")),
    "the gap must name the exact due current picture parse, not just a rejected predecessor edge");
  });
}

for (const outcome of ["success", "cancelled", "failed"]) {
  test(`an action terminal marked ${outcome} retains the missing terminal of its already-due exact operation`, { timeout }, () => {
    const t = openingSamples();
    const neutral = { version: 2, producer: "browser", incarnation: t.v.incarnation, sequence: t.completed.sequence, at: t.completed.at,
      event: "identity", page: t.v.scope.page, action: t.v.scope.action, revision: t.v.scope.revision, consumer: t.v.scope.consumer };
    const inactiveLink = { ...neutral, sequence: t.satisfied.sequence };
    const tape = patch(change(change(t, t.completed, [neutral]), t.satisfied, [inactiveLink]), t.end, { outcome });
    const report = run(tape, `${outcome} action with an active attached opening operation's terminal still due`);
    assert.equal(report.status, 1);
    const selected = action(report, t.v.scope.page);
    assert.equal(selected.actual.outcome, outcome);
    const cut = terminalAt(selected, t.end.sequence);
    const due = cut.facts.operations.find(op => op.identity.op === t.op.op && op.identity.resource === t.op.resource);
    assert.ok(due && due.applicability === "required" && due.state !== "completed");
    const gap = cut.facts.diagnostics.find(row => ["missing-terminal", "missing-operation"].includes(row.code) &&
      row.identity?.op === t.op.op && row.identity.resource === t.op.resource && row.affects.includes("logging"));
    assert.ok(gap, "the terminal cut itself identifies the absent exact operation end");
  });
}

test("a successful action terminal keeps the exact missing predecessor of its observed parse in cut diagnostics", { timeout }, () => {
  const t = transferParse();
  const expected = { ...t.parse };
  delete expected.predecessor;
  const modified = change(t, t.parse, [expected]);
  const report = run(modified, "a successful action with an exact parse predecessor still unaccounted for at its terminal");
  assert.equal(report.status, 1);
  const selected = action(report, t.v.scope.page);
  assert.equal(selected.actual.outcome, "success");
  const final = terminalAt(selected, t.terminal.sequence);
  const gap = assertExactSource(final.facts.diagnostics, "missing-dependency", locator(modified, "browser", expected));
  assert.equal(gap.identity?.op, t.parse.op);
  assert.equal(gap.identity?.request, t.parse.request);
  assert.ok(gap.affects.includes("integration"));
});

test("the late witnessed dependency completes retrospective integration but cannot complete the admitted plan cut", { timeout }, () => {
  const early = openingTimeline(4000, { withPlanCut: true });
  const late = openingTimeline(4000, { withPlanCut: true, lateDependency: true });
  const complete = run(early, "the exact dependency inside the admitted prefix");
  const delayed = run(late, "the same completed-work prefix, with its causal link only retrospective");
  const current = atSeq(action(complete, early.v.scope.page), early.planCut.sequence);
  const past = atSeq(action(delayed, late.v.scope.page), late.planCut.sequence);
  const findLink = tape => tape.edges.find(row => row.job === "process" && row.relatedJob === "open");
  assert.ok(linkedEdge(current.facts, findLink(early), "dependency"));
  assert.ok(linkedEdge(delayed, findLink(late), "dependency"));
  assert.ok(!linkedEdge(past.facts, findLink(late), "dependency"));
  assert.ok(past.facts.operations.some(op => op.key === "F2.v" && ["completed", "cached"].includes(op.state)));
  assert.ok(past.facts.coverage.applicable.integration.counts.full < current.facts.coverage.applicable.integration.counts.full);
});

test("an exact opening envelope keeps its two actual endpoints and source locator but never becomes causal service", { timeout }, () => {
  const t = openingTimeline(4000);
  const report = run(t, "the exact linked envelope as containment separate from physical dependencies");
  const record = t.envelopes.find(row => row.job === "open");
  const source = locator(t, "proxy", record);
  const edge = linkedEdge(report, record, "envelope");
  assert.ok(edge && withLocator(edge.evidence, source));
  const toJob = id => report.physical.nodes.find(node => node.id === id)?.jobId;
  const jobs = [record.job, record.relatedJob].map(name => report.physical.jobs.find(job => job.job === name && job.owner === t.p.incarnation)?.id);
  assert.ok(jobs.every(Boolean) && jobs[0] !== jobs[1]);
  assert.deepEqual(new Set([toJob(edge.from), toJob(edge.to)]), new Set(jobs));
  assert.ok(!report.physical.edges.some(row => ["dependency", "resource"].includes(row.kind) && withLocator(row.evidence, source)));
  const critical = action(report, t.v.scope.page).actual.criticalPath;
  assert.ok(!critical.edges.some(row => withLocator(row.evidence, source)));
  assert.deepEqual(critical.coveredMs, { min: 8000, max: 8000 });
});

test("evidence changes from A to B and back to A, while consecutive repeated polls create no new cut", { timeout }, () => {
  const t = changingObservations();
  const report = run(t, "the A→B→A sequence without extra cuts from repeated polls");
  const selected = action(report, t.v.scope.page);
  for (const observed of [t.begin, t.working, t.returned]) {
    const current = atSeq(selected, observed.sequence);
    assert.ok(hasEvidence(current.facts.operations, observed));
  }
  for (const repeated of [t.repeatFirst, t.repeatLast]) {
    assert.ok(!selected.cuts.some(row => row.kind === "evidence-change" && row.sequence === repeated.sequence));
  }
});

test("incomplete participants cannot leak a numeric busy-period sample into early resource aggregation", { timeout }, () => {
  const t = lateSampleLink();
  const report = run(t, "900 measured bytes in 90 ms only after both exact copy participants are witnessed");
  const pick = physical => physical.resources.filter(row => row.owner === t.p.incarnation && row.resource === t.sample.resource);
  const early = atSeq(action(report, t.v.scope.page), t.cut.sequence);
  assert.ok(hasEvidence(early.facts.physical.jobs, t.first), "the first participant really is admitted");
  const unavailable = early.facts.diagnostics.find(row => row.source && withLocator([row.source], locator(t, "proxy", t.sample)) &&
    row.identity?.owner === t.p.incarnation && row.identity.resource === t.sample.resource &&
    row.affects.some(axis => ["measurement", "calculation"].includes(axis)));
  assert.ok(unavailable, "the absent complete participant proof names the exact resource and source sample");
  const earlyResources = pick(early.facts.physical);
  for (const resource of earlyResources) {
    assert.ok([null, 0].includes(resource.sumMs) && [null, 0].includes(resource.unionMs));
    assert.ok(!resource.samples.some(sample => typeof sample.value === "number" && hasEvidence(sample, t.sample)));
    assert.ok(!resource.intervals.some(interval => interval.end !== null && hasEvidence(interval, t.sample)), "an unproved rate sample is not a timed occupancy interval");
  }
  const participants = [t.first, t.late].map(row => report.physical.jobs.find(job => job.owner === row.incarnation && job.job === row.job)?.id);
  assert.ok(participants.every(Boolean));
  const sample = pick(report.physical).flatMap(resource => resource.samples).find(row => hasEvidence(row, t.sample));
  assert.ok(sample);
  assert.deepEqual([sample.owner, sample.resource, sample.value, sample.unit, sample.provenance, sample.sampleStart, sample.sampleEnd],
    [t.p.incarnation, "copy-device", 10000, "bytes/s", "measured", 1100, 1190]);
  assert.deepEqual(new Set(sample.participants), new Set(participants));
  assert.equal(sample.participants.length, 2);
  for (const row of [t.sample, t.first, t.late]) assert.ok(withLocator(sample.evidence, locator(t, "proxy", row)));
});

test("critical-path traversal exhaustion is emitted in the final action and cut diagnostics with exit 2", { timeout }, () => {
  const t = openingTimeline(4000, { withPlanCut: true });
  const ordinary = run(t, "a reachable multi-edge critical path under the normal traversal budget");
  assert.ok(action(ordinary, t.v.scope.page).actual.criticalPath.edges.length > 1);
  assert.ok(!reports(ordinary).some(row => row.code === "limit-exceeded"));
  const exhausted = run(t, "a real critical-path traversal exhaustion after one visit", [], ["--max-traversal", "1"]);
  assert.equal(exhausted.status, 2);
  assert.notEqual(exhausted.verdict.logging, "complete");
  assert.ok(!reports(exhausted).some(row => row.code === "invalid-input"));
  const selected = action(exhausted, t.v.scope.page);
  assert.notEqual(selected.verdict.logging, "complete");
  assert.ok(selected.actual.diagnostics.some(row => row.code === "limit-exceeded"));
  assert.ok(selected.cuts.some(cut => cut.facts.diagnostics.some(row => row.code === "limit-exceeded")));
});
