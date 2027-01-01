import assert from "node:assert/strict";
import { test } from "node:test";
import { reconstructActualTrace, validateActualTrace } from "../../contract/actual-trace.js";
import { actionLifecycle } from "../../scripts/first-frame-trace/action.js";
import { buildPhysical } from "../../scripts/first-frame-trace/physical.js";
import { projectOperations } from "../../scripts/first-frame-trace/operations.js";
import { viewer } from "./fixtures/first-frame-trace/causal/tapes.js";

const CHECK = { timeout: 10000 };
const owner = "physical-proxy";
const versions = { proxy: "2.123.12", contract: "0.21.0", server: "0.79.12", addon: null };
const slot = r => JSON.stringify([r.incarnation, r.sequence]);
const seen = (locators, r) => locators.some(loc => loc.owner === r.incarnation && loc.sequence === r.sequence);
const at = (model, record, code, field) => model.diagnostics.some(f => f.code === code && (!field || f.field === field) && f.source && seen([f.source], record));
const claimError = (model, record) => model.diagnostics.some(f => f.field === "claim" && f.source && seen([f.source], record));
const edge = (model, from, to) => model.physical.edges.find(e => e.kind === "dependency" && e.from === slot(from) && e.to === slot(to));

function writer(incarnation = owner) {
  const rows = [];
  const write = (at, event, fields) => {
    const row = { version: 2, producer: "proxy", incarnation, sequence: rows.length + 1, at, event, ...fields };
    rows.push(row);
    return row;
  };
  write(1000, "stream", { phase: "begin" });
  return { rows, write };
}
function entries(rows) {
  const lines = new Map();
  return rows.map(record => {
    assert.equal(validateActualTrace(record), null, JSON.stringify(record));
    const role = record.producer === "browser" ? "browser" : "proxy";
    const line = (lines.get(role) ?? 0) + 1;
    lines.set(role, line);
    return { record, source: { role, line, owner: record.incarnation, sequence: record.sequence } };
  });
}
function inspect(rows, selected, audit = true) {
  const input = entries(rows);
  const lifecycle = selected && actionLifecycle(input, selected, { prospective: true });
  const graph = buildPhysical(input, { scope: lifecycle?.scope, prospective: Boolean(selected), audit, clockWitnesses: true });
  const operation = lifecycle && projectOperations(input, selected, lifecycle, graph, [], { producerVersions: versions, audit, clockWitnesses: true });
  return { ...graph, operations: operation?.operations ?? [], opDiagnostics: operation?.diagnostics ?? [] };
}
const patch = (rows, target, changes) => rows.map(r => r === target ? { ...r, ...changes } : r);
const omit = (rows, target) => rows.filter(r => r !== target);

