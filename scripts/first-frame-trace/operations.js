import { actualTraceRecordKey, reconstructActualTrace } from "../../contract/actual-trace.js";
import { activation, buildDecisions } from "./activation.js";
import { choose, currentOccurrenceScope, scoped, slot } from "./action.js";
import { diagnostic, InputError, OBSERVATION_EVENTS, readinessObservationsForContract } from "./intake.js";
import { hasObservationRequest, observationRequestKey, observationRequests, sameObservationScope } from "./evidence.js";
import { inventoryForContract, recordRows } from "./inventory.js";
import { MAX_LINK_EXPANSION } from "./physical.js";

const coords = ["revision", "attempt", "generation", "consumer", "request", "seekId", "job", "op", "resource", "epoch",
  "track", "output", "selection", "run", "segment", "item", "buffer", "result", "gate", "overlaySequence", "forecastRevision"];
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
const isObservation = record => OBSERVATION_EVENTS.has(record.event);
const playlistRetention = record => record.event === "delivery-edge" && record.row === "B6.a.p" && record.kind === "playlist-retained";

function status(record) {
  if (playlistRetention(record)) return "unknown";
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
    "owner", "job", "op", "request", "resource", "track", "item", "buffer", ...identity.observation ? ["selection", "result", "gate", "overlaySequence", "forecastRevision", "holdOwner"] : []].flatMap(field =>
    identity[field] === undefined || field === "request" && identity.op !== undefined ? [] : [[field, identity[field]]])));
}

function identityFor(selected, record, witness = {}) {
  const values = { ...choose(witness, coords), ...choose(witness.scope ?? {}, coords),
    ...choose(record.scope ?? {}, coords), ...choose(record, coords) };

  // A null seek ID on a delivery scope explicitly means no seek, rather
  // than an unknown coordinate that may inherit an old seek from a link.
  if (record.scope?.seekId === null || isObservation(record) && record.seekId === null) values.seekId = null;
  if (playlistRetention(record)) Object.assign(values, choose(record, ["kind", "player", "stream"]));
  if (isObservation(record)) {
    values.observation = true;
    if (record.event === "frame-observation" && record.phase === "hold") values.holdOwner = record.owner;
  }
  return { page: selected.page, action: selected.action, ...values, owner: record.jobOwner ?? record.incarnation };
}

export function createAuditBindingBudget() {
  let used = 0;
  return { get used() { return used; }, charge(count, source, field = "binding-expansion") {
    if (used + count > MAX_LINK_EXPANSION) throw new InputError("limit-exceeded", {
      field, source, limit: MAX_LINK_EXPANSION, attempted: used + count
    });
    used += count;
  } };
}

function addBinding(bindings, id, entry, audit) {
  const list = bindings.get(id) ?? [];
  // Audit admission has already canonicalized each owner/sequence slot and
  // the traversal visits it once. Do not compare it with all earlier slots.
  if (audit || !list.some(({ record }) => record.incarnation === entry.record.incarnation && record.sequence === entry.record.sequence)) list.push(entry);
  bindings.set(id, list);
}

function auditOpeningIndex(opening) {
  const result = new Map();
  for (const [key, links] of opening) {
    const scopes = new Map(), all = [];
    for (const link of links) {
      const scope = deliveryScopeKey(link.record.scope);
      if (!scopes.has(scope)) scopes.set(scope, { all: [], attempts: new Map() });
      const group = scopes.get(scope);
      if (group.attempts.has(link.record.attempt)) continue;
      group.attempts.set(link.record.attempt, { link, order: all.length });
      group.all.push(link);
      all.push(link);
    }
    result.set(key, { all, scopes });
  }
  return result;
}

function auditOpeningBindings(index, record) {
  const group = index.get(openKey(record));
  if (!group) return [];
  if (!record.scope) return group.all;
  const scope = group.scopes.get(deliveryScopeKey(record.scope));
  if (!scope) return [];
  if (record.attempt === undefined) return scope.all;
  // Preserve the original first-link rule and sequence order for the only
  // two possible exact matches: the named attempt and an absent attempt.
  return [scope.attempts.get(record.attempt), scope.attempts.get(undefined)].filter(Boolean)
    .sort((a, b) => a.order - b.order).map(value => value.link);
}

function auditWorkIndex(work) {
  const result = new Map();
  for (const [key, bindings] of work) {
    const revisions = new Map();
    for (const binding of bindings) {
      const revision = binding.record.revision;
      if (!revisions.has(revision)) revisions.set(revision, []);
      revisions.get(revision).push(binding);
    }
    result.set(key, revisions);
  }
  return result;
}

function auditDeliveryIndex(delivery) {
  const result = new Map();
  for (const [key, entries] of delivery) {
    const attempts = new Map();
    for (const entry of entries) if (["buffer-attached", "append-media"].includes(entry.record.kind) && !attempts.has(entry.record.attempt)) {
      attempts.set(entry.record.attempt, entry);
    }
    result.set(key, attempts);
  }
  return result;
}

function collect(entries, selected, lifecycle, focused, contractVersion, budget = null, clockWitnesses = false, subtitleProvenance = false, nativeCheckpoints = false) {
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
      if (record.phase === "attach" || record.phase === "retain" || record.event === "opening-witness") addBinding(opening, openKey(record), entry, budget);
    } else if (record.event === "dependency" && record.phase === "attach") {
      addBinding(work, jobKey(record), entry, budget);
    } else if (record.event === "delivery-edge" && !playlistRetention(record)) {

      addBinding(delivery, deliveryOperationKey(record), entry, budget);
    }
  }

  const openingIndex = budget ? auditOpeningIndex(opening) : null;
  const workIndex = budget ? auditWorkIndex(work) : null;
  const deliveryIndex = budget ? auditDeliveryIndex(delivery) : null;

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
    // Distinct native publications/installations retain their own proof;
    // a later successful install must not complete an earlier unresolved one.
    const id = occurrenceKey(key, identity) + (subtitleProvenance && key === "SubDelivery" &&
      record.event === "subtitle-observation" && ["installed", "published"].includes(record.phase) ? slot(record.incarnation, record.sequence) : "");
    const item = represented.get(id) ?? { key, identity, entries: new Map(), proof: proofByOp.get(openKey(record)),

      delivery: deliveryProof.get(keyOf(identity.owner, key, identity.op, deliveryScopeKey(identity), identity.attempt)) };
    if (binding) item.entries.set(slot(binding.record.incarnation, binding.record.sequence), binding);
    item.entries.set(slot(record.incarnation, record.sequence), entry);
    represented.set(id, item);
  };

  const namedJobs = new Map();
  for (const { record } of entries) if (record.event === "job" && work.has(jobKey(record))) {
    const keys = recordRows(record, contractVersion, selected.kind, subtitleProvenance, nativeCheckpoints);
    if (keys?.length) namedJobs.set(jobKey(record), { keys, resource: record.resource });
  }

  for (const entry of entries) {
    const { record } = entry;
    if (metadata.has(record.event) || clockWitnesses && record.event === "clock-witness") continue;
    const keys = recordRows(record, contractVersion, selected.kind, subtitleProvenance, nativeCheckpoints);
    const direct = scoped(record, selected) && record.event !== "dependency";
    if (record.event === "delivery-range" && direct) {

      let edge;
      if (budget) {
        const attempts = deliveryIndex.get(deliveryOperationKey(record));
        edge = record.attempt !== undefined ? attempts?.get(record.attempt) : attempts?.size === 1 ? attempts.values().next().value : null;
      } else {
        const candidates = (delivery.get(deliveryOperationKey(record)) ?? []).filter(({ record: fact }) =>
          (fact.kind === "buffer-attached" || fact.kind === "append-media") &&
          (record.attempt === undefined || fact.attempt === record.attempt));
        const attempts = new Set(candidates.map(({ record: fact }) => fact.attempt));
        edge = attempts.size === 1 ? candidates[0] : null;
      }
      if (edge) {
        budget?.charge(1, entry.source);
        add(edge.record.row, entry, edge, edge.record);
      }
      continue;
    }
    if (record.event.startsWith("opening-") && record.op && record.resource) {
      const bindings = opening.get(openKey(record));
      if (bindings?.length) {
        if (budget) {
          if (keys?.length) {
            const matches = auditOpeningBindings(openingIndex, record);
            budget.charge(matches.length * keys.length, entry.source);
            for (const binding of matches) for (const key of keys) add(key, entry, binding);
          }
        } else {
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
        }
        continue;
      }
    }
    const job = record.job === undefined ? undefined : jobKey(record);
    if (job && work.has(job)) {
      if (budget) {
        const named = namedJobs.get(job);
        const rows = keys?.length ? keys : named?.keys ?? [];
        const matches = record.event === "dependency" ? scoped(record, selected) ? workIndex.get(job).get(record.revision) ?? [] : [] : work.get(job);
        budget.charge(matches.length * rows.length, entry.source);
        for (const binding of matches) for (const key of rows) add(key, entry, binding, { ...record, resource: named?.resource });
      } else for (const binding of work.get(job)) {
        if (record.event === "dependency" && (!direct && !scoped(record, selected) || record.revision !== binding.record.revision)) continue;
        for (const key of keys?.length ? keys : namedJobs.get(job)?.keys ?? []) {
          add(key, entry, binding, { ...record, resource: namedJobs.get(job)?.resource });
        }
      }
      continue;
    }
    if (!direct && !inputRecords.has(record) && !(record.event === "input" && record.page === selected.page && record.input === selected.action)) continue;
    const rows = (keys ?? []).filter(key => key !== "FrameScope");
    budget?.charge(rows.length, entry.source);
    for (const key of rows) add(key, entry);
  }
  return represented;
}

