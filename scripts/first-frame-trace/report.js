import { actionLifecycle, currentOccurrenceScope, cutMarkers, publication, slot } from "./action.js";
import { coverageFor } from "./coverage.js";
import { admittedEvidence, evidenceIndex, focusedEvidence, markerEvidence } from "./evidence.js";
import { diagnostic, InputError } from "./intake.js";
import { inventory, inventoryForContract, orphanRequirements, rowsByKey } from "./inventory.js";
import { projectOperations, unmappedProducers } from "./operations.js";
import { buildPhysical } from "./physical.js";

const MAX_REPLAY_MARKERS = 128;
const MAX_ACTION_RECORD_PAIRS = 60_000;
const MAX_PREFIX_RECORD_PAIRS = 80_000;
const MAX_CUTS = 192;
export const MAX_REPORT_BYTES = 16 * 1024 * 1024;

const emptyPhysical = () => ({ jobs: [], nodes: [], edges: [], resources: [] });
const invalidVerdict = () => ({ logging: "invalid", readiness: "incomplete" });
const criticalFailure = finding => finding.affects.some(axis => ["logging", "integration", "outcome", "capture"].includes(axis));
const exactText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const sortAction = (a, b) => exactText(a.page, b.page) || exactText(a.action, b.action);

function sortedDiagnostics(values) {
  const items = new Map();
  for (const value of values) {
    const normalized = diagnostic(value.code, Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)));
    items.set(JSON.stringify(normalized), normalized);
  }
  return [...items.values()].sort((a, b) => exactText(a.code, b.code) ||
    exactText(a.source?.owner ?? "", b.source?.owner ?? "") || (a.source?.sequence ?? -1) - (b.source?.sequence ?? -1) ||
    exactText(a.row ?? "", b.row ?? "") || exactText(JSON.stringify(a.identity), JSON.stringify(b.identity)));
}

export const invalidReport = diagnostics => ({ version: 1, verdict: invalidVerdict(), inventory, actions: [],
  physical: emptyPhysical(), coverage: coverageFor(), diagnostics: sortedDiagnostics(diagnostics) });

function status(diagnostics, actual, coverage) {
  if (diagnostics.some(finding => finding.code === "limit-exceeded")) return invalidVerdict();
  if (diagnostics.some(criticalFailure)) return { logging: "incomplete", readiness: "incomplete" };
  const expected = actual.operations.filter(entry => entry.applicability === "required" && rowsByKey.get(entry.key)?.type === "W");
  const ready = actual.outcome === "success" && expected.length > 0 && coverage.applicable.integration.counts.full === expected.length &&
    coverage.applicable.calculation.counts.full === expected.length;
  return { logging: "complete", readiness: ready ? "ready" : "unavailable" };
}

function historicalOperations(entries, action, scenario) {
  if (scenario.captures.browser.format !== "legacy") return [];
  return entries.filter(({ page, record, source }) => source.role === "browser" && page === action.page &&
    record.action === action.action && record.revision !== undefined).map(({ record, source }) => {
    const key = rowsByKey.has(record.row) ? record.row : "A0";
    // The basename selects one retained artifact. It is not a trace owner.
    // These are historical observations, never a typed current operation.
    return { key, identity: { page: action.page, action: action.action, revision: record.revision, owner: null },
      applicability: "undecided", state: "unknown", evidence: [source], work: null, service: null,
      bounds: { start: { min: null, max: null }, end: { min: null, max: null } },
      reason: "historical-observation", historical: { ...record } };
  });
}

function spliceMarkerScope(lifecycle, marker, entries) {
  if (!marker.entry || !entries.some(({ record }) => slot(record.incarnation, record.sequence) ===
    slot(marker.entry.record.incarnation, marker.entry.record.sequence))) return lifecycle;
  const { record } = marker.entry;
  if (record.scope?.revision !== lifecycle.scope.revision) return lifecycle;
  return { ...lifecycle, scope: { ...lifecycle.scope, ...record.scope, ...(record.attempt === undefined ? {} : { attempt: record.attempt }) } };
}

function belongs(finding, action) {
  return finding.identity?.page === action.page && (finding.identity.action === action.action || finding.identity.action === undefined) ||
    finding.source?.owner === action.page || finding.source === null && finding.identity === null;
}