function memoryTape({ release = true, grant = true, overlap = true } = {}) {
  const v = viewer("memory-page");
  const p = writer(), w = p.write;
  const allocation = "allocation-a", second = "allocation-b", firstBorrower = "request-video", secondBorrower = "request-audio";
  const source = "input-source";
  const job = (at, id, process, resource, phase = "start") => w(at, "job", { job: id, process, resource, phase,
    ...(phase === "end" ? { outcome: "success" } : {}) });
  const dep = (at, id, phase) => w(at, "dependency", { page: v.scope.page, action: v.scope.action, revision: v.scope.revision, job: id, jobOwner: owner, phase });
  const associate = (at, id) => { w(at, "work-link", { job: id, relation: "source", value: source }); w(at, "work-link", { job: id, relation: "file", value: 0 }); };
  const claim = (at, id, allocation, phase, bytes = 100) => w(at, "work-claim", { job: id, claim: allocation, resource: "input-memory",
    kind: "memory", amount: bytes, unit: "bytes", phase, ...(phase === "withdrawn" ? { reason: "stopped" } : {}) });
  const demand = (at, id, phase, from, to) => w(at, "work-range", { job: allocation, source, coordinate: "file", file: 0,
    from, to, phase, demand: id });
  job(1001, firstBorrower, "P8.v", "input"); associate(1001, firstBorrower);
  const start = job(1002, allocation, "Memory", "input-memory"); associate(1002, allocation);
  dep(1003, allocation, "attach");
  claim(1005, allocation, allocation, "requested");
  const granted = grant ? claim(1010, allocation, allocation, "granted") : null;
  const reuseA = claim(1011, firstBorrower, allocation, "reused");
  const addA = demand(1012, firstBorrower, "demand-add", 0, 60);
  job(1015, secondBorrower, "P8.a", "input"); associate(1015, secondBorrower);
  const addB = demand(1016, secondBorrower, "demand-add", 40, 100);
  const reuseB = claim(1017, secondBorrower, allocation, "reused");
  if (overlap) {
    job(1018, second, "Memory", "input-memory");
    claim(1019, second, second, "requested", 40);
    claim(1020, second, second, "granted", 40);
  }
  const removeA = demand(1025, firstBorrower, "demand-remove", 0, 60);
  const withdrawA = claim(1026, firstBorrower, allocation, "withdrawn");
  job(1027, firstBorrower, "P8.v", "input", "end");
  const withdrawB = claim(1030, secondBorrower, allocation, "withdrawn");
  const removeB = demand(1031, secondBorrower, "demand-remove", 40, 100);
  job(1032, secondBorrower, "P8.a", "input", "end");
  const detach = dep(1033, allocation, "detach");
  if (overlap) {
    claim(1040, second, second, "released", 40);
    job(1040, second, "Memory", "input-memory", "end");
  }
  const released = release ? claim(1050, allocation, allocation, "released") : null;
  if (release) job(1050, allocation, "Memory", "input-memory", "end");
  v.end(200, "cancelled");
  v.close();
  return { v, p, rows: [...v.rows, ...p.rows], allocation, firstBorrower, secondBorrower, start, granted, reuseA, addA, reuseB, addB,
    removeA, withdrawA, removeB, withdrawB, detach, released };
}
const pool = m => m.physical.resources.find(r => r.owner === owner && r.resource === "input-memory");
const bytesAt = (p, at) => p?.intervals.find(r => r.start <= at && (r.end === null || r.end > at))?.amount;
const borrowerClaims = t => [t.reuseA, t.reuseB, t.withdrawA, t.withdrawB];

test("native allocation owner and distinct borrower lifetimes retain exact input-memory occupancy once until actual owner release", CHECK, () => {
  const t = memoryTape();
  for (const audit of [false, true]) {
    const g = inspect(t.rows, t.v.selected, audit);
    const memory = pool(g);
    assert.deepEqual([bytesAt(memory, 1012), bytesAt(memory, 1022), bytesAt(memory, 1028), bytesAt(memory, 1035), bytesAt(memory, 1045)], [100, 140, 140, 140, 100]);
    assert.deepEqual([memory.sumMs, memory.unionMs], [60, 40], "allocation amount and interval do not duplicate on reuse");
    assert.ok(!memory.intervals.some(span => span.end === null || span.end > t.released.at));
    for (const r of [t.granted, ...borrowerClaims(t), t.addA, t.addB, t.removeA, t.removeB, t.released]) {
      assert.ok(seen(memory.evidence, r), `exact allocation evidence ${r.event} ${r.phase}`);
    }
    for (const r of borrowerClaims(t)) assert.equal(claimError(g, r), false);
    const open = inspect(t.rows.filter(r => r.producer !== "proxy" || r.sequence <= t.detach.sequence), t.v.selected, audit);
    assert.equal(bytesAt(pool(open), 1035), 100 + 40);
    assert.ok(pool(open).intervals.some(span => span.end === null), "last borrower withdrew; physical allocation remains held");
    const pending = inspect(t.rows.filter(r => r.producer !== "proxy" || r.sequence <= t.reuseA.sequence), t.v.selected, audit);
    assert.ok(!seen(pool(pending).evidence, t.reuseA) || claimError(pending, t.reuseA),
      "before exact demand range is admitted, reuse cannot certify membership");
  }
});