const terminal = new Set(["completed", "cached", "failed", "cancelled", "external"]);
const explicitUnknown = new Set(["not-observed", "unsupported", "native-internals", "workload-unknown",
  "device-service-unobserved", "unavailable", "first-peer-pending", "no-usable-wire"]);

const observationScopeKey = record => keyOf(record.page, record.action, record.revision, record.seekId, record.consumer);
const observationActionKey = record => keyOf(record.page, record.action, record.revision);
const releases = verdict => verdict === "release" || verdict === "ready";
const exactFrame = (left, right) => left.mediaTime === right.mediaTime && left.presentedFrames === right.presentedFrames;
const isSeekHold = record => /^seek(?:-\d+)?$/.test(record.owner ?? "");
const inRange = (ranges, at) => ranges?.some(([start, end]) => start <= at && at < end);
const hasCoverage = (record, audio = false) => {
  const ranges = audio ? record.audioRanges : record.ranges;
  const count = audio ? record.audioRangeCount : record.rangeCount;
  // The producer checks the complete ranges before retaining a bounded prefix.
  return (audio ? record.audioCovered : record.videoCovered) === true &&
    (!ranges || count > ranges.length || inRange(ranges, record.mediaTime));
};
const frameEligible = record => record.paused === false && record.seeking === false && record.holds?.length === 0 &&
  !record.reason && record.presentedFrames > 0 && Number.isFinite(record.mediaTime) && hasCoverage(record) &&
  (record.audioRequirement === "absent" || record.audioRequirement === "required" && hasCoverage(record, true) &&
    Number.isFinite(record.audioBaseline) && record.audioDecodedBytes > record.audioBaseline &&
    (record.audioDelta === undefined || record.audioDelta === record.audioDecodedBytes - record.audioBaseline));
const advances = (before, after) => before && before.at <= after.at &&
  after.presentedFrames > before.presentedFrames && after.mediaTime > before.mediaTime;

// Verify the published observer's two-sample rule in the same captured
// attempt. Canonical and confirmation marks are distinct. A later callback,
// no matter how close, cannot establish an absent candidate or consent.
function frameProof(group, selected, lifecycle, result, mark) {
  let previous = null;
  let paused = null;
  let callback = null;
  let candidateFor = null;
  let pending = null;
  let count = null;
  let baseline = null;
  let confirmed = false;
  let intent = null;
  let playing = null;
  let requiredReport = false;
  let report = null;
  let hold = null;
  const candidates = new Map();
  const reset = () => { previous = paused = callback = candidateFor = pending = null; };
  for (const entry of group) {
    const r = entry.record;
    switch (r.phase) {
      case "intent":
        reset(); candidates.clear(); count = baseline = null; confirmed = false; playing = null; report = null; hold = null;
        intent = r.startedAt === lifecycle.begins.get(r.revision)?.record.originAt ? entry : null;
        if (!intent) mark(entry, { state: "unknown", reason: "unproved-frame-intent", invalid: true });
        requiredReport = r.reportRequired === true;
        break;
      case "report-scheduled":
        if (r.reportRequired === true) requiredReport = true;
        break;
      case "report-dispatched":
        if (r.reportRequired === true) requiredReport = true;
        // The native debounce may send the element's later position. The
        // intent keeps its original target; only the dispatched position and
        // its captured seek scope can identify the acknowledgement.
        if (intent && Number.isFinite(r.targetSeconds)) report = { dispatch: entry, ack: null };
        break;
      case "report-acknowledged":
        if (report && r.targetSeconds === report.dispatch.record.targetSeconds && sameObservationScope(report.dispatch.record, r)) {
          report.ack = entry;
          mark(entry, { evidence: [report.dispatch.source] });
        } else mark(entry, { state: "unknown", reason: "missing-report-dispatch", invalid: true });
        break;
      case "hold":
        if (isSeekHold(r)) {
          if (r.state === "taken") hold = entry;
          if (r.state === "released" || r.state === "superseded") {
            if (!hold || hold.record.owner !== r.owner || (r.targetSeconds !== undefined && hold.record.targetSeconds !== undefined &&
              r.targetSeconds !== hold.record.targetSeconds)) mark(entry, { state: "unknown", reason: "missing-hold-owner", invalid: true });
            else { mark(entry, { evidence: [hold.source] }); hold = null; }
          }
        }
        if (r.state === "taken" || r.state === "superseded") reset();
        break;
      case "disposition": reset(); break;
      case "media-event":
        if (["pause", "seeking", "suspended", "emptied", "ended", "error"].includes(r.state)) reset();
        break;
      case "permission":
        if (r.state === "external") reset();
        break;
      case "playing": playing = entry; break;
      case "callback": {
        if (callback && !sameObservationScope(callback.record, r)) { reset(); count = baseline = null; }
        if (Number.isFinite(r.audioDecodedBytes)) {
          if (count !== null && r.audioDecodedBytes < count) { reset(); baseline = r.audioDecodedBytes; }
          else if (baseline === null && Number.isFinite(r.audioBaseline)) baseline = r.audioBaseline;
          count = r.audioDecodedBytes;
        }
        const audioBaselineValid = r.audioRequirement !== "required" || baseline !== null && r.audioBaseline === baseline;
        const reportSatisfied = !requiredReport || report?.ack && sameObservationScope(report.ack.record, r);
        const valid = intent && !confirmed && audioBaselineValid && frameEligible(r) && reportSatisfied && !hold;
        callback = entry;
        pending = candidateFor = null;
        if (!valid) {
          reset();
          if (r.paused === true && r.seeking === false && r.holds?.length === 0 && hasCoverage(r) && selected.kind === "seek") paused = entry;
          mark(entry, { state: "blocked", reason: r.reason ?? "frame-coverage-unproved" });
          break;
        }
        const canonical = previous && sameObservationScope(previous.record, r) && advances(previous.record, r) ? previous :
          paused && sameObservationScope(paused.record, r) && advances(paused.record, r) ? entry : null;
        if (canonical) {
          pending = { canonical, advancing: entry };
          if (canonical === entry) candidateFor = entry;
        } else if (!previous || previous.record.presentedFrames !== r.presentedFrames) {
          previous = entry;
          candidateFor = entry;
        }
        paused = null;
        break;
      }
      case "candidate":
        if (callback && candidateFor === callback && sameObservationScope(r, callback.record) && r.frameAt === callback.record.at && exactFrame(r, callback.record) && frameEligible(r)) {
          candidates.set(callback, entry);
          mark(entry, { evidence: [callback.source] });
        } else mark(entry, { state: "unknown", reason: "unproved-frame-candidate", invalid: true });
        candidateFor = null;
        break;
      case "confirmed": {
        const canonical = pending?.canonical;
        const advancing = pending?.advancing;
        const candidate = candidates.get(canonical);
        const end = lifecycle.ends.get(r.revision)?.record;
        if (confirmed || !canonical || !advancing || !candidate || !sameObservationScope(r, canonical.record) || !sameObservationScope(r, advancing.record) || r.frameAt !== canonical.record.at || r.confirmedAt !== advancing.record.at ||
            !exactFrame(r, canonical.record) || end && (end.outcome !== "success" || (end.endedAt ?? end.at) !== r.frameAt)) {
          mark(entry, { state: "unknown", reason: "unproved-advancing-frame", invalid: true });
        } else {
          const evidence = [...new Set([canonical, candidate, advancing, entry])].map(value => value.source);
          mark(entry, { state: "completed", evidence });
          const start = selected.kind === "seek" ? intent?.record.startedAt : playing?.record.at;
          const validStart = Number.isFinite(start) && start <= r.frameAt;
          const bounds = validStart ? { start: { min: start, max: start }, end: { min: r.frameAt, max: r.frameAt } } : emptyBounds();
          mark(candidate, { frameSpan: { state: validStart ? "completed" : "unknown", bounds,
            evidence: [...evidence, ...(selected.kind === "seek" ? [intent?.source] : [playing?.source])].filter(Boolean) } });
          if (selected.kind === "seek" && playing && playing.record.at <= r.frameAt) mark(playing, { tail: {
            state: "completed", bounds: { start: { min: playing.record.at, max: playing.record.at }, end: { min: r.frameAt, max: r.frameAt } },
            evidence } });
          confirmed = true;
          result.confirmed.add(entry);
        }
        reset(); break;
      }
    }
  }
  if (intent && requiredReport && !report?.ack) result.reportMissing.push({ witness: report?.dispatch ?? intent, scope: intent.record });
  if (hold) result.holdPending.push(hold);
}

