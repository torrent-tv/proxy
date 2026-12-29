/** Observation-only first-frame evidence; never an input to playback decisions. */
export const ACTUAL_TRACE_HEADER = "x-ttv-actual-context";
export const MAX_ACTUAL_TRACE_BYTES = 1900; // Below the client log's 2000-character limit, including its prefix.
const MAX_ID_LENGTH = 128;
const MAX_CONTEXT_BYTES = 1024;
const PROJECTION = new Set(["measured", "derived", "projected", "unavailable", "inapplicable"]);
const OUTCOMES = new Set(["success", "failed", "cancelled", "superseded", "timeout", "no-frame"]);
const PRODUCERS = new Set(["browser", "proxy", "worker"]);
const RELATIONS = ["input", "source", "file", "output", "overlay", "overlaySequence", "wait", "attempt", "consumer", "request", "transport", "frameScope", "parent", "child"];
const BASE = ["version", "producer", "incarnation", "sequence", "at", "event", "observedAt"];
const CONTEXT = ["page", "action", "revision", "consumer", "seekId", "request"];
const encoder = new TextEncoder();
const size = value => encoder.encode(JSON.stringify(value)).length;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const opaque = value => typeof value === "string" && value.length <= MAX_ID_LENGTH &&
  /^[A-Za-z0-9_-]+$/.test(value);
const ordinal = value => Number.isSafeInteger(value) && value >= 0;
const number = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
const seekName = value => value === null || opaque(value);
const epoch = value => opaque(value) || typeof value === "string" && /^\d{1,16}\.\d{1,6}$/.test(value);
const REASONS = new Set(["overflow","pre-sink-overflow","evicted","expired","restart","worker-restart","invalid-context","invalid-request","missing-identity","unavailable","not-measured","not-observed","stale","stale-revision","reordered","clock-discontinuity","clock-epoch","missing-bracket","worker-bracket-unavailable","request-mismatch","revision-mismatch","invalid-interval","truncated","closed","capacity","late-attach"]);
const boundedReason = value => REASONS.has(value);
const processCode = value => typeof value === "string" && /^(?:request|(?:A(?:[0-9]|1[0-6])|B(?:[1-9]|1[0-2])|C[1-7]|F[12]|P(?:[1-9]|1[0-4])|R[1-6]|S[0-2]|W[1-9])(?:\.(?:[0-9]+[acmv]?|a|v|connect|register|plan|fingerprint|codecs|files|capacity|metadata|gate|observation|prebuffer|play|presentation|seek-debounce|seek-command|seek-readiness-gate))?)$/.test(value);
const unit = value => ["bytes","pieces","segments","frames","items","requests","seconds","ms","packets","operations","count","samples","files"].includes(value);
const reference = value => opaque(value) || ordinal(value);
const identity = value => value !== undefined && reference(value);
const only = (record, fields) => Object.keys(record).every(key => fields.includes(key));
const oneOf = (value, allowed) => allowed.includes(value);

export function readActualContext(raw) {
  if (typeof raw === "string") {
    if (raw.length > MAX_CONTEXT_BYTES) return null;
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!object(raw) || !only(raw, CONTEXT) || !opaque(raw.page) || !opaque(raw.action) ||
      !ordinal(raw.revision) || !opaque(raw.consumer) || !seekName(raw.seekId) ||
      !identity(raw.request)) return null;
  return Object.fromEntries(CONTEXT.map(key => [key, raw[key]]));
}

function ownAction(record) {
  return opaque(record.page) && opaque(record.action);
}

function validClock(record) {
  const { receivedAt, captureStart, captureEnd, preparedAt, sentAt, receiptAt, ageMinMs, ageMaxMs } = record;
  const bounds = [receivedAt, captureStart, captureEnd, preparedAt, sentAt, receiptAt];
  if (record.reason !== undefined) return boundedReason(record.reason) && ageMinMs === undefined && ageMaxMs === undefined &&
    bounds.every(value => value === undefined || number(value));
  if (!bounds.every(number) || record.epoch === "unknown" || receivedAt > captureStart || captureStart > captureEnd ||
    captureEnd > preparedAt || sentAt > receiptAt) return false;
  // Only subtract intervals on the same host. Comparing these two durations
  // gives the age interval even when transport delay is asymmetric.
  const minimum = preparedAt - captureEnd;
  const maximum = (receiptAt - sentAt) - (captureStart - receivedAt);
  return minimum >= 0 && maximum >= minimum && ageMinMs === minimum && ageMaxMs === maximum;
}