test("wrong exact claim/resource/job/owner/range/amount is not accepted as a participant change, even on a live memory grant", CHECK, () => {
  const t = memoryTape({ overlap: false });
  for (const [label, rows, target] of [
    ["wrong amount", patch(t.rows, t.reuseA, { amount: 99 }), t.reuseA],
    ["wrong resource", patch(t.rows, t.reuseA, { resource: "another-memory" }), t.reuseA],
    ["wrong allocation", patch(t.rows, t.reuseA, { claim: "missing-allocation" }), t.reuseA],
    ["wrong job", patch(t.rows, t.reuseA, { job: "missing-request" }), t.reuseA],
    ["wrong owner", patch(t.rows, t.reuseA, { incarnation: "old-proxy" }), { ...t.reuseA, incarnation: "old-proxy" }],
    ["wrong demand", patch(t.rows, t.addA, { demand: "other-request" }), t.reuseA],
    ["wrong file", patch(t.rows, t.addA, { file: 1 }), t.reuseA],
    ["missing range", omit(t.rows, t.addA), t.reuseA],
    ["wrong remove interval", patch(t.rows, t.removeA, { to: 59 }), t.withdrawA],
  ]) {
    const g = inspect(rows, t.v.selected);
    assert.ok(claimError(g, target) || !seen(pool(g)?.evidence ?? [], target), label);
    assert.equal(bytesAt(pool(g), 1045), 100, "invalid borrower cannot determine physical release");
  }
  const exact = inspect(t.rows, t.v.selected);
  assert.ok(borrowerClaims(t).every(r => !claimError(exact, r)), "corroborated borrower claims are not missing owner resources");
});

test("terminal action can detach while a valid retained allocation remains physically open; no fabricated completion or numeric service", CHECK, () => {
  const t = memoryTape({ release: false, overlap: false });
  for (const audit of [false, true]) {
    const g = inspect(t.rows, t.v.selected, audit);
    const memory = pool(g);
    assert.ok(memory.intervals.some(span => span.end === null && span.amount === 100));
    assert.equal(memory.sumMs, null);
    const occurrence = g.operations.find(op => op.key === "Memory" && op.identity.job === t.allocation);
    assert.ok(occurrence);
    assert.ok(["executing", "unknown"].includes(occurrence.state), occurrence.state);
    assert.notEqual(occurrence.reason, "missing-terminal");
    assert.equal(occurrence.service, null);
    assert.equal(occurrence.work, null);
    assert.deepEqual(occurrence.bounds.end, { min: null, max: null });
    assert.ok(!g.opDiagnostics.some(f => f.code === "missing-terminal" && f.identity?.job === t.allocation));
    const noGrant = memoryTape({ release: false, grant: false, overlap: false });
    const negative = inspect(noGrant.rows, noGrant.v.selected, audit);
    assert.ok(negative.opDiagnostics.some(f => f.code === "missing-terminal" && f.identity?.job === noGrant.allocation),
      "without actual grant the original missing closure remains");
  }
});