// The pinned shared reducer resolves subtitleLinks from undisputed native
// publication/installation slots and exact material/row/HLC keys. Its
// aggregate verdict also covers unrelated jobs and stream closure; do not use
// that verdict for this local lineage. Include every claimant, competing slot
// assertion and first owner slot (which determines the producer role).
function subtitlePublicationProof(entries, budget) {
  const relevant = new Set(), owners = new Set(), first = new Map();
  for (const { record } of entries) {
    if (!first.has(record.incarnation) || first.get(record.incarnation) > record.sequence) first.set(record.incarnation, record.sequence);
    if (record.event === "subtitle-publication" || record.event === "subtitle-observation") {
      relevant.add(slot(record.incarnation, record.sequence));
      owners.add(record.incarnation);
    }
  }
  for (const owner of owners) relevant.add(slot(owner, first.get(owner)));
  const support = [], sources = new Map();
  for (const entry of entries) {
    const { record } = entry;
    if (!relevant.has(slot(record.incarnation, record.sequence))) continue;
    budget.charge(1 + (Array.isArray(record.records) ? record.records.length : 0), entry.source, "subtitle-publication-proof");
    support.push(record);
    if (!sources.has(record)) sources.set(record, entry.source);
  }
  const replay = reconstructActualTrace(support);
  const publications = new Map(), identities = new Map(), installations = new Map();
  for (const record of replay.publications) {
    const source = sources.get(record);
    budget.charge(1, source, "subtitle-publication-proof");
    const entry = { record, source };
    publications.set(slot(record.incarnation, record.sequence), entry);
    const key = keyOf(record.incarnation, record.material, record.track, record.cueRevision);
    if (!identities.has(key)) identities.set(key, []);
    identities.get(key).push(entry);
  }
  for (const link of replay.subtitleLinks) {
    const publication = publications.get(slot(link.owner, link.publicationSequence));
    if (!publication) continue;
    budget.charge(1, publication.source, "subtitle-publication-proof");
    const key = slot(link.page, link.sequence);
    if (!installations.has(key)) installations.set(key, []);
    installations.get(key).push(publication);
  }
  const accepted = new Map(replay.observations.filter(record => record.event === "subtitle-observation").map(record =>
    [slot(record.incarnation, record.sequence), record]));
  return { installations, identities, accepts(record) {
    const canonical = accepted.get(slot(record.incarnation, record.sequence));
    return canonical && (canonical === record || actualTraceRecordKey(canonical) === actualTraceRecordKey(record));
  } };
}

// Native local selection is scoped to the current file, not just the track
// number. Read the independently declared file in browser publication order;
// an invalid later choice cannot revive an earlier exact selection.
function subtitleChoices(entries, selected, lifecycle, proof, budget, disputedChoices) {
  const scope = lifecycle.scope;
  const current = record => record.page === selected.page && record.action === selected.action &&
    record.revision === scope.revision && scope.consumer !== undefined && record.consumer === scope.consumer && record.seekId === scope.seekId;
  let file, choice = null;
  const preceding = new Map(), invalid = new Set();
  const conflicts = [];
  for (const entry of disputedChoices) {
    budget.charge(1, entry.source, "subtitle-publication-proof");
    if (current(entry.record)) conflicts.push(entry);
  }
  let conflictIndex = 0;
  const retractThrough = sequence => {
    while (conflictIndex < conflicts.length && conflicts[conflictIndex].record.sequence <= sequence) {
      choice = null;
      conflictIndex++;
    }
  };
  for (const entry of entries) {
    const r = entry.record;
    if (r.producer !== "browser" || r.incarnation !== selected.page || !scoped(r, selected) || r.revision !== scope.revision) continue;
    retractThrough(r.sequence);
    if (r.event === "identity" && currentOccurrenceScope(r, scope)) {
      const named = r.file ?? (r.relation === "file" ? r.value : undefined);
      if (named !== undefined && named !== file) { file = named; choice = null; }
    }
    if (r.event !== "subtitle-observation") continue;
    budget.charge(1, entry.source, "subtitle-publication-proof");
    if (!current(r) || !proof.accepts(r)) {
      // Direct/private inputs can retain both assertions of a denied slot.
      // A stale scope cannot revoke a current selection.
      if (current(r) && r.phase === "selection") choice = null;
      invalid.add(r);
      continue;
    }
    if (r.phase === "selection") {
      if (!Number.isSafeInteger(file) || r.fileIndex !== file || !["none", "chosen"].includes(r.outcome) ||
        r.outcome === "chosen" && (r.selection === undefined || !Number.isSafeInteger(r.track))) {
        invalid.add(r);
        choice = null;
      } else choice = entry;
    } else {
      if (choice?.record.outcome === "chosen" && r.selection === choice.record.selection && r.track === choice.record.track &&
        (r.fileIndex === file || r.phase === "veto" && r.fileIndex === undefined) && choice.record.sequence < r.sequence) preceding.set(r, choice);
    }
  }
  retractThrough(Infinity);
  return { current, choice, preceding, invalid };
}

// Scoped observations have a separate authority from generic request/job
// envelopes. Result origins are owner-local; association with a request is
// proven by the captured browser declaration, not by delay or clock proximity.
// Carry only the same actual action through witnessed revision transitions.
// A retry, changed original input or contradictory declared scope is not a
// continuation, even if the application reused its action label.
function continuedRevision(lifecycle, from, to, through, expected = {}) {
  const first = lifecycle.begins.get(from)?.record;
  const last = lifecycle.begins.get(to)?.record;
  if (!first || !last || from >= to || first.sequence >= last.sequence || last.sequence > through ||
      first.originAt !== last.originAt || lifecycle.diagnostics.some(d => d.code === "invalid-order" &&
        d.field === "phase" && d.source?.sequence <= through)) return false;
  for (const [revision, entry] of lifecycle.begins) {
    if (revision > from && revision <= to && (entry.record.kind === "retry" ||
      entry.record.originAt !== first.originAt || entry.record.phase !== "revise")) return false;
  }
  for (const [revision, entry] of lifecycle.ends) if (revision >= from && revision <= to && entry.record.sequence < through) return false;
  const values = new Map(Object.entries(expected).filter(([, value]) => value !== undefined));
  const fields = ["consumer", "seekId", "generation", "input", "source"];
  for (const { record } of lifecycle.own) {
    if (record.sequence > through || !["identity", "opening-cut", "delivery-cut"].includes(record.event)) continue;
    const scope = record.scope ?? record;
    if (scope.revision < from || scope.revision > to) continue;
    for (const field of fields) {
      const value = record.relation === field ? record.value : scope[field];
      if (value === undefined) continue;
      if (values.has(field) && values.get(field) !== value) return false;
      values.set(field, value);
    }
    const attempt = scope.attempt ?? record.attempt;
    // A numeric request/append retry is not the immutable opening attempt.
    if (typeof attempt === "string" && (record.event === "opening-cut" || record.event === "identity" && record.request === undefined)) {
      const key = "attempt:" + typeof attempt;
      if (values.has(key) && values.get(key) !== attempt) return false;
      values.set(key, attempt);
    }
  }
  return true;
}