function validateVariant(record) {
  const { event, phase, outcome } = record;
  switch (event) {
    case "stream":
      return only(record, [...BASE, "phase", "highWater"]) && oneOf(phase, ["begin", "end"]) &&
        (phase === "begin" ? record.sequence === 1 && record.highWater === undefined : record.highWater === record.sequence);
    case "input":
      return only(record, [...BASE, "page", "input", "kind", "originAt", "phase", "outcome", "endedAt"]) &&
        opaque(record.page) && opaque(record.input) && number(record.originAt) &&
        oneOf(record.kind, ["open", "playlist", "seek", "switch"]) && oneOf(phase, ["begin", "end"]) &&
        (phase === "end" ? OUTCOMES.has(outcome) : outcome === undefined) &&
        (record.endedAt === undefined || number(record.endedAt) && record.endedAt >= record.originAt);
    case "action":
      return only(record, [...BASE, "page", "action", "revision", "originAt", "phase", "outcome", "kind", "endedAt"]) &&
        ownAction(record) && ordinal(record.revision) && number(record.originAt) &&
        oneOf(phase, ["begin", "revise", "end"]) && (phase === "end" ? OUTCOMES.has(outcome) : outcome === undefined) &&
        (record.endedAt === undefined || number(record.endedAt) && record.endedAt >= record.originAt) &&
        (record.kind === undefined || oneOf(record.kind, ["open", "playlist", "seek", "switch", "retry", "reconnect"]));
    case "identity":
      return only(record, [...BASE, "page", "action", "revision", "seekId", "relation", "value", ...RELATIONS]) &&
        ownAction(record) && (record.revision === undefined || ordinal(record.revision)) &&
        (record.seekId === undefined || seekName(record.seekId)) &&
        (record.relation === undefined || RELATIONS.includes(record.relation) && identity(record.value)) &&
        RELATIONS.every(key => record[key] === undefined || identity(record[key])) &&
        (record.relation !== undefined || RELATIONS.some(key => record[key] !== undefined));
    case "job":
      return only(record, [...BASE, "job", "process", "resource", "phase", "outcome", "blocker", "predecessor", "jobOwner", "cache", "competing"]) &&
        opaque(record.job) && processCode(record.process) && opaque(record.resource) &&
        oneOf(phase, ["demand", "queue", "eligible", "start", "begin", "suspend", "resume", "end", "cache"]) &&
        (phase === "end" ? OUTCOMES.has(outcome) : outcome === undefined) &&
        ["blocker", "predecessor", "jobOwner", "competing"].every(key => record[key] === undefined || opaque(record[key])) &&
        (record.cache === undefined || oneOf(record.cache, ["hit", "miss", "joined", "unknown"]));
    case "dependency":
      return only(record, [...BASE, "jobOwner", "job", "page", "action", "phase", "relation", "child", "revision"]) &&
        ownAction(record) && opaque(record.jobOwner) && opaque(record.job) &&
        oneOf(phase, ["attach", "detach", "satisfy"]) &&
        (record.revision === undefined || ordinal(record.revision)) &&
        (record.relation === undefined || oneOf(record.relation, ["demand", "predecessor", "envelope"])) &&
        (record.child === undefined || opaque(record.child));
    case "cache":
      return only(record, [...BASE, "page", "action", "resource", "cache"]) &&
        ["proxy", "worker"].includes(record.producer) && ownAction(record) && opaque(record.resource) && oneOf(record.cache, ["hit", "miss", "joined", "unknown"]);
    case "quantity": {
      const fields = ["total", "done", "remaining", "activeMs", "sampleStart", "sampleEnd"];
      return only(record, [...BASE, "job", "unit", ...fields, "provenance", "reason"]) &&
        opaque(record.job) && PROJECTION.has(record.provenance) && (record.unit === undefined || unit(record.unit)) &&
        (record.provenance === "unavailable" ? boundedReason(record.reason) && fields.every(key => record[key] === undefined) :
          record.provenance === "inapplicable" ? fields.every(key => record[key] === undefined) && record.reason === undefined :
            unit(record.unit) && fields.every(key => number(record[key])) && record.sampleStart <= record.sampleEnd &&
            record.reason === undefined);
    }
    case "clock":
      return only(record, [...BASE, "page", "action", "request", "revision", "seekId", "epoch", "owner", "receivedAt", "captureStart", "captureEnd", "preparedAt",
        "sentAt", "receiptAt", "ageMinMs", "ageMaxMs", "reason"]) &&
        ownAction(record) && identity(record.request) && ordinal(record.revision) && seekName(record.seekId) && epoch(record.epoch) && opaque(record.owner) && validClock(record);
    case "loss":
    case "discontinuity":
      return only(record, [...BASE, "reason", "count", "owner"]) && boundedReason(record.reason) &&
        (record.count === undefined || ordinal(record.count)) && (record.owner === undefined || opaque(record.owner));
    default:
      return false;
  }
}