function residualTape(calibration) {
  const p = writer(), w = p.write;
  const job = "encoder-picture", resource = "video-encoder";
  const fields = { job, resource, kind: "open", sampleStart: 1010, sampleEnd: 1040 };
  w(1010, "job", { job, resource, process: "F2.v", phase: "start" });
  const first = w(1040, "work-service", { ...fields, sample: "native-opening", provenance: "unavailable", reason: "device-unavailable" });
  const second = w(1070, "work-service", { ...fields, sample: "residual-opening", provenance: "derived", unit: "ms", done: 12,
    calibration, model: "effective", scope: resource, output: "picture-output", path: "encode", codec: "h264", configuration: "software" });
  w(1080, "job", { job, resource, process: "F2.v", phase: "end", outcome: "success" });
  return { rows: p.rows, job, first, second };
}
test("native unavailable encoder open and later derived residual are distinct supported observations, never measured service", CHECK, () => {
  for (const calibration of ["residual-startup", "residual-run", "residual-output"]) {
    const t = residualTape(calibration);
    entries(t.rows);
    const accepted = reconstructActualTrace(t.rows).work;
    assert.ok(accepted.some(r => r.sequence === t.first.sequence) && accepted.some(r => r.sequence === t.second.sequence));
    const graph = inspect(t.rows);
    const job = graph.physical.jobs.find(j => j.job === t.job);
    assert.equal(job.service, null);
    assert.ok(seen(job.evidence, t.first) && seen(job.evidence, t.second));
    assert.equal(at(graph, t.second, "duplicate-counter", "sample"), false);
    const prior = inspect(t.rows.slice(0, t.first.sequence));
    assert.ok(!seen(prior.physical.jobs.find(j => j.job === t.job).evidence, t.second));
    assert.equal(prior.physical.jobs.find(j => j.job === t.job).service, null);
    for (const changes of [{ sample: t.first.sample }, { calibration: "unsupported-calibration" }, { provenance: "measured" }]) {
      const bad = inspect(patch(t.rows, t.second, changes));
      assert.ok(at(bad, t.second, "duplicate-counter", "sample"), JSON.stringify(changes));
      assert.equal(bad.physical.jobs.find(j => j.job === t.job).service, null);
    }
    const reversed = t.rows.map(r => r === t.first ? { ...t.second, sequence: t.first.sequence, at: t.first.at } :
      r === t.second ? { ...t.first, sequence: t.second.sequence, at: t.second.at } : r);
    const reverse = inspect(reversed);
    assert.ok(at(reverse, reversed[t.second.sequence - 1], "duplicate-counter", "sample"), "reverse order is not native unavailable then derived residual");
    const duplicate = { ...t.second, sequence: t.second.sequence + 1, sample: "competing-residual", at: t.second.at + 1 };
    const competing = inspect(t.rows.slice(0, t.second.sequence).concat(duplicate));
    assert.ok(at(competing, duplicate, "duplicate-counter", "sample"));
  }
});

function readTape({ cancel = false, impossible = false, missing = false, wrongResource = false, wrongLane = false } = {}) {
  const p = writer(), w = p.write;
  const lock = (at, op, phase, fields = {}) => w(at, "opening-op", { row: "ReadQueue", op, resource: "file-lifetime",
    file: "file-lifetime", lane: "file", phase, ...fields });
  lock(1010, "read-first", "queue", { count: 1 });
  const acquired = lock(1011, "read-first", "acquire");
  const queue = lock(1015, "read-next", "queue", { count: 1, reason: "lock-occupied", predecessor: "read-first",
    ...(wrongResource ? { resource: "other-file", file: "other-file" } : {}), ...(wrongLane ? { lane: "chapters" } : {}) });
  const nextFields = wrongResource ? { resource: "other-file", file: "other-file" } : wrongLane ? { lane: "chapters" } : {};
  const impossibleAcquire = impossible && lock(1016, "read-next", "acquire", nextFields);
  const released = !missing && lock(1020, "read-first", "release");
  const ended = !missing && lock(1021, "read-first", "end", { outcome: "no-change" });
  lock(1022, "read-other", "queue", { count: 1 });
  lock(1023, "read-other", "acquire");
  lock(1028, "read-other", "release");
  lock(1029, "read-other", "end", { outcome: "no-change" });
  const next = cancel ? lock(1030, "read-next", "discard", { outcome: "cancelled", reason: "stale-result", ...nextFields }) :
    impossibleAcquire || lock(1031, "read-next", "acquire", nextFields);
  if (!cancel) { lock(1040, "read-next", "release", nextFields); lock(1041, "read-next", "end", { outcome: "no-change", ...nextFields }); }
  return { rows: p.rows, acquired, queue, released, ended, next };
}
test("ReadQueue lock-occupied enqueue may precede blocker release, exact causal edge terminates at actual acquisition", CHECK, () => {
  const t = readTape();
  const g = inspect(t.rows);
  const exact = edge(g, t.ended, t.next) ?? edge(g, t.released, t.next);
  assert.ok(exact, "first blocker completion precedes real later acquisition, not enqueue");
  assert.ok(seen(exact.evidence, t.queue) && seen(exact.evidence, t.next), "original enqueue and acquisition locators preserved");
  assert.equal(at(g, t.queue, "invalid-order"), false);
  assert.equal(edge(g, t.ended, t.queue), undefined);
  const early = inspect(t.rows.filter(r => r.sequence < t.next.sequence));
  assert.equal(edge(early, t.ended, t.next), undefined);
  assert.equal(at(early, t.queue, "invalid-order"), false, "still waiting is not reverse order");
  const cancelled = readTape({ cancel: true });
  const c = inspect(cancelled.rows);
  assert.equal(edge(c, cancelled.ended, cancelled.next), undefined);
  assert.equal(at(c, cancelled.queue, "invalid-order"), false);
  for (const bad of [readTape({ impossible: true }), readTape({ wrongResource: true }), readTape({ wrongLane: true }), readTape({ missing: true })]) {
    const model = inspect(bad.rows);
    assert.ok(!bad.ended || !edge(model, bad.ended, bad.next));
    assert.ok(!bad.released || !edge(model, bad.released, bad.next));
    assert.ok(model.diagnostics.some(f => f.source && (seen([f.source], bad.queue) || seen([f.source], bad.next)) &&
      ["missing-dependency", "invalid-order", "stale-identity"].includes(f.code)), "invalid lock witness stays explicit");
  }
});