function immutablePrerequisite(key, group, lifecycle, entriesBySlot, marker, budget, facts) {
  if (!["A0.1", "A1"].includes(key)) return false;
  const through = marker?.entry?.record.sequence ?? lifecycle.end?.record.sequence ?? lifecycle.latest?.record.sequence;
  const { inputBegin, inputEnd, scope } = lifecycle;
  if (!through || !inputBegin || !inputEnd || inputEnd.record.outcome !== "success" ||
      inputBegin.record.sequence >= inputEnd.record.sequence || inputEnd.record.sequence > through) return false;
  const input = inputBegin.record.input;
  const identities = lifecycle.own.filter(({ record }) => record.event === "identity" && record.sequence <= through);
  const named = (entry, field) => entry.record[field] ?? (entry.record.relation === field ? entry.record.value : undefined);
  const inputIds = new Set(identities.map(entry => named(entry, "input")).filter(value => value !== undefined));
  if (inputIds.size !== 1 || !inputIds.has(input)) return false;
  const candidates = new Set();
  for (const { value } of group) {
    const { identity } = value;
    if (identity.owner !== scope.page || identity.revision >= scope.revision || !identity.op || !identity.resource) continue;
    budget?.charge(value.evidence.length + identities.length, value.evidence[0], "retained-input-evidence");
    const rows = value.evidence.map(reference => entriesBySlot.get(slot(reference.owner, reference.sequence))?.record)
      .filter(record => record?.incarnation === scope.page && record.sequence <= through);
    const ends = rows.filter(r => r.event === "opening-op" && r.row === key && r.op === identity.op && r.phase === "end" && r.outcome === "success");
    const starts = rows.filter(r => r.event === "opening-op" && r.row === key && r.op === identity.op && r.phase === "start");
    if (ends.length !== 1 || starts.length !== 1 || starts[0].sequence >= ends[0].sequence ||
      starts[0].sequence < inputBegin.record.sequence || key === "A0.1" && ends[0].sequence > inputEnd.record.sequence) continue;
    const end = ends[0];
    const expected = { input, consumer: identity.consumer, generation: identity.generation, seekId: identity.seekId,
      ...identity.attempt === undefined ? {} : { ["attempt:" + typeof identity.attempt]: identity.attempt } };
    if (key === "A1") {
      const previous = identities.filter(entry => entry.record.revision === identity.revision && named(entry, "source") !== undefined);
      const current = identities.filter(entry => entry.record.revision === scope.revision && named(entry, "source") !== undefined);
      const source = previous[0] && named(previous[0], "source");
      if (source === undefined || !current.length || [...previous, ...current].some(entry => named(entry, "source") !== source)) continue;
      expected.source = source;
    }
    if (!continuedRevision(lifecycle, identity.revision, scope.revision, through, expected)) continue;
    // The association must be real and still owned at this cut, not merely
    // an operation of the same action. One retained occurrence may point
    // to original execution before the later revision adopted it.
    const links = rows.filter(r => r.event === "opening-link" && r.row === key && r.op === identity.op &&
      r.resource === identity.resource && r.scope.revision === identity.revision && r.attempt === identity.attempt &&
      r.scope.consumer === identity.consumer && r.scope.generation === identity.generation);
    const direct = identity.resource === (key === "A0.1" ? input : expected.source);
    const held = links.some(attach => attach.phase === "attach" && links.some(settle =>
      (settle.phase === "satisfy" && direct && attach.sequence < end.sequence || settle.phase === "retain") &&
      settle.edge === attach.edge && settle.sequence > Math.max(attach.sequence, end.sequence) &&
      !links.some(detach => detach.edge === attach.edge && detach.phase === "detach" && detach.sequence > attach.sequence) &&
      facts.openingAssociation?.(starts[0], end, attach, settle, through)));
    if (!held) continue;
    candidates.add(keyOf(identity.owner, identity.op, identity.resource));
  }
  return candidates.size === 1;
}

// A scheduled callback belongs to its original observation scope. Ask on a
// later revision only when the unique live timer (and its actual optional
// wake) reaches the next accepted/evaluated request of the same action.
function carryGateTimers(bReady, gate, lifecycle, requested, accepted, checks, mark, prefix, budget) {
  let timer = null, wake = null, waiting = null, lastWait = null, ambiguous = false, carried = null, pending = null;
  const sameGateLife = (a, b) => a.page === b.page && a.action === b.action && a.incarnation === b.incarnation &&
    a.consumer !== undefined && a.consumer === b.consumer && a.seekId === b.seekId;
  const requests = new Map();
  for (const entry of bReady) if (entry.record.request !== undefined) {
    const id = observationRequestKey(entry.record);
    if (!requests.has(id)) requests.set(id, []);
    requests.get(id).push(entry);
  }
  const reset = () => { timer = wake = waiting = null; ambiguous = false; };
  for (const entry of bReady) {
    const r = entry.record;
    // A next ask is only a candidate, not gate completion. Resolve it
    // at its actual accepted evaluation/release, before any competing
    // schedule, request or end of the original gate.
    if (pending) {
      if (entry === pending.completion) {
        const { original, awakened, wait, next, receipt, evaluated, release } = pending;
        if (continuedRevision(lifecycle, original.record.revision, next.record.revision, r.sequence,
          { consumer: next.record.consumer, seekId: next.record.seekId })) {
          const evidence = [next.source, receipt.source, evaluated.source, ...release ? [release.source] : [],
            ...awakened ? [awakened.source] : []];
          const fact = { state: "completed", noService: true, evidence: [original.source, ...evidence] };
          mark(original, fact);
          if (awakened) mark(awakened, fact);
          carried = { key: prefix + ".6", wait };
        }
        pending = null;
      } else if (r.phase === "requested" || r.gate === gate &&
        (["scheduled", "woken", "ended", "released"].includes(r.phase) ||
          r.phase === "evaluated" && entry !== pending.evaluated)) pending = null;
    }
    if (r.gate === gate && r.phase === "evaluated") {
      const id = observationRequestKey(r);
      const receipt = accepted.get(id);
      lastWait = r.verdict === "wait" && receipt && receipt.record.sequence < r.sequence &&
        sameGateLife(receipt.record, r) && !checks.get(r)?.invalid ? entry : null;
    }
    if (r.gate === gate && r.phase === "scheduled") {
      if (timer) ambiguous = true;
      else { timer = entry; waiting = lastWait; }
      continue;
    }
    if (r.gate === gate && r.phase === "woken") {
      if (!timer) continue;
      if (wake || !sameObservationScope(timer.record, r) || !sameGateLife(timer.record, r)) ambiguous = true;
      else wake = entry;
      continue;
    }
    if (r.gate === gate && ["ended", "released"].includes(r.phase)) { reset(); lastWait = null; continue; }
    if (!timer || r.phase !== "requested") continue;
    const old = timer.record;
    if (!ambiguous && waiting && sameGateLife(waiting.record, old) && waiting.record.sequence < old.sequence &&
        old.revision < r.revision && r.revision === lifecycle.scope.revision && sameGateLife(old, r) && old.at <= r.at && (r.requestedAt >= old.dueAt || wake &&
          wake.record.sequence < r.sequence && wake.record.at <= r.requestedAt) &&
        continuedRevision(lifecycle, old.revision, r.revision, r.sequence, { consumer: r.consumer, seekId: r.seekId })) {
      const id = observationRequestKey(r);
      const receipt = accepted.get(id);
      const list = requests.get(id) ?? [];
      budget?.charge(list.length, entry.source, "gate-continuation");
      const evaluations = list.filter(({ record }) => record.phase === "evaluated" && record.gate === gate);
      const released = list.filter(({ record }) => record.phase === "released" && record.gate === gate);
      const evaluated = evaluations.length === 1 ? evaluations[0] : null;
      const release = released.length === 1 ? released[0] : null;
      if (requested.get(id) === entry && receipt && receipt.record.sequence > r.sequence && sameGateLife(receipt.record, r) && evaluated &&
        evaluated.record.sequence > receipt.record.sequence && sameGateLife(evaluated.record, r) && sameObservationScope(evaluated.record, r) &&
        !checks.get(evaluated.record)?.invalid && !checks.get(receipt.record)?.invalid &&
        (releases(evaluated.record.verdict) ? release && release.record.outcome === "released" &&
          release.record.sequence > evaluated.record.sequence && sameGateLife(release.record, r) &&
          sameObservationScope(release.record, r) && !checks.get(release.record)?.invalid : evaluated.record.verdict === "wait" && !released.length)) {
        pending = { original: timer, awakened: wake, wait: waiting, next: entry, receipt, evaluated, release,
          completion: release ?? evaluated };
      }
    }
    reset();
    lastWait = null;
  }
  return carried;
}

