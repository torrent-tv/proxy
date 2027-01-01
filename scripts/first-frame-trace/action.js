import { diagnostic } from "./intake.js";

const SCOPE = ["page", "action", "revision", "attempt", "generation", "consumer", "seekId"];
export const publication = record => record.observedAt ?? record.at;
export const slot = (owner, sequence) => JSON.stringify([owner, sequence]);
export const scoped = (record, action) => {
  const identity = record.event === "capture-checkpoint" ? { ...record.scope, page: record.page } : record.scope ?? record;
  return identity.page === action.page && identity.action === action.action;
};
export const choose = (object, fields) => Object.fromEntries(fields.flatMap(field =>
  object[field] == null ? [] : [[field, object[field]]]));

// Opening-attempt IDs and delivery's numeric attempt ordinal are different
// coordinates. Compare only witnessed coordinates in the same vocabulary.
export function currentOccurrenceScope(identity, scope) {
  return ["revision", "generation", "consumer", "seekId"].every(field =>
    scope[field] === undefined || identity[field] === undefined || scope[field] === identity[field]) &&
    (scope.attempt === undefined || identity.attempt === undefined ||
      typeof scope.attempt !== typeof identity.attempt || scope.attempt === identity.attempt);
}


const canRevise = (previous, next) => !previous || next.kind === "retry" &&
  ["failed", "timeout", "no-frame"].includes(previous.outcome);

export function actionLifecycle(entries, selected, { prospective = false } = {}) {
  const browser = entries.filter(({ record }) => record.producer === "browser" && record.incarnation === selected.page);
  const own = browser.filter(({ record }) => scoped(record, selected));
  const diagnostics = [];
  const identity = choose(selected, ["page", "action"]);
  const report = (code, entry, field) => diagnostics.push(diagnostic(code, {
    identity: { ...identity, ...choose(entry?.record ?? {}, SCOPE) }, source: entry?.source, field,
    affects: ["logging", "outcome"]
  }));
  const begins = new Map();
  const ends = new Map();
  let first = null;
  let latest = null;
  let end = null;
  let invalid = false;
  const revisionFacts = new Map();
  for (const entry of own) {
    const { record } = entry;
    if (record.event === "action") {
      const revise = record.phase === "revise" && latest !== null &&
        record.revision > latest.record.revision && record.originAt === first.record.originAt && canRevise(end?.record, record);
      if (record.phase === "begin" && !first && record.originAt <= publication(record) || revise) {
        first ??= entry;
        latest = entry;
        end = null;
        begins.set(record.revision, entry);
      } else if (record.phase === "end" && latest?.record.revision === record.revision && end === null &&
        record.originAt === first.record.originAt && (record.endedAt ?? record.at) >= first.record.originAt &&
        (record.endedAt ?? record.at) <= publication(record)) {
        end = entry;
        ends.set(record.revision, entry);
      } else {
        report("invalid-order", entry, "phase");
        invalid = true;
      }
    }
    const observed = record.scope ?? record;
    if (observed.revision !== undefined) {
      const matching = revisionFacts.get(observed.revision) ?? {};
      if (!["action", "identity", "opening-cut", "delivery-cut"].includes(record.event)) continue;
      const fields = choose(observed, SCOPE);
      if (observed.seekId === null) fields.seekId = null;
      if (record.event === "identity" && SCOPE.includes(record.relation) && record.value != null) {
        fields[record.relation] = record.value;
      }
      Object.assign(matching, fields, choose(record, ["attempt"]));
      revisionFacts.set(observed.revision, matching);
    }
  }
  const actionRevision = latest?.record.revision;
  const scope = { ...identity, ...(actionRevision === undefined ? {} : { revision: actionRevision }),
    ...(revisionFacts.get(actionRevision) ?? {}) };
  const intakeIds = new Set(own.filter(({ record }) => record.event === "identity").map(({ record }) =>
    record.input ?? (record.relation === "input" ? record.value : undefined)).filter(value => value !== undefined));
  const input = browser.filter(({ record }) => record.event === "input" && record.page === selected.page && intakeIds.has(record.input));
  const inputBegin = input.find(({ record }) => record.phase === "begin");
  const inputEnd = input.find(({ record }) => record.phase === "end");

  const originAt = first?.record.originAt ?? null;
  const terminal = end && !invalid ? { at: end.record.endedAt ?? end.record.at, observedAt: publication(end.record), evidence: end.source } : null;
  const outcome = end && !invalid ? end.record.outcome : "unknown";
  if (!prospective) {
    if (!first) report("missing-operation", null, "originAt");
    if (!end) report("missing-terminal", latest, "outcome");
    if (first && !inputBegin) report("missing-dependency", first, "input");
    if (inputBegin && inputEnd && inputEnd.record.sequence <= inputBegin.record.sequence) report("invalid-order", inputEnd, "input");
  }
  return { originAt, terminal, outcome, scope, first, latest, end, begins, ends, input, inputBegin, inputEnd, own, browser, diagnostics };
}