export function checkTrace(input, selectors) {
  const { scenario, records, candidates = records, boundedOwners } = input;
  const { producerVersions } = scenario;
  const currentInventory = inventoryForContract(producerVersions.contract);
  const selected = scenario.actions.filter(action => selectors.page === undefined ||
    action.page === selectors.page && action.action === selectors.action).sort(sortAction);
  if (!selected.length) throw new InputError("invalid-input", { field: "action" });
  if (selected.length * candidates.length > MAX_ACTION_RECORD_PAIRS ||
    candidates.filter(({ record }) => ["opening-cut", "delivery-cut"].includes(record.event)).length > MAX_REPLAY_MARKERS) {
    throw new InputError("limit-exceeded", { field: "action-record-expansion" });
  }

  const index = evidenceIndex(candidates);
  const lifecycles = selected.map(action => actionLifecycle(records, action));
  // Retrospective conflict denial is separate from previously witnessed
  // publication cut identity. A later disputed slot cannot erase a cut.
  const markers = selected.map(action => cutMarkers(actionLifecycle(markerEvidence(index, action.page), action, { prospective: true })));
  const markerCount = markers.reduce((sum, list) => sum + list.length, 0);
  if (markerCount > MAX_CUTS || markerCount * candidates.length > MAX_PREFIX_RECORD_PAIRS) {
    throw new InputError("limit-exceeded", { field: "cut-expansion" });
  }
  const global = sortedDiagnostics([...input.diagnostics, ...unmappedProducers(records, producerVersions),
    ...orphanRequirements(producerVersions.contract).map(row => diagnostic("orphan-requirement", { row }))]);
  const model = buildPhysical(records, { boundedOwners, maxTraversal: selectors.maxTraversal });

  const contradictions = lifecycles.flatMap(lifecycle => lifecycle.diagnostics.filter(finding => finding.code === "invalid-order"));
  let reportBudget = Buffer.byteLength(JSON.stringify({ inventory: currentInventory, physical: model.physical, diagnostics: global }));
  const charge = item => {
    reportBudget += Buffer.byteLength(JSON.stringify(item));
    if (reportBudget > MAX_REPORT_BYTES) throw new InputError("limit-exceeded", { field: "report-bytes" });
  };
  if (reportBudget > MAX_REPORT_BYTES) throw new InputError("limit-exceeded", { field: "report-bytes" });

  const actions = selected.map((action, indexInReport) => {
    const lifecycle = lifecycles[indexInReport];
    const focused = focusedEvidence(records, action);
    const projection = projectOperations(records, action, lifecycle, model, focused, { producerVersions });
    const pathStart = model.diagnostics.length;
    const criticalPath = model.criticalPath({ ...action, originAt: lifecycle.originAt, terminal: lifecycle.terminal });
    const pathDiagnostics = model.diagnostics.slice(pathStart);
    const actual = { originAt: lifecycle.originAt, outcome: lifecycle.outcome, terminal: lifecycle.terminal,
      operations: projection.operations.concat(historicalOperations(input.legacy, action, scenario)), criticalPath,
      diagnostics: sortedDiagnostics([...lifecycle.diagnostics, ...projection.diagnostics, ...pathDiagnostics]) };
    actual.firstSecond = lifecycle.originAt === null ? null : {
      deadlineAt: lifecycle.originAt + 1000, applicable: lifecycle.terminal === null ? null : lifecycle.terminal.at >= lifecycle.originAt + 1000,
      estimate: "unavailable-for-evaluation"
    };
    actual.revisions = [...lifecycle.begins].map(([revision, begin]) => {
      const end = lifecycle.ends.get(revision);
      return { revision, begin: begin.source, terminal: end ? { at: end.record.endedAt ?? end.record.at,
        observedAt: publication(end.record), outcome: end.record.outcome, evidence: end.source } : null };
    });
    charge(actual);
    const combined = coverageFor(actual.operations, model.physical, [actual.criticalPath], currentInventory);
    const priorFocused = new Map();
    const cutLimits = [];
    const cuts = markers[indexInReport].map(marker => {
      const { entries: admitted, diagnostics: visibleDiagnostics } = admittedEvidence(index, action, marker, scenario.captures);
      const prefix = spliceMarkerScope(actionLifecycle(admitted, action, { prospective: true }), marker, admitted);
      const cutGraph = buildPhysical(admitted, { scope: prefix.scope, prospective: true, maxTraversal: selectors.maxTraversal });
      const used = priorFocused.get(marker.sequence) ?? focusedEvidence(admitted, action, marker.sequence);
      priorFocused.set(marker.sequence, used);
      const availableFocused = [...priorFocused.entries()].filter(([sequence]) => sequence <= marker.sequence).flatMap(([, proofs]) => proofs);
      const current = projectOperations(admitted, action, prefix, cutGraph, availableFocused, { marker, producerVersions });
      const cutPath = cutGraph.criticalPath({ ...action, originAt: prefix.originAt, terminal: marker.kind === "terminal" ? prefix.terminal : null });
      const diagnostics = sortedDiagnostics([...prefix.diagnostics, ...current.diagnostics, ...cutGraph.diagnostics,
        ...unmappedProducers(admitted, producerVersions), ...visibleDiagnostics]);
      cutLimits.push(...diagnostics.filter(finding => finding.code === "limit-exceeded"));
      // Some prefix witnesses (for example the relay's signal forward and
      // answer) are evidence of an admitted owner, not a local service job.
      const admittedSources = admitted.filter(({ record }) => record.producer !== "browser").map(({ source }) => source)
        .sort((a, b) => exactText(a.owner, b.owner) || a.sequence - b.sequence);
      // Project the last still-active render from this browser prefix. A
      // later evidence change does not recalculate its stated raw seconds;
      // only clearing/replacement or the display's own deadline ends it.
      const displays = admitted.filter(({ record }) => record.producer === "browser" && record.event === "display-observation" &&
        record.page === action.page && record.action === action.action && record.revision === prefix.scope.revision &&
        record.sequence <= marker.sequence && currentOccurrenceScope(record, prefix.scope));
      let display = null;
      for (const entry of displays) {
        const record = entry.record;
        if (record.phase === "rendered" || record.phase === "unshown") display = entry;
        else if (!display || ["overlaySequence", "forecastRevision", "deadline"].every(field => record[field] === display.record[field])) {
          display = entry;
        }
      }
      const unexpired = display?.record.phase === "rendered" && marker.at < display.record.deadline;
      const estimate = unexpired ? {
        value: display.record.rawSeconds, unit: "seconds", reason: null, evidence: [display.source],
        label: display.record.label, forecastRevision: display.record.forecastRevision,
        overlaySequence: display.record.overlaySequence, deadline: display.record.deadline, paintObserved: false
      } : display ? { value: null, unit: "seconds", reason: display.record.phase === "rendered" ? "expired" : display.record.reason ?? display.record.phase,
        evidence: [display.source] } : null;
      const facts = { operations: current.operations, physical: cutGraph.physical, estimate, admittedSources,
        coverage: coverageFor(current.operations, cutGraph.physical, marker.kind === "terminal" ? [cutPath] : null, currentInventory), diagnostics };
      const cut = { kind: marker.kind, at: marker.at, sequence: marker.sequence, scope: prefix.scope, facts };
      charge(cut);
      return cut;
    });
    const actionDiagnostics = actual.diagnostics.concat(global.filter(finding => belongs(finding, action)),
      model.diagnostics.filter(finding => belongs(finding, action)), cutLimits);
    actual.diagnostics = sortedDiagnostics(actual.diagnostics.concat(cutLimits));
    return { page: action.page, action: action.action, actual, cuts, verdict: status(actionDiagnostics, actual, combined) };
  });
  const top = sortedDiagnostics([...global, ...model.diagnostics, ...contradictions,
    ...actions.flatMap(action => action.actual.diagnostics.filter(finding => finding.code === "limit-exceeded"))]);
  const coverage = coverageFor(actions.flatMap(action => action.actual.operations), model.physical,
    actions.map(action => action.actual.criticalPath), currentInventory);
  const invalid = top.some(finding => finding.code === "limit-exceeded") || actions.some(action => action.verdict.logging === "invalid");
  const incomplete = top.some(criticalFailure) || actions.some(action => action.verdict.logging !== "complete");
  return { version: 1, verdict: invalid ? invalidVerdict() : incomplete ? { logging: "incomplete", readiness: "incomplete" } :
    { logging: "complete", readiness: actions.every(action => action.verdict.readiness === "ready") ? "ready" : "unavailable" },
  inventory: currentInventory, actions, physical: model.physical, coverage, diagnostics: top };
}