test("measured active time greater than actual observed executing union remains unavailable, not clamped", () => {
  const p = writer(), w = p.write, job = "encoder-active", resource = "video-encoder";
  w(1010, "job", { job, resource, process: "F2.v", phase: "start" });
  w(1020, "job", { job, resource, process: "F2.v", phase: "suspend", reason: "starved" });
  w(1025, "job", { job, resource, process: "F2.v", phase: "resume" });
  const sample = w(1040, "work-service", { job, resource, kind: "processing", sample: "measured-active", provenance: "measured",
    scope: resource, model: "effective", calibration: "encoder-counter", sampleStart: 1010, sampleEnd: 1040,
    activeMs: 27, unit: "seconds", done: 1 });
  w(1041, "job", { job, resource, process: "F2.v", phase: "end", outcome: "success" });
  const g = inspect(p.rows);
  assert.equal(g.physical.jobs.find(j => j.job === job).service, null);
  assert.ok(at(g, sample, "invalid-order", "activeMs"));
});

test("creator envelope and established shared input lease may close after P8 terminal, but cannot create a new postterminal reuse", CHECK, () => {
  const p = writer(), w = p.write, allocation = "retained-allocation", creator = "creator-request", borrower = "reused-request";
  const source = "input-source", resource = "input-memory";
  const job = (at, id, process, phase = "start") => w(at, "job", { job: id, process, resource: id === allocation ? resource : "input",
    phase, ...(phase === "end" ? { outcome: "success" } : {}) });
  const claim = (at, id, phase) => w(at, "work-claim", { job: id, claim: allocation, resource, kind: "memory",
    amount: 100, unit: "bytes", phase, ...(phase === "withdrawn" ? { reason: "stopped" } : {}) });
  const range = (at, id, phase, from, to) => w(at, "work-range", { job: allocation, source, coordinate: "file", file: 0,
    from, to, phase, demand: id });
  job(1001, creator, "P8.v");
  job(1002, allocation, "Memory");
  const envelope = w(1003, "work-link", { job: allocation, relation: "envelope", relatedJobOwner: owner, relatedJob: creator });
  w(1003, "work-link", { job: allocation, relation: "source", value: source });
  claim(1005, allocation, "requested");
  const grant = claim(1010, allocation, "granted");
  // OriginalInputStore owned part: creator records claim reference and exact demand;
  // no reused phase was emitted on the newly owned allocation.
  w(1011, "work-link", { job: creator, relation: "claim", value: allocation });
  const creatorAdd = range(1012, creator, "demand-add", 0, 60);
  job(1020, borrower, "P8.a");
  const reuse = claim(1021, borrower, "reused");
  w(1022, "work-link", { job: borrower, relation: "claim", value: allocation });
  const borrowerAdd = range(1023, borrower, "demand-add", 40, 100);
  job(1025, creator, "P8.v", "end");
  job(1026, borrower, "P8.a", "end");
  // EncodeInputs ends each request when returning the input lease. The
  // later OriginalInputStore.release removes only the already active pin.
  const creatorRemove = range(1030, creator, "demand-remove", 0, 60);
  const creatorWithdraw = claim(1031, creator, "withdrawn");
  const borrowerRemove = range(1035, borrower, "demand-remove", 40, 100);
  const borrowerWithdraw = claim(1036, borrower, "withdrawn");
  const newReuse = claim(1040, borrower, "reused");
  const newDemand = range(1041, borrower, "demand-add", 40, 100);
  const release = claim(1050, allocation, "released");
  job(1050, allocation, "Memory", "end");
  const prior = inspect(p.rows.filter(r => r.sequence <= borrowerWithdraw.sequence));
  const memory = pool(prior);
  assert.equal(bytesAt(memory, 1040), 100, "last logical lease ended, but physical resource remains held");
  assert.ok(memory.intervals.some(span => span.end === null));
  for (const transition of [reuse, creatorWithdraw, borrowerWithdraw]) assert.equal(claimError(prior, transition), false);
  for (const evidence of [grant, creatorAdd, creatorRemove, creatorWithdraw, reuse, borrowerAdd, borrowerRemove, borrowerWithdraw])
    assert.ok(seen(memory.evidence, evidence), `exact established lease proof ${evidence.phase}`);
  const finished = inspect(p.rows);
  const finalMemory = pool(finished);
  assert.ok(seen(finalMemory.evidence, release));
  assert.equal(finalMemory.sumMs, 40);
  assert.equal(finalMemory.unionMs, 40);
  assert.ok(claimError(finished, newReuse) || !seen(finalMemory.evidence, newReuse), "new reuse after terminal is never a valid closure");
  assert.equal(seen(finalMemory.evidence, newDemand), false, "postterminal new demand cannot be admitted as old lease");
  for (const missing of [envelope, creatorAdd, borrowerAdd]) {
    const malformed = inspect(omit(p.rows.slice(0, borrowerWithdraw.sequence), missing));
    const affected = missing === borrowerAdd ? borrowerWithdraw : creatorWithdraw;
    assert.ok(claimError(malformed, affected) || !seen(pool(malformed).evidence, affected),
      "missing exact creator or reused-lease identity cannot certify withdrawal");
  }
});

