import { actualTraceRecordKey, reconstructActualTrace } from "../../contract/actual-trace.js";
import { activation, buildDecisions } from "./activation.js";
import { choose, currentOccurrenceScope, publication, scoped, slot } from "./action.js";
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
  const transport = { acquisitions: new Map(), claims: [], interrupted: 0 };
  const prerequisites = { opens: new Map(), identities: new Map(), identityTimeline: [], requests: new Map(), demandReleases: new Map(), loaderGates: new Map(), interruptions: new Map(), interruptedOwners: new Set(), browser: [] };
  const inputRecords = new Set(lifecycle.input.map(entry => entry.record));
  for (const entry of entries) {
    const { record } = entry;
    indexTerminalPrerequisites(prerequisites, entry, selected, budget);
    if (record.producer === "browser" && record.incarnation === selected.page) {
      // Compact resumed lifecycle descriptors omit the browser tape. Retain
      // the actual admitted native rows once in this existing membership pass.
      budget?.charge(1, entry.source, "native-browser-proof-tape");
      prerequisites.browser.push(entry);
      if (["loss", "discontinuity"].includes(record.event) && (!record.owner || record.owner === selected.page)) {
        transport.interrupted = Math.max(transport.interrupted, record.sequence);
      }
      if (record.row === "A2" && record.event === "opening-op") {
        budget?.charge(1, entry.source, "retained-transport-evidence");
        const id = openKey(record);
        const acquisition = transport.acquisitions.get(id) ?? { start: null, end: null, disputed: false };
        if (["start", "dispatch", "acquire"].includes(record.phase)) {
          if (acquisition.start) acquisition.disputed = true;
          acquisition.start = entry;
        }
        if (["end", "discard"].includes(record.phase)) {
          if (acquisition.end) acquisition.disputed = true;
          acquisition.end = entry;
        }
        transport.acquisitions.set(id, acquisition);
      }
      if (record.row === "A2" && record.event === "opening-link" && record.phase === "retain" && scoped(record, selected)) {
        budget?.charge(1, entry.source, "retained-transport-evidence");
        transport.claims.push(entry);
      }
    }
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
  return { represented, transport, prerequisites };
}

