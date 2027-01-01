/** Deterministic offline joins of prediction snapshots; no playback, file or network effects. */
import { attributePredictions, dependencyIds } from "./forecast-prediction-attribution.js";
import { bindPrediction } from "./forecast-prediction-binding.js";
import { browserDisplay, browserOutcome } from "./forecast-prediction-frame.js";
import {
  actionKey, admittedContext, compareKeys, compatibleFields, demandKey, indexPredictions, keyOf, ownerKey, recordKey, recordOrder
} from "./forecast-prediction-index.js";
import { BROWSER_PREDICTION_OPERATIONS, MAX_FORECAST_PREDICTION_ATOMS } from "./forecast-prediction-record.js";

const scopedSelector = ["page", "action", "revision", "consumer", "seekId", "generation", "attempt"];
function selects(selector, key, header) {
  const [producer, owner, cut] = key;
  return (selector.producer === undefined || selector.producer === producer) &&
    (selector.owner === undefined || selector.owner === owner) &&
    (selector.cut === undefined || selector.cut === cut) &&
    (selector.kind === undefined || selector.kind === header?.kind) &&
    (selector.forecastRevision === undefined || selector.forecastRevision === header?.forecastRevision) &&
    scopedSelector.every(field => selector[field] === undefined || selector[field] === header?.scope[field]);
}

function closedGraph(atoms) {
  const all = new Map(atoms.map(atom => [atom.atom, atom]));
  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (visited.has(id)) return true;
    const atom = all.get(id);
    if (!atom || visiting.has(id)) return false;
    visiting.add(id);
    if (!dependencyIds(atom).every(visit)) return false;
    visiting.delete(id);
    visited.add(id);
    return true;
  }
  return atoms.every(atom => visit(atom.atom));
}

function capture(index, key) {
  const bucket = index.get("cut", ...key);
  let header = null;
  let seal = null;
  const conflictingHeader = index.beginClaims(key).length > 1;
  let conflict = bucket.disputed;
  const atoms = new Map();
  const names = new Set();
  for (const row of bucket.rows) {
    if (row.event === "prediction-cut") {
      if (row.phase === "begin") {
        header = row;
      } else {
        if (seal) conflict = true;
        seal = row;
      }
    } else {
      if (atoms.has(row.ordinal) || names.has(row.atom)) conflict = true;
      else {
        atoms.set(row.ordinal, row);
        names.add(row.atom);
      }
    }
  }
  if (conflictingHeader) header = null;
  const ordered = [...atoms.values()].sort((a, b) => a.ordinal - b.ordinal);
  if (conflict || conflictingHeader) return { header, ordered: [], completeness: "conflicted", reason: "ambiguous-identity" };
  const proxy = key[0] === "proxy";
  if (header && proxy && !admittedContext(index, ownerKey(header), header.scope, header.sequence)) {
    return { header, ordered, completeness: "incomplete", reason: "missing-request" };
  }
  if (!header || !seal || seal.state === "incomplete" || !header.atoms || header.atoms !== seal.atoms ||
      header.atoms !== ordered.length || ordered.length > MAX_FORECAST_PREDICTION_ATOMS ||
      header.sequence >= seal.sequence || ordered.some((row, i) => row.ordinal !== i + 1 ||
        row.sequence <= header.sequence || row.sequence >= seal.sequence) ||
      index.interrupted(ownerKey(header), header.sequence, seal.sequence) ||
      index.changedEpoch(ownerKey(header), header.sequence, seal.sequence) ||
      index.gap(ownerKey(header), header.sequence, seal.sequence)) {
    return { header, ordered, completeness: "incomplete", reason: seal?.reason ?? "capture-gap" };
  }
  if (!closedGraph(ordered)) return { header, ordered, completeness: "conflicted", reason: "missing-predecessor" };
  if (header.kind === "browser-frame") {
    const claim = index.get("forecast-revision", ...key.slice(0, 2), ...actionKey(header.scope), header.forecastRevision);
    const operations = new Set(ordered.map(row => row.operation));
    if (claim.disputed || claim.rows.length !== 1) return { header, ordered: [], completeness: "conflicted", reason: "ambiguous-identity" };
    if (ordered.length !== BROWSER_PREDICTION_OPERATIONS.length ||
        !BROWSER_PREDICTION_OPERATIONS.every(operation => operations.has(operation))) {
      return { header, ordered, completeness: "incomplete", reason: "capture-gap" };
    }
  }
  return { header, ordered, completeness: "complete", reason: null };
}

