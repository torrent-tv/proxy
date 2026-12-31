import { activation, buildDecisions } from "./activation.js";
import { choose, currentOccurrenceScope, scoped, slot } from "./action.js";
import { diagnostic } from "./intake.js";
import { inventoryForContract, recordRows } from "./inventory.js";

const coords = ["revision", "attempt", "generation", "consumer", "request", "seekId", "job", "op", "resource", "epoch",
  "track", "output", "selection", "run", "segment", "item", "buffer"];
const keyOf = (...values) => JSON.stringify(values);
const emptyBounds = () => ({ start: { min: null, max: null }, end: { min: null, max: null } });
const openKey = record => keyOf(record.incarnation, record.row, record.op, record.resource);

const jobKey = record => keyOf(record.jobOwner ?? record.incarnation, record.job);
const deliveryScopeKey = scope => keyOf(scope.page, scope.action, scope.revision, scope.generation, scope.consumer, scope.seekId);
const deliveryOperationKey = record => keyOf(record.incarnation, record.op, deliveryScopeKey(record.scope));
const locOrder = (a, b) => a.owner.localeCompare(b.owner) || a.sequence - b.sequence;
const phases = {
  demand: "eligible", queue: "queued", eligible: "eligible", acquire: "queued", dispatch: "executing",
  start: "executing", begin: "executing", suspend: "paused", wake: "queued", resume: "executing",
  release: "executing", block: "blocked", discard: "cancelled", observe: "external"
};
const states = { unknown: "unknown", "not-released": "eligible", queued: "queued", active: "executing",
  blocked: "blocked", held: "unknown", failed: "failed", cancelled: "cancelled" };
const outcomes = { success: "completed", "no-change": "completed", failed: "failed", cancelled: "cancelled",
  superseded: "cancelled", timeout: "failed", refused: "failed", "no-frame": "failed", pending: "blocked" };
const metadata = new Set(["opening-cut", "delivery-cut", "stream", "loss", "discontinuity"]);

function status(record) {
  if (record.event === "opening-state") return states[record.state] ?? "unknown";
  if (record.event === "opening-cache") return record.cache === "joined" ? "queued" : null;
  if (record.event === "job" && record.phase === "cache") return record.cache === "joined" ? "queued" : null;
  if (record.event === "opening-link" || record.event === "dependency") return null;
  if (record.outcome && outcomes[record.outcome]) return outcomes[record.outcome];
  if (record.event === "clock") return record.reason ? "external" : "completed";
  if (record.kind === "metadata" && record.readyState >= 1 || record.kind === "inventory" && record.audioState !== "unknown") return "completed";
  return phases[record.phase] ?? null;
}

function occurrenceKey(key, identity) {
  return keyOf(key, Object.fromEntries(["page", "action", "revision", "attempt", "generation", "consumer", "seekId",
    "owner", "job", "op", "request", "resource", "track", "item", "buffer"].flatMap(field =>
    identity[field] === undefined || field === "request" && identity.op !== undefined ? [] : [[field, identity[field]]])));
}

function identityFor(selected, record, witness = {}) {
  const values = { ...choose(witness, coords), ...choose(witness.scope ?? {}, coords),
    ...choose(record.scope ?? {}, coords), ...choose(record, coords) };

  // A null seek ID on a delivery scope explicitly means no seek, rather
  // than an unknown coordinate that may inherit an old seek from a link.
  if (record.scope?.seekId === null) values.seekId = null;
  return { page: selected.page, action: selected.action, ...values, owner: record.jobOwner ?? record.incarnation };
}

function addBinding(bindings, id, entry) {
  const list = bindings.get(id) ?? [];
  if (!list.some(({ record }) => record.incarnation === entry.record.incarnation && record.sequence === entry.record.sequence)) list.push(entry);
  bindings.set(id, list);
}

