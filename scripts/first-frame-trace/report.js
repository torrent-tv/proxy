import { actualTraceRecordKey } from "../../contract/actual-trace.js";
import { actionLifecycle, currentOccurrenceScope, cutMarkers, publication, slot } from "./action.js";
import { coverageFor } from "./coverage.js";
import { admittedEvidence, clockWindowStarts, evidenceIndex, focusedEvidence, markerEvidence, subtitleChoiceConflicts, playlistRetentionProofs, retrospectivePlaylistProofs } from "./evidence.js";
import { diagnostic, InputError, clockWitnessesForContract, subtitleProvenanceForContract, nativeCheckpointsForContract, playlistRetentionForContract } from "./intake.js";
import { inventory, inventoryForContract, orphanRequirements, rowsByKey } from "./inventory.js";
import { createAuditBindingBudget, projectOperations, unmappedProducers } from "./operations.js";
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

export function sortedDiagnostics(values) {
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

export function status(diagnostics, actual, coverage) {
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

export function spliceMarkerScope(lifecycle, marker, entries) {
  if (!marker.entry || !entries.some(({ record }) => slot(record.incarnation, record.sequence) ===
    slot(marker.entry.record.incarnation, marker.entry.record.sequence))) return lifecycle;
  const { record } = marker.entry;
  if (record.event === "capture-checkpoint" || record.scope?.revision !== lifecycle.scope.revision) return lifecycle;
  return { ...lifecycle, scope: { ...lifecycle.scope, ...record.scope, ...(record.attempt === undefined ? {} : { attempt: record.attempt }) } };
}

function belongs(finding, action) {
  return finding.identity?.page === action.page && (finding.identity.action === action.action || finding.identity.action === undefined) ||
    finding.source?.owner === action.page || finding.source === null && finding.identity === null;
}

export function checkTrace(input, selectors) {
  const { scenario, records, candidates = records, boundedOwners } = input;
  const { producerVersions } = scenario;
  const clockWitnesses = clockWitnessesForContract(producerVersions.contract);
  const subtitleProvenance = subtitleProvenanceForContract(producerVersions.contract);
  const nativeCheckpoints = nativeCheckpointsForContract(producerVersions.contract);
  const playlistRetention = playlistRetentionForContract(producerVersions.contract);
  const currentInventory = inventoryForContract(producerVersions.contract);
  const selected = scenario.actions.filter(action => selectors.page === undefined ||
    action.page === selectors.page && action.action === selectors.action).sort(sortAction);
  if (!selected.length) throw new InputError("invalid-input", { field: "action" });
  if (selected.length * candidates.length > MAX_ACTION_RECORD_PAIRS ||
    candidates.filter(({ record }) => ["opening-cut", "delivery-cut"].includes(record.event)).length > MAX_REPLAY_MARKERS) {
    throw new InputError("limit-exceeded", { field: "action-record-expansion" });
  }

  const index = evidenceIndex(candidates, { clockWitnesses, subtitleProvenance, nativeCheckpoints, playlistRetention });
  const lifecycles = selected.map(action => actionLifecycle(records, action));
  // Retrospective conflict denial is separate from previously witnessed
  // publication cut identity. A later disputed slot cannot erase a cut.
  const markers = selected.map(action => cutMarkers(actionLifecycle(markerEvidence(index, action.page), action, { prospective: true }), { playlistRetention }));
  const markerCount = markers.reduce((sum, list) => sum + list.length, 0);
  if (markerCount > MAX_CUTS || markerCount * candidates.length > MAX_PREFIX_RECORD_PAIRS) {
    throw new InputError("limit-exceeded", { field: "cut-expansion" });
  }
  const global = sortedDiagnostics([...input.diagnostics, ...unmappedProducers(records, producerVersions, { clockWitnesses, subtitleProvenance, nativeCheckpoints }),
    ...orphanRequirements(producerVersions.contract).map(row => diagnostic("orphan-requirement", { row }))]);
  const model = buildPhysical(records, { boundedOwners, clockWitnesses, maxTraversal: selectors.maxTraversal });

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
    const projection = projectOperations(records, action, lifecycle, model, focused, { producerVersions, clockWitnesses, subtitleProvenance, nativeCheckpoints,
      disputedChoices: subtitleChoiceConflicts(index, action, input.diagnostics),
      playlistProofs: retrospectivePlaylistProofs(index, action, lifecycle, scenario.captures, createAuditBindingBudget()) });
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
      const { entries: admitted, diagnostics: visibleDiagnostics, playlistApertures } = admittedEvidence(index, action, marker, scenario.captures);
      const prefix = spliceMarkerScope(actionLifecycle(admitted, action, { prospective: true }), marker, admitted);
      const cutGraph = buildPhysical(admitted, { scope: prefix.scope, prospective: true, clockWitnesses,
        ...(clockWitnesses ? { boundedOwners: clockWindowStarts(index, scenario.captures, admitted) } : {}), maxTraversal: selectors.maxTraversal });
      const used = priorFocused.get(marker.sequence) ?? focusedEvidence(admitted, action, marker.sequence);
      priorFocused.set(marker.sequence, used);
      const availableFocused = [...priorFocused.entries()].filter(([sequence]) => sequence <= marker.sequence).flatMap(([, proofs]) => proofs);
      const current = projectOperations(admitted, action, prefix, cutGraph, availableFocused, { marker, producerVersions, clockWitnesses, subtitleProvenance, nativeCheckpoints,
        disputedChoices: subtitleChoiceConflicts(index, action, visibleDiagnostics, marker),
        playlistProofs: playlistRetentionProofs(index, admitted, prefix, playlistApertures, createAuditBindingBudget(), marker.sequence) });
      const cutPath = cutGraph.criticalPath({ ...action, originAt: prefix.originAt, terminal: marker.kind === "terminal" ? prefix.terminal : null });
      const diagnostics = sortedDiagnostics([...prefix.diagnostics, ...current.diagnostics, ...cutGraph.diagnostics,
        ...unmappedProducers(admitted, producerVersions, { clockWitnesses, subtitleProvenance, nativeCheckpoints }), ...visibleDiagnostics]);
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

// The explicitly selected audit uses the standard owner admission and physical
// models, but never expands the journal into a replay of every prior cut.
const proofEvents = new Set(["opening-cut", "delivery-cut"]);
const stampKey = marker => JSON.stringify([marker.sequence, marker.kind]);
export const graphKey = (section, value) => section === "jobs" || section === "nodes" ? value.id : section === "edges" ?
  JSON.stringify([value.from, value.to, value.kind]) : JSON.stringify([value.owner, value.resource, value.epoch]);
export const graphCounts = graph => Object.fromEntries(Object.entries(graph).map(([section, rows]) => [section, rows.length]));

// Audit output preserves the validated demand lifetimes even when a viewer
// detached before another viewer completed the one physical job. Keep the
// standard current-dependant set for calculations and ordinary reports.
export function auditGraphProjection(graph) {
  return { ...graph, jobs: graph.jobs.map(job => {
    if (!job.demandHistory) return job;
    const dependants = [...new Map(job.demandHistory.map(demand => [JSON.stringify(demand.identity), demand.identity])).values()];
    return { ...job, currentDependants: job.dependants, dependants };
  }) };
}


export function auditDisplay(admitted, action, prefix, marker) {
  const displays = admitted.filter(({ record }) => record.producer === "browser" && record.event === "display-observation" &&
    record.page === action.page && record.action === action.action && record.revision === prefix.scope.revision &&
    record.sequence <= marker.sequence && currentOccurrenceScope(record, prefix.scope));
  let display = null;
  for (const entry of displays) {
    const record = entry.record;
    if (record.phase === "rendered" || record.phase === "unshown") display = entry;
    else if (!display || ["overlaySequence", "forecastRevision", "deadline"].every(field => record[field] === display.record[field])) display = entry;
  }
  return display;
}

export function auditDisplayEstimate(display, marker) {
  if (!display) return null;
  const record = display.record;
  return record.phase === "rendered" && marker.at < record.deadline ? {
    value: record.rawSeconds, unit: "seconds", reason: null, evidence: [display.source], label: record.label,
    forecastRevision: record.forecastRevision, overlaySequence: record.overlaySequence, deadline: record.deadline, paintObserved: false
  } : { value: null, unit: "seconds", reason: record.phase === "rendered" ? "expired" : record.reason ?? record.phase,
    evidence: [display.source] };
}

export function auditEstimate(admitted, action, prefix, marker) {
  return auditDisplayEstimate(auditDisplay(admitted, action, prefix, marker), marker);
}

// A cut graph is represented by membership keys and changed values. A key
// without a value refers to the identical global graph row in its section;
// a value is the bounded earlier assertion, not a later graph fact.
export function* auditCutGraph(global, selected) {
  for (const { marker, physical } of selected) for (const [section, rows] of Object.entries(physical)) {
    for (const row of rows) {
      const key = graphKey(section, row);
      const unchanged = JSON.stringify(global.get(section).get(key)) === JSON.stringify(row);
      yield { sequence: marker.sequence, kind: marker.kind, section, key, ...(unchanged ? {} : { value: row }) };
    }
  }
}

export function prepareAudit(input, args, { allCuts = false } = {}) {
  const { scenario, records, candidates } = input;
  const { producerVersions } = scenario;
  const action = scenario.actions.find(row => row.page === args.page && row.action === args.action);
  if (!action) throw new InputError("invalid-input", { field: "action" });
  if (candidates.length > MAX_ACTION_RECORD_PAIRS) throw new InputError("limit-exceeded", { field: "action-record-expansion" });
  const clockWitnesses = clockWitnessesForContract(producerVersions.contract);
  const subtitleProvenance = subtitleProvenanceForContract(producerVersions.contract);
  const nativeCheckpoints = nativeCheckpointsForContract(producerVersions.contract);
  const playlistRetention = playlistRetentionForContract(producerVersions.contract);
  const currentInventory = inventoryForContract(producerVersions.contract);
  const index = evidenceIndex(candidates, { audit: !allCuts, clockWitnesses, subtitleProvenance, nativeCheckpoints, playlistRetention });
  const lifecycle = actionLifecycle(records, action);
  const prospectiveLifecycle = actionLifecycle(markerEvidence(index, action.page), action, { prospective: true });
  const markers = cutMarkers(prospectiveLifecycle, { playlistRetention });
  const selected = allCuts ? markers : args.cutSequence === undefined ? markers.filter(marker => ["intent", "first-second"].includes(marker.kind)) :
    markers.filter(marker => marker.sequence === args.cutSequence && marker.kind === args.cutKind);
  if (args.cutSequence !== undefined && selected.length !== 1) throw new InputError("invalid-input", { field: "cut" });
  if (!allCuts && (selected.length > MAX_CUTS || selected.length > MAX_REPLAY_MARKERS || selected.length * candidates.length > MAX_PREFIX_RECORD_PAIRS)) {
    throw new InputError("limit-exceeded", { field: "cut-expansion" });
  }
  const replayed = new Set(selected.map(stampKey));
  const journal = markers.map(marker => ({ page: action.page, action: action.action,
    nativeRevision: marker.entry?.record.scope?.revision ?? marker.entry?.record.revision ?? null,
    kind: marker.kind, at: marker.at, sequence: marker.sequence,
    source: marker.entry?.source ?? null, event: marker.entry?.record.event ?? null, cut: marker.entry?.record.cut ?? null,
    nativeKind: proofEvents.has(marker.entry?.record.event) ? marker.entry.record.kind : null,
    status: allCuts ? "pending" : replayed.has(stampKey(marker)) ? "replayed" : "not-replayed",
    reason: allCuts ? "checkpoint-not-committed" : replayed.has(stampKey(marker)) ? null : "bounded-audit-cut-not-selected" }));
  // Preserve native cut markers even when there was no usable lifecycle or an
  // assertion did not enter the publication journal because its slot conflicts.
  const known = new Set(markers.filter(marker => proofEvents.has(marker.entry?.record.event))
    .map(marker => actualTraceRecordKey(marker.entry.record)));
  for (const { record, source } of candidates) {
    const scope = record.scope;
    if (!proofEvents.has(record.event) || scope?.page !== action.page || scope.action !== action.action) continue;
    const key = actualTraceRecordKey(record);
    if (known.has(key)) continue;
    known.add(key);
    journal.push({ page: action.page, action: action.action, nativeRevision: scope.revision, kind: "evidence-change", at: publication(record),
      sequence: record.sequence, source, event: record.event, cut: record.cut ?? null, nativeKind: record.kind,
      status: "not-replayed", reason: "native-marker-not-admitted" });
  }
  // A synthetic first-second mark may be positioned by an unscoped native
  // counter. The valid action begins/revisions determine scope at that
  // sequence, not the counter itself or a later retrospective revision.
  const revisionBegins = [...prospectiveLifecycle.begins.values()].sort((a, b) => a.record.sequence - b.record.sequence);
  let beginIndex = 0;
  let latestBegin = null;
  for (const row of journal.sort((a, b) => a.sequence - b.sequence || a.at - b.at)) {
    while (beginIndex < revisionBegins.length && revisionBegins[beginIndex].record.sequence <= row.sequence) {
      latestBegin = revisionBegins[beginIndex++];
    }
    row.revision = latestBegin && publication(latestBegin.record) <= row.at ? latestBegin.record.revision : null;
  }
  journal.sort((a, b) => a.at - b.at || a.sequence - b.sequence || a.kind.localeCompare(b.kind));
  const omittedProof = journal.find(row => row.status === "not-replayed" && proofEvents.has(row.event));
  const selectedAction = { page: action.page, action: action.action };
  const counters = { indexBuilds: 1, globalGraphBuilds: 1, prefixScans: 0 };
  const audit = { selectedAction, input: input.auditInput, owners: input.owners, counters,
    markers: { total: journal.length, replayed: selected.length, notReplayed: journal.length - selected.length } };
  const global = sortedDiagnostics([...input.diagnostics, ...unmappedProducers(records, producerVersions, { clockWitnesses, subtitleProvenance, nativeCheckpoints }),
    ...orphanRequirements(producerVersions.contract).map(row => diagnostic("orphan-requirement", { row }))]);
  return { input, action, lifecycle, markers, selected, journal, currentInventory, index, producerVersions, clockWitnesses, subtitleProvenance, nativeCheckpoints, playlistRetention, selectedAction, audit, counters, global, omittedProof };
}

export function rejectLimits(diagnostics) {
  const limits = diagnostics.filter(finding => finding.code === "limit-exceeded");
  if (limits.length) throw new InputError("limit-exceeded", Object.fromEntries(Object.entries(limits[0]).filter(([key]) => key !== "code")), limits.slice(1));
}

// One exact audit query. Stage providers can supply validated immutable
// results for unchanged dependencies; the selected audit uses the batch
// providers and its existing cumulative binding budget.
export function projectAuditCut(ctx, marker, admitted, visibleDiagnostics, focused, args, stages = {}) {
  const { action, producerVersions, currentInventory, clockWitnesses, subtitleProvenance, nativeCheckpoints, index } = ctx;
  const prefix = stages.prefix ?? spliceMarkerScope(actionLifecycle(admitted, action, { prospective: true }), marker, admitted);
  const cutGraph = stages.graph ?? buildPhysical(admitted, { scope: prefix.scope, prospective: true, clockWitnesses,
    ...(clockWitnesses ? { boundedOwners: clockWindowStarts(index, ctx.input.scenario.captures, admitted) } : {}), maxTraversal: args.maxTraversal, audit: true });
  rejectLimits(cutGraph.diagnostics);
  const budget = stages.bindingBudget ?? createAuditBindingBudget();
  const current = stages.operations ?? projectOperations(admitted, action, prefix, cutGraph, typeof focused === "function" ? focused() : focused, { marker, producerVersions, clockWitnesses, subtitleProvenance, nativeCheckpoints,
    disputedChoices: subtitleChoiceConflicts(index, action, visibleDiagnostics, marker), audit: true, bindingBudget: budget,
    playlistProofs: Object.hasOwn(stages, "playlistProofs") ? stages.playlistProofs :
      playlistRetentionProofs(index, admitted, prefix, stages.playlistApertures, budget, marker.sequence) });
  const cutPath = stages.path === undefined ? cutGraph.criticalPath({ ...action, originAt: prefix.originAt, terminal: marker.kind === "terminal" ? prefix.terminal : null }) : stages.path;
  const unmapped = stages.unmapped ?? unmappedProducers(admitted, producerVersions, { clockWitnesses, subtitleProvenance, nativeCheckpoints });
  const diagnostics = sortedDiagnostics([...prefix.diagnostics, ...current.diagnostics, ...cutGraph.diagnostics, ...unmapped, ...visibleDiagnostics]);
  rejectLimits(diagnostics);
  const physical = stages.exportedGraph ?? auditGraphProjection(cutGraph.physical);
  const admittedSources = stages.admittedSources ?? admitted.filter(({ record }) => record.producer !== "browser").map(({ source }) => source)
    .sort((a, b) => exactText(a.owner, b.owner) || a.sequence - b.sequence);
  const estimate = Object.hasOwn(stages, "estimate") ? stages.estimate : auditEstimate(admitted, action, prefix, marker);
  const coverage = stages.coverage ?? coverageFor(current.operations, cutGraph.physical, marker.kind === "terminal" ? [cutPath] : null, currentInventory);
  const facts = { operations: current.operations, physical: { counts: graphCounts(cutGraph.physical), section: "cut-graph" },
    estimate, admittedSources, diagnostics, coverage };
  return { cut: { kind: marker.kind, at: marker.at, sequence: marker.sequence, scope: prefix.scope, facts },
    physical, cutGraph, current, cutPath, prefix, unmapped, admittedSources };
}

export function checkAudit(input, args) {
  const ctx = prepareAudit(input, args);
  const { action, lifecycle, selected, journal, currentInventory, index, producerVersions, clockWitnesses, subtitleProvenance, nativeCheckpoints, selectedAction, audit, counters, global, omittedProof } = ctx;
  const { scenario, records, boundedOwners } = input;
  const bindingBudget = createAuditBindingBudget();
  // Only this invocation can reuse its own exact immutable terminal query.
  const playlistView = {};
  try {
    const model = buildPhysical(records, { boundedOwners, clockWitnesses, maxTraversal: args.maxTraversal, audit: true });
    rejectLimits(model.diagnostics);
    // Retrospective operations are not licensed by a prospective marker. Their
    // physical facts remain present but an unperformed focused proof is unknown.
    const actualProjection = projectOperations(records, action, lifecycle, model, [], { producerVersions, clockWitnesses, subtitleProvenance, nativeCheckpoints,
      disputedChoices: subtitleChoiceConflicts(index, action, input.diagnostics), audit: true, bindingBudget,
      playlistProofs: retrospectivePlaylistProofs(index, action, lifecycle, scenario.captures, bindingBudget, true, playlistView) });
    if (playlistView.view) counters.prefixScans++;
    const criticalPath = model.criticalPath({ ...action, originAt: lifecycle.originAt, terminal: lifecycle.terminal });
    rejectLimits([...model.diagnostics, ...actualProjection.diagnostics]);
    const actualDiagnostics = sortedDiagnostics([...lifecycle.diagnostics, ...actualProjection.diagnostics,
      ...omittedProof ? [diagnostic("focused-cut-proof-not-evaluated", { identity: selectedAction, source: omittedProof.source,
        affects: ["logging", "measurement", "calculation", "integration"] })] : []]);
    const actual = { originAt: lifecycle.originAt, outcome: lifecycle.outcome, terminal: lifecycle.terminal,
      firstSecond: lifecycle.originAt === null ? null : { deadlineAt: lifecycle.originAt + 1000,
        applicable: lifecycle.terminal === null ? null : lifecycle.terminal.at >= lifecycle.originAt + 1000, estimate: "unavailable-for-evaluation" },
      revisions: [...lifecycle.begins].map(([revision, begin]) => ({ revision, begin: begin.source,
        terminal: lifecycle.ends.has(revision) ? { at: lifecycle.ends.get(revision).record.endedAt ?? lifecycle.ends.get(revision).record.at,
          observedAt: publication(lifecycle.ends.get(revision).record), outcome: lifecycle.ends.get(revision).record.outcome,
          evidence: lifecycle.ends.get(revision).source } : null })),
      criticalPath, diagnostics: actualDiagnostics };
    const coverage = coverageFor(actualProjection.operations, model.physical, [criticalPath], currentInventory);
    const selectedGraphs = [];
    const cuts = selected.map(marker => {
      // Same actual terminal marker and immutable index/authority input mean
      // the same ordered logical and raw view, not just the same row count.
      const prior = playlistView.marker;
      const reuse = playlistView.index === index && playlistView.selected === action && playlistView.captures === scenario.captures &&
        marker.kind === "terminal" && prior.kind === marker.kind && prior.sequence === marker.sequence && prior.at === marker.at &&
        actualTraceRecordKey(prior.entry.record) === actualTraceRecordKey(marker.entry.record) &&
        JSON.stringify(prior.entry.source) === JSON.stringify(marker.entry.source);
      if (!reuse) counters.prefixScans++;
      const { entries: admitted, diagnostics: visibleDiagnostics, playlistApertures } = reuse ? playlistView.view :
        admittedEvidence(index, action, marker, scenario.captures, { audit: true });
      const projected = projectAuditCut(ctx, marker, admitted, visibleDiagnostics,
        () => proofEvents.has(marker.entry?.record.event) ? focusedEvidence(admitted, action, marker.sequence) : [], args,
        { bindingBudget, playlistApertures, ...(reuse ? { prefix: playlistView.prefix, playlistProofs: playlistView.proofs } : {}) });
      selectedGraphs.push({ marker, physical: projected.physical });
      return projected.cut;
    });
    counters.bindingExpansions = bindingBudget.used;
    counters.evidenceComparisons = index.audit.used;
    const diagnostics = sortedDiagnostics([...global, ...model.diagnostics, ...actualDiagnostics]);
    const verdict = status(diagnostics, { ...actual, operations: actualProjection.operations }, coverage);
    const physical = graphCounts(model.physical);
    const report = { version: 1, verdict, inventory: currentInventory, actions: [{ ...selectedAction, actual, verdict }],
      physical, coverage, diagnostics, audit };
    const exportedGraph = auditGraphProjection(model.physical);
    const globalRows = new Map(Object.entries(exportedGraph).map(([section, rows]) => [section, new Map(rows.map(row => [graphKey(section, row), row]))]));
    return { report, sections: { journal, ...exportedGraph, operations: actualProjection.operations, cuts, locators: input.locators,
      "cut-graph": auditCutGraph(globalRows, selectedGraphs) } };
  } catch (failure) {
    if (!(failure instanceof InputError) || !failure.diagnostics.some(finding => finding.code === "limit-exceeded")) throw failure;
    // Refuse the graph/replay, not the validated input census. Do not retain
    // any partial graph or label its selected prospective cuts as evaluated.
    for (const marker of journal) if (marker.status === "replayed") {
      marker.status = "not-replayed";
      marker.reason = "audit-resource-limit";
    }
    counters.bindingExpansions = bindingBudget.used;
    counters.evidenceComparisons = index.audit.used;
    audit.markers.replayed = 0;
    audit.markers.notReplayed = journal.length;
    const report = invalidReport([...global, ...lifecycle.diagnostics, ...failure.diagnostics]);
    report.inventory = currentInventory;
    report.audit = audit;
    report.actions = [{ ...selectedAction, actual: { originAt: lifecycle.originAt, terminal: lifecycle.terminal,
      outcome: lifecycle.outcome, reason: "audit-resource-limit" }, verdict: report.verdict }];
    return { report, sections: { journal, locators: input.locators } };
  }
}