function observationAnalysis(entries, selected, lifecycle, marker, enabled, subtitleProvenance, budget, disputedChoices) {
  const result = { checks: new Map(), diagnostics: [], rules: new Map(), confirmed: new Set(), reportMissing: [], holdPending: [] };
  if (!enabled) return result;
  const observations = entries.filter(({ record }) => isObservation(record) && scoped(record, selected));
  const ids = observationRequests(entries);
  const current = entry => entry.record.revision === lifecycle.scope.revision && currentOccurrenceScope(entry.record, lifecycle.scope);
  const terminalDue = Boolean((!marker || marker.kind === "terminal") && lifecycle.end);
  const mark = (entry, fact) => result.checks.set(entry.record, { ...result.checks.get(entry.record), ...fact });
  const issue = (code, entry, row, field, affects = ["logging", "integration"]) => result.diagnostics.push(diagnostic(code, {
    row, identity: identityFor(selected, entry.record), source: entry.source, field, affects
  }));
  const require = (key, witness, due = terminalDue, reason = "published-independent-observation") => {
    if (witness && current(witness)) result.rules.set(key, { applicability: "required", due, witness, reason });
  };
  const exclude = (key, witness, reason) => {
    if (witness && current(witness)) result.rules.set(key, { applicability: "excluded", due: false, witness, reason });
  };
  const group = (list, key) => {
    const groups = new Map();
    for (const entry of list) {
      const id = key(entry.record);
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(entry);
    }
    return groups;
  };
  const browser = observations.filter(({ record }) => record.producer === "browser");
  const proxy = observations.filter(({ record }) => record.producer === "proxy");
  const bReady = browser.filter(({ record }) => record.event === "readiness-observation");
  const pReady = proxy.filter(({ record }) => record.event === "readiness-observation");
  const bRequests = group(bReady.filter(({ record }) => record.request !== undefined), observationRequestKey);
  const pRequests = group(pReady, observationRequestKey);
  const accepted = new Map();
  const requested = new Map();
  const prefix = selected.kind === "seek" ? "S2" : "C1";
  const gate = selected.kind === "seek" ? "seek" : "start";
  for (const [key, list] of bRequests) {
    const sends = list.filter(({ record }) => record.phase === "requested");
    const receipts = list.filter(({ record }) => ["received", "ended"].includes(record.phase));
    const send = sends.length === 1 ? sends[0] : null;
    const receipt = receipts.length === 1 ? receipts[0] : null;
    const valid = send && hasObservationRequest(ids, send.record) && ids.get(key)?.some(identity => identity.sequence < send.record.sequence);
    if (valid) requested.set(key, send);
    if (send) require(prefix + ".1", send, terminalDue);
    if (receipt) {
      require(prefix + ".1", receipt, true);
      const r = receipt.record;
      const matching = valid && sameObservationScope(send.record, r) && send.record.sequence < r.sequence &&
        send.record.requestedAt !== undefined && r.requestedAt === send.record.requestedAt &&
        (r.phase === "ended" || r.receivedAt >= r.requestedAt);
      if (!matching) {
        mark(receipt, { state: "unknown", reason: "missing-readiness-request", invalid: true });
        issue("missing-identity", receipt, prefix + ".1", "request");
      } else if (r.phase === "received" && (r.outcome === undefined || r.outcome === "accepted")) {
        accepted.set(key, receipt);
        if (!marker && !(pRequests.get(key) ?? []).some(value => sameObservationScope(value.record, r))) {
          issue("missing-readiness-result", receipt, "P14", "request");
          require("P14", receipt, true);
        }
      }
    }
    if (sends.length > 1 || receipts.length > 1) {
      for (const entry of [...sends, ...receipts]) mark(entry, { state: "unknown", reason: "conflicting-request", invalid: true });
      issue("conflicting-duplicate", sends[0] ?? receipts[0], prefix + ".1", "request");
    }
    if (terminalDue && send && !receipt) {
      mark(send, { state: "unknown", reason: "missing-terminal", invalid: true });
      issue("missing-terminal", send, prefix + ".1", "response");
    }
  }
  const remoteMatch = r => {
    const send = requested.get(observationRequestKey(r));
    return send && sameObservationScope(send.record, r) && hasObservationRequest(ids, r);
  };
  const origins = new Map(), runs = new Map();
  const resultKey = (r, id = r.result) => keyOf(r.incarnation, id);
  for (const entry of pReady) {
    const r = entry.record;
    if (!remoteMatch(r)) { mark(entry, { state: "unknown", reason: "missing-readiness-request", invalid: true }); issue("missing-identity", entry, "P14", "request"); continue; }
    if (pRequests.get(observationRequestKey(r)).length !== 1) {
      mark(entry, { state: "unknown", reason: "conflicting-readiness-response", invalid: true });
      issue("conflicting-duplicate", entry, "P14", "request"); continue;
    }
    // The released stored-forecast.js keeps only a waiting, positive-delay
    // result. A ready claim or an exhausted delay is not a retained answer.
    if (r.phase === "retained" && !(r.ready === false && r.delaySeconds > 0)) {
      mark(entry, { state: "unknown", reason: "contradictory-retained-readiness", invalid: true });
      issue("contradictory-readiness-result", entry, "Stored", "ready");
      continue;
    }
    const key = resultKey(r);
    if (r.phase === "computed" || r.phase === "failed" && r.ready === false && r.delayOrigin !== undefined && r.delaySeconds > 0) {
      if (!origins.has(key)) origins.set(key, []);
      origins.get(key).push(entry);
    }
    const ended = r.phase === "retained" ? r.predecessor : ["computed", "failed", "stale"].includes(r.phase) ? r.result : undefined;
    if (ended !== undefined) {
      const id = resultKey(r, ended);
      if (!runs.has(id)) runs.set(id, []);
      runs.get(id).push(entry);
    }
  }
  for (const entry of pReady) {
    const r = entry.record;
    if (result.checks.get(r)?.invalid) continue;
    const origin = origins.get(resultKey(r)) ?? [];
    const resolution = runs.get(resultKey(r)) ?? [];
    const priorOrigin = origin.length === 1 && origin[0].record.sequence < r.sequence && sameObservationScope(origin[0].record, r) &&
      origin[0].record.ready === false && origin[0].record.delaySeconds > 0;
    if (origin.length > 1 || r.phase === "retained" && !priorOrigin || r.phase === "running" && !resolution.some(ended => ended.record.sequence > r.sequence && sameObservationScope(ended.record, r)) && !marker) {
      mark(entry, { state: "unknown", reason: "missing-readiness-result", invalid: true });
      issue("missing-readiness-result", entry, r.phase === "retained" ? "Stored" : r.phase === "running" ? "Busy" : "P14", "result");
    } else if (r.phase === "retained" && priorOrigin) mark(entry, { evidence: [origin[0].source] });
    // Do not add a retained origin to numeric operation evidence: the result
    // is shared, but only its own computed occurrence carries service.
  }
  const evaluations = new Map();
  const gateEntries = bReady.filter(current);
  for (const entry of gateEntries) {
    const r = entry.record;
    if (r.phase === "evaluated" && r.gate === gate) {
      const answer = accepted.get(observationRequestKey(r));
      if (!answer || answer.record.sequence >= r.sequence || !sameObservationScope(answer.record, r)) {
        mark(entry, { state: "unknown", reason: "missing-readiness-response", invalid: true });
        issue("missing-dependency", entry, prefix + ".2", "request");
      } else {
        const retained = (pRequests.get(observationRequestKey(r)) ?? []).find(value =>
          value.record.phase === "retained" && sameObservationScope(value.record, r));
        // Browser observations need not include a stored flag: the matching
        // proxy disposition has its own authority. A kept result cannot
        // satisfy a release, even if a browser verdict claims otherwise.
        if (releases(r.verdict) && (retained || answer.record.stored === true)) {
          mark(entry, { state: "unknown", reason: "retained-readiness-cannot-release", invalid: true,
            evidence: [answer.source, ...retained ? [retained.source] : []] });
          evaluations.delete(observationRequestKey(r));
          issue("contradictory-readiness-result", entry, prefix + ".2", "verdict");
        } else {
          evaluations.set(observationRequestKey(r), entry);
          mark(entry, { evidence: [answer.source] });
          if (releases(r.verdict)) require(gate === "start" ? "C1" : "S2.7", entry, terminalDue);
        }
      }
    }
    if (r.phase === "released" && r.gate === gate) {
      const evaluated = evaluations.get(observationRequestKey(r));
      const veto = browser.findLast(({ record }) => record.event === "subtitle-observation" && record.phase === "veto" &&
        record.request === r.request && record.sequence < r.sequence && sameObservationScope(record, r));
      const valid = evaluated && releases(evaluated.record.verdict) && evaluated.record.sequence < r.sequence &&
        sameObservationScope(evaluated.record, r) && (!veto || evaluated.record.sequence > veto.record.sequence);
      require(prefix + ".2", entry, true);
      if (!valid) {
        mark(entry, { state: "unknown", reason: "unproved-gate-release", invalid: true });
        issue("missing-dependency", entry, gate === "start" ? "C1" : "S2.7", "request");
      } else mark(entry, { evidence: [evaluated.source] });
    }
  }
  for (const entry of gateEntries) {
    const r = entry.record;
    if (r.phase === "scheduled" && r.gate === gate) {
      const next = gateEntries.find(({ record }) => record.sequence > r.sequence && sameObservationScope(record, r) &&
        (record.phase === "woken" && record.gate === gate || record.phase === "requested"));
      if (next) mark(entry, { state: "completed", evidence: [next.source] });
    }
    if (r.phase === "evaluated" && r.gate === gate && r.verdict === "wait" &&
      gateEntries.some(({ record }) => record.phase === "requested" && record.sequence > r.sequence && sameObservationScope(record, r))) {
      require(prefix + ".6", entry, terminalDue, "waiting-gate-next-ask");
    }
  }
  result.carriedGate = carryGateTimers(bReady, gate, lifecycle, requested, accepted, result.checks, mark, prefix, budget);
  const frameGroups = group(browser.filter(({ record }) => record.event === "frame-observation"), observationActionKey);
  for (const list of frameGroups.values()) frameProof(list, selected, lifecycle, result, mark);
  if (terminalDue && lifecycle.outcome === "success") {
    for (const key of ["C6", "C7", "Present", "Confirm", "Compose", "Outcome"]) require(key, lifecycle.end, true, "successful-terminal");
    if (![...result.confirmed].some(current)) issue("missing-operation", lifecycle.end, "Confirm", "advancing-frame", ["logging", "integration", "outcome"]);
  }
  for (const missing of result.reportMissing.filter(({ witness }) => current(witness))) {
    require("B4.seek", missing.witness, terminalDue, "required-seek-report");
    if (terminalDue) {
      mark(missing.witness, { state: "unknown", reason: "missing-terminal", invalid: true });
      issue("missing-terminal", missing.witness, "B4.seek", "report-acknowledged");
    }
  }
  for (const hold of result.holdPending.filter(current)) {
    require("S2.7", hold, terminalDue, "owned-seek-hold");
    if (terminalDue) issue("missing-terminal", hold, "SeekHold", "hold-release");
  }
  const currentFrames = browser.filter(entry => current(entry) && entry.record.event === "frame-observation");
  if (selected.kind === "seek") {
    require("S1.1", lifecycle.latest, terminalDue, "seek-intent");
    const reports = currentFrames.filter(({ record }) => record.phase === "intent" || record.phase.startsWith("report-"));
    const requiredReport = reports.findLast(({ record }) => record.reportRequired === true);
    const optionalReport = reports.findLast(({ record }) => record.reportRequired === false);
    if (requiredReport) require("B4.seek", requiredReport, terminalDue, "required-seek-report");
    else if (optionalReport) exclude("B4.seek", optionalReport, "background-report-not-required");
    else if (selected.setup.seek === "unbuffered" && selected.setup.route !== "webseed") {
      const intent = currentFrames.find(({ record }) => record.phase === "intent" && record.prepared === false);
      require("B4.seek", intent ?? lifecycle.latest, terminalDue, "unbuffered-seek-target");
    }
    const command = currentFrames.find(({ record }) => record.phase === "seek-command");
    if (command) require("SeekCommand", command, terminalDue, "seek-command-issued");
    const holdSkip = currentFrames.findLast(({ record }) => record.phase === "hold" && isSeekHold(record) && record.state === "skipped");
    if (holdSkip) {
      exclude("S1.4", holdSkip, holdSkip.record.reason ?? "seek-hold-skipped");
      exclude("SeekHold", holdSkip, holdSkip.record.reason ?? "seek-hold-skipped");
    }
  }
  for (const entry of currentFrames) {
    const check = result.checks.get(entry.record);
    if (!check?.invalid) continue;
    const rows = recordRows(entry.record, "0.18.1", selected.kind) ?? [];
    if (rows.length) issue("missing-dependency", entry, rows.includes("Confirm") ? "Confirm" : rows.includes("Present") ? "Present" : rows[0], check.reason);
  }
  const subtitles = browser.filter(({ record }) => record.event === "subtitle-observation" && current({ record }));
  const subtitleProof = subtitleProvenance ? subtitlePublicationProof(entries, budget) : null;
  const exactChoices = subtitleProof ? subtitleChoices(entries, selected, lifecycle, subtitleProof, budget, disputedChoices) : null;
  const choice = exactChoices ? exactChoices.choice : subtitles.findLast(({ record }) => record.phase === "selection");
  if (exactChoices) for (const entry of browser.filter(({ record }) => record.event === "subtitle-observation")) {
    const r = entry.record;
    if (exactChoices.invalid.has(r) || !exactChoices.current(r)) {
      mark(entry, { state: "unknown", reason: "stale-subtitle-scope", invalid: true });
      if (r.phase === "installed") issue("unresolved-subtitle-publication", entry, "SubDelivery", "scope", ["integration"]);
    }
  }
  const subtitleRows = ["C3", "SubPackets", "SubCues", "SubDelivery", "SubVeto"];
  if (choice?.record.outcome === "none") for (const key of subtitleRows) {
    exclude(key, choice, "explicit-subtitle-off");
    result.rules.get(key).identity = { ...lifecycle.scope, owner: choice.record.incarnation, ...choose(choice.record, ["selection"]) };
  }
  // Only an explicitly captured browser choice excludes the branch. A
  // required scenario without that choice still has a missing selection.
  const requiredChoice = choice?.record.outcome === "chosen" || !choice && selected.setup.subtitles === "required";
  if (requiredChoice) {
    const witness = choice ?? lifecycle.latest;
    if (!choice) require("A14", witness, terminalDue, "required-embedded-selection-unobserved");
    // Select the latest adopted response in browser sequence order, never
    // by comparing proxy clocks. The proxy's nested selection alias is an
    // independent owner identity, not the browser selection or track alone.
    const readings = pReady.filter(entry => {
      const r = entry.record;
      const answer = accepted.get(observationRequestKey(r));
      return current(entry) && r.subtitle && answer && sameObservationScope(r, answer.record);
    }).sort((a, b) => accepted.get(observationRequestKey(a.record)).record.sequence -
      accepted.get(observationRequestKey(b.record)).record.sequence);
    const reading = readings.at(-1);
    const matchingReading = reading && reading.record.subtitle.state !== "off" && !result.checks.get(reading.record)?.invalid &&
      (choice?.record.track === undefined || reading.record.subtitle.track === choice.record.track);
    if (subtitleProvenance) for (const key of ["C3", "SubVeto"]) {
      require(key, witness, terminalDue, "required-embedded-selection");
      const rule = result.rules.get(key);
      if (rule && choice) rule.identity = { ...lifecycle.scope, owner: choice.record.incarnation, ...choose(choice.record, ["track", "selection"]) };
    }
    for (const key of ["SubPackets", "SubCues", "SubDelivery"]) {
      require(key, matchingReading ? reading : witness, terminalDue, "required-embedded-selection");
      const rule = result.rules.get(key);
      if (!rule) continue;
      rule.identity = { ...lifecycle.scope, ...choose(choice?.record ?? {}, ["track"]) };
      if (matchingReading) Object.assign(rule.identity, { owner: reading.record.incarnation,
        track: reading.record.subtitle.track, selection: reading.record.subtitle.selection ?? null });
      else if (!choice || reading) rule.identity.selection = null;
    }
  }
  const proxySubtitles = proxy.filter(({ record }) => record.event === "subtitle-observation");
  for (const entry of proxySubtitles) {
    if (!hasObservationRequest(ids, entry.record)) {
      mark(entry, { state: "unknown", reason: "missing-subtitle-request", invalid: true });
      issue("missing-identity", entry, "SubCues", "request");
    }
  }
  for (const entry of proxySubtitles) {
    const r = entry.record;
    if (subtitleProof && r.phase === "published") {
      const candidates = subtitleProof.identities.get(keyOf(r.incarnation, r.material, r.track, r.cueRevision)) ?? [];
      const publication = candidates.length === 1 ? candidates[0] : null;
      const valid = exactChoices.current(r) && subtitleProof.accepts(r) && !result.checks.get(r)?.invalid &&
        publication && publication.record.sequence < r.sequence && publication.record.cueCount === r.cues &&
        (!choice || choice.record.outcome === "chosen" && choice.record.track === r.track);
      const complete = valid && !publication.record.truncated && !r.truncated;
      mark(entry, { state: complete ? "completed" : "unknown", invalid: !complete, noService: true,
        ...valid ? { evidence: [publication.source] } : {}, ...complete ? {} : { reason: "unresolved-subtitle-publication" } });
      if (!complete) issue("unresolved-subtitle-publication", entry, "SubDelivery", "material", ["integration"]);
    }
    if (!current(entry)) continue;
    if (r.phase === "read" && terminalDue && !proxySubtitles.some(({ record }) => record.incarnation === r.incarnation &&
      record.sequence > r.sequence && sameObservationScope(record, r) && record.request === r.request && record.track === r.track &&
      record.selection === r.selection && ["published", "unchanged", "rejected", "stale"].includes(record.phase))) {
      issue("missing-operation", entry, "SubDelivery", "publication");
    }
  }
  for (const entry of subtitles) {
    const r = entry.record;
    if (r.phase === "installed") {
      if (subtitleProof) {
        const validScope = exactChoices.preceding.has(r) && !result.checks.get(r)?.invalid;
        const links = validScope ? subtitleProof.installations.get(slot(r.incarnation, r.sequence)) ?? [] : [];
        const complete = validScope && r.changedCues > 0 && !r.unlinkedCues && !r.truncated && links.length === r.changedCues;
        mark(entry, { state: complete ? "completed" : "unknown", invalid: !complete, noService: true,
          evidence: links.map(publication => publication.source), ...complete ? {} : { reason: "unresolved-subtitle-publication" } });
        if (!complete) issue("unresolved-subtitle-publication", entry, "SubDelivery", "records", ["integration"]);
      } else {
        // Independent selection aliases and no common cue revision. Zero cue
        // additions may be a changed/removal install, not an absent operation.
        issue("unresolved-subtitle-publication", entry, "SubDelivery", "cueRevision", ["integration"]);
      }
    }
    const priorChoice = exactChoices ? exactChoices.preceding.get(r) : subtitles.findLast(({ record }) => record.phase === "selection" && record.sequence < r.sequence && sameObservationScope(record, r));
    const request = accepted.get(observationRequestKey(r));
    if (r.phase === "veto" && (!request || !sameObservationScope(request.record, r) || !priorChoice ||
      priorChoice.record.selection !== r.selection || priorChoice.record.track !== r.track)) {
      mark(entry, { state: "unknown", reason: "missing-subtitle-response", invalid: true });
      issue("missing-dependency", entry, "SubVeto", "request");
    }
  }
  const displays = group(browser.filter(({ record }) => record.event === "display-observation"), r =>
    keyOf(observationScopeKey(r), r.overlaySequence, r.forecastRevision));
  for (const list of displays.values()) {
    let rendered = null;
    for (const entry of list) {
      if (entry.record.phase === "rendered") rendered = entry;
      if (entry.record.paintObserved === true) issue("unsupported-paint-observation", entry, "Visibility", "paintObserved", ["logging", "integration"]);
      if (["cleared", "miss"].includes(entry.record.phase) && !rendered) {
        mark(entry, { state: "unknown", reason: "missing-render", invalid: true });
        issue("missing-operation", entry, "Render", "rendered");
      }
    }
  }
  return result;
}