test("conflicting owner allocation grants cannot certify disputed occupancy or borrower proof", CHECK, () => {
  const t = memoryTape({ overlap: false });
  // Independent native owner claim, same allocation and live grant, not
  // a duplicate file copy of one record. Two quantities now disagree.
  const second = { ...t.granted, sequence: t.granted.sequence + 1, at: t.granted.at + 0.5, amount: 200 };
  const duplicate = t.rows.flatMap(r => r === t.granted ? [r, second] :
    r.incarnation === owner && r.sequence > t.granted.sequence ? [{ ...r, sequence: r.sequence + 1 }] : [r]);
  const after = inspect(duplicate, t.v.selected);
  assert.ok(claimError(after, second), "ambiguous native owner grant retains raw claim diagnostic");
  assert.ok(bytesAt(pool(after), 1022) == null, "incompatible owner grants cannot leave an authoritative allocation amount");
  for (const original of [t.reuseA, t.reuseB, t.withdrawA, t.withdrawB]) {
    const changed = { ...original, sequence: original.sequence + 1 };
    assert.ok(claimError(after, changed) || !seen(pool(after)?.evidence ?? [], changed),
      "subsequent borrower cannot certify a disputed allocation owner");
  }
  const earlier = inspect(t.rows.filter(r => r.incarnation !== owner || r.sequence <= t.granted.sequence), t.v.selected);
  assert.equal(bytesAt(pool(earlier), 1010), 100, "before the second assertion the original grant remains witnessed");

});

test("wrong owner allocation release amount cannot certify a terminal or subsequent held quantity", CHECK, () => {
  const t = memoryTape({ overlap: false });
  const wrongRelease = { ...t.released, amount: 200 };
  const wrong = inspect(patch(t.rows, t.released, { amount: wrongRelease.amount }), t.v.selected);
  assert.ok(claimError(wrong, wrongRelease), "wrong owner amount release is a real contradiction");
  assert.ok(!pool(wrong)?.intervals.some(span => span.amount === 100 && span.end === wrongRelease.at),
    "contradictory release cannot manufacture a definite end for the granted quantity");
  assert.ok(bytesAt(pool(wrong), wrongRelease.at + 1) == null,
    "owner release quantity mismatch cannot certify subsequent held amount");
});