function collect(entries, selected, lifecycle, focused, contractVersion) {
  const opening = new Map();
  const work = new Map();
  const delivery = new Map();
  const represented = new Map();
  const proofByOp = new Map();
  const deliveryProof = new Map();
  const inputRecords = new Set(lifecycle.input.map(entry => entry.record));
  for (const entry of entries) {
    const { record } = entry;
    if (!scoped(record, selected)) continue;
    if (record.event === "opening-link" || record.event === "opening-witness" && record.op && record.resource) {
      if (record.phase === "attach" || record.phase === "retain" || record.event === "opening-witness") addBinding(opening, openKey(record), entry);
    } else if (record.event === "dependency" && record.phase === "attach") {
      addBinding(work, jobKey(record), entry);
    } else if (record.event === "delivery-edge") {

      addBinding(delivery, deliveryOperationKey(record), entry);
    }
  }

  for (const { event, marker, proof } of focused) {
    for (const [key, row] of Object.entries(proof.rows)) for (const op of row.operations ?? []) {
      if (event === "opening-cut") proofByOp.set(keyOf(op.owner, key, op.op, op.resource), { row, marker });

      else if (op.scope && op.relation === "current") deliveryProof.set(keyOf(op.owner, key, op.op,
        deliveryScopeKey(op.scope), op.attempt), op);
    }
  }

  const add = (key, entry, binding = null, identityRecord = entry.record) => {
    const { record } = entry;
    let identity = identityFor(selected, identityRecord, binding?.record);
    // The intent lifecycle is one action fact; the linked input is part of
    // that same occurrence rather than another action on the same page.
    if (key === "A0") identity = { page: selected.page, action: selected.action,
      revision: record.revision ?? lifecycle.first?.record.revision, owner: selected.page };
    const id = occurrenceKey(key, identity);
    const item = represented.get(id) ?? { key, identity, entries: new Map(), proof: proofByOp.get(openKey(record)),

      delivery: deliveryProof.get(keyOf(identity.owner, key, identity.op, deliveryScopeKey(identity), identity.attempt)) };
    if (binding) item.entries.set(slot(binding.record.incarnation, binding.record.sequence), binding);
    item.entries.set(slot(record.incarnation, record.sequence), entry);
    represented.set(id, item);
  };

  const namedJobs = new Map();
  for (const { record } of entries) if (record.event === "job" && work.has(jobKey(record))) {
    const keys = recordRows(record, contractVersion);
    if (keys?.length) namedJobs.set(jobKey(record), { keys, resource: record.resource });
  }

  for (const entry of entries) {
    const { record } = entry;
    if (metadata.has(record.event)) continue;
    const keys = recordRows(record, contractVersion);
    const direct = scoped(record, selected) && record.event !== "dependency";
    if (record.event === "delivery-range" && direct) {

      const candidates = (delivery.get(deliveryOperationKey(record)) ?? []).filter(({ record: fact }) =>
        (fact.kind === "buffer-attached" || fact.kind === "append-media") &&
        (record.attempt === undefined || fact.attempt === record.attempt));
      const attempts = new Set(candidates.map(({ record: fact }) => fact.attempt));
      const edge = attempts.size === 1 ? candidates[0] : null;
      if (edge) add(edge.record.row, entry, edge, edge.record);
      continue;
    }
    if (record.event.startsWith("opening-") && record.op && record.resource) {
      const bindings = opening.get(openKey(record));
      if (bindings?.length) {
        const scopes = new Map();
        for (const link of bindings) {
          const s = link.record.scope;

          const id = keyOf(deliveryScopeKey(s), link.record.attempt);
          if (!scopes.has(id)) scopes.set(id, link);
        }
        for (const binding of scopes.values()) {

          if (record.scope && (deliveryScopeKey(record.scope) !== deliveryScopeKey(binding.record.scope) ||
            record.attempt !== undefined && binding.record.attempt !== undefined && record.attempt !== binding.record.attempt)) continue;
          for (const key of keys ?? []) add(key, entry, binding);
        }
        continue;
      }
    }
    const job = record.job === undefined ? undefined : jobKey(record);
    if (job && work.has(job)) {
      for (const binding of work.get(job)) {
        if (record.event === "dependency" && (!direct && !scoped(record, selected) || record.revision !== binding.record.revision)) continue;
        for (const key of keys?.length ? keys : namedJobs.get(job)?.keys ?? []) {
          add(key, entry, binding, { ...record, resource: namedJobs.get(job)?.resource });
        }
      }
      continue;
    }
    if (!direct && !inputRecords.has(record) && !(record.event === "input" && record.page === selected.page && record.input === selected.action)) continue;
    for (const key of keys ?? []) if (key !== "FrameScope") add(key, entry);
  }
  return represented;
}

