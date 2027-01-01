import assert from "node:assert/strict";
import { test } from "node:test";
import { validateActualTrace } from "../../contract/actual-trace.js";
import { buildPhysical } from "../../scripts/first-frame-trace/physical.js";
import { MAX_CLOCK_COMPARISONS } from "../../scripts/first-frame-trace/physical-graph.js";
import { viewer } from "./fixtures/first-frame-trace/causal/tapes.js";

const owner = "interval-proxy", nativeEpoch = "1798738331066.056";
const unavailable = { min: null, max: null };
const slot = row => JSON.stringify([row.incarnation, row.sequence]);
const budgetFailure = graph => graph.diagnostics.some(row => row.code === "limit-exceeded" && row.field === "clock-constraints");
function tape(brackets, points, { dedicated = true, interrupts = [] } = {}) {
  const v = viewer("interval-page");
  const { page, action, revision, consumer, seekId } = v.scope;
  const remote = new Map(), browser = [...v.rows];
  function writeRemote(incarnation, at, event, fields) {
    const row = { version: 2, producer: "proxy", incarnation, at, event, ...fields };
    if (!remote.has(incarnation)) remote.set(incarnation, [{ version: 2, producer: "proxy", incarnation, at: 90000, event: "stream", phase: "begin" }]);
    remote.get(incarnation).push(row);
    return row;
  }
  function writeBrowser(at, event, fields) {
    const row = { version: 2, producer: "browser", incarnation: page, at, event, ...fields };
    browser.push(row);
    return row;
  }
  for (const [i, bracket] of brackets.entries()) {
    const scope = { page, action, revision, consumer, seekId, ...bracket.scope };
    const request = "request-" + i;
    const nativeOwner = bracket.owner ?? owner;
    const epoch = dedicated ? bracket.epoch ?? nativeEpoch : bracket.epoch ? "legacy-alternate" : "legacy-clock";
    const tuple = { ...scope, request, owner: nativeOwner, epoch };
    const legacyScope = { page, action, revision: scope.revision, consumer: scope.consumer, generation: 1 };
    const { from, to, min, max } = bracket;
    const sentAt = from + min, receiptAt = to + max;
    const marks = dedicated ? [
      [writeBrowser, receiptAt, "send", sentAt], [writeBrowser, receiptAt, "receipt", receiptAt]
    ] : [
      [writeBrowser, sentAt, "send", sentAt], [writeBrowser, receiptAt, "receipt", receiptAt]
    ];
    for (const [write, at, phase, boundaryAt] of marks) {
      if (dedicated) write(at, "clock-witness", { ...tuple, phase, boundaryAt });
      else write(at, "opening-witness", { scope: legacyScope, request, epoch, row: "A12", phase, link: request, attempt: "attempt" });
    }
    for (const [phase, boundaryAt] of [["accept", from], ["prepare", to]]) {
      const row = dedicated ? writeRemote(nativeOwner, boundaryAt, "clock-witness", { ...tuple, phase, boundaryAt }) :
        writeRemote(nativeOwner, boundaryAt, "opening-witness", { scope: legacyScope, request, epoch, row: "P3", phase, link: request });
      if (phase === "prepare") bracket.witness = row;
    }
    writeBrowser(receiptAt, "clock", { page, action, revision: scope.revision, seekId,
      ...(dedicated ? { consumer: scope.consumer } : {}), request, owner: nativeOwner, epoch, sentAt, receiptAt,
      receivedAt: from, preparedAt: to, captureStart: from, captureEnd: to, ageMinMs: 0, ageMaxMs: receiptAt - sentAt });
  }
  for (const interruption of interrupts) writeRemote(interruption.owner ?? owner, interruption.at, "discontinuity", { reason: "clock-discontinuity" });
  const targets = points.map((point, i) => {
    const nativeOwner = point.owner ?? owner, job = "point-" + i;
    const row = writeRemote(nativeOwner, point.at, "job", { job, process: "Open", resource: "input", phase: "start" });
    if (point.scoped !== false) writeRemote(nativeOwner, point.at, "dependency", { page, action, revision: point.revision ?? revision,
      job, jobOwner: nativeOwner, phase: "attach" });
    return { point, row };
  });
  const ordered = rows => {
    rows.sort((a, b) => a.at - b.at);
    rows.forEach((row, i) => { row.sequence = i + 1; assert.equal(validateActualTrace(row), null, JSON.stringify(row)); });
    return rows;
  };
  const entries = [["browser", ordered(browser)], ...[...remote.values()].map(rows => ["proxy", ordered(rows)])].flatMap(([role, rows]) =>
    rows.map((record, i) => ({ record, source: { role, line: i + 1, owner: record.incarnation, sequence: record.sequence } })));
  return { entries, targets, scope: v.scope, dedicated, brackets, interrupts };
}
function build(t, excluded = []) {
  // Retraction by a different exact request in the same native slot:
  // do not also introduce a missing sequence and lose independent authority.
  const entries = t.entries.map(entry => excluded.includes(entry.record) ?
    { ...entry, record: { ...entry.record, request: "unrelated-replacement" } } : entry);
  return buildPhysical(entries, { audit: true, clockWitnesses: t.dedicated, scope: t.scope });
}
// Independent, intentionally full scan over fixture intervals (rather than
// any production clock index). Inclusive endpoints and separate owner-local
// discontinuity segments; no time match, scope or common epoch => unknown.
function expected(t, point, removed = []) {
  if (point.scoped === false || point.revision !== undefined && point.revision !== t.scope.revision) return unavailable;
  const pointOwner = point.owner ?? owner;
  const segment = at => t.interrupts.filter(mark => (mark.owner ?? owner) === pointOwner && mark.at <= at).length;
  if (t.dedicated && segment(point.at) !== 0) return unavailable; // no independent post-interruption authority
  const hits = t.brackets.filter(b => !removed.includes(b.witness) && (b.owner ?? owner) === pointOwner &&
    b.from <= point.at && point.at <= b.to && segment(b.from) === segment(point.at) && segment(b.to) === segment(point.at) &&
    (b.scope?.revision ?? t.scope.revision) === t.scope.revision && (b.scope?.consumer ?? t.scope.consumer) === t.scope.consumer);
  if (!hits.length || new Set(hits.map(b => b.epoch ?? nativeEpoch)).size !== 1) return unavailable;
  const min = Math.max(...hits.map(b => point.at + b.min)), max = Math.min(...hits.map(b => point.at + b.max));
  return min > max || max < 0 ? unavailable : { min: Math.max(0, min), max };
}
function exactBounds(t, graph, removed = []) {
  const byId = new Map(graph.physical.nodes.map(node => [node.id, node]));
  for (const { point, row } of t.targets) assert.deepEqual(byId.get(slot(row))?.bounds, expected(t, point, removed), JSON.stringify(point));
}