export function cutMarkers(lifecycle, { playlistRetention = false } = {}) {
  const { first, originAt, terminal, end, own, browser } = lifecycle;
  if (!first) return [];
  const stamps = [{
    kind: "intent", at: publication(first.record), sequence: first.record.sequence, entry: first
  }];
  const deadline = originAt + 1000;
  // Capture had reached the deadline while no earlier terminal publication was visible.
  const seenDeadline = browser.some(({ record }) => publication(record) >= deadline);
  if (seenDeadline && (!terminal || terminal.observedAt >= deadline)) {
    const prefix = browser.findLast(({ record }) => publication(record) <= deadline);
    if (prefix) stamps.push({ kind: "first-second", at: deadline, sequence: prefix.record.sequence, entry: prefix });
  }

  const decisions = new Map();
  const retainedPlayers = new Map();
  for (const entry of own) {
    const { record } = entry;
    if (record.event === "action" && record.phase === "end") {
      if (entry === end || lifecycle.ends.get(record.revision) === entry) {
        stamps.push({ kind: "terminal", at: publication(record), sequence: record.sequence, entry });
      }
      continue;
    }
    const marker = record.event === "opening-cut" || record.event === "delivery-cut";
    const observation = ["readiness-observation", "subtitle-observation", "frame-observation", "display-observation"].includes(record.event);
    // The callback sequence may be long; each actual change is retained, subject
    // to the existing cut and expansion limits. A render is a stated number,
    // not a clock-aligned forecast or proof of a paint.
    const render = record.event === "display-observation" && record.phase === "rendered";
    let playlistChange = false;
    if (playlistRetention && record.event === "delivery-edge" && record.scope) {
      const key = JSON.stringify([record.scope.page, record.scope.action, record.scope.revision, record.scope.consumer, record.scope.generation, record.scope.seekId]);
      const players = retainedPlayers.get(key) ?? new Set();
      if (record.row === "B6.a.p" && record.kind === "playlist-retained") {
        players.add(record.player);
        retainedPlayers.set(key, players);
        playlistChange = true;
      } else if (players.has(record.player) && (record.row === "AudioChange" && record.kind === "soundtrack" ||
          record.row === "Quality" && record.kind === "picture-quality" || record.row === "B9" && record.kind === "buffer-retired") &&
          record.phase === "end" && record.outcome === "success") playlistChange = true;
    }
    const change = playlistChange || observation || record.event === "capture-checkpoint" && record.phase === "sample" || ["opening-state", "delivery-range", "identity", "clock"].includes(record.event) ||
      record.event === "action" && record.phase === "revise" ||
      record.event === "opening-link" && ["attach", "detach", "satisfy", "retain"].includes(record.phase) ||
      record.event === "delivery-edge" && ["release", "ack", "discard"].includes(record.phase) ||
      record.event === "delivery-edge" && ["inventory", "transfer-accepted", "parse-result", "report-adopted"].includes(record.kind);
    if (!marker && !change || record === first.record) continue;
    if (change) {
      const { at: _at, observedAt: _observedAt, version: _version, sequence: _sequence, ...fact } = record;

      const subject = JSON.stringify([record.event, record.row, record.scope ?? choose(record, SCOPE),
        record.op, record.resource, record.attempt, record.kind, record.relation,
        ...observation ? [record.event === "display-observation" ? null : record.phase, record.request, record.result, record.gate, record.selection, record.track,
          record.owner, record.overlaySequence, record.forecastRevision] : []]);
      const value = JSON.stringify(fact);
      if (decisions.get(subject) === value && !(playlistRetention && record.kind === "playlist-retained")) continue;
      decisions.set(subject, value);
    }
    if (marker && record.kind === "intent" && record.sequence === first.record.sequence) continue;
    stamps.push({ kind: render ? "render" : "evidence-change", at: publication(record), sequence: record.sequence, entry });
  }
  const order = ["intent", "evidence-change", "render", "first-second", "terminal"];
  return stamps.sort((a, b) => a.at - b.at || a.sequence - b.sequence || order.indexOf(a.kind) - order.indexOf(b.kind));
}