const terminal = new Set(["completed", "cached", "failed", "cancelled", "external"]);
const explicitUnknown = new Set(["not-observed", "unsupported", "native-internals", "workload-unknown",
  "device-service-unobserved", "unavailable", "first-peer-pending", "no-usable-wire"]);

function operation(item, rule, decisions, facts) {
  const entries = [...item.entries.values()].sort((a, b) => locOrder(a.source, b.source));
  const evidence = entries.map(({ source }) => source);
  const own = entries.map(({ record }) => record).filter(record => record.incarnation === item.identity.owner);
  const retained = own.some(record => record.event === "delivery-range" && record.phase === "retained");
  const provedRetention = decisions.buffer?.entries.some(entry => entries.includes(entry));
  if (provedRetention && retained) for (const entry of decisions.buffer.entries) {
    if (!evidence.includes(entry.source)) evidence.push(entry.source);
  }
  evidence.sort(locOrder);
  let state = own.map(status).filter(Boolean).at(-1) ?? "unknown";
  const openingOps = own.filter(record => record.event === "opening-op");
  const starts = openingOps.find(record => ["start", "dispatch", "demand", "acquire", "queue"].includes(record.phase));
  const ends = openingOps.findLast(record => ["end", "discard"].includes(record.phase));
  const openingComplete = !ends || starts && starts.sequence < ends.sequence;
  const jobs = own.filter(record => record.event === "job");
  const jobStart = jobs.find(record => ["start", "begin"].includes(record.phase));
  const jobEnd = jobs.findLast(record => ["end", "discard"].includes(record.phase));

  // A concrete parse dispatch is the current operation's independent
  // demand. Its own result must close that exact occurrence; a stale
  // attempt, consumer or seek result belongs to a different occurrence.
  const parseStart = own.find(record => record.event === "delivery-edge" && record.kind === "parse-dispatch" && record.phase === "dispatch");
  const parseEnd = own.findLast(record => record.event === "delivery-edge" && record.kind === "parse-result" &&
    ["end", "discard"].includes(record.phase) && parseStart && record.sequence > parseStart.sequence);
  const startedWithoutTerminal = starts && !ends || jobStart && !jobEnd || parseStart && !parseEnd;
  if (!openingComplete || item.delivery?.state === "unknown" &&
    own.some(record => record.event === "delivery-edge" && record.predecessor)) state = "unknown";
  if (retained) state = provedRetention ? "cached" : "unknown";
  if (item.proof?.row.state === "held" && own.some(record => record.event === "opening-cache" && record.cache === "hit")) state = "cached";
  if (item.key === "A0" && own.some(record => record.event === "action" && record.phase === "end")) {
    state = status(own.findLast(record => record.event === "action" && record.phase === "end"));
  }
  const numbers = facts.operationFacts(evidence);
  const unavailable = own.findLast(record => record.provenance === "unavailable" ||
    ["native-internals", "unsupported", "size-unknown"].includes(record.reason));
  const reason = !openingComplete ? "missing-operation-begin" : retained && !provedRetention ? "retained-target-unproved" :
    unavailable?.reason ?? numbers.reason ?? (numbers.service === null ? (own.findLast(record => record.reason)?.reason ?? "service-unavailable") : null);

  const scopedDemand = Boolean(parseStart) || own.some(record => record.event === "opening-link" && record.phase === "attach" ||
    record.event === "dependency" && record.phase === "attach");
  const applicability = state === "cached" || rule.applicability === "excluded" && !terminal.has(state) && !scopedDemand ?
    "excluded" : rule.applicability === "required" || scopedDemand || state !== "unknown" && state !== "eligible" ?
      "required" : rule.applicability;
  const demandReleased = own.some(record => ["opening-link", "dependency"].includes(record.event) && record.phase === "detach");
  const otherDemand = demandReleased && facts.physical?.jobs?.some(job => job.owner === item.identity.owner &&
    job.job === (item.identity.job ?? item.identity.op) && job.dependants.some(dependant =>
      dependant.page !== item.identity.page || dependant.action !== item.identity.action));
  const awaitingTerminal = Boolean(startedWithoutTerminal && !otherDemand);
  const settled = !awaitingTerminal && (terminal.has(state) || explicitUnknown.has(reason) && own.some(record =>
    ["opening-state", "opening-work", "delivery-edge", "work-service"].includes(record.event)));
  const work = applicability === "excluded" ? null : numbers.work;
  const service = applicability === "excluded" ? null : numbers.service;
  return { value: { key: item.key, identity: item.identity, applicability, state: applicability === "excluded" && state !== "cached" ?
    "not-applicable" : state, evidence, work, service, bounds: numbers.bounds ?? emptyBounds(), reason },
  settled, openingComplete, awaitingTerminal, scopedDemand };
}