test("actual-shaped 23 interval brackets and 4831 remote nodes only visit relevant intervals", { timeout: 20000 }, () => {
  const brackets = Array.from({ length: 23 }, (_, i) => ({ from: 100000 + i * 2000, to: 100100 + i * 2000, min: -99900, max: -99700 }));
  const points = [];
  for (const [i, b] of brackets.entries()) for (let j = 0; j < (i === 22 ? 6 : 7); j++)
    points.push({ at: b.from + Math.round(j * 100 / 6) });
  assert.equal(points.length, 160);
  for (let i = 0; i < 4671; i++) points.push({ at: brackets[i % 23].to + 1 + Math.floor(i / 23) });
  const t = tape(brackets, points);
  assert.equal(t.targets.length, 4831);
  assert.equal(t.brackets.length * t.targets.length, 111113);
  assert.equal(points.filter(p => expected(t, p).min !== null).length, 160);
  const graph = build(t);
  assert.equal(MAX_CLOCK_COMPARISONS, 100000);
  assert.ok(!budgetFailure(graph), "unrelated intervals cannot exhaust the unchanged per-query guard");
  exactBounds(t, graph);
});

test("interval lookup preserves full-scan endpoint, nested overlap, owner, scope, epoch and retraction oracle", { timeout: 10000 }, () => {
  const brackets = [
    { from: 100000, to: 100100, min: -99900, max: -99700 },
    { from: 100025, to: 100075, min: -99875, max: -99750 },
    { from: 100100, to: 100100, min: -99850, max: -99800 },
    { from: 100300, to: 100400, min: -99900, max: -99700 },
    { from: 100300, to: 100400, min: -99900, max: -99700, owner: "other-proxy", epoch: "1798738331067" }
  ];
  const points = [99999, 100000, 100024, 100025, 100050, 100075, 100076, 100100, 100101, 100250, 100300, 100400, 100401]
    .map(at => ({ at })).concat([{ at: 100050, scoped: false }, { at: 100050, revision: 2 },
      { at: 100350, owner: "other-proxy" }, { at: 100050, owner: "other-proxy" }]);
  for (const dedicated of [true, false]) {
    const t = tape(structuredClone(brackets), points, { dedicated, interrupts: [{ at: 100200 }] });
    const graph = build(t);
    assert.ok(!budgetFailure(graph));
    exactBounds(t, graph);
    const removed = [t.brackets[1].witness];
    exactBounds(t, build(t, removed), removed);
    exactBounds(t, build(t));
    const collision = tape([
      { from: 100000, to: 100100, min: -99900, max: -99700 },
      { from: 100040, to: 100080, min: -99900, max: -99700, epoch: "1798738331067" }
    ], [100039, 100040, 100080, 100081].map(at => ({ at })), { dedicated });
    const conflicted = build(collision);
    exactBounds(collision, conflicted);
    assert.ok(conflicted.diagnostics.some(row => row.code === "clock-epoch"));
  }
});

test("true dense overlap still exhausts the existing clock comparison guard", { timeout: 20000 }, () => {
  const brackets = Array.from({ length: 23 }, () => ({ from: 100000, to: 100100, min: -99900, max: -99700 }));
  const t = tape(brackets, Array.from({ length: 4831 }, () => ({ at: 100050 })));
  const graph = build(t);
  assert.equal(MAX_CLOCK_COMPARISONS, 100000);
  assert.ok(budgetFailure(graph), "genuinely overlapping candidates are not free");
  assert.deepEqual(graph.physical.nodes.find(node => node.id === slot(t.targets.at(-1).row))?.bounds, unavailable);
});