/** Never admits unknown fields or copies arbitrary log messages. */
export function validateActualTrace(record) {
  if (!object(record) || record.version !== 2 || !PRODUCERS.has(record.producer) ||
      !opaque(record.incarnation) || !ordinal(record.sequence) || record.sequence === 0 || !number(record.at)) {
    return { reason: "invalid-envelope" };
  }
  if (record.observedAt !== undefined && (!number(record.observedAt) || record.observedAt < record.at ||
      !(["action", "input"].includes(record.event) && record.phase === "end" && record.endedAt === record.at ||
        record.event === "job" && ["start", "begin"].includes(record.phase)))) {
    return { reason: "invalid-capture-time" };
  }
  if (["action", "input"].includes(record.event) && (record.producer !== "browser" || record.page !== record.incarnation)) {
    return { reason: "invalid-action-owner" };
  }
  if (record.event === "dependency" && (!opaque(record.jobOwner) || !opaque(record.job) || !ownAction(record))) {
    return { reason: "missing-identity" };
  }
  if (!validateVariant(record)) return { reason: "invalid-fields" };
  try {
    if (size(record) > MAX_ACTUAL_TRACE_BYTES) return { reason: "size" };
  } catch {
    return { reason: "invalid-fields" };
  }
  return null;
}

/** A sink receives whole, bounded records; a failed observation is evidence of loss. */
export function createActualTrace({ producer, incarnation = crypto.randomUUID(), now = () => performance.now(), emit }) {
  let sequence = 0;
  let closed = false;
  const make = (event, fields, at) => ({ ...fields, version: 2, producer, incarnation, sequence: ++sequence, at, event });
  const deliver = record => {
    try {
      emit(record);
    } catch {
      // The allocated sequence remains a gap if the sink fails.
    }
  };
  return {
    incarnation,
    write(event, fields = {}, captureAt) {
      if (closed) return;
      const observedAt = now();
      if (sequence === 0) deliver(make("stream", { phase: "begin" }, observedAt));
      // Confirmation can arrive after the first advancing frame. Preserve the
      // earlier, actually captured frame timestamp without pretending the
      // producer had published the evidence at that instant.
      const at = captureAt === undefined ? observedAt : captureAt;
      const earlier = captureAt !== undefined && captureAt !== observedAt;
      const { observedAt: _claimedObservation, ...details } = fields;
      const record = make(event, earlier ? { ...details, observedAt } : details, at);
      if (!validateActualTrace(record)) deliver(record);
      else deliver({ version: 2, producer, incarnation, sequence, at: observedAt, event: "loss", reason: "invalid-context", count: 1 });
    },
    close() {
      if (closed) return;
      closed = true;
      if (sequence > 0) deliver(make("stream", { phase: "end", highWater: sequence + 1 }, now()));
    }
  };
}

/** Compare duplicate records structurally, not by serialization key order. */
function canonical(record) {
  return JSON.stringify(Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b))));
}