function frameScopeOperations(queries, terminalDue, diagnostics) {
  const results = [];
  for (const { query, queries: declarations, candidates, answer, conflicting } of queries) {
    const { record } = query;
    const exactFields = coords.filter(key => declarations.every(other => other.record[key] === record[key]));
    const identity = { page: record.page, action: record.action, ...choose(record, exactFields), owner: record.incarnation };
    const exactAnswer = answer?.record;
    const due = !exactAnswer && terminalDue;
    const reason = conflicting ? "conflicting-query" : due ? "missing-terminal" :
      exactAnswer ? exactAnswer.reason ?? "not-observed" : "response-not-yet-observed";
    const evidence = [...declarations, ...(conflicting ? candidates : answer ? [answer] : [])].map(entry => entry.source).sort(locOrder);
    results.push({ key: "FrameScope", identity, applicability: "required",
      state: exactAnswer || due || conflicting ? "unknown" : "executing",
      evidence, work: null, service: null, bounds: emptyBounds(), reason });
    if (due || conflicting) diagnostics.push(diagnostic(conflicting ? "conflicting-duplicate" : "missing-terminal", {
      row: "FrameScope", identity, source: query.source, field: "response", affects: ["logging", "integration"]
    }));
    // A selected frame timing query independently entails the timing response.
    // The corresponding real clock occurrence is already projected as Age;
    // a missing answer leaves the same required Age occurrence visible.
    if (!exactAnswer) {
      results.push({ key: "Age", identity, applicability: "required", state: due ? "unknown" : "eligible",
        evidence, work: null, service: null, bounds: emptyBounds(), reason: due ? "missing-terminal" : "response-not-yet-observed" });
      if (due) diagnostics.push(diagnostic("missing-terminal", { row: "Age", identity, source: query.source,
        field: "response", affects: ["logging", "integration"] }));
    }
  }
  return results;
}