function referencesOf(index, byKey, selector, diagnose) {
  const references = [];
  for (const row of [...index.get("references").rows].sort(recordOrder)) {
    const owner = ownerKey(row);
    const origin = index.get("origin", ...owner, row.result);
    const original = !origin.disputed && origin.rows.length === 1 ? origin.rows[0] : null;
    const originKey = original ? [...owner, original.cut] : null;
    const known = originKey ? byKey.get(keyOf(originKey)) : null;
    const sameScope = original && keyOf(demandKey(row.scope)) === keyOf(demandKey(original.scope));
    // A running request can see the same in-flight result before its input
    // cut exists. A retained request must already have an earlier origin.
    // Unique admitted begin custody is independent of the atom transaction's
    // completeness. Referencing an incomplete origin never upgrades its cut.
    const resolved = sameScope && known?.header === original && known.completeness !== "conflicted" &&
      admittedContext(index, owner, original.scope, original.sequence) &&
      (row.state === "running" || original.sequence < row.sequence) &&
      admittedContext(index, owner, row.scope, row.sequence);
    if (!selects(selector, [...owner, resolved ? original.cut : undefined], row)) continue;
    if (!resolved) diagnose("missing-identity", recordKey(row));
    references.push({ record: recordKey(row), originCut: resolved ? originKey : null,
      state: resolved ? row.state : "unresolved-origin" });
  }
  return references;
}

function lineage(header) {
  return keyOf([...ownerKey(header), header.epoch, header.kind,
    ...(header.kind === "browser-frame" ? actionKey(header.scope) : demandKey(header.scope))]);
}

function followingSnapshots(groups) {
  const following = new Map();
  for (const members of groups.values()) {
    members.sort((a, b) => b.sequence - a.sequence);
    const later = [];
    for (const header of members) {
      if (header.kind === "browser-frame") {
        while (later.length && later.at(-1).forecastRevision <= header.forecastRevision) later.pop();
      }
      if (later.length) following.set(keyOf(recordKey(header)), later.at(-1));
      later.push(header);
    }
  }
  return following;
}

function proxyDisposition(index, header) {
  const owner = ["browser", header.scope.page];
  if (!admittedContext(index, owner, header.scope)) return "current";
  const action = index.get("action", ...owner, ...actionKey(header.scope));
  return index.memo("proxy-action-disposition", [...owner, ...actionKey(header.scope)], () => {
    if (action.disputed) return "censored";
    let terminal;
    for (const row of action.rows) {
      if (row.phase !== "end") continue;
      if (terminal) return "censored";
      terminal = row;
    }
    const outcome = terminal?.outcome;
    return ["cancelled", "failed", "timeout", "no-frame", "superseded"].includes(outcome) ? outcome : "current";
  });
}

function collectActual(actuals, key, outcome, records) {
  const token = keyOf(key);
  let entry = actuals.get(token);
  if (!entry) actuals.set(token, entry = { key, outcome, records: new Map() });
  for (const record of records) entry.records.set(keyOf(record), record);
}

function atomReport(item) {
  const { prediction, match, attribution, reason } = item;
  return { prediction, binding: match.state, actualKey: match.publicKey ?? null, actualOutcome: match.outcome ?? null,
    attribution, reason: reason ?? null };
}