export function reconstructActualTrace(records) {
  const reasons = new Set();
  const streams = new Map();
  const jobs = new Map();
  const edges = [];
  const actions = new Map();
  const identities = [];
  const clocks = [];
  const references = [];
  const key = (owner, job) => JSON.stringify([owner, job]);
  for (const record of records) {
    const invalid = validateActualTrace(record);
    if (invalid) {
      reasons.add(invalid.reason);
      continue;
    }
    let stream = streams.get(record.incarnation);
    if (!stream) {
      stream = new Map();
      streams.set(record.incarnation, stream);
    }
    if (stream.has(record.sequence)) {
      if (canonical(stream.get(record.sequence)) !== canonical(record)) reasons.add("conflicting-duplicate");
      continue;
    }
    stream.set(record.sequence, record);
    if (record.event === "loss" || record.event === "discontinuity") reasons.add(record.reason);
    if (record.event === "job") {
      const id = key(record.incarnation, record.job);
      let job = jobs.get(id);
      if (!job) {
        job = { owner: record.incarnation, job: record.job, process: record.process, resource: record.resource, dependants: [], events: [] };
        jobs.set(id, job);
      } else if (job.process !== record.process || job.resource !== record.resource) reasons.add("conflicting-job");
      job.events.push(record);
    }
    if (record.event === "dependency") edges.push(record);
    if (record.event === "identity") identities.push(record);
    if (record.event === "clock") clocks.push(record);
    if (["cache","quantity","job","dependency"].includes(record.event)) references.push(record);
    if (record.event === "action" || record.event === "input") {
      const id = key(record.page, record.action ?? record.input);
      const action = actions.get(id) ?? { page: record.page, action: record.action ?? record.input, events: [] };
      action.events.push(record);
      actions.set(id, action);
    }
  }
  for (const stream of streams.values()) {
    const ordered = [...stream.values()].sort((a, b) => a.sequence - b.sequence);
    const first = ordered[0];
    const last = ordered.at(-1);
    if (first.event !== "stream" || first.phase !== "begin") reasons.add("missing-begin");
    if (last.event !== "stream" || last.phase !== "end") reasons.add("missing-end");
    if (ordered.filter(record => record.event === "stream").length !== 2) reasons.add("invalid-stream");
    if (ordered.some((record, i) => record.sequence !== i + 1)) reasons.add("sequence-gap");
    if (ordered.some((record, i) => record.producer !== first.producer ||
      i > 0 && (record.observedAt ?? record.at) < (ordered[i - 1].observedAt ?? ordered[i - 1].at))) reasons.add("clock-discontinuity");
  }
  // Only a job's owner can order its lifecycle and demand transitions.
  // An observation from another incarnation cannot supply that ordering.
  for (const job of jobs.values()) {
    job.events.sort((a, b) => a.sequence - b.sequence);
    let started = false;
    let suspended = false;
    let ended = false;
    for (const event of job.events) {
      if (ended) reasons.add("conflicting-terminal");
      if (event.phase === "start" || event.phase === "begin") {
        if (started) reasons.add("invalid-job-lifecycle");
        started = true;
      } else if (event.phase === "suspend") {
        if (!started || suspended) reasons.add("invalid-job-lifecycle");
        suspended = true;
      } else if (event.phase === "resume") {
        if (!suspended) reasons.add("invalid-job-lifecycle");
        suspended = false;
      } else if (event.phase === "end") {
        if (!started) reasons.add("invalid-job-lifecycle");
        ended = true;
        job.outcome = event.outcome;
      }
    }
    if (!ended || !started) reasons.add("incomplete-job");
  }
  for (const action of actions.values()) {
    action.events.sort((a, b) => a.sequence - b.sequence);
    const first = action.events[0];
    const last = action.events.at(-1);
    if (first.phase !== "begin" || last.phase !== "end") reasons.add("incomplete-action");
    if (action.events.some(record => record.incarnation !== first.incarnation || record.originAt !== first.originAt)) reasons.add("conflicting-action-origin");
    let revision = first.revision ?? 0;
    let terminal = null;
    for (const [index, event] of action.events.entries()) {
      if (index === 0) continue;
      if (event.phase === "begin") {
        reasons.add("conflicting-terminal");
        continue;
      }
      if (event.phase === "revise") {
        if (event.revision <= revision) {
          reasons.add("invalid-action-revision");
          continue;
        }
        if (terminal !== null && (event.kind !== "retry" || !["failed", "timeout", "no-frame"].includes(terminal))) {
          reasons.add("conflicting-terminal");
          continue;
        }
        revision = event.revision;
        terminal = null;
      } else {
        if (event.revision !== undefined && event.revision !== revision) {
          reasons.add("invalid-action-revision");
          continue;
        }
        if (terminal !== null) {
          reasons.add("conflicting-terminal");
          continue;
        }
        if (event.phase === "end") terminal = event.outcome;
      }
    }
    if (terminal === null) reasons.add("incomplete-action");
  }
  const requestKeys = new Set();
  for (const record of identities) {
    if (!actions.has(key(record.page, record.action))) reasons.add("missing-identity");
    const input = record.input ?? (record.relation === "input" ? record.value : undefined);
    if (input !== undefined && !actions.has(key(record.page, input))) reasons.add("missing-identity");
    const request = record.request ?? (record.relation === "request" ? record.value : undefined);
    if (request !== undefined) requestKeys.add(JSON.stringify([record.page, record.action, record.revision, record.seekId, request]));
    for (const relation of ["parent","child"]) {
      const related = record[relation] ?? (record.relation === relation ? record.value : undefined);
      if (related !== undefined && !jobs.has(key(record.incarnation, related))) reasons.add("missing-identity");
    }
  }
  // Sort only inside an emitter stream; a dependent's attach/detach belongs
  // to that job owner. No lexical or temporal preference between producers.
  edges.sort((a, b) => a.incarnation.localeCompare(b.incarnation) || a.sequence - b.sequence);
  const linked = new Map();
  for (const edge of edges) {
    const job = jobs.get(key(edge.jobOwner, edge.job));
    if (!job || !actions.has(key(edge.page, edge.action))) {
      reasons.add("missing-identity");
      if (!job) continue;
    }
    if (edge.incarnation !== edge.jobOwner) {
      reasons.add("ambiguous-dependency-owner");
      continue;
    }
    const relation = JSON.stringify([edge.jobOwner, edge.job, edge.page, edge.action]);
    const attached = linked.get(relation) === true;
    const terminal = job.events.find(event => event.phase === "end");
    if (edge.phase === "attach") {
      if (attached || terminal && edge.sequence > terminal.sequence) reasons.add("invalid-dependency");
      linked.set(relation, true);
      if (!job.dependants.some(d => d.page === edge.page && d.action === edge.action)) job.dependants.push({ page: edge.page, action: edge.action });
    } else if (edge.phase === "detach") {
      if (!attached) reasons.add("invalid-dependency");
      linked.set(relation, false);
      job.dependants = job.dependants.filter(d => d.page !== edge.page || d.action !== edge.action);
    } else {
      if (!attached || !terminal || terminal.outcome !== "success" || edge.sequence <= terminal.sequence) reasons.add("invalid-dependency");
      linked.set(relation, false);
    }
  }
  if ([...linked.values()].some(Boolean)) reasons.add("unresolved-dependency");
  for (const record of references) {
    if (record.event === "cache" && !actions.has(key(record.page, record.action))) reasons.add("missing-identity");
    if (record.event === "quantity" && !jobs.has(key(record.incarnation, record.job))) reasons.add("missing-identity");
    for (const field of ["predecessor","child","blocker","competing"]) {
      if (record[field] !== undefined && !jobs.has(key(record.jobOwner ?? record.incarnation, record[field]))) reasons.add("missing-identity");
    }
  }
  const latestClock = new Map();
  clocks.sort((a, b) => a.incarnation.localeCompare(b.incarnation) || a.sequence - b.sequence);
  for (const record of clocks) {
    if (!requestKeys.has(JSON.stringify([record.page, record.action, record.revision, record.seekId, record.request]))) reasons.add("missing-identity");
    if (record.reason) {
      reasons.add(record.reason);
      continue;
    }
    const owner = JSON.stringify([record.incarnation, record.page, record.action, record.owner, record.epoch]);
    const previous = latestClock.get(owner);
    if (previous && (record.receiptAt < previous.receiptAt || record.captureEnd < previous.captureEnd)) reasons.add("stale");
    latestClock.set(owner, record);
  }
  if (!streams.size) reasons.add("missing-stream");
  return { complete: reasons.size === 0, reasons: [...reasons], jobs: [...jobs.values()], actions: [...actions.values()], identities };

}