// This is the currently live transport demand, not another acquisition.
// The physical owner model accepts the exact retain edge; the native
// acquisition and uninterrupted owner order supply its original authority.
function retainedTransport(transport, scope, facts, budget) {
  let accepted = null;
  for (const claim of transport.claims) {
    budget?.charge(1, claim.source, "retained-transport-evidence");
    const { record } = claim;
    if (record.scope.revision !== scope.revision) continue;
    // Every current claim must independently be accepted by the owner.
    // A conflicting, stale, or detached claim cannot ride on another edge.
    if (["consumer", "generation"].some(field => scope[field] !== undefined && scope[field] !== record.scope[field]) ||
      record.scope.seekId !== undefined && scope.seekId !== undefined && scope.seekId !== record.scope.seekId ||
      typeof scope.attempt === "string" && scope.attempt !== record.attempt ||
      facts.openingDemand?.([claim.source]) !== "retained") return null;
    const acquisition = transport.acquisitions.get(openKey(record));
    if (!acquisition || acquisition.disputed || !acquisition.start || acquisition.end?.record.phase !== "end" ||
      acquisition.end.record.outcome !== "success" || acquisition.start.record.sequence <= transport.interrupted ||
      acquisition.start.record.sequence >= acquisition.end.record.sequence || acquisition.end.record.sequence >= record.sequence) return null;
    if (!accepted) accepted = { claims: [], edges: new Set(), ...acquisition };
    else {
      const first = accepted.claims[0].record;
      if (accepted.start !== acquisition.start || accepted.end !== acquisition.end ||
        !exactFields(first.scope, record.scope, ["page", "action", "revision", "consumer", "generation", "seekId"]) ||
        !exactFields(first, record, ["producer", "incarnation", "row", "op", "resource", "attempt", "peer", "request", "role", "file", "output", "selection", "mapRevision", "pass", "segment"])) return null;
    }
    if (accepted.edges.has(record.edge)) return null;
    accepted.edges.add(record.edge);
    accepted.claims.push(claim);
  }
  return accepted;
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
function frameProof(group, selected, lifecycle, browser, result, mark, budget) {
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
  let intents = 0, dispatches = 0, seekTransition = null;
  const candidates = new Map();
  const reset = () => { previous = paused = callback = candidateFor = pending = null; };
  for (const entry of group) {
    const r = entry.record;
    switch (r.phase) {
      case "intent":
        intents++;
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
        if (intent && Number.isFinite(r.targetSeconds)) {
          dispatches++;
          report = { dispatch: entry, ack: null };
        }
        break;
      case "report-acknowledged":
        if (report && r.targetSeconds === report.dispatch.record.targetSeconds && sameObservationScope(report.dispatch.record, r)) {
          if (selected.kind === "seek" && dispatches === 1) {
            // A second acknowledgement of the same dispatch is not unique.
            seekTransition = report.ack ? null : { intent, dispatch: report.dispatch, ack: entry };
          }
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
  if (intents === 1 && seekTransition && seekIntentTransition(seekTransition, lifecycle, browser, budget)) {
    const { intent, dispatch, ack } = seekTransition;
    result.seekIntent = intent;
    mark(intent, { evidence: [dispatch.source, ack.source], noService: true });
  }
  if (intent && requiredReport && !report?.ack) result.reportMissing.push({ witness: report?.dispatch ?? intent, scope: intent.record });
  if (hold) result.holdPending.push(hold);
}

// Do not rewrite the intent's native identity. An exact first dispatched
// target and accepted acknowledgement can only establish its new seek ID.
function seekIntentTransition({ intent, dispatch, ack }, lifecycle, browser, budget) {
  const { scope } = lifecycle;
  const first = intent.record, sent = dispatch.record, received = ack.record;
  const revision = lifecycle.begins.get(scope.revision)?.record;
  if (!revision || first.revision !== scope.revision || first.startedAt !== revision.originAt ||
    revision.sequence >= first.sequence || first.sequence >= sent.sequence || sent.sequence >= received.sequence ||
    sent.seekId == null || sent.seekId !== scope.seekId || first.seekId === sent.seekId ||
    first.targetSeconds !== sent.targetSeconds || first.consumer === undefined ||
    scope.consumer !== undefined && first.consumer !== scope.consumer ||
    [first, sent, received].some(record => record.incarnation !== scope.page || record.page !== scope.page || record.action !== scope.action ||
      record.revision !== scope.revision || record.consumer !== first.consumer) ||
    !sameObservationScope(sent, received) || sent.targetSeconds !== received.targetSeconds ||
    publication(first) > publication(sent) || publication(sent) > publication(received)) return false;
  // The admitted browser tape is ordered by native sequence. Check only
  // the exact interval, including gaps which could hide a competing intent.
  let left = 0, right = browser.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    budget?.charge(1, browser[middle].source, "seek-intent-transition");
    if (browser[middle].record.sequence <= first.sequence) left = middle + 1;
    else right = middle;
  }
  let sequence = first.sequence + 1;
  for (let i = left; i < browser.length; i++) {
    const { record, source } = browser[i];
    budget?.charge(1, source, "seek-intent-transition");
    if (record.sequence !== sequence++) return false;
    if (record.sequence === received.sequence) return record === received;
    if (["loss", "discontinuity"].includes(record.event) && (!record.owner || record.owner === scope.page) ||
      record.event === "action" ||
      record.event === "frame-observation" && record.phase === "intent" ||
      record.event === "identity" && record.action === scope.action && record.revision === scope.revision &&
        (record.consumer ?? (record.relation === "consumer" ? record.value : first.consumer)) !== first.consumer) return false;
  }
  return false;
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

const namedIdentity = (record, field) => record[field] ?? (record.relation === field ? record.value : undefined);
const sourceScopeKey = scope => keyOf(scope.page, scope.action, scope.revision);
const nativeRequestKey = record => record.scope && record.request !== undefined && record.wire !== undefined ?
  keyOf(deliveryScopeKey(record.scope), record.request, record.wire) : null;
const exactFields = (left, right, fields) => fields.every(field => left?.[field] === right?.[field]);
const compatibleFields = (left, right, fields) => fields.every(field => left?.[field] === undefined || right?.[field] === undefined || left[field] === right[field]);
const appendPrerequisite = (map, key, value) => {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
};

// Collect the few relevant native identities in the existing membership pass.
// A historical parse-resource alias is not the selected file's source ID.
function indexTerminalPrerequisites(index, entry, selected, budget) {
  const r = entry.record;
  if (r.producer === "browser" && r.incarnation === selected.page) {
    if (["A1", "A4"].includes(r.row) && ["opening-op", "opening-link"].includes(r.event)) {
      budget?.charge(1, entry.source, "held-source-evidence");
      appendPrerequisite(index.opens, openKey(r), entry);
    }
    if (r.event === "identity" && r.page === selected.page && ["source", "file", "consumer"].some(field => namedIdentity(r, field) !== undefined)) {
      budget?.charge(1, entry.source, "held-source-evidence");
      appendPrerequisite(index.identities, sourceScopeKey(r), entry);
      if (["source", "file"].some(field => namedIdentity(r, field) !== undefined)) index.identityTimeline.push(entry);
    }
  }
  if (["loss", "discontinuity"].includes(r.event)) {
    budget?.charge(1, entry.source, "terminal-demand-evidence");
    if (!r.owner || r.owner === r.incarnation) index.interruptions.set(r.incarnation, Math.max(index.interruptions.get(r.incarnation) ?? 0, r.sequence));
    else index.interruptedOwners.add(r.owner);
  }
  if (r.event === "delivery-edge" && r.producer === "browser" && r.incarnation === selected.page && scoped(r, selected)) {
    if (r.row === "Demand" && r.kind === "demand-release" && r.phase === "release") {
      budget?.charge(1, entry.source, "terminal-demand-evidence");
      appendPrerequisite(index.demandReleases, keyOf(deliveryScopeKey(r.scope), r.request, r.attempt), entry);
    }
    if (r.row === "B7.v" && r.kind === "loader-gate" && r.phase === "release") {
      budget?.charge(1, entry.source, "terminal-demand-evidence");
      index.loaderGates.set(slot(r.incarnation, r.sequence), entry);
    }
  }
  if (r.event === "delivery-edge" && scoped(r, selected) && (r.row === "Drain" || r.row === "B7.v" || r.row === "P12.v")) {
    const request = nativeRequestKey(r);
    if (request && ["request-dispatch", "request-intake", "fragment", "fragment-route", "fragment-held"].includes(r.kind)) {
      budget?.charge(1, entry.source, "terminal-demand-evidence");
      appendPrerequisite(index.requests, request, entry);
    }
  }
}

const sameOpeningDemand = (a, b) => deliveryScopeKey(a.scope) === deliveryScopeKey(b.scope) &&
  exactFields(a, b, ["incarnation", "row", "op", "resource", "edge", "attempt", "peer", "request", "role"]);
const matchingOpeningScope = (record, scope) => scoped(record, scope) && record.scope.revision === scope.revision &&
  scope.consumer !== undefined && record.scope.consumer === scope.consumer && scope.generation !== undefined && record.scope.generation === scope.generation &&
  currentOccurrenceScope({ ...record.scope, attempt: record.attempt }, scope);
const relevantPhysicalProblems = new Set(["conflicting-duplicate", "stale-identity", "missing-dependency", "invalid-order", "clock-epoch", "missing-resource"]);

// A current A4 can also explicitly retain an already acquired registration.
// This is an additional member of the held-source group, not a local no-work
// branch or a new acquisition. Verify both native associations independently.
function retainedRegistration(own, attach, currentLinks, ends, facts, through, budget) {
  const keeps = currentLinks.filter(({ record }) => record.phase === "retain" && sameOpeningDemand(record, attach.record));
  const starts = own.filter(({ record }) => record.event === "opening-op" && ["start", "dispatch", "acquire"].includes(record.phase));
  if (keeps.length !== 1 || currentLinks.length !== 2 || starts.length !== 1 || ends.length !== 1 || ends[0].record.outcome !== "success" ||
    own.some(({ record }) => record.event === "opening-op" && (record.phase === "discard" || record.sequence >= attach.record.sequence)) ||
    !(starts[0].record.sequence < ends[0].record.sequence && ends[0].record.sequence < attach.record.sequence && attach.record.sequence < keeps[0].record.sequence) ||
    facts.openingDemand?.([keeps[0].source]) !== "retained" ||
    !facts.openingAssociation?.(starts[0].record, ends[0].record, attach.record, keeps[0].record, through)) return null;
  const [start] = starts, [end] = ends, [keep] = keeps;
  const old = own.filter(({ record }) => record.event === "opening-link" && record.sequence < attach.record.sequence);
  budget?.charge(old.length, attach.source, "held-source-evidence");
  const satisfied = old.filter(({ record }) => record.phase === "satisfy" && record.sequence > end.record.sequence);
  if (satisfied.length !== 1) return null;
  const oldAttach = old.filter(({ record }) => record.phase === "attach" && record.sequence < end.record.sequence && sameOpeningDemand(record, satisfied[0].record));
  if (oldAttach.length !== 1 || !facts.openingAssociation?.(start.record, end.record, oldAttach[0].record, satisfied[0].record, through)) return null;
  return [...own.filter(({ record }) => record.event === "opening-op" && record.sequence <= end.record.sequence), oldAttach[0], satisfied[0], attach, keep];
}

function heldSourcePrerequisite(index, lifecycle, marker, facts, budget) {
  const { scope } = lifecycle;
  const through = marker?.entry?.record.sequence ?? lifecycle.end?.record.sequence ?? index.browser.at(-1)?.record.sequence;
  if (!through || !scope.consumer || scope.generation === undefined || index.interruptedOwners.has(scope.page)) return null;
  const found = [];
  let earliestAttach, localHeld = false;
  for (const rows of index.opens.values()) {
    budget?.charge(1, rows[0].source, "held-source-evidence");
    if (rows[0].record.row !== "A4") continue;
    budget?.charge(rows.length, rows[0].source, "held-source-evidence");
    const own = rows.filter(({ record }) => record.sequence <= through);
    const currentLinks = own.filter(({ record }) => record.event === "opening-link" && scoped(record, scope) && record.scope.revision === scope.revision);
    if (!currentLinks.length) continue; // historical registrations are not current competing claims
    const attaches = currentLinks.filter(({ record }) => record.phase === "attach");
    const ends = own.filter(({ record }) => record.event === "opening-op" && record.phase === "end");
    // A competing current registration must not disappear behind a valid
    // earlier held disposition, including a different attempt or fresh work.
    if (attaches.length !== 1 || !matchingOpeningScope(attaches[0].record, scope) || ends.length !== 1 || ends[0].record.outcome !== "success") return null;
    const [attach] = attaches, [end] = ends;
    if (own.some(({ record }) => record.event === "opening-link" && record.edge === attach.record.edge && (!sameOpeningDemand(record, attach.record) || record.phase === "detach"))) return null;
    let chain;
    if (currentLinks.some(({ record }) => record.phase === "retain")) {
      chain = retainedRegistration(own, attach, currentLinks, ends, facts, through, budget);
      if (!chain) return null;
    } else {
      const markers = own.filter(({ record }) => record.event === "opening-op" && record.phase === "milestone" && record.mark === "branch-selected" && record.reason === "already-held");
      const settles = currentLinks.filter(({ record }) => record.phase === "satisfy" && sameOpeningDemand(record, attach.record));
      if (markers.length !== 1 || settles.length !== 1 || currentLinks.length !== 2 ||
        own.some(({ record }) => record.event === "opening-op" && ["start", "dispatch", "acquire", "discard"].includes(record.phase))) return null;
      const [branch] = markers;
      if (!(attach.record.sequence < branch.record.sequence && branch.record.sequence < end.record.sequence && end.record.sequence < settles[0].record.sequence)) return null;
      const proof = facts.operationFacts([attach.source, end.source, settles[0].source]);
      if (!proof.openingLifecycleValid || proof.disposition !== "held") return null;
      chain = [attach, branch, end, settles[0]];
      localHeld = true;
    }
    if (earliestAttach && (!exactFields(earliestAttach.record.scope, attach.record.scope, ["page", "action", "revision", "consumer", "generation", "seekId"]) ||
      !exactFields(earliestAttach.record, attach.record, ["incarnation", "attempt", "file", "output", "selection"]))) return null;
    if (!earliestAttach || attach.record.sequence < earliestAttach.record.sequence) earliestAttach = attach;
    // Distinct registrations retain their own edges, even though no fresh
    // parse is due for the one independently named current source and file.
    found.push(...chain);
  }
  if (!earliestAttach || !localHeld) return null;
  const held = found;
  const bad = new Set();
  for (const diagnostic of facts.diagnostics ?? []) {
    budget?.charge(1, diagnostic.source, "held-source-evidence");
    if (diagnostic.source && relevantPhysicalProblems.has(diagnostic.code)) {
      bad.add(slot(diagnostic.source.owner, diagnostic.source.sequence));
    }
  }
  const valid = entries => entries.every(entry => !bad.has(slot(entry.record.incarnation, entry.record.sequence)));
  if (!valid(held)) return null;
  const scopeIdentity = new Map();
  const pair = key => {
    if (scopeIdentity.has(key)) return scopeIdentity.get(key);
    const entries = index.identities.get(key) ?? [];
    const named = new Map();
    let conflict = false;
    for (const entry of entries) {
      budget?.charge(1, entry.source, "held-source-evidence");
      const r = entry.record;
      if (r.sequence > through) continue;
      for (const field of ["source", "file", "consumer"]) {
        const value = namedIdentity(r, field);
        if (value === undefined) continue;
        if (named.has(field)) {
          if (namedIdentity(named.get(field).record, field) !== value) conflict = true;
        } else named.set(field, entry);
      }
    }
    const source = named.get("source"), file = named.get("file"), consumer = named.get("consumer");
    const result = !conflict && source && file && (!consumer || namedIdentity(consumer.record, "consumer") === scope.consumer) ?
      { source: namedIdentity(source.record, "source"), file: namedIdentity(file.record, "file"), entries: [source, file] } : null;
    scopeIdentity.set(key, result);
    return result;
  };
  const current = pair(sourceScopeKey(scope));
  if (!current || current.entries.some(entry => entry.record.sequence >= earliestAttach.record.sequence) || !valid(current.entries)) return null;
  // A replaced source or selected file cannot carry an old parse into the
  // new action. Establish the last incompatible native identity only once.
  let replacedAt = 0;
  for (const entry of index.identityTimeline) {
    budget?.charge(1, entry.source, "held-source-evidence");
    if (entry.record.sequence > through) continue;
    if (["source", "file"].some(field => namedIdentity(entry.record, field) !== undefined && namedIdentity(entry.record, field) !== current[field])) {
      replacedAt = Math.max(replacedAt, entry.record.sequence);
    }
  }
  const candidates = [];
  for (const rows of index.opens.values()) {
    budget?.charge(1, rows[0].source, "held-source-evidence");
    if (rows[0].record.row !== "A1") continue;
    budget?.charge(rows.length, rows[0].source, "held-source-evidence");
    const own = rows.filter(({ record }) => record.sequence < earliestAttach.record.sequence);
    const starts = own.filter(({ record }) => record.event === "opening-op" && record.phase === "start");
    const ends = own.filter(({ record }) => record.event === "opening-op" && ["end", "discard"].includes(record.phase));
    if (starts.length !== 1 || ends.length !== 1 || ends[0].record.outcome !== "success" || starts[0].record.sequence >= ends[0].record.sequence) continue;
    const [start] = starts, [end] = ends;
    if ((index.interruptions.get(scope.page) ?? 0) >= start.record.sequence) continue;
    const byEdge = new Map();
    for (const entry of own) if (entry.record.event === "opening-link") appendPrerequisite(byEdge, entry.record.edge, entry);
    const originals = [];
    let bridge = null;
    for (const links of byEdge.values()) {
      budget?.charge(links.length, links[0].source, "held-source-evidence");
      const attach = links.find(({ record }) => record.phase === "attach");
      if (!attach || links.some(({ record }) => !sameOpeningDemand(record, attach.record)) || links.filter(({ record }) => record.phase === "attach").length !== 1) continue;
      const settled = links.filter(({ record }) => ["satisfy", "retain"].includes(record.phase));
      if (settled.length !== 1) continue;
      const settle = settled[0], r = settle.record;
      if (r.scope.page !== scope.page || r.scope.consumer !== scope.consumer || r.scope.generation !== scope.generation ||
        !valid([start, end, attach, settle]) || !facts.openingAssociation?.(start.record, end.record, attach.record, r, through)) continue;
      if (r.phase === "satisfy" && attach.record.sequence < end.record.sequence && end.record.sequence < r.sequence) originals.push([attach, settle]);
      if (r.phase !== "retain" || r.reason !== undefined && r.reason !== "already-held" || r.scope.action === scope.action || r.sequence <= replacedAt ||
        r.sequence <= end.record.sequence || attach.record.sequence >= r.sequence) continue;
      const previous = pair(sourceScopeKey(r.scope));
      if (!previous || previous.source !== current.source || previous.file !== current.file ||
        previous.entries.some(entry => entry.record.sequence >= earliestAttach.record.sequence) || !valid(previous.entries)) continue;
      if (!bridge || bridge[1].record.sequence < r.sequence) bridge = [attach, settle, ...previous.entries];
    }
    if (originals.length === 1 && bridge && originals[0][0].record.attempt === bridge[0].record.attempt) candidates.push([start, end, ...originals[0], ...bridge, ...current.entries, ...held]);
  }
  if (candidates.length !== 1) return null;
  return [...new Map(candidates[0].map(entry => [slot(entry.record.incarnation, entry.record.sequence), entry.source])).values()].sort(locOrder);
}

// A new producer-pending route after the accepted frame is still real work,
// but it is not an unfinished prerequisite of that already observed frame.
// Correlate exact native request/wire with the browser's own sequence; never
// compare remote publication time with a browser terminal.
function backgroundVideoDemand(item, index, lifecycle, budget) {
  if (item.key !== "P12.v" || lifecycle.outcome !== "success" || !lifecycle.end) return null;
  const rows = [...item.entries.values()];
  budget?.charge(rows.length, rows[0]?.source, "terminal-demand-evidence");
  const starts = rows.filter(({ record }) => record.producer === "proxy" && record.kind === "fragment-route" && record.phase === "begin");
  const held = rows.filter(({ record }) => record.producer === "proxy" && record.kind === "fragment-held" && record.phase === "block" && ["producer-pending", "generic-notification"].includes(record.reason));
  if (starts.length !== 1 || !held.length || rows.some(({ record }) => ["end", "discard"].includes(record.phase))) return null;
  const start = starts[0].record;
  const request = nativeRequestKey(start);
  if (!request || !start.output || !start.item || held.some(({ record }) => record.sequence <= start.sequence ||
    !exactFields(record, start, ["incarnation", "op", "request", "wire", "output", "item", "sn", "attempt"]) || deliveryScopeKey(record.scope) !== deliveryScopeKey(start.scope))) return null;
  const peers = index.requests.get(request) ?? [];
  budget?.charge(peers.length, starts[0].source, "terminal-demand-evidence");
  const dispatches = peers.filter(({ record }) => record.producer === "browser" && record.incarnation === lifecycle.scope.page && record.kind === "request-dispatch" && record.phase === "dispatch" && record.direction === "up");
  const loaders = peers.filter(({ record }) => record.producer === "browser" && record.incarnation === lifecycle.scope.page && record.row === "B7.v" && record.kind === "fragment" && ["begin", "dispatch"].includes(record.phase));
  const intakes = peers.filter(({ record }) => record.producer === "proxy" && record.kind === "request-intake" && record.phase === "receive" && record.direction === "up");
  if (dispatches.length !== 1 || loaders.length !== 1 || intakes.length !== 1) return null;
  const [dispatch] = dispatches, [loader] = loaders, [intake] = intakes;
  const browser = dispatch.record, load = loader.record, remote = intake.record;
  const terminal = lifecycle.end.record;
  if (browser.sequence <= terminal.sequence || load.sequence <= terminal.sequence || publication(browser) < publication(terminal) || publication(load) < publication(terminal) ||
      !browser.association || !browser.lane || !remote.association || !remote.lane || !load.item || load.attempt === undefined ||
      !compatibleFields(browser, load, ["association", "lane", "item", "player", "selection", "attempt", "sn", "stream", "traffic"]) ||
      !compatibleFields(start, load, ["sn", "attempt", "stream", "traffic"]) || !compatibleFields(start, remote, ["association", "lane", "traffic"]) ||
      remote.incarnation !== start.incarnation || remote.sequence >= start.sequence) return null;
  const evidence = [lifecycle.end.source, dispatch.source, loader.source, intake.source];
  if (load.phase === "dispatch") {
    const gate = load.predecessor && index.loaderGates.get(slot(load.predecessor.owner, load.predecessor.sequence));
    const releases = index.demandReleases.get(keyOf(deliveryScopeKey(load.scope), load.request, load.attempt)) ?? [];
    budget?.charge(releases.length + 1, loader.source, "terminal-demand-evidence");
    if (!gate || gate.record.incarnation !== load.incarnation || gate.record.sequence <= terminal.sequence || gate.record.sequence >= load.sequence ||
      gate.record.op !== load.predecessor.op || gate.record.phase !== load.predecessor.phase || deliveryScopeKey(gate.record.scope) !== deliveryScopeKey(load.scope) ||
      !exactFields(gate.record, load, ["item", "sn", "stream"]) || !compatibleFields(gate.record, load, ["player", "selection", "request", "attempt"]) ||
      releases.length !== 1 || releases[0].record.sequence <= terminal.sequence || releases[0].record.sequence >= browser.sequence) return null;
    evidence.push(gate.source, releases[0].source);
  } else if (load.predecessor && !exactFields(load.predecessor, { owner: browser.incarnation, sequence: browser.sequence, op: browser.op, phase: browser.phase }, ["owner", "sequence", "op", "phase"])) return null;
  return evidence;
}

// A retrospective owner-certified detach may remove an action's demand
// while a real run still holds its physical lease. Work-trace and delivery
// output aliases are independent dictionaries: neither equal nor unequal
// spellings establish selected-output causality. Do not compare them here.
function detachedRunDemand(item, lifecycle, marker, prerequisites, entriesBySlot, facts, budget, cache) {
  if (marker || lifecycle.outcome !== "success" || !lifecycle.end || !["Memory", "Open"].includes(item.key) || !item.identity.job) return null;
  const { owner, job, resource } = item.identity;
  const rows = [...item.entries.values()];
  budget?.charge(rows.length, rows[0]?.source, "detached-run-evidence");
  if (!rows.some(({ record }) => record.event === "dependency" && record.phase === "detach" && scoped(record, lifecycle.scope))) return null;
  if (!cache.jobs) {
    cache.jobs = new Map();
    cache.bad = new Set();
    cache.envelopes = new Set();
    for (const model of facts.physical?.jobs ?? []) {
      budget?.charge(1, model.evidence[0], "detached-run-evidence");
      if (model.id === keyOf("job", model.owner, model.job, model.resource, null)) cache.jobs.set(keyOf(model.owner, model.job), model);
    }
    for (const diagnostic of facts.diagnostics ?? []) {
      budget?.charge(1, diagnostic.source, "detached-run-evidence");
      if (diagnostic.source && relevantPhysicalProblems.has(diagnostic.code)) cache.bad.add(slot(diagnostic.source.owner, diagnostic.source.sequence));
    }
    for (const edge of facts.physical?.edges ?? []) {
      budget?.charge(1, edge.evidence[0], "detached-run-evidence");
      if (edge.kind !== "envelope") continue;
      for (const source of edge.evidence) {
        budget?.charge(1, source, "detached-run-evidence");
        const record = entriesBySlot.get(slot(source.owner, source.sequence))?.record;
        if (record?.event === "work-link" && record.relation === "envelope") cache.envelopes.add(slot(source.owner, source.sequence));
      }
    }
    cache.resources = new Map();
    for (const pool of facts.physical?.resources ?? []) {
      budget?.charge(1, pool.evidence[0], "detached-run-evidence");
      appendPrerequisite(cache.resources, keyOf(pool.owner, pool.resource), pool);
    }
    cache.models = new Map();
  }
  const id = keyOf(owner, job);
  if (cache.models.has(id)) return cache.models.get(id);
  cache.models.set(id, null);
  const model = cache.jobs.get(id);
  if (!model || model.resource !== resource || prerequisites.interruptedOwners.has(owner)) return null;
  budget?.charge(model.dependants.length + model.intervals.length, model.evidence[0], "detached-run-evidence");
  if (model.dependants.some(dependant => scoped(dependant, lifecycle.scope)) ||
      !model.intervals.some(span => span.end === null && span.state === "executing")) return null;
  const lookup = model => {
    budget?.charge(model.evidence.length, model.evidence[0], "detached-run-evidence");
    return model.evidence.map(source => entriesBySlot.get(slot(source.owner, source.sequence))).filter(Boolean);
  };
  const valid = entry => !cache.bad.has(slot(entry.record.incarnation, entry.record.sequence));
  const native = lookup(model);
  const start = native.filter(({ record }) => record.event === "job" && record.phase === "start" && record.incarnation === owner && record.job === job && record.process === item.key && record.resource === resource);
  if (start.length !== 1 || !valid(start[0]) || native.some(({ record }) => record.event === "job" && ["end", "discard"].includes(record.phase)) ||
      (prerequisites.interruptions.get(owner) ?? 0) >= start[0].record.sequence) return null;
  const edges = new Map(), detachEvidence = [];
  let current = false;
  for (const entry of native) {
    budget?.charge(1, entry.source, "detached-run-evidence");
    const r = entry.record;
    if (r.event !== "dependency" || !scoped(r, lifecycle.scope)) continue;
    if (r.incarnation !== owner || r.jobOwner !== owner || r.job !== job || !valid(entry) || r.sequence <= start[0].record.sequence || r.phase === "satisfy") return null;
    const key = keyOf(deliveryScopeKey(r), r.edge, r.attempt, r.request);
    if (r.phase === "attach" && !edges.has(key)) edges.set(key, entry);
    else if (r.phase === "detach" && edges.has(key)) {
      const attach = edges.get(key);
      if (attach.record.sequence >= r.sequence) return null;
      edges.delete(key);
      detachEvidence.push(attach.source, entry.source);
      if (r.revision === lifecycle.scope.revision && currentOccurrenceScope(r, lifecycle.scope)) current = true;
    } else return null;
  }
  if (!current || edges.size) return null;
  // Use only independently accepted envelope links and their owner-local
  // work purpose. A slot lease may name the run through the Open envelope.
  const purpose = new Map(), support = [], visited = new Set();
  let ancestor = model, ancestry = native;
  while (ancestor) {
    const key = keyOf(ancestor.owner, ancestor.job);
    if (visited.has(key)) return null;
    visited.add(key);
    const links = [];
    for (const entry of ancestry) {
      budget?.charge(1, entry.source, "detached-run-evidence");
      const r = entry.record;
      if (r.event !== "work-link") continue;
      if (r.incarnation !== owner || r.job !== ancestor.job || !valid(entry)) return null;
      if (["run", "output", "segment"].includes(r.relation)) {
        if (purpose.has(r.relation) && purpose.get(r.relation) !== r.value) return null;
        purpose.set(r.relation, r.value);
        support.push(entry.source);
      } else if (r.relation === "envelope") links.push(entry);
    }
    if (!links.length) break;
    if (links.length !== 1 || !cache.envelopes.has(slot(links[0].record.incarnation, links[0].record.sequence)) || links[0].record.relatedJobOwner !== owner) return null;
    support.push(links[0].source);
    ancestor = cache.jobs.get(keyOf(owner, links[0].record.relatedJob));
    if (!ancestor) return null;
    ancestry = lookup(ancestor);
  }
  if (visited.size < 2 || !purpose.has("run") || !purpose.has("output") || !purpose.has("segment")) return null;
  // The actual resource ledger must still show this job's live slot/member,
  // not merely its broad job bracket. Keep the physical counters unchanged.
  const leases = [];
  for (const pool of cache.resources.get(keyOf(owner, resource)) ?? []) for (const span of pool.intervals) {
    budget?.charge(1 + span.jobs.length, span.evidence[0], "detached-run-evidence");
    if (span.end !== null || span.state !== "executing" || !span.jobs.includes(model.id)) continue;
    for (const source of span.evidence) {
      budget?.charge(1, source, "detached-run-evidence");
      const entry = entriesBySlot.get(slot(source.owner, source.sequence));
      const r = entry?.record;
      if (r?.incarnation === owner && r.job === job && r.resource === resource && valid(entry) && r.sequence > start[0].record.sequence &&
        (item.key === "Memory" ? r.event === "work-claim" && r.kind === "slot" && ["granted", "held"].includes(r.phase) : r.event === "work-member" && r.kind === "active" && r.phase === "join")) leases.push(source);
    }
  }
  if (leases.length !== 1) return null;
  const evidence = [...detachEvidence, ...support, ...leases];
  cache.models.set(id, evidence);
  return evidence;
}

// A scheduled callback belongs to its original observation scope. Ask on a
// later revision only when the unique live timer (and its actual optional
// wake) reaches the next accepted/evaluated request of the same action.
function carryGateTimers(bReady, gate, lifecycle, requested, accepted, checks, mark, prefix, budget) {
  let timer = null, wake = null, waiting = null, lastWait = null, ambiguous = false, carried = null, pending = null;
  let equivalent = null, canExtend = false;
  const sameGateLife = (a, b) => a.page === b.page && a.action === b.action && a.incarnation === b.incarnation &&
    a.consumer !== undefined && a.consumer === b.consumer && a.seekId === b.seekId;
  const requests = new Map();
  for (const entry of bReady) if (entry.record.request !== undefined) {
    const id = observationRequestKey(entry.record);
    if (!requests.has(id)) requests.set(id, []);
    requests.get(id).push(entry);
  }
  const reset = () => { timer = wake = waiting = equivalent = null; canExtend = ambiguous = false; };
  for (const entry of bReady) {
    const r = entry.record;
    // A next ask is only a candidate, not gate completion. Resolve it
    // at its actual accepted evaluation/release, before any competing
    // schedule, request or end of the original gate.
    if (pending) {
      if (entry === pending.completion) {
        const { original, awakened, waits, next, receipt, evaluated, release } = pending;
        if (continuedRevision(lifecycle, original.record.revision, next.record.revision, r.sequence,
          { consumer: next.record.consumer, seekId: next.record.seekId })) {
          const evidence = [next.source, receipt.source, evaluated.source, ...release ? [release.source] : [],
            ...awakened ? [awakened.source] : []];
          if (waits.size > 1) for (const wait of waits) {
            budget?.charge(1, wait.source, "gate-continuation");
            evidence.push(wait.source);
          }
          const fact = { state: "completed", noService: true, evidence: [original.source, ...evidence] };
          mark(original, fact);
          if (awakened) mark(awakened, fact);
          carried = { key: prefix + ".6", waits };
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
        sameGateLife(receipt.record, r) && !checks.get(receipt.record)?.invalid && !checks.get(r)?.invalid ? entry : null;
      if (canExtend && !ambiguous) {
        budget?.charge(1, entry.source, "gate-continuation");
        const sameWait = r.sequence > timer.record.sequence && sameGateLife(waiting.record, r) &&
          id === observationRequestKey(waiting.record);
        if (sameWait && lastWait) equivalent.add(entry);
        else {
          if (sameWait) ambiguous = true;
          canExtend = false;
        }
      }
    }
    if (r.gate === gate && r.phase === "scheduled") {
      if (timer) ambiguous = true;
      else {
        timer = entry;
        waiting = lastWait;
        equivalent = waiting ? new Set([waiting]) : null;
        canExtend = Boolean(waiting);
      }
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
        pending = { original: timer, awakened: wake, waits: equivalent, next: entry, receipt, evaluated, release,
          completion: release ?? evaluated };
      }
    }
    reset();
    lastWait = null;
  }
  return carried;
}

// A proxy clock cannot order this decision. The accepted browser request
// and evaluation witness the exact proxy result, including its own alias.
function subtitleGateReading(evaluation, choice, requested, accepted, pRequests, checks, budget) {
  const r = evaluation.record, selected = choice.record;
  budget.charge(1, evaluation.source, "subtitle-gate-proof");
  const sameChoice = row => row.consumer === selected.consumer && sameObservationScope(row, selected);
  if (!sameChoice(r) || selected.incarnation !== r.incarnation || selected.sequence >= r.sequence || checks.get(r)?.invalid) return null;
  const key = observationRequestKey(r), send = requested.get(key), receipt = accepted.get(key), matches = pRequests.get(key);
  if (!send || !receipt || matches?.length !== 1 || send.record.sequence <= selected.sequence ||
      send.record.sequence >= receipt.record.sequence || receipt.record.sequence >= r.sequence ||
      send.record.incarnation !== r.incarnation || receipt.record.incarnation !== r.incarnation ||
      !sameChoice(send.record) || !sameChoice(receipt.record) || checks.get(receipt.record)?.invalid) return null;
  const reading = matches[0], remote = reading.record;
  return !checks.get(remote)?.invalid && sameChoice(remote) && typeof remote.ready === "boolean" &&
    remote.subtitle?.track === selected.track && remote.subtitle.state !== "off" &&
    (receipt.record.ready === undefined || receipt.record.ready === remote.ready) ? { send, receipt, reading, evaluation } : null;
}

// Read this one native gate interval, not a joined collector's order. A
// missing owner slot could hide a veto even if the last result says ready.
function noSubtitleVeto(rows, choice, gate, release, gateReadings, checks, budget) {
  const selected = choice.record, last = release.record;
  if (last.incarnation !== selected.incarnation || !sameObservationScope(last, selected) || last.consumer !== selected.consumer ||
      last.sequence <= selected.sequence || last.outcome !== "released") return null;
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    budget.charge(1, rows[mid].source, "subtitle-gate-proof");
    if (rows[mid].record.sequence < selected.sequence) lo = mid + 1;
    else hi = mid;
  }
  if (rows[lo]?.record !== selected) return null;
  const asks = new Map(), evaluated = new Map();
  let previous = selected, pending, available, proxyAlias;
  for (let i = lo + 1; i < rows.length; i++) {
    const entry = rows[i], r = entry.record;
    budget.charge(1, entry.source, "subtitle-gate-proof");
    if (r.sequence !== previous.sequence + 1 || publication(r) < publication(previous) || r.sequence > last.sequence ||
        r.event === "stream" || ["loss", "discontinuity"].includes(r.event) && (!r.owner || r.owner === selected.incarnation)) return null;
    previous = r;
    if (!sameObservationScope(r, selected) || r.consumer !== selected.consumer) continue;
    if (r.event === "subtitle-observation" && ["selection", "veto"].includes(r.phase)) return null;
    if (r.event !== "readiness-observation") continue;
    const id = observationRequestKey(r);
    if (r.phase === "requested") asks.set(id, entry);
    if (r.phase === "ended" && asks.has(id)) return null;
    if (r.phase === "evaluated" && r.gate === gate) {
      const joined = gateReadings.get(entry);
      if (!joined || asks.get(id) !== joined.send || !(r.verdict === "wait" || releases(r.verdict))) return null;
      const { ready, subtitle, incarnation } = joined.reading.record;
      const alias = subtitle.selection === undefined ? null : keyOf(incarnation, subtitle.selection);
      if (alias && proxyAlias && alias !== proxyAlias || ready && subtitle.state !== "ready" ||
          releases(r.verdict) && !ready || subtitle.state === "ready" && !alias) return null;
      proxyAlias ??= alias;
      if (!ready && ["unknown", "pending"].includes(subtitle.state)) {
        pending = joined;
        available = null;
      }
      if (pending && subtitle.state === "ready") available ??= joined;
      evaluated.set(id, joined);
    }
    if (r.gate === gate && r.phase === "released") {
      const settled = evaluated.get(id);
      if (!settled || checks.get(r)?.invalid || r.outcome !== "released" || !releases(settled.evaluation.record.verdict) ||
          settled.reading.record.ready !== true || settled.reading.record.subtitle.state !== "ready") return null;
      if (r !== last) continue;
      if (!pending || !available || asks.size !== evaluated.size || rows[i + 1]?.record.sequence === r.sequence) return null;
      const evidence = new Set([choice.source]);
      for (const joined of [pending, available, settled]) for (const part of [joined.send, joined.receipt, joined.reading, joined.evaluation]) {
        budget.charge(1, part.source, "subtitle-gate-proof");
        evidence.add(part.source);
      }
      evidence.add(release.source);
      return { witness: settled.evaluation, evidence: [...evidence].sort(locOrder) };
    }
  }
  return null;
}

function observationAnalysis(entries, nativeBrowser, selected, lifecycle, marker, enabled, subtitleProvenance, budget, disputedChoices) {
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
  for (const list of frameGroups.values()) frameProof(list, selected, lifecycle, nativeBrowser, result, mark, budget);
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
    if (subtitleProvenance && choice) {
      const through = lifecycle.end?.record.sequence ?? Infinity;
      const gateReadings = new Map();
      const veto = subtitles.findLast(({ record }) => record.phase === "veto" && record.sequence <= through && exactChoices.preceding.get(record) === choice);
      let pending, release, evaluated;
      for (const entry of gateEntries) {
        budget.charge(1, entry.source, "subtitle-gate-proof");
        const r = entry.record;
        if (r.gate !== gate || r.sequence <= choice.record.sequence || r.sequence > through || !exactChoices.current(r)) continue;
        if (r.phase === "released") release = entry;
        if (r.phase === "evaluated") {
          evaluated = entry;
          const joined = subtitleGateReading(entry, choice, requested, accepted, pRequests, result.checks, budget);
          if (joined) gateReadings.set(entry, joined);
          // The browser veto is driven by its evaluated reason when media is
          // ready; a typed unknown subtitle can trigger that same veto.
          if (joined?.reading.record.ready === true && r.reason === "subtitles-pending") pending = entry;
        }
      }
      const noVeto = !veto && !pending && release && evaluated && evaluated.record.sequence < release.record.sequence &&
        noSubtitleVeto(nativeBrowser, choice, gate, release, gateReadings, result.checks, budget);
      for (const key of ["C3", "SubVeto"]) {
        if (veto || pending) require(key, veto ?? pending, terminalDue, "local-subtitle-pending");
        else if (noVeto) {
          exclude(key, noVeto.witness, "selected-subtitle-ready-before-gate-release");
          result.rules.get(key).evidence = noVeto.evidence;
        }
        const rule = result.rules.get(key);
        if (rule) rule.identity = { ...lifecycle.scope, owner: choice.record.incarnation, ...choose(choice.record, ["track", "selection"]) };
      }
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
  const requiredTransport = item.key === "A2" && rule.applicability === "required";
  const transport = requiredTransport && decisions.retainedTransport;
  if (transport) budget?.charge(transport.claims.length, evidence[0], "retained-transport-evidence");
  const retainedMembers = transport ? transport.claims.filter(claim => item.entries.has(slot(claim.record.incarnation, claim.record.sequence))) : [];
  const directRetainedTransport = Boolean(transport && openingDemand === "retained" && numbers.openingLifecycleValid && retainedMembers.length);
  if (directRetainedTransport) for (const entry of [transport.start, transport.end, ...retainedMembers]) addEvidence(entry.source);
  if (openingDemand === "retained") state = requiredTransport && !directRetainedTransport ? "unknown" : "cached";
  if (openingDemand === "detached") state = "cancelled";
  if (openingDemand === "pending" || openingDemand === "conflicted") state = "unknown";
  else if (noWork && !(requiredTransport && openingDemand === "retained")) {
    state = disposition === "cache" ? "cached" : disposition === "blocked" ? "blocked" : "unknown";
  }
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
  const applicability = directRetainedTransport ? "required" : disposition === "route" && rule.reason === "verified-native-route-disposition" || explicitNotRequired ||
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
  const awaitingTerminal = Boolean(startedWithoutTerminal && !otherDemand && !retainedAllocation && !directRetainedTransport);
  const settled = !awaitingTerminal && !check?.invalid && (terminal.has(state) || explicitUnknown.has(reason) && own.some(record =>
    ["opening-state", "opening-work", "delivery-edge", "work-service"].includes(record.event)));
  const work = applicability === "excluded" ? null : numbers.work;
  const service = applicability === "excluded" ? null : numbers.service;
  return { value: { key: item.key, identity: item.identity, applicability, state: applicability === "excluded" && state !== "cached" ?
    "not-applicable" : state, evidence, work, service, bounds: span?.bounds ?? numbers.bounds ?? emptyBounds(), reason,
    ...typed.length ? { observations: typed.map(record => { const { version: _version, ...observation } = record; return observation; }) } : {} },
  settled, openingComplete: openingComplete || directRetainedTransport, awaitingTerminal, scopedDemand, retainedAllocation, directRetainedTransport };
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
  const { represented, transport, prerequisites } = collect(entries, selected, lifecycle, focused, contractVersion, budget, clockWitnesses, subtitleProvenance, nativeCheckpoints);
  const observation = observationAnalysis(entries, prerequisites.browser, selected, lifecycle, marker, readinessObservationsForContract(contractVersion),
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
  if (dueByKey.get("A2")?.applicability === "required") decisions.retainedTransport = retainedTransport(transport, lifecycle.scope, facts, budget);
  const byKey = new Map();
  const scopedRevision = lifecycle.scope.revision;
  const entriesBySlot = new Map(entries.map(entry => [slot(entry.record.incarnation, entry.record.sequence), entry]));
  const detachedCache = {};
  for (const item of represented.values()) {

    const linkedSeekIntent = item.key === "S1.1" && observation.seekIntent &&
      item.entries.get(slot(observation.seekIntent.record.incarnation, observation.seekIntent.record.sequence)) === observation.seekIntent;
    const isCurrent = linkedSeekIntent || item.identity.revision === scopedRevision && currentOccurrenceScope(item.identity, lifecycle.scope);
    const rule = isCurrent ? dueByKey.get(item.key) : { applicability: "undecided" };
    if (!rule || rule.applicability === "retired") continue;
    const observed = operation(item, rule, decisions, facts);
    observed.linkedSeekIntent = linkedSeekIntent;
    if (audit) {
      const entries = [...item.entries.values()];
      const needsOpening = entries.some(({ record }) => record.event.startsWith("opening-") && record.op && record.resource);
      const needsDelivery = entries.some(({ record }) => record.event === "delivery-edge" && record.op);
      if ((observed.value.applicability === "required" || observed.value.state === "cached") &&
        (needsOpening && !item.proof && !observed.directRetainedTransport || needsDelivery && !item.delivery && !observed.directPlaylist)) {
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

    const noTerminalObligation = isCurrent && (backgroundVideoDemand(item, prerequisites, lifecycle, budget) ??
      detachedRunDemand(item, lifecycle, marker, prerequisites, entriesBySlot, facts, budget, detachedCache));
    if (noTerminalObligation) {
      const evidence = new Map(observed.value.evidence.map(source => [slot(source.owner, source.sequence), source]));
      for (const source of noTerminalObligation) if (!evidence.has(slot(source.owner, source.sequence))) {
        budget?.charge(1, source, "terminal-demand-evidence");
        evidence.set(slot(source.owner, source.sequence), source);
      }
      observed.value.evidence = [...evidence.values()].sort(locOrder);
    }
    const terminalDue = Boolean(decisions.terminal && isCurrent && (observed.scopedDemand || rule.due));
    const missingBegin = !observed.openingComplete && (!marker || decisions.terminal || rule.due);
    const missingEnd = !noTerminalObligation && observed.awaitingTerminal && (terminalDue || rule.due);
    const unaccounted = !noTerminalObligation && rule.due && !observed.settled && !observed.retainedAllocation && lifecycle.outcome === "success";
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

    const current = group.some(({ value, linkedSeekIntent }) => (linkedSeekIntent || value.identity.revision === scopedRevision &&
      currentOccurrenceScope(value.identity, lifecycle.scope)) &&
      (rule.applicability !== "required" || value.applicability === "required") &&
      (!decisions.releasedObservations || rule.applicability !== "excluded" || value.applicability === "excluded") &&
      (rule.identity === undefined || (key === "B4.alloc" ? ["owner", "consumer", "generation", "seekId", "request", "op"] : ["owner", "track", "selection"])
        .every(field => rule.identity[field] === undefined || (value.identity[field] ?? null) === rule.identity[field])));
    if (current || observation.carriedGate?.key === key && observation.carriedGate.waits.has(rule.witness) ||
      immutablePrerequisite(key, group, lifecycle, entriesBySlot, marker, budget, facts) ||
      group.length === 0 && marker && rule.applicability === "undecided") continue;
    if (key === "A1" && rule.applicability === "required" && !group.some(({ value }) => value.identity.revision === scopedRevision && currentOccurrenceScope(value.identity, lifecycle.scope))) {
      const retained = heldSourcePrerequisite(prerequisites, lifecycle, marker, facts, budget);
      if (retained) {
        operations.push({ key, identity: { ...lifecycle.scope, owner: selected.page }, applicability: "excluded", state: "not-applicable", evidence: retained,
          work: null, service: null, bounds: emptyBounds(), reason: "verified-already-held-source-file" });
        continue;
      }
    }
    const due = rule.due;
    const state = rule.applicability === "required" ? due ? "unknown" : "eligible" :
      rule.applicability === "undecided" ? "unknown" : "not-applicable";
    const row = inventory.rows.find(row => row.key === key);
    const blocked = due && row.mapping.status === "blocked-by-version";
    const identity = rule.identity ? { ...rule.identity } : { ...lifecycle.scope };
    if (!rule.identity && rule.witness?.record.producer === "browser") identity.owner = rule.witness.record.incarnation;
    operations.push({ key, identity, applicability: rule.applicability, state, evidence: rule.evidence ?? (rule.witness ? [rule.witness.source] : []),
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