function observedState(record, key, check) {
  if (key === "C6") return check?.invalid ? "unknown" : check?.frameSpan?.state ?? (record.phase === "candidate" ? "executing" : "unknown");
  if (key === "C6a") return check?.tail?.state ?? "eligible";
  if (check?.state) return check.state;
  if (record.event === "readiness-observation") {
    const state = { requested: "executing", received: "completed", evaluated: "completed", scheduled: "queued", woken: "completed",
      released: "completed", ended: "failed", computed: "completed", running: "external", retained: "completed", stale: "cancelled", failed: "failed" }[record.phase];
    return record.phase === "received" && record.outcome !== undefined && record.outcome !== "accepted" ? "failed" : state ?? "unknown";
  }
  if (record.event === "subtitle-observation") return ({ selection: "completed", list: "completed", read: "completed", missing: "blocked",
    "index-pending": "blocked", published: "completed", unchanged: "completed", rejected: "failed", stale: "cancelled", failed: "failed", installed: "completed", veto: "blocked" })[record.phase] ?? "unknown";
  if (record.event === "display-observation") return "completed";
  if (record.event === "frame-observation") {
    if (record.phase === "hold") return record.state === "skipped" ? "eligible" : record.state === "taken" ? key === "S1.4" ? "completed" : "executing" : record.state === "superseded" ? "cancelled" : "completed";
    if (record.phase === "permission") return record.state === "external" ? "external" : record.state === "pending" ? "blocked" : "completed";
    if (record.phase === "play") return record.state === "rejected" ? "failed" : record.state === "called" ? "executing" : "completed";
    if (record.phase === "seek-command") return record.state === "started" ? "executing" : "completed";
    if (record.phase === "report-skipped") return "eligible";
    if (["report-scheduled", "report-woken", "report-dispatched"].includes(record.phase)) return "executing";
    return "completed";
  }
  return null;
}

