import assert from "node:assert/strict";
import * as contract from "../../../contract/envelope.js";

export const epoch = "1770000000000.25";
export const proxyOwner = "proxy-a";
export const scope = Object.freeze({ page: "page-a", action: "open-a", revision: 1, consumer: "viewer-a", seekId: null,
  generation: 7, request: "request-a" });
export const known = at => ({ state: "known", at });
export const unknown = reason => ({ state: "unknown", reason });
export const unmapped = { state: "unmapped", reason: "missing-identity" };
export function context({ page, action, revision, consumer, seekId, request } = scope) {
  return { page, action, revision, consumer, seekId, request };
}
export function openingScope({ page, action, revision, consumer, generation } = scope) {
  return { page, action, revision, consumer, generation };
}
export function deliveryScope(value = scope) {
  return { ...openingScope(value), seekId: value.seekId };
}
export function target(name, producer = "proxy", owner = proxyOwner) {
  return { state: "target", producer, owner, target: name };
}
export function atom(id, patch = {}) {
  return {
    atom: id,
    operation: "range-merge",
    role: "work",
    predecessors: { state: "known", atoms: [] },
    resource: { state: "known", lane: "lane-a", policy: "serial" },
    work: { state: "known", amount: 0, unit: "input-ranges" },
    service: { state: "known", durationMs: 2000 },
    release: known(100),
    start: known(100),
    finish: known(2100),
    floorAt: 100,
    binding: unmapped,
    ...patch
  };
}
export function unavailable(id, operation, reason = "not-observed") {
  return {
    atom: id,
    operation,
    role: "milestone",
    predecessors: unknown("missing-predecessor"),
    resource: unknown("missing-resource"),
    work: unknown(reason),
    service: unknown(reason),
    release: unknown(reason),
    start: unknown(reason),
    finish: unknown(reason),
    binding: unmapped
  };
}
export function nativeRecord(producer, incarnation, sequence, at, event, fields = {}) {
  return { version: 2, producer, incarnation, sequence, at, event, ...fields };
}
export const recordKey = record => [record.producer, record.incarnation, record.sequence];
export const deliveryPoint = record => ({ owner: record.incarnation, op: record.op, phase: record.phase, sequence: record.sequence });

export function tape() {
  const records = [];
  function stream(producer, incarnation, origin) {
    let sequence = 0;
    const write = (at, event, fields) => {
      const row = nativeRecord(producer, incarnation, ++sequence, at, event, fields);
      records.push(row);
      return row;
    };
    write(origin, "stream", { phase: "begin" });
    return write;
  }
  return { records, stream };
}
export function typedRequest(write, at, selected = scope, role = "proxy") {
  write(at, "identity", context(selected));
  if (selected.generation !== undefined) {
    write(at, "opening-witness", { row: role === "browser" ? "A2" : "P1",
      phase: role === "browser" ? "send" : "accept", link: String(selected.request),
      scope: openingScope(selected), request: selected.request });
  }
}
export function cut(write, name, atoms, options = {}) {
  const { at = 61, captureAt = 60, originAt = 55, scope: chosen = scope,
    kind = "proxy-startup", ...fields } = options;
  const header = write(at, "prediction-cut", { phase: "begin", cut: name, kind, scope: chosen, epoch,
    originAt, captureAt, atoms: atoms.length, state: "known", ...fields });
  const rows = atoms.map((row, i) => write(at, "prediction-atom", { cut: name, ordinal: i + 1, ...row }));
  const seal = write(at, "prediction-cut", { phase: "seal", cut: name, atoms: atoms.length, state: "complete" });
  return { header, rows, seal };
}
const browserOperations = ["video", "audio", "metadata", "gate", "report", "holds", "permission", "presentation"];
export function browserCut(write, name, options = {}) {
  const { forecastRevision = 1, endpoint = { earliestAt: 100, latestAt: 100, pointAt: 100 }, ...patch } = options;
  return cut(write, name, browserOperations.map(op => unavailable(op, op)), {
    kind: "browser-frame", scope: { page: scope.page, action: scope.action, revision: scope.revision },
    actionOriginAt: 10, forecastRevision, report: { state: "not-scheduled", required: false },
    endpoint, ...patch
  });
}
export function assertNative(records) {
  for (const row of records) {
    if (!row.event.startsWith("prediction-")) {
      assert.equal(contract.validateActualTrace(row), null, `native fixture: ${row.producer}/${row.event}/${row.sequence}`);
    }
  }
}
export function replay(records, selector = {}) {
  assertNative(records);
  assert.equal(typeof contract.replayForecastPredictions, "function",
    "the frozen offline contract replays prediction cuts against exact saved native evidence");
  return contract.replayForecastPredictions(records, selector);
}