export function replayForecastPredictions(records, selector = {}) {
  const diagnostics = new Map();
  const diagnose = (reason, record, cut) => {
    const key = keyOf([reason, record, cut]);
    if (!diagnostics.has(key)) diagnostics.set(key, { reason, ...(record && { record }), ...(cut && { cut }) });
  };
  const index = indexPredictions(records, diagnose);
  const keys = index.cutKeys.sort(compareKeys);
  const actuals = new Map();
  const byKey = new Map();
  const lineages = new Map();
  const cuts = [];
  for (const key of keys) {
    const transaction = capture(index, key);
    byKey.set(keyOf(key), transaction);
    const { header, completeness } = transaction;
    if (completeness !== "complete") continue;
    const id = lineage(header);
    if (!lineages.has(id)) lineages.set(id, []);
    lineages.get(id).push(header);
  }
  const following = followingSnapshots(lineages);

  for (const key of keys) {
    const { header, ordered, completeness, reason } = byKey.get(keyOf(key));
    if (!selects(selector, key, header) && !(completeness === "conflicted" &&
        index.beginClaims(key).some(claim => selects(selector, key, claim)))) continue;
    if (reason) diagnose(reason, undefined, key);
    const complete = completeness === "complete";
    const items = ordered.map(prediction => {
      const match = complete ? bindPrediction(index, header, prediction) :
        { state: prediction.binding.state === "inapplicable" ? "inapplicable" : "unmapped", reason: reason ?? "capture-gap" };
      return { prediction, match, reason: match.reason ?? null, bounds: null };
    });
    const earliestLocal = attributePredictions(index, header, items);
    for (const item of items) {
      const { match } = item;
      if (match.state === "matched" && item.prediction.role !== "envelope") {
        collectActual(actuals, match.key, match.physicalOutcome ?? match.outcome, match.records);
      }
      if (item.reason && item.prediction.binding.state === "target") diagnose(item.reason, recordKey(item.prediction), key);
    }
    let frame = null;
    let display = [];
    let disposition = "censored";
    if (complete && header.kind === "browser-frame") {
      const note = (why, record) => diagnose(why, record, key);
      const outcome = browserOutcome(index, header, note);
      ({ frame, disposition } = outcome);
      display = browserDisplay(index, header, note);
      if (outcome.actual) collectActual(actuals, outcome.actual.key, outcome.actual.outcome, outcome.actual.records);
    } else if (complete) disposition = proxyDisposition(index, header);
    if (complete && ["completed", "censored", "current"].includes(disposition)) {
      const newer = following.get(keyOf(recordKey(header)));
      if (newer && compatibleFields(header.scope, newer.scope, scopedSelector) &&
          (frame === null || newer.captureAt < frame.frameAt)) disposition = "superseded";
    }
    cuts.push({ key, header, completeness, disposition, atoms: items.map(atomReport), frame, display, earliestLocal });
  }

  const references = referencesOf(index, byKey, selector, diagnose);
  const executions = [...actuals.values()].sort((a, b) => compareKeys(a.key, b.key)).map(entry =>
    ({ ...entry, records: [...entry.records.values()].sort(compareKeys) }));
  const counts = { cuts: cuts.length, completeCuts: 0, incompleteCuts: 0, conflictedCuts: 0, predictedAtoms: 0, matchedAtoms: 0,
    distinctActuals: executions.length, allocatedAtoms: 0, retainedReferences: 0, runningReferences: 0, unresolvedReferences: 0 };
  for (const cut of cuts) {
    if (cut.completeness === "complete") counts.completeCuts++;
    else if (cut.completeness === "incomplete") counts.incompleteCuts++;
    else counts.conflictedCuts++;
    for (const atom of cut.atoms) {
      counts.predictedAtoms++;
      if (atom.binding === "matched") counts.matchedAtoms++;
      if (atom.attribution.state === "allocated") counts.allocatedAtoms++;
    }
  }
  for (const reference of references) {
    if (reference.state === "retained") counts.retainedReferences++;
    else if (reference.state === "running") counts.runningReferences++;
    else counts.unresolvedReferences++;
  }
  return { schemaVersion: 1, cuts, references, actuals: executions, diagnostics: [...diagnostics.values()].sort((a, b) =>
    compareKeys([a.reason], [b.reason]) || compareKeys(a.record ?? [], b.record ?? []) || compareKeys(a.cut ?? [], b.cut ?? [])), counts };
}