function retainedPlaylistOperation(item, rule, decisions) {
  const entries = [...item.entries.values()];
  const entry = entries[0];
  const record = entry.record;
  const proof = entries.length === 1 && decisions.playlistProofs?.get(slot(record.incarnation, record.sequence));
  const inventory = rule.witness?.record;
  const selected = rule.applicability === "required" && rule.reason === "separate-soundtrack-selected" &&
    inventory?.kind === "inventory" && inventory.incarnation === record.incarnation &&
    deliveryScopeKey(inventory.scope) === deliveryScopeKey(record.scope) && record.player !== undefined &&
    inventory.player === record.player && inventory.selection === record.selection;
  const held = selected && record.phase === "end" && proof?.state === "held";
  const unavailable = record.phase === "observe" && proof?.state === "unknown" && entries.length === 1;
  const evidence = new Map(entries.map(({ source }) => [slot(source.owner, source.sequence), source]));
  if (held || unavailable) for (const source of proof.evidence) {
    const key = slot(source.owner, source.sequence);
    if (!evidence.has(key)) {
      decisions.auditBudget?.charge(1, source, "evidence-link-expansion");
      evidence.set(key, source);
    }
  }
  const state = held ? "cached" : rule.applicability === "excluded" ? "not-applicable" : "unknown";
  return { value: { key: item.key, identity: item.identity, applicability: rule.applicability, state,
    evidence: [...evidence.values()].sort(locOrder), work: null, service: null, bounds: emptyBounds(),
    reason: held ? "retained-page" : unavailable ? record.reason : "playlist-retention-unproved" },
    settled: Boolean(held || unavailable), openingComplete: true, awaitingTerminal: false, scopedDemand: false,
    directPlaylist: Boolean(held || unavailable) };
}