export function projectOperations(entries, selected, lifecycle, facts, focused, { marker = null, producerVersions } = {}) {
  const contractVersion = producerVersions?.contract;
  const inventory = inventoryForContract(contractVersion);
  const represented = collect(entries, selected, lifecycle, focused, contractVersion);
  const decisions = buildDecisions(entries, selected, lifecycle, marker, focused);
  const diagnostics = [];
  const operations = [];
  const dueByKey = new Map();
  for (const row of inventory.rows) dueByKey.set(row.key, activation(row, selected, decisions));
  const byKey = new Map();
  const scopedRevision = lifecycle.scope.revision;
  for (const item of represented.values()) {

    const isCurrent = item.identity.revision === scopedRevision && currentOccurrenceScope(item.identity, lifecycle.scope);
    const rule = isCurrent ? dueByKey.get(item.key) : { applicability: "undecided" };
    if (!rule || rule.applicability === "retired") continue;
    const observed = operation(item, rule, decisions, facts);
    const bucket = byKey.get(item.key) ?? [];
    bucket.push(observed);
    byKey.set(item.key, bucket);
    operations.push(observed.value);

    const terminalDue = Boolean(decisions.terminal && isCurrent && (observed.scopedDemand || rule.due));
    const missingBegin = !observed.openingComplete && (!marker || decisions.terminal || rule.due);
    const missingEnd = observed.awaitingTerminal && (terminalDue || rule.due);
    const unaccounted = rule.due && !observed.settled && lifecycle.outcome === "success";
    if ((missingBegin || missingEnd || unaccounted) && observed.value.applicability === "required") {
      const code = missingEnd && !missingBegin ? "missing-terminal" : "missing-operation";
      if (missingEnd) observed.value.reason = "missing-terminal";
      diagnostics.push(diagnostic(code, { row: item.key, identity: item.identity,
        source: rule.witness?.source ?? observed.value.evidence[0] ?? null,
        field: missingBegin ? "begin" : "terminal", affects: ["logging", "integration"] }));
    }
  }
  for (const value of frameScopeOperations(decisions.queries, Boolean(decisions.terminal), diagnostics)) {
    const group = byKey.get(value.key) ?? [];
    group.push({ value });
    byKey.set(value.key, group);
    operations.push(value);
  }
  for (const [key, rule] of dueByKey) {
    const group = byKey.get(key) ?? [];

    const current = group.some(({ value }) => value.identity.revision === scopedRevision &&
      currentOccurrenceScope(value.identity, lifecycle.scope) &&
      (rule.applicability !== "required" || value.applicability === "required") &&
      (key !== "B4.alloc" || rule.identity === undefined ||
        ["owner", "consumer", "generation", "seekId", "request", "op"].every(field =>
          rule.identity[field] === undefined || (value.identity[field] ?? null) === rule.identity[field])));
    if (current || group.length === 0 && marker && rule.applicability === "undecided") continue;
    const due = rule.due;
    const state = rule.applicability === "required" ? due ? "unknown" : "eligible" :
      rule.applicability === "undecided" ? "unknown" : "not-applicable";
    const row = inventory.rows.find(row => row.key === key);
    const blocked = due && row.mapping.status === "blocked-by-version";
    const identity = rule.identity ? { ...rule.identity } : { ...lifecycle.scope };
    if (!rule.identity && rule.witness?.record.producer === "browser") identity.owner = rule.witness.record.incarnation;
    operations.push({ key, identity, applicability: rule.applicability, state, evidence: rule.witness ? [rule.witness.source] : [],
      work: null, service: null, bounds: emptyBounds(), reason: blocked ? "blocked-by-version" : due ? "missing-operation" : rule.reason,
      ...(blocked ? { producerIssue: row.producerIssue } : {}) });
    if (due) diagnostics.push(diagnostic("missing-operation", { row: key, identity,
      source: rule.witness?.source ?? null, affects: ["logging", "integration"], ...(blocked ? { producerIssue: row.producerIssue } : {}) }));
  }
  operations.sort((a, b) => a.key.localeCompare(b.key, "en") || (a.identity.revision ?? -1) - (b.identity.revision ?? -1) ||
    Number(a.state === "unknown") - Number(b.state === "unknown") || occurrenceKey(a.key, a.identity).localeCompare(occurrenceKey(b.key, b.identity), "en"));
  return { operations, diagnostics };
}

export function unmappedProducers(entries, producerVersions) {
  return entries.filter(({ record }) => recordRows(record, producerVersions?.contract) === null).map(({ record, source }) => diagnostic("unmapped-producer", {
    row: record.row ?? null, identity: { owner: record.incarnation, ...choose(record, ["job", "op", "resource"]) },
    source, field: record.event === "job" ? "process" : "event", affects: ["logging", "integration"] }));
}