function operation(item, rule, decisions, facts) {
  if (item.key === "B6.a.p" && [...item.entries.values()].every(({ record }) => playlistRetention(record))) {
    return retainedPlaylistOperation(item, rule, decisions);
  }
  const entries = [...item.entries.values()].sort((a, b) => locOrder(a.source, b.source));
  const evidence = entries.map(({ source }) => source);
  const own = entries.map(({ record }) => record).filter(record => record.incarnation === item.identity.owner);
  const retained = own.some(record => record.event === "delivery-range" && record.phase === "retained");
  const budget = decisions.auditBudget;
  const evidenceSet = budget ? new Set(evidence.map(reference => slot(reference.owner, reference.sequence))) : null;
  const provedRetention = budget ? retained && entries.some(entry => decisions.auditBufferEntries.has(entry)) :
    decisions.buffer?.entries.some(entry => entries.includes(entry));
  const addEvidence = reference => {
    if (!budget) {
      if (!evidence.some(loc => loc.owner === reference.owner && loc.sequence === reference.sequence)) evidence.push(reference);
      return;
    }
    const id = slot(reference.owner, reference.sequence);
    if (evidenceSet.has(id)) return;
    budget.charge(1, reference, "evidence-link-expansion");
    evidenceSet.add(id);
    evidence.push(reference);
  };
  if (provedRetention && retained) for (const entry of decisions.buffer.entries) {
    if (budget) addEvidence(entry.source);
    else if (!evidence.includes(entry.source)) evidence.push(entry.source);
  }
  evidence.sort(locOrder);
  const typed = own.filter(isObservation);
  const latestTyped = typed.at(-1);
  let check = latestTyped && decisions.observationAnalysis.checks.get(latestTyped);
  if (item.key === "B4.seek" && rule.due && typed.length && !own.some(record => record.phase === "report-acknowledged" && !decisions.observationAnalysis.checks.get(record)?.invalid)) {
    check = { ...check, state: "unknown", reason: "missing-terminal", invalid: true };
  }
  const span = item.key === "C6" ? check?.frameSpan : item.key === "C6a" ? check?.tail : null;
  let state = own.map(record => isObservation(record) ? observedState(record, item.key, decisions.observationAnalysis.checks.get(record)) : status(record)).filter(Boolean).at(-1) ?? "unknown";
  if (check?.invalid && typed.length) state = "unknown";
  const numbers = facts.operationFacts(evidence);
  const openingOps = own.filter(record => record.event === "opening-op");
  const ends = openingOps.findLast(record => ["end", "discard"].includes(record.phase));
  const starts = openingOps.find(record => ["start", "dispatch", "demand", "acquire", "queue"].includes(record.phase) ||
    record.phase === "suspend" && numbers.openingLifecycleValid && own.some(link => link.event === "opening-link" &&
      link.phase === "attach" && (!ends || link.sequence < ends.sequence) &&
      link.row === record.row && link.op === record.op && link.resource === record.resource));
  const disposition = !starts && numbers.disposition;
  const noWork = Boolean(disposition);
  const openingComplete = !ends || starts && starts.sequence < ends.sequence || noWork;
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
  // Supporting result, response, and frame evidence must not clone the
  // physical sample from its original measured operation.
  const allocationHeld = item.key === "Memory" && numbers.allocationHeld;
  const retainedAllocation = allocationHeld && numbers.allocationDemandReleased;
  if (allocationHeld) {
    state = "executing";
    numbers.work = null; numbers.service = null;
    numbers.bounds.end = emptyBounds().end;
    numbers.reason = "allocation-held-at-cut";
  }
  if (decisions.clockWitnesses && item.key === "Age") {
    const clock = entries.findLast(entry => entry.record.event === "clock" && entry.record.incarnation === item.identity.owner);
    const witnesses = clock && facts.clockEvidence?.(clock.source);
    state = witnesses ? "completed" : "unknown";
    for (const witness of witnesses ?? []) addEvidence(witness);
    numbers.work = null; numbers.service = null; numbers.bounds = emptyBounds();
    if (!witnesses) numbers.reason = clock?.record.reason ?? "clock-witness-unproved";
  }
  const openingDemand = facts.openingDemand?.(evidence);
  if (openingDemand === "retained") state = "cached";
  if (openingDemand === "detached") state = "cancelled";
  if (openingDemand === "pending" || openingDemand === "conflicted") state = "unknown";
  else if (noWork) state = disposition === "cache" ? "cached" : disposition === "blocked" ? "blocked" : "unknown";
  if (openingDemand || noWork) { numbers.work = null; numbers.service = null; numbers.bounds = emptyBounds(); }
  if (check?.invalid || check?.noService) { numbers.work = null; numbers.service = null; numbers.bounds = emptyBounds(); }
  for (const reference of [...check?.evidence ?? [], ...span?.evidence ?? []]) addEvidence(reference);
  evidence.sort(locOrder);
  const unavailable = own.findLast(record => record.provenance === "unavailable" ||
    ["native-internals", "unsupported", "size-unknown"].includes(record.reason));
  const reason = check?.reason ?? (openingDemand === "detached" ? "closed" : !openingComplete ? "missing-operation-begin" : retained && !provedRetention ? "retained-target-unproved" :
    unavailable?.reason ?? numbers.reason ?? (numbers.service === null ? (own.findLast(record => record.reason)?.reason ?? "service-unavailable") : null));

  const scopedDemand = Boolean(parseStart) || own.some(record => record.event === "opening-link" && record.phase === "attach" ||
    record.event === "dependency" && record.phase === "attach");
  const priorSubtitle = typed.some(record => record.event === "subtitle-observation") && rule.reason === "explicit-subtitle-off";
  const explicitNotRequired = disposition === "not-required" && own.some(record => record.event === "opening-state" &&
    record.state === "inapplicable" && record.reason === "not-required" && record.sequence > ends.sequence &&
    record.scope.revision === item.identity.revision && record.scope.consumer === item.identity.consumer &&
    record.scope.generation === item.identity.generation && record.attempt === item.identity.attempt);
  const applicability = disposition === "route" && rule.reason === "verified-native-route-disposition" || explicitNotRequired ||
    state === "cached" || rule.applicability === "excluded" && !priorSubtitle && (typed.length > 0 || !terminal.has(state)) && !scopedDemand ?
    "excluded" : rule.applicability === "required" || scopedDemand || state !== "unknown" && state !== "eligible" ?
      "required" : rule.applicability;
  const demandReleased = own.some(record => ["opening-link", "dependency"].includes(record.event) && record.phase === "detach");
  const knownDemand = budget ? decisions.auditDemands.get(keyOf(item.identity.owner, item.identity.job ?? item.identity.op)) : null;
  const otherDemand = demandReleased && (budget ? knownDemand && (knownDemand.size > 1 ||
    knownDemand.size === 1 && !knownDemand.has(keyOf(item.identity.page, item.identity.action))) :
    facts.physical?.jobs?.some(job => job.owner === item.identity.owner &&
      job.job === (item.identity.job ?? item.identity.op) && job.dependants.some(dependant =>
        dependant.page !== item.identity.page || dependant.action !== item.identity.action)));
  const awaitingTerminal = Boolean(startedWithoutTerminal && !otherDemand && !retainedAllocation);
  const settled = !awaitingTerminal && !check?.invalid && (terminal.has(state) || explicitUnknown.has(reason) && own.some(record =>
    ["opening-state", "opening-work", "delivery-edge", "work-service"].includes(record.event)));
  const work = applicability === "excluded" ? null : numbers.work;
  const service = applicability === "excluded" ? null : numbers.service;
  return { value: { key: item.key, identity: item.identity, applicability, state: applicability === "excluded" && state !== "cached" ?
    "not-applicable" : state, evidence, work, service, bounds: span?.bounds ?? numbers.bounds ?? emptyBounds(), reason,
    ...typed.length ? { observations: typed.map(record => { const { version: _version, ...observation } = record; return observation; }) } : {} },
  settled, openingComplete, awaitingTerminal, scopedDemand, retainedAllocation };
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

export function projectOperations(entries, selected, lifecycle, facts, focused, { marker = null, producerVersions, audit = false, bindingBudget = null, clockWitnesses = false, subtitleProvenance = false, disputedChoices = [], nativeCheckpoints = false, playlistProofs = null } = {}) {
  const contractVersion = producerVersions?.contract;
  const inventory = inventoryForContract(contractVersion);
  const budget = audit ? bindingBudget ?? createAuditBindingBudget() : null;
  const represented = collect(entries, selected, lifecycle, focused, contractVersion, budget, clockWitnesses, subtitleProvenance, nativeCheckpoints);
  const observation = observationAnalysis(entries, selected, lifecycle, marker, readinessObservationsForContract(contractVersion),
    subtitleProvenance, subtitleProvenance ? budget ?? createAuditBindingBudget() : null, disputedChoices);
  const decisions = buildDecisions(entries, selected, lifecycle, marker, focused, { clockWitnesses, playlistRetention: playlistProofs !== null });
  decisions.playlistProofs = playlistProofs;
  decisions.observationAnalysis = observation;
  decisions.clockWitnesses = clockWitnesses;
  if (budget) {
    decisions.auditBudget = budget;
    decisions.auditBufferEntries = new Set(decisions.buffer?.entries ?? []);
    decisions.auditDemands = new Map();
    for (const job of facts.physical?.jobs ?? []) {
      const id = keyOf(job.owner, job.job);
      if (!decisions.auditDemands.has(id)) decisions.auditDemands.set(id, new Set());
      for (const dependant of job.dependants) decisions.auditDemands.get(id).add(keyOf(dependant.page, dependant.action));
    }
  }
  decisions.releasedObservations = readinessObservationsForContract(contractVersion);
  const diagnostics = [...observation.diagnostics];
  const operations = [];
  const dueByKey = new Map();
  for (const row of inventory.rows) dueByKey.set(row.key, activation(row, selected, decisions));
  const byKey = new Map();
  const scopedRevision = lifecycle.scope.revision;
  const entriesBySlot = new Map(entries.map(entry => [slot(entry.record.incarnation, entry.record.sequence), entry]));
  for (const item of represented.values()) {

    const isCurrent = item.identity.revision === scopedRevision && currentOccurrenceScope(item.identity, lifecycle.scope);
    const rule = isCurrent ? dueByKey.get(item.key) : { applicability: "undecided" };
    if (!rule || rule.applicability === "retired") continue;
    const observed = operation(item, rule, decisions, facts);
    if (audit) {
      const entries = [...item.entries.values()];
      const needsOpening = entries.some(({ record }) => record.event.startsWith("opening-") && record.op && record.resource);
      const needsDelivery = entries.some(({ record }) => record.event === "delivery-edge" && record.op);
      if ((observed.value.applicability === "required" || observed.value.state === "cached") &&
        (needsOpening && !item.proof || needsDelivery && !item.delivery && !observed.directPlaylist)) {
        // A direct owner measurement remains in the physical graph, but may
        // not certify the selected occurrence without its focused proof.
        Object.assign(observed.value, { state: "unknown", applicability: "required", work: null, service: null,
          bounds: emptyBounds(), reason: "focused-cut-proof-not-evaluated" });
        diagnostics.push(diagnostic("focused-cut-proof-not-evaluated", { row: item.key, identity: item.identity,
          source: observed.value.evidence[0] ?? null, affects: ["logging", "measurement", "calculation", "integration"] }));
      }
    }
    const bucket = byKey.get(item.key) ?? [];
    bucket.push(observed);
    byKey.set(item.key, bucket);
    operations.push(observed.value);

    const terminalDue = Boolean(decisions.terminal && isCurrent && (observed.scopedDemand || rule.due));
    const missingBegin = !observed.openingComplete && (!marker || decisions.terminal || rule.due);
    const missingEnd = observed.awaitingTerminal && (terminalDue || rule.due);
    const unaccounted = rule.due && !observed.settled && !observed.retainedAllocation && lifecycle.outcome === "success";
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
      (!decisions.releasedObservations || rule.applicability !== "excluded" || value.applicability === "excluded") &&
      (rule.identity === undefined || (key === "B4.alloc" ? ["owner", "consumer", "generation", "seekId", "request", "op"] : ["owner", "track", "selection"])
        .every(field => rule.identity[field] === undefined || (value.identity[field] ?? null) === rule.identity[field])));
    if (current || observation.carriedGate?.key === key && observation.carriedGate.wait === rule.witness ||
      immutablePrerequisite(key, group, lifecycle, entriesBySlot, marker, budget, facts) ||
      group.length === 0 && marker && rule.applicability === "undecided") continue;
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

export function unmappedProducers(entries, producerVersions, { clockWitnesses = false, subtitleProvenance = false, nativeCheckpoints = false } = {}) {
  return entries.filter(({ record }) => !(clockWitnesses && record.event === "clock-witness") && recordRows(record, producerVersions?.contract, undefined, subtitleProvenance, nativeCheckpoints) === null).map(({ record, source }) => diagnostic("unmapped-producer", {
    row: record.row ?? null, identity: { owner: record.incarnation, ...choose(record, ["job", "op", "resource"]) },
    source, field: record.event === "job" ? "process" : "event", affects: ["logging", "integration"] }));
}
