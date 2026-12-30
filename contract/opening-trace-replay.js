/** Offline evidence only. Time and ordering never cross an incarnation without a witnessed edge. */
import {
  actualTraceRecordKey, isOpeningId, OPENING_CUT_KINDS, OPENING_MAX_INTERVALS_PER_OPERATION,
  OPENING_MAX_OPERATIONS, OPENING_ROW_IDS, ownsOpeningRow, PLAN_INTAKE_REJECTION, validateActualTrace
} from "./actual-trace.js";

const ROWS = new Set(OPENING_ROW_IDS);
const KEY = ["page", "action", "revision", "consumer", "generation"];
const DIMENSIONS = ["row", "resource", "source", "file", "output", "selection", "mapRevision", "pass", "segment", "peer", "statement"];
const sameScope = (left, right) => left !== undefined && right !== undefined && KEY.every(key => left[key] === right[key]);
const requestKey = record => JSON.stringify([record.scope.page, record.scope.action, record.scope.revision,
  record.scope.consumer, record.scope.generation, record.request]);
const witnessKey = record => JSON.stringify([requestKey(record), record.link]);
const sameEpoch = (left, right) => left.epoch === right.epoch;
const bySequence = (a, b) => a.sequence - b.sequence;
const byOwner = (a, b) => a.incarnation.localeCompare(b.incarnation) || bySequence(a, b);
const sequence = value => Number.isSafeInteger(value) && value > 0;

function indexTape(records) {
  const streams = new Map();
  for (const record of records) {
    // An unattributed line cannot supply evidence and cannot invalidate a
    // different owner's prefix. A malformed record in a known slot can.
    if (!isOpeningId(record?.incarnation) || !sequence(record.sequence)) continue;
    const owner = record.incarnation;
    if (!streams.has(owner)) streams.set(owner, new Map());
    const stream = streams.get(owner);
    if (!stream.has(record.sequence)) stream.set(record.sequence, { versions: new Map(), invalid: null });
    const slot = stream.get(record.sequence);
    const invalid = validateActualTrace(record);
    if (invalid) {
      if (slot.invalid === null || invalid.reason < slot.invalid) slot.invalid = invalid.reason;
    } else {
      const key = actualTraceRecordKey(record);
      if (!slot.versions.has(key)) slot.versions.set(key, JSON.parse(key));
    }
  }
  return streams;
}

function candidates(stream) {
  return [...(stream?.values() ?? [])].flatMap(slot => [...slot.versions.values()]).sort(bySequence);
}

function readPrefix(stream, through, gap) {
  let previousCapture = -1;
  let producer;
  let closed = false;
  const records = [];
  const active = new Set();
  if (stream?.get(1) === undefined) {
    gap("missing-begin");
    return null;
  }
  for (let seq = 1; seq <= through; seq += 1) {
    const slot = stream.get(seq);
    if (!slot) {
      gap("sequence-gap");
      return null;
    }
    if (slot.versions.size > 1) {
      gap("conflicting-duplicate");
      return null;
    }
    if (slot.invalid !== null) {
      gap(slot.invalid);
      return null;
    }
    const [record] = slot.versions.values();
    if (seq === 1) {
      if (record.event !== "stream" || record.phase !== "begin") {
        gap("missing-begin");
        return null;
      }
      producer = record.producer;
    }
    const capture = record.observedAt ?? record.at;
    if (record.producer !== producer || capture < previousCapture || closed) {
      gap(closed ? "invalid-stream" : "clock-discontinuity");
      return null;
    }
    if (record.event === "loss" || record.event === "discontinuity") {
      // A receipt on this stream about a different, named owner is not a
      // break in this stream. It invalidates that remote owner's join.
      if (record.owner === undefined || record.owner === record.incarnation) {
        gap(record.reason);
        return null;
      }
    }
    if (record.event === "stream" && record.phase === "end") closed = true;
    if (record.event === "opening-op") {
      if (["demand", "queue", "acquire", "dispatch", "start"].includes(record.phase)) active.add(record.op);
      if (["end", "discard"].includes(record.phase)) active.delete(record.op);
      if (active.size > OPENING_MAX_OPERATIONS) {
        gap("capacity");
        return null;
      }
    }
    previousCapture = capture;
    records.push(record);
  }
  return records;
}

function provisionalInputOrigin(records, cut) {
  const { page, action, revision } = cut.scope;
  if (revision !== 0 || !["intent", "early"].includes(cut.kind)) return false;
  // Before file choice there is no frame action or input/action identity link.
  const [begin, end, extra] = records.filter(record => record.event === "input" && record.page === page &&
    record.input === action && record.sequence < cut.sequence);
  return begin?.phase === "begin" && begin.originAt === cut.originAt && begin.originAt <= begin.at &&
    extra === undefined && (end === undefined || end.phase === "end" && end.kind === begin.kind &&
      end.originAt === begin.originAt && end.outcome === "success");
}

function cutOrigin(records, cut) {
  const { page, action, revision } = cut.scope;
  const actions = records.filter(record => record.event === "action" && record.page === page && record.action === action);
  if (!actions.length) return provisionalInputOrigin(records, cut);
  const first = actions[0];
  if (first.phase !== "begin" || first.originAt !== cut.originAt || first.revision > revision) return false;
  let current = first.revision;
  let terminal;
  for (const record of actions.slice(1)) {
    if (record.originAt !== cut.originAt || record.phase === "begin") return false;
    if (record.phase === "revise") {
      if (record.revision <= current || terminal !== undefined &&
          (record.kind !== "retry" || !["failed", "timeout", "no-frame"].includes(terminal))) return false;
      current = record.revision;
      terminal = undefined;
    } else {
      if (record.revision !== current || terminal !== undefined) return false;
      terminal = record.outcome;
    }
  }
  if (current !== revision || terminal !== undefined && terminal !== "success") return false;
  const inputLinks = records.filter(record => record.event === "identity" && record.page === page && record.action === action &&
    (record.revision === undefined || record.revision <= revision))
    .map(record => record.input ?? (record.relation === "input" ? record.value : undefined)).filter(value => value !== undefined);
  return records.some(record => record.event === "input" && record.page === page && record.phase === "begin" &&
    record.sequence < cut.sequence && record.originAt === cut.originAt && inputLinks.includes(record.input));
}

function browserRequests(records, cut, gap) {
  const requests = new Map();
  const byRequest = new Map();
  for (const record of records) {
    if (record.event !== "opening-witness" || ["Signal", "A17", "Webseed"].includes(record.row) || record.attempt !== cut.attempt ||
        !sameScope(record.scope, cut.scope)) continue;
    const id = witnessKey(record);
    let request = requests.get(id);
    if (!request) {
      request = { id, records: [], broken: false };
      requests.set(id, request);
    }
    const prior = byRequest.get(requestKey(record));
    if (prior !== undefined && prior !== id) {
      request.broken = true;
      requests.get(prior).broken = true;
    }
    byRequest.set(requestKey(record), id);
    request.records.push(record);
    switch (record.phase) {
      case "send":
        if (request.send !== undefined || request.receipt !== undefined) request.broken = true;
        request.send = record;
        break;
      case "receipt":
        if (request.send === undefined || request.receipt !== undefined || !sameEpoch(request.send, record)) request.broken = true;
        request.receipt = record;
        break;
      case "adopt":
        if (request.receipt === undefined || request.adopt !== undefined || request.reject !== undefined ||
            !sameEpoch(request.receipt, record)) request.broken = true;
        request.adopt = record;
        break;
      case "reject":
        if (request.adopt !== undefined) request.broken = true;
        request.reject = record;
        break;
    }
  }
  if (["first-dispatch", "first-progress", "plan"].includes(cut.kind)) {
    const marked = cut.request === undefined || cut.link === undefined ? undefined : requests.get(witnessKey(cut));
    const valid = marked && !marked.broken && marked.send && !marked.reject &&
      (cut.kind === "first-dispatch" ? !marked.receipt : marked.adopt !== undefined);
    if (!valid) gap("missing-cut-witness", cut.incarnation);
    if (valid) marked.selected = true;
  }
  if (cut.kind === "early" && [...requests.values()].some(request =>
    request.adopt && !request.broken && ["A5", "A11", "A12"].includes(request.adopt.row))) {
    gap("late-cut", cut.incarnation);
  }
  return requests;
}

function witnessIndex(streams) {
  const lookup = new Map();
  for (const stream of streams.values()) {
    for (const record of candidates(stream)) {
      if (record.event !== "opening-witness" || record.producer === "browser") continue;
      const key = record.scope === undefined ? record.link : witnessKey(record);
      if (!lookup.has(key)) lookup.set(key, []);
      lookup.get(key).push(record);
    }
  }
  return lookup;
}

function selectPhase(records, producer, phase) {
  return (records ?? []).filter(record => record.producer === producer && record.phase === phase);
}

function sameIssuer(left, right) {
  return left.incarnation === right.incarnation && left.sequence < right.sequence && sameEpoch(left, right) &&
    ["peer", "op", "resource"].every(key => left[key] === undefined || right[key] === undefined || left[key] === right[key]);
}

function selectedPlan(request, cut) {
  return cut.kind === "plan" && request.selected && [request.send, request.receipt, request.adopt].every(record => record?.row === "A12");
}

function selectedStats(request, cut) {
  return request.selected && request.send.row === "A11" && (cut.kind === "first-dispatch" || cut.kind === "first-progress" &&
    request.receipt?.row === "A11" && request.adopt?.row === "A11" &&
    sameIssuer(request.send, request.receipt) && sameIssuer(request.receipt, request.adopt));
}

function validIntakePrefix(boundary, streams, browser, gap) {
  const owner = boundary.incarnation;
  if (browser.some(record => ["loss", "discontinuity"].includes(record.event) && record.owner === owner)) {
    gap("clock-discontinuity", owner, boundary.row);
    return false;
  }
  return Boolean(readPrefix(streams.get(owner), boundary.sequence, reason => gap(reason, owner, boundary.row)));
}

function rejectedPlanBracket(witnesses, request, streams, browser, gap) {
  const negative = (witnesses ?? []).filter(record => record.reason === PLAN_INTAKE_REJECTION);
  const [intake, reply] = negative;
  if (negative.length !== 2 || intake.row !== "P3" || reply.row !== "P3" ||
      intake.phase !== "reject" || reply.phase !== "reject-reply" || !sameIssuer(intake, reply) ||
      !validIntakePrefix(reply, streams, browser, gap)) return;
  // This witnesses only the refused association; it never admits any work
  // from that proxy prefix or sets a browser dependency as remote work.
  request.rejectedPlan = [intake, reply];
}

function rejectedStatsBracket(witnesses, cut, streams, browser, gap) {
  const rejected = (witnesses ?? []).filter(record => record.reason === PLAN_INTAKE_REJECTION);
  const intakes = rejected.filter(record => record.phase === "reject");
  const [intake] = intakes;
  if (intakes.length !== 1 || intake.row !== "P1") return;
  // A dispatched request can name its separate owner intake, not its reply.
  if (cut.kind === "first-dispatch") {
    if (rejected.some(record => record.phase === "reject-reply" && record.incarnation === intake.incarnation &&
      record.sequence <= intake.sequence)) return;
    if (validIntakePrefix(intake, streams, browser, gap)) return [intake];
    return;
  }
  const reply = rejected.find(record => record.phase === "reject-reply");
  if (rejected.length === 2 && reply?.row === "P1" && sameIssuer(intake, reply) &&
      validIntakePrefix(reply, streams, browser, gap)) return [intake, reply];
}

function conflictsWithRejectedPlan(witnesses) {
  // The selected locator cannot identify both an accepted plan and a rejected
  // request, even when the rejected pair names a different route's row.
  const negative = (witnesses ?? []).filter(record => record.reason === PLAN_INTAKE_REJECTION);
  return negative.some(intake => intake.phase === "reject" &&
    negative.some(reply => reply.row === intake.row && reply.phase === "reject-reply" && sameIssuer(intake, reply)));
}

function causalPrefixes(streams, browser, observed, requests, cut, expected, gap, onlyPlanWait) {
  const admissions = new Map();
  const brackets = witnessIndex(streams);
  const workerGap = expected.some(row => ownsOpeningRow("worker", row)) ? gap : () => {};
  const signalGap = expected.some(row => ownsOpeningRow("relay", row)) ? gap : () => {};
  const admit = (boundary, scopeRequest, signal, observer, reportGap = gap, accepted) => {
    const owner = boundary.incarnation;
    if (observer.some(record => ["loss", "discontinuity"].includes(record.event) && record.owner === owner)) {
      reportGap("clock-discontinuity", owner, boundary.row);
      return null;
    }
    const records = readPrefix(streams.get(owner), boundary.sequence, reason => reportGap(reason, owner, boundary.row));
    if (!records) return null;
    if (!admissions.has(owner)) admissions.set(owner, []);
    admissions.get(owner).push({ records, scopeRequest, signal, through: boundary.sequence, accepted });
    return records;
  };
  for (const request of requests.values()) {
    if (request.broken || !request.send || request.reject || !request.receipt && !(request.selected && cut.kind === "first-dispatch")) continue;
    if (onlyPlanWait && !selectedPlan(request, cut)) continue;
    const witnesses = brackets.get(request.id);
    const accepted = selectPhase(witnesses, "proxy", "accept");
    const prepared = selectPhase(witnesses, "proxy", "prepare");
    if (request.selected && request.send.row === "A11" && ["first-dispatch", "first-progress"].includes(cut.kind)) {
      if (!selectedStats(request, cut)) {
        gap("missing-cut-witness", cut.incarnation);
        continue;
      }
      const rejected = witnesses?.some(record => record.reason === PLAN_INTAKE_REJECTION);
      if (rejected && (accepted.length || prepared.length)) {
        gap("ambiguous-join");
        continue;
      }
      if (rejected) {
        request.rejectedStats = rejectedStatsBracket(witnesses, cut, streams, browser, gap);
        if (!request.rejectedStats) gap("missing-bracket");
        continue;
      }
      if (accepted.some(record => record.row !== "P1") || prepared.some(record => record.row !== "P1")) {
        gap("missing-bracket");
        continue;
      }
    }
    if (accepted.length !== 1 || request.receipt &&
        (prepared.length !== 1 || !sameIssuer(accepted[0], prepared[0]))) {
      if (onlyPlanWait) continue;
      if (!accepted.length && !prepared.length && selectedPlan(request, cut)) {
        rejectedPlanBracket(witnesses, request, streams, browser, gap);
        if (request.rejectedPlan) continue;
      }
      if (request.selected) gap(accepted.length > 1 || prepared.length > 1 ? "ambiguous-join" : "missing-bracket",
        accepted[0]?.incarnation);
      continue;
    }
    if (onlyPlanWait && (accepted[0].row !== "P3" || prepared[0].row !== "P3")) continue;
    if (request.selected && cut.kind === "first-dispatch" && request.send.row === "A4" && accepted[0].row !== "A4") {
      gap("missing-bracket", accepted[0].incarnation);
      continue;
    }
    if (selectedPlan(request, cut) && conflictsWithRejectedPlan(witnesses)) {
      gap("ambiguous-join", accepted[0].incarnation, accepted[0].row);
      continue;
    }
    const boundary = request.receipt ? prepared[0] : accepted[0];
    const requestId = requestKey(request.send);
    const proxy = admit(boundary, requestId, undefined, browser, gap, accepted[0].sequence);
    if (!proxy) continue;
    if (!onlyPlanWait) {
      joinWorkers(proxy, requestId, brackets, admit, workerGap);
      if (request.adopt) request.remoteRow = boundary.row;
    }
  }
  if (!onlyPlanWait) joinSignal(browser, observed, cut, brackets, admit, signalGap);
  return admissions;
}

function joinWorkers(proxy, scopeRequest, brackets, admit, gap) {
  const sent = proxy.filter(record => record.event === "opening-witness" && record.phase === "ipc-send" &&
    record.scope !== undefined && requestKey(record) === scopeRequest);
  for (const send of sent) {
    const id = witnessKey(send);
    const received = proxy.filter(record => record.event === "opening-witness" && record.phase === "ipc-receipt" &&
      record.scope !== undefined && witnessKey(record) === id && sameIssuer(send, record));
    if (received.length !== 1) {
      gap(received.length > 1 ? "ambiguous-join" : "worker-bracket-unavailable", send.incarnation, send.row);
      continue;
    }
    const accepted = selectPhase(brackets.get(id), "worker", "ipc-accept");
    const replied = selectPhase(brackets.get(id), "worker", "ipc-reply");
    if (accepted.length !== 1 || replied.length !== 1 || !sameIssuer(accepted[0], replied[0])) {
      gap(accepted.length > 1 || replied.length > 1 ? "ambiguous-join" : "worker-bracket-unavailable", undefined, send.row);
      continue;
    }
    admit(replied[0], scopeRequest, undefined, proxy, gap);
  }
}

const samePhysical = (left, right) => ["incarnation", "row", "op", "resource", "peer"].every(key => left[key] === right[key]);
const sameEdge = (left, right) => samePhysical(left, right) && left.edge === right.edge &&
  left.role === right.role && sameScope(left.scope, right.scope) && left.request === right.request && left.attempt === right.attempt;

function retiredLease(records, operation) {
  const held = new Map();
  for (const record of records) {
    if (record.event !== "opening-link" || !samePhysical(record, operation)) continue;
    if (record.phase === "satisfy" || record.phase === "retain") held.set(record.edge, record);
    if (record.phase === "detach" && held.has(record.edge) && sameEdge(held.get(record.edge), record)) return true;
  }
  return false;
}

function signalLease(item, browser) {
  const link = item.first;
  if (!item.summary?.current || !["A2.2.3", "Signal"].includes(item.row) || link.peer === undefined) return false;
  const physical = item.records.filter(record => record.event === "opening-op");
  return item.records.every(record => record.event !== "opening-link" || sameEdge(link, record)) &&
    physical.some(record => record.phase === "start") && physical.every(record => samePhysical(link, record) &&
      link.role === record.role && record.phase !== "discard" && (record.phase !== "end" || record.outcome === "success")) &&
    !retiredLease(browser, link);
}

function sameSignalIssuer(first, last) {
  return first.resource !== undefined && samePhysical(first, last) && sameIssuer(first, last);
}

function joinSignal(browser, observed, cut, brackets, admit, gap) {
  const leases = observed.filter(item => signalLease(item, browser));
  const accepted = new Map();
  const noncesByOperation = new Map();
  for (const record of browser) {
    if (record.row !== "Signal" || record.event !== "opening-witness" || record.phase !== "signal-accept" ||
        record.attempt !== undefined && record.attempt !== cut.attempt) continue;
    if (!leases.some(({ first }) => record.op === first.op && record.resource === first.resource && record.peer === first.peer &&
        (record.scope === undefined || sameScope(record.scope, first.scope) && record.request === first.request))) continue;
    const peers = accepted.get(record.link) ?? new Set();
    peers.add(record.op);
    accepted.set(record.link, peers);
    const nonces = noncesByOperation.get(record.op) ?? new Set();
    nonces.add(record.link);
    noncesByOperation.set(record.op, nonces);
  }
  for (const [link, peers] of accepted) {
    const witnesses = brackets.get(link);
    const forward = selectPhase(witnesses, "relay", "signal-forward");
    const relayAnswer = selectPhase(witnesses, "relay", "signal-answer");
    const proxyAccept = selectPhase(witnesses, "proxy", "signal-accept");
    const proxyAnswer = selectPhase(witnesses, "proxy", "signal-answer");
    if (peers.size !== 1 || noncesByOperation.get(peers.values().next().value).size !== 1 ||
        [forward, relayAnswer, proxyAccept, proxyAnswer].some(items => items.length !== 1) ||
        !sameSignalIssuer(forward[0], relayAnswer[0]) || !sameSignalIssuer(proxyAccept[0], proxyAnswer[0])) {
      gap("ambiguous-signal", undefined, "Signal");
      continue;
    }
    admit(relayAnswer[0], undefined, [forward[0], relayAnswer[0]], browser, gap);
    admit(proxyAnswer[0], undefined, [proxyAccept[0], proxyAnswer[0]], browser, gap);
  }
}

function rangeCapacity(records) {
  const intervals = new Map();
  for (const record of records) {
    if (record.event !== "opening-range") continue;
    if (!intervals.has(record.kind)) intervals.set(record.kind, []);
    intervals.get(record.kind).push(...record.intervals);
  }
  let count = 0;
  for (const pairs of intervals.values()) {
    let high = -1;
    pairs.sort(([a], [b]) => a - b);
    for (const [low, end] of pairs) {
      if (high < low) count += 1;
      high = Math.max(high, end);
    }
  }
  return count <= OPENING_MAX_INTERVALS_PER_OPERATION;
}

function collectOperations(records, gap) {
  const operations = new Map();
  for (const record of records) {
    if (record.op === undefined || record.resource === undefined || !record.event.startsWith("opening-") ||
        record.event === "opening-state" || record.event === "opening-witness") continue;
    const items = operations.get(record.op) ?? [];
    items.push(record);
    operations.set(record.op, items);
  }
  return (first, through) => {
    let items = (operations.get(first.op) ?? []).filter(record => record.sequence <= through);
    // A conflicting lifetime cannot close this worker's earlier, observed
    // wait. Retain the intact original prefix, but make coverage incomplete.
    if (first.producer === "worker" && ["W3", "W4"].includes(first.row)) {
      const conflict = items.find(record => record.resource !== first.resource);
      if (conflict) {
        gap("conflicting-operation", first.incarnation, first.row);
        through = conflict.sequence - 1;
        items = items.filter(record => record.sequence <= through);
      }
    }
    if (!items.length) return null;
    const dimensions = {};
    for (const record of items) {
      for (const field of DIMENSIONS) {
        if (record[field] === undefined) continue;
        if (dimensions[field] !== undefined && dimensions[field] !== record[field]) {
          gap("conflicting-operation", record.incarnation, record.row);
          return null;
        }
        dimensions[field] = record[field];
      }
    }
    if (!rangeCapacity(items)) {
      gap("capacity", items[0].incarnation, items[0].row);
      return null;
    }
    return { dimensions, records: items.filter(record => record.event !== "opening-link"), through };
  };
}

function successful(record) {
  return record.event === "opening-op" && (
    record.phase === "end" && record.outcome === "success" ||
    record.phase === "milestone" && ["wire-first", "metadata-ready", "store-ready", "both-open", "publish-full", "reply-accepted", "progress-accepted"].includes(record.mark));
}

function retryState(record) {
  switch (record.phase) {
    case "arm": return "blocked";
    case "wake": return "queued";
    case "dispatch": return "active";
    case "discard": return "cancelled";
    case "end": return record.outcome === "failed" ? "failed" : "unknown";
    default: return "unknown";
  }
}

const comparable = (left, right, fields) => fields.every(key =>
  left?.[key] === undefined || right?.[key] === undefined || left[key] === right[key]);

function exactRetryDispatch(record, wake, arm, first, cut) {
  if (record.row === "PlanWait") {
    return record.reason === wake.reason && comparable(record, wake, ["edge", "link", "request"]);
  }
  if (record.row !== "FilesRetry") return true;
  // The pending files request and its replacement are deliberately distinct.
  // Older emitters put the pending request on the arm, not on the wake.
  const priorLink = wake.link ?? arm?.link ?? wake.request ?? arm?.request ?? first.request;
  const priorRequest = wake.request ?? arm?.request ?? first.request;
  return record.reason === "retry-timer" && wake.reason === record.reason && arm?.reason === record.reason &&
    first.attempt !== undefined && first.sequence < wake.sequence &&
    comparable(first, arm, ["edge", "request", "attempt"]) && comparable(first, wake, ["edge", "request", "attempt"]) &&
    comparable(arm, wake, ["link", "edge", "request", "attempt"]) &&
    comparable(first, record, ["edge"]) && comparable(wake, record, ["edge", "link"]) && comparable(arm, record, ["edge", "link"]) &&
    record.attempt === cut.attempt && record.attempt !== first.attempt &&
    record.request !== undefined && record.request !== priorRequest && record.request !== record.link &&
    priorLink !== undefined && record.link === priorLink;
}

function operationState(records, links, cut, gap) {
  let state = "not-released";
  let reason = null;
  const first = links[0];
  let edgeState;
  let result;
  let current = true;
  let successfulAt = 0;
  let heldAt = 0;
  let holdProof;
  let end = false;
  let started = false;
  let discard = false;
  let retryArmed;
  let retryWoken;
  let retryDispatched = false;
  let retryDiscarded = false;
  for (const record of [...records, ...links].sort(bySequence)) {
    if (record.event === "opening-cache" && record.cache === "hit") {
      heldAt = record.sequence;
      holdProof = record;
      continue;
    }
    if (record.event === "opening-link") {
      if (record.phase === "attach") {
        if (edgeState !== undefined) return gap("invalid-dependency", first.incarnation, first.row);
        edgeState = "attached";
      } else if (record.phase === "retain") {
        if (edgeState !== undefined && edgeState !== "attached" || !heldAt && !successfulAt) {
          return gap("invalid-dependency", first.incarnation, first.row);
        }
        // A retained cache entry has its own current proof. Historical
        // physical completion is not a remote retained result.
        if (record.producer !== "browser" && (!holdProof || first.phase === "attach" && heldAt < first.sequence)) {
          return gap("missing-cache-proof", first.incarnation, first.row);
        }
        edgeState = "held";
      } else if (record.phase === "detach") {
        if (edgeState === undefined || edgeState === "detached") return gap("invalid-dependency", first.incarnation, first.row);
        edgeState = "detached";
      } else {
        if (edgeState !== "attached" || Math.max(successfulAt, heldAt) < first.sequence) {
          return gap("invalid-dependency", first.incarnation, first.row);
        }
        edgeState = heldAt > successfulAt ? "held" : "completed";
      }
      continue;
    }
    if (record.event === "opening-retry") {
      if (record.phase === "arm") {
        if (retryArmed || retryWoken || retryDiscarded) return gap("invalid-retry", first.incarnation, first.row);
        retryArmed = record;
      }
      if (record.phase === "discard") retryDiscarded = true;
      if (record.phase === "wake") {
        if (retryWoken || retryArmed?.dueAt !== undefined && record.at < retryArmed.dueAt) {
          return gap("invalid-retry", first.incarnation, first.row);
        }
        retryWoken = record;
        if (retryDiscarded) continue; // An already-run callback can be observed but cannot reopen the attempt.
      }
      if (record.phase === "dispatch") {
        if (retryDiscarded || retryDispatched || !retryWoken || record.row === "FilesRetry" && edgeState === "detached" ||
            retryWoken.reason === "retry-timer" && retryArmed?.dueAt === undefined ||
            !exactRetryDispatch(record, retryWoken, retryArmed, first, cut)) {
          return gap("invalid-retry", first.incarnation, first.row);
        }
        retryDispatched = true;
      }
      state = retryState(record);
      reason = record.reason;
      continue;
    }
    if (record.event !== "opening-op") continue;
    if (discard || end && !["release", "milestone"].includes(record.phase)) return gap("invalid-operation-lifecycle", first.incarnation, first.row);
    if (successful(record)) successfulAt = record.sequence;
    reason = record.reason ?? reason;
    switch (record.phase) {
      case "queue": state = "queued"; break;
      case "acquire":
      case "dispatch":
      case "start":
      case "resume":
        if (record.phase === "start") {
          if (started) return gap("invalid-operation-lifecycle", first.incarnation, first.row);
          started = true;
        }
        state = "active";
        reason = record.reason ?? "dependency-pending";
        break;
      case "suspend": state = "blocked"; reason = record.reason ?? "dependency-pending"; break;
      case "wake": state = "queued"; break;
      case "end":
      case "discard":
        end = record.phase === "end";
        discard = record.phase === "discard";
        result = record.outcome;
        state = result === "failed" || result === "timeout" ? "failed" :
          result === "cancelled" || result === "superseded" ? "cancelled" : "unknown";
        if (result === "superseded" || ["stale", "stale-result", "stale-revision"].includes(record.reason)) current = false;
        reason = record.reason ?? (result === "pending" ? "pending-result" : "dependency-pending");
        break;
    }
  }
  if (edgeState === "detached") {
    // FilesRetry deliberately hands the pending request to a new attempt.
    // Retiring its old edge after that exact dispatch is not a new physical
    // operation or a successful satisfaction of a never-created edge.
    if (first.row === "FilesRetry" && retryDispatched && current && !retryDiscarded &&
        !["cancelled", "superseded"].includes(result)) return { state, reason, current };
    // A caller may leave while its shared operation keeps working.
    return { state: "cancelled", reason: "closed", current: false };
  }
  if (current && edgeState === "completed" && (result === undefined || result === "success")) {
    return { state: "completed", reason: null, current };
  }
  if (current && edgeState === "held") return { state: "held", reason: "already-held", current };
  return { state, reason, current };
}

const matchesDimensions = (record, dimensions) => DIMENSIONS.every(key =>
  record[key] === undefined || dimensions[key] === undefined || record[key] === dimensions[key]);

function retainedContents(link, retained, physical, prefix) {
  const original = prefix.filter(record => record.event === "opening-link" && record.phase === "attach" &&
    samePhysical(record, link) && record.request === link.resource && record.attempt !== undefined &&
    record.sequence < retained.sequence);
  if (original.length !== 1 || retiredLease(prefix, link)) return;
  const [request] = original;
  const witnesses = prefix.filter(record => record.event === "opening-witness" && record.row === "A6" &&
    sameScope(request.scope, record.scope) && record.request === request.request && record.attempt === request.attempt &&
    (record.op === undefined || record.op === link.op) && (record.resource === undefined || record.resource === link.resource) &&
    record.sequence > request.sequence && record.sequence < retained.sequence);
  const [send, receipt, adopt] = witnesses;
  if (witnesses.length !== 3 || send.phase !== "send" || receipt.phase !== "receipt" || adopt.phase !== "adopt" ||
      send.link !== receipt.link || receipt.link !== adopt.link || !sameEpoch(send, receipt) || !sameEpoch(receipt, adopt)) return;
  const end = physical.find(record => record.event === "opening-op" && record.phase === "end" &&
    record.outcome === "success" && record.sequence > adopt.sequence && record.sequence < retained.sequence);
  if (!end || !prefix.some(record => record.event === "opening-link" && record.phase === "satisfy" &&
      sameEdge(request, record) && record.sequence > end.sequence && record.sequence < retained.sequence)) return;
  return [adopt, retained];
}

function retainedSourceEffect(summary, links, physical, records, through) {
  const first = links[0];
  const last = links.at(-1);
  if (!summary.current || !["held", "completed"].includes(summary.state) || !sameEdge(first, last)) return;
  if (first.producer === "browser" && first.row === "A6" && last.phase === "retain") {
    return retainedContents(first, last, physical, records);
  }
  if (first.producer !== "proxy" || first.row !== "P1" || !["retain", "satisfy"].includes(last.phase)) return;
  const hit = physical.findLast(record => record.event === "opening-cache" && record.kind === "metadata" &&
    record.cache === "hit" && record.proof === "metadata-accepted" && record.sequence < last.sequence &&
    (first.phase === "retain" || record.sequence > first.sequence));
  // P1 is a single accepted lookup. An earlier lookup's cache result on the
  // same source is not proof of a new lookup, even if its raw ID looks alike.
  if (!hit || records.some(record => record.event === "opening-link" && record.op === first.op && record.sequence <= through &&
      !sameEdge(first, record))) return;
  return first === last ? [hit, last] : [first, hit, last];
}

function proxyDisposition(claim) {
  return claim.producer === "proxy" && (
    ["P4", "P4.1"].includes(claim.row) && claim.state === "not-released" && claim.reason === "not-reached" ||
    claim.row === "X1" && claim.state === "inapplicable" && claim.reason === "skipped-native");
}

function dispositionMarker(claim, admissions) {
  if (!proxyDisposition(claim) || claim.op === undefined || claim.resource === undefined || claim.request === undefined) return;
  const request = requestKey(claim);
  for (const entry of admissions) {
    if (entry.scopeRequest !== request || entry.accepted === undefined || claim.sequence >= entry.through ||
        claim.sequence <= entry.accepted) continue;
    const marker = entry.records.findLast(record => record.event === "opening-op" && samePhysical(claim, record) &&
      record.phase === "milestone" && record.mark === "branch-selected" &&
      (record.reason === undefined || record.reason === claim.reason) &&
      ["file", "output", "selection", "mapRevision", "pass", "segment"].every(key => record[key] === claim[key]) &&
      record.sequence > entry.accepted && record.sequence < claim.sequence);
    if (marker && !entry.records.some(record => ["opening-state", "opening-link"].includes(record.event) && samePhysical(claim, record) &&
        record.sequence > marker.sequence && record.sequence < claim.sequence &&
        (!sameScope(record.scope, claim.scope) || record.request !== claim.request))) return marker;
  }
}

function transferredFilesEdges(records, cut, gap) {
  const transferred = new Set();
  const pending = records.filter(record => record.event === "opening-link" && record.row === "FilesRetry" &&
    record.phase === "attach" && record.attempt !== undefined && sameScope(record.scope, cut.scope));
  for (const dispatch of records) {
    if (dispatch.producer !== "browser" || dispatch.event !== "opening-retry" || dispatch.row !== "FilesRetry" ||
        dispatch.phase !== "dispatch" || dispatch.attempt !== cut.attempt) continue;
    const prior = pending.filter(link => samePhysical(link, dispatch) && link.sequence < dispatch.sequence &&
      link.attempt !== dispatch.attempt);
    if (prior.length > 1) gap("invalid-retry", dispatch.incarnation, dispatch.row);
    else if (prior.length === 1) transferred.add(prior[0].edge);
  }
  return transferred;
}

function scopedFacts(records, cut, admissions, gap, onlyRow) {
  const observations = [];
  const operations = collectOperations(records, gap);
  const transferred = onlyRow ? new Set() : transferredFilesEdges(records, cut, gap);
  const getThrough = record => {
    if (record.scope !== undefined && !sameScope(record.scope, cut.scope)) return 0;
    if (record.producer === "browser") return record.attempt === cut.attempt ||
      record.event === "opening-link" && record.row === "FilesRetry" && transferred.has(record.edge) ? cut.sequence : 0;
    if (record.scope !== undefined && record.request !== undefined) {
      const id = requestKey(record);
      return Math.max(0, ...admissions.filter(entry => entry.scopeRequest === id).map(entry => entry.through));
    }
    return 0;
  };
  const joined = new Map();
  const edges = new Map();
  for (const record of records) {
    if (!["opening-link", "opening-state", "opening-witness"].includes(record.event)) continue;
    // The full observed prefix owns operation and edge identities even when
    // the caller requests only one remote row. Project only its own facts.
    if (record.event === "opening-link") {
      const all = edges.get(record.edge) ?? [];
      all.push(record);
      edges.set(record.edge, all);
    }
    if (onlyRow && record.row !== onlyRow) continue;
    const through = getThrough(record);
    if (record.event === "opening-witness") {
      const matched = admissions.some(entry => entry.signal?.some(witness => witness.sequence === record.sequence));
      const local = record.producer === "browser" && record.sequence <= cut.sequence && record.attempt === cut.attempt &&
        (through >= record.sequence || record.scope === undefined && record.op !== undefined && record.resource !== undefined);
      if (matched || local) {
        observations.push({ row: record.row, records: [record] });
      }
      continue;
    }
    if (record.event === "opening-state") {
      if (record.sequence <= through) {
        const marker = dispositionMarker(record, admissions);
        observations.push({ row: record.row, records: marker ? [marker, record] : [record], claim: record, marker });
      }
      continue;
    }
    if (record.sequence > through) continue;
    const entry = joined.get(record.edge) ?? { links: [], through };
    entry.links.push(record);
    joined.set(record.edge, entry);
  }
  for (const { links, through } of joined.values()) {
    const first = links[0];
    const operation = operations(first, through);
    if (!operation) continue;
    if (edges.get(first.edge).some(link => link.sequence <= operation.through && (link.op !== first.op || link.row !== first.row ||
      link.resource !== first.resource || !sameScope(first.scope, link.scope) || link.request !== first.request || link.attempt !== first.attempt))) {
      gap("invalid-dependency", first.incarnation, first.row);
      continue;
    }
    const visibleLinks = links.filter(link => link.sequence <= operation.through);
    if (!visibleLinks.length || !operation.records.some(record => ["opening-op", "opening-cache", "opening-retry", "opening-range"].includes(record.event) ||
        record.event === "opening-work" && record.provenance !== "projected") ||
        visibleLinks.some(link => !matchesDimensions(link, operation.dimensions))) continue;
    const summary = operationState(operation.records, visibleLinks, cut, gap);
    if (!summary) continue;
    const applicable = summary.current ? operation.records :
      operation.records.filter(record => record.sequence <= visibleLinks.at(-1).sequence);
    observations.push({
      row: first.row, records: [...applicable, ...visibleLinks], operation: { owner: first.incarnation, op: first.op,
        resource: first.resource, dimensions: operation.dimensions }, summary, first, through: operation.through,
      metadata: retainedSourceEffect(summary, visibleLinks, operation.records, records, operation.through)
    });
  }
  return observations;
}

const FILE_WORK = ["P2", "P3", "P4", "P4.1", "P4.2", "P5", "X1", "ReadQueue", "Merge", "PlanWait"];
const AFTER_FILE_CHOICE = [...FILE_WORK, "A9", "A10", "A12", "A13", "A14", "A15", "A16", "A17", "Webseed"];
const CONNECTED = ["A3", "A4", "A5", "A6", "A8", "A10", "A11", "A12", "P1", ...AFTER_FILE_CHOICE, "Magnet", "FilesRetry"];
const BLOCKERS = new Map([
  ["file-not-chosen", { from: ["A7"], to: AFTER_FILE_CHOICE }],
  ["source-pending", { from: ["A4", "Magnet", "W1"], to: ["A6", "A7", "FilesRetry", ...AFTER_FILE_CHOICE] }],
  ["source-ranges-missing", { from: ["P2", "P4.1", "P4.2"], to: ["A12", ...FILE_WORK] }],
  ["metadata-pending", { from: ["Magnet", "W4"], to: ["A6", "A7", "FilesRetry", ...AFTER_FILE_CHOICE] }],
  ["first-peer-pending", { from: ["W3"], to: ["W3"] }],
  ["contents-pending", { from: ["A6", "FilesRetry"], to: ["A7", "FilesRetry", ...AFTER_FILE_CHOICE] }],
  ["index-missing", { from: ["P4.1", "P5"], to: ["P4", "P4.1", "P4.2", "P5", "Merge"] }],
  ["memory-blocked", { from: ["ReadQueue", "P2", "P4.1", "P5", "X1"], to: FILE_WORK }],
  ["lock-occupied", { from: ["ReadQueue", "P2", "P5", "X1"], to: FILE_WORK }],
  ["permission-prompt", { from: ["A2.4", "A2.4.2", "A2.4.3"], to: CONNECTED }],
  ["permission-denied", { from: ["A2.4.1", "A2.4.4", "A2.4.5"], to: CONNECTED }],
  ["proxy-offline", { from: ["Signal", "A2"], to: CONNECTED }],
  ["no-snapshot", { from: ["A5", "A11", "A12"], to: ["A5", "A11", "P4.2"] }],
  ["pending-result", { from: ["A6", "A12", "P3", "PlanWait", "FilesRetry"], to: ["A6", "A7", "A12", "A15", "P3", "PlanWait", "FilesRetry"] }]
]);

function supportsClaim(claim, observations, cut) {
  const own = observations.filter(item => item.summary?.current && item.first.incarnation === claim.incarnation &&
    item.row === claim.row && (claim.op === undefined || claim.op === item.first.op) &&
    (claim.request === undefined || claim.request === item.first.request) &&
    matchesDimensions(claim, item.operation.dimensions) && item.first.sequence < claim.sequence && claim.sequence <= item.through &&
    item.records.some(record => record.event !== "opening-link" && record.sequence < claim.sequence));
  if (["held", "completed"].includes(claim.state)) {
    return own.some(item => item.summary.state === claim.state && item.records.some(record =>
      (record.phase === "satisfy" || record.phase === "retain") && record.sequence < claim.sequence));
  }
  if (["inapplicable", "off-path"].includes(claim.state)) {
    return own.some(item => item.records.some(record => record.event === "opening-op" && record.sequence < claim.sequence &&
      record.reason === claim.reason && (record.mark === "branch-selected" || record.outcome === "skipped")));
  }
  if (["active", "queued", "failed", "cancelled"].includes(claim.state)) {
    return own.some(item => item.summary.state === claim.state &&
      item.records.some(record => record.reason === claim.reason && record.sequence < claim.sequence));
  }
  if (own.some(item => item.records.some(record => record.sequence < claim.sequence && record.reason === claim.reason &&
      (record.event !== "opening-work" || record.provenance !== "projected")))) return true;
  const prerequisite = BLOCKERS.get(claim.reason);
  if (claim.producer === "browser" && ["not-reached", "dependency-pending"].includes(claim.reason) &&
      (FILE_WORK.includes(claim.row) || ["P1", "W1", "W2", "W3", "W4", "W5", "W6"].includes(claim.row))) {
    // File choice and plan work can block file owners, but not startup
    // of a worker source already dispatched ahead of the choice.
    const prerequisites = FILE_WORK.includes(claim.row)
      ? ["A2", "A4", "A6", "A7", "A10", "A12", "Magnet", "FilesRetry", "PlanWait", "Recovery"]
      : ["A2", "A4", "A10", "Recovery"];
    return observations.some(item => item.summary?.current && item.first.incarnation === claim.incarnation &&
      prerequisites.includes(item.row) &&
      ["active", "queued", "blocked"].includes(item.summary.state) && item.first.sequence < claim.sequence &&
      item.records.some(record => record.event === "opening-op" && ["dispatch", "start", "queue", "suspend"].includes(record.phase) &&
        record.sequence < claim.sequence));
  }
  if (claim.producer === "browser" && ["route-not-used", "not-required"].includes(claim.reason) && cut.kind === "no-plan" &&
      ["P2", "P3", "P4", "P4.1", "P5", "X1"].includes(claim.row)) {
    const browser = observations.flatMap(candidate => candidate.records).filter(record => record.producer === "browser");
    return observations.some(item => directSuccess(item, browser, cut, claim.sequence));
  }
  if (prerequisite?.to.includes(claim.row)) {
    // A local statement of a remote blocker cannot use an inaccessible
    // remote service log as its witness.
    return observations.some(item => item.summary?.current && item.first.incarnation === claim.incarnation &&
      prerequisite.from.includes(item.row) && ["blocked", "active", "queued", "unknown", "not-released"].includes(item.summary.state) &&
      item.records.some(record => record.sequence < claim.sequence &&
        (record.reason === claim.reason || claim.reason === "file-not-chosen" &&
          record.phase === "suspend" && record.reason === "external-choice")));
  }
  return claim.row === "A15" && claim.reason === "not-reached" && claim.state === "not-released" &&
    ["intent", "early", "first-dispatch", "first-progress", "plan"].includes(cut.kind) &&
    !observations.some(item => item.summary?.current && item.row === "A15");
}

function currentOperation(candidate, others) {
  if (!candidate.summary?.current) return false;
  const stamp = candidate.operation.dimensions;
  if (stamp.mapRevision === undefined && stamp.pass === undefined) return true;
  // Pass numbers are comparable only on this owner's same physical selection.
  return !others.some(later => later !== candidate && later.summary?.current && later.first.incarnation === candidate.first.incarnation &&
    later.first.sequence > candidate.first.sequence && ["resource", "file", "output", "selection", "segment"].every(key =>
      later.operation.dimensions[key] === stamp[key]) &&
    ["mapRevision", "pass"].some(key => later.operation.dimensions[key] !== undefined && later.operation.dimensions[key] !== stamp[key]));
}

const sameDemandOperation = (claim, item) => item.summary?.current && samePhysical(claim, item.first) &&
  sameScope(claim.scope, item.first.scope) && claim.request === item.first.request && claim.attempt === item.first.attempt &&
  item.first.sequence < claim.sequence && claim.sequence <= item.through &&
  DIMENSIONS.every(key => claim[key] === undefined || claim[key] === item.operation.dimensions[key]);

function workerWait(claim) {
  return claim.producer === "worker" && claim.state === "blocked" && (
    claim.row === "W3" && claim.reason === "first-peer-pending" || claim.row === "W4" && claim.reason === "metadata-pending");
}

function workerDisposition(claim) {
  return claim.producer === "worker" && (claim.row === "W3" && claim.state === "unknown" && claim.reason === "no-snapshot" ||
    claim.row === "W5" && claim.state === "inapplicable" && claim.reason === "skipped-native");
}

function physicalWork(item) {
  return item.records.some(record => record.event === "opening-range" ||
    record.event === "opening-cache" || record.event === "opening-retry" ||
    record.event === "opening-work" && ["measured", "derived"].includes(record.provenance) ||
    record.event === "opening-op" && (successful(record) || ["queue", "acquire", "dispatch", "start", "suspend", "wake", "resume"].includes(record.phase)));
}

function supportedWorkerDisposition(claim, item) {
  if (!sameDemandOperation(claim, item) || physicalWork(item)) return false;
  return item.records.some(record => record.sequence < claim.sequence && (
    record.event === "opening-op" && (
      claim.row === "W3" && record.phase === "milestone" && record.reason === "already-held" ||
      record.reason === claim.reason && (record.mark === "branch-selected" || record.outcome === "skipped")) ||
    claim.row === "W5" && record.event === "opening-work" && record.provenance === "inapplicable" && record.reason === claim.reason));
}

function completedWorkerWait(claim, item) {
  return sameDemandOperation(claim, item) && ["completed", "held"].includes(item.summary.state) &&
    item.records.some(record => record.sequence > claim.sequence && (successful(record) ||
      record.event === "opening-cache" && record.cache === "hit")) &&
    item.records.some(record => record.event === "opening-link" && record.sequence > claim.sequence &&
      ["satisfy", "retain"].includes(record.phase));
}

const DISPOSITION_ROWS = ["P4", "P4.1", "X1"];
const DIRECT_BYPASS = ["P2", "P3", "P4", "P4.1", "P5", "X1"];
const WORKER_SNAPSHOTS = ["W2", "W3", "W4", "W5"];

function logicalProxyBranch(item) {
  return item.first?.producer === "proxy" && DISPOSITION_ROWS.includes(item.row) && !physicalWork(item) &&
    item.records.some(record => record.event === "opening-op" && record.mark === "branch-selected");
}

function proxyPhysicalWork(item) {
  return item.first.producer === "proxy" && (physicalWork(item) || !logicalProxyBranch(item) && item.records.some(record =>
    record.event === "opening-op" && (record.phase === "demand" || record.mark === "publish-partial")));
}

const STATUS_ORDER = ["blocked", "queued", "active", "not-released", "unknown", "failed", "cancelled", "off-path", "inapplicable", "held", "completed"];

function rowProjection(cut, items, all, row, gap, metadata, direct, rejectedPlan, pending) {
  const operations = items.filter(item => !logicalProxyBranch(item));
  const current = operations.filter(item => currentOperation(item, operations));
  const distinct = new Map();
  for (const item of current) {
    const key = JSON.stringify([item.operation.owner, item.operation.op]);
    if (!distinct.has(key) || distinct.get(key).first.sequence < item.first.sequence) distinct.set(key, item);
  }
  const qualifying = items.filter(item => {
    const claim = item.claim;
    if (!claim) return false;
    if (proxyDisposition(claim)) return item.marker !== undefined;
    if (workerDisposition(claim)) return current.some(op => supportedWorkerDisposition(claim, op));
    if (workerWait(claim)) return current.some(op => sameDemandOperation(claim, op) && op.records.some(record =>
      record.sequence < claim.sequence && record.event !== "opening-link" && record.reason === claim.reason));
    return supportsClaim(claim, all, cut);
  });
  const proxyBranches = qualifying.filter(item => item.marker !== undefined);
  const realProxyWork = DISPOSITION_ROWS.includes(row) && current.some(proxyPhysicalWork);
  const directCompetingWork = direct.length > 0 && current.some(proxyPhysicalWork);
  // Keep the earlier claim among the facts, but do not let an old negative
  // disposition or a skipped logical operation take the place of real work.
  const relevantOperations = [...distinct.values()].filter(item =>
    !qualifying.some(({ claim }) => workerDisposition(claim) && supportedWorkerDisposition(claim, item)));
  const relevantClaims = qualifying.filter(item => {
    const claim = item.claim;
    if (workerWait(claim) && current.some(op => completedWorkerWait(claim, op))) return false;
    if ((realProxyWork || directCompetingWork) && (item.marker !== undefined || claim.producer === "browser" &&
        ["not-released", "unknown", "blocked"].includes(claim.state))) return false;
    if (proxyBranches.length && claim.producer === "browser" && ["not-released", "unknown", "blocked"].includes(claim.state)) return false;
    return true;
  });
  const choices = [
    ...relevantOperations.map(item => ({ ...item.summary, row: item.first })),
    ...relevantClaims.map(item => ({ state: item.claim.state, reason: item.claim.reason, row: item.claim }))
  ];
  // A metadata answer exposes its effect, not a worker clock or a worker
  // operation. A matching current worker observation takes precedence.
  const eligible = metadata.length ? choices.filter(choice => choice.row.producer === "worker") : choices;
  const fromMetadata = metadata.length > 0 && eligible.length === 0;
  // The chosen direct route bypasses its proxy prerequisites, not work which
  // a separate accepted demand really released. The latter remains visible.
  const fromDirect = direct.length > 0 && !directCompetingWork;
  const newestByOwner = new Map();
  for (const choice of eligible) {
    const previous = newestByOwner.get(choice.row.incarnation);
    if (!previous || STATUS_ORDER.indexOf(choice.state) < STATUS_ORDER.indexOf(previous.state) ||
        choice.state === previous.state && choice.row.sequence > previous.row.sequence) {
      newestByOwner.set(choice.row.incarnation, choice);
    }
  }
  const observedSelection = fromDirect ? { state: "off-path", reason: "route-not-used" } :
    fromMetadata ? row === "W4" ? { state: "held", reason: "already-held" } :
    { state: "unknown", reason: "no-snapshot" } : [...newestByOwner.values()].sort((a, b) =>
      STATUS_ORDER.indexOf(a.state) - STATUS_ORDER.indexOf(b.state) || byOwner(a.row, b.row))[0];
  const fromRejection = !observedSelection && rejectedPlan !== undefined;
  const fromPending = !observedSelection && !fromRejection && pending !== undefined;
  const selected = fromRejection ? { state: "unknown", reason: PLAN_INTAKE_REJECTION } :
    fromPending ? { state: "unknown", reason: pending.reason } : observedSelection;
  if (selected === undefined) gap("missing-row-evidence", undefined, row);
  const records = new Map();
  const physical = new Map();
  const historical = items.filter(item => item.summary && !item.summary.current);
  const facts = fromMetadata ? [{ records: metadata }] :
    [...current, ...historical, ...qualifying, ...items.filter(item => !item.summary && !item.claim),
      ...(fromDirect ? [{ records: direct }] : []), ...(fromRejection ? [{ records: rejectedPlan }] : []),
      ...(fromPending ? [{ records: pending.records }] : [])];
  for (const item of facts) {
    const op = item.operation;
    const key = op ? JSON.stringify([op.owner, op.op]) : undefined;
    if (op && !physical.has(key)) physical.set(key, { owner: op.owner, op: op.op, resource: op.resource, records: new Set() });
    for (const record of item.records) {
      records.set(JSON.stringify([record.incarnation, record.sequence]), record);
      if (op) physical.get(key).records.add(record);
    }
  }
  const ordered = [...records.values()].sort(byOwner);
  return {
    state: selected?.state ?? "unknown",
    reason: selected === undefined ? "not-observed" : selected.reason,
    ownerFacts: ordered.filter(record => record.producer !== "browser" || record.event !== "opening-state" ||
      ownsOpeningRow(record.producer, record.row)),
    browserFacts: ordered.filter(record => record.producer === "browser"),
    operations: [...physical.values()].sort((a, b) => a.owner.localeCompare(b.owner) || a.op.localeCompare(b.op)).map(op =>
      ({ ...op, records: [...op.records].sort(bySequence) }))
  };
}

function pendingBrowserOperation(item, row) {
  return item.row === row && item.summary?.current && ["not-released", "queued", "active", "blocked"].includes(item.summary.state) &&
    item.first.producer === "browser" && item.first.phase === "attach" && item.first.request !== undefined &&
    !item.records.some(record => successful(record) || record.event === "opening-op" && ["end", "discard"].includes(record.phase));
}

function operationMarkers(item, phase) {
  return item.records.filter(record => record.event === "opening-op" && record.phase === phase);
}

function markerBeforeAttach(item, phase) {
  return operationMarkers(item, phase).some(record => samePhysical(item.first, record) && record.sequence < item.first.sequence);
}

function matchesPendingDispatch(item, send) {
  const [dispatch, extra] = operationMarkers(item, "dispatch");
  if (!dispatch) return send === undefined;
  return !extra && send !== undefined && samePhysical(item.first, dispatch) && samePhysical(item.first, send) &&
    item.first.sequence < dispatch.sequence && dispatch.sequence < send.sequence;
}

function pendingRegistration(observed, send) {
  const registrations = observed.filter(item => pendingBrowserOperation(item, "A4") && item.first.request === send.request);
  const [registration] = registrations;
  if (registrations.length !== 1 || !markerBeforeAttach(registration, "demand") || !matchesPendingDispatch(registration, send)) return;
  return { reason: "no-snapshot", records: [...registration.records, send] };
}

function pendingPlan(observed, requests, stats) {
  const plans = observed.filter(item => pendingBrowserOperation(item, "A12") && item.first.request !== stats.send.request);
  const waits = observed.filter(item => pendingBrowserOperation(item, "PlanWait"));
  const pairs = plans.flatMap(plan => waits.filter(wait => wait.first.request === plan.first.request).map(wait => [plan, wait]));
  if (pairs.length !== 1) return;
  const [[plan, wait]] = pairs;
  if (!markerBeforeAttach(plan, "demand") || !markerBeforeAttach(wait, "suspend")) return;
  const matching = [...requests.values()].filter(request => request.records.some(record => record.request === plan.first.request));
  const [request] = matching;
  if (matching.length > 1 || request && (request.broken || request.adopt || request.reject ||
    !request.records.every(record => samePhysical(plan.first, record))) || !matchesPendingDispatch(plan, request?.send)) return;
  // This is the browser's pending dependency, not proof that the remote
  // file owners have begun or have not begun. Any exact owner work wins.
  return { reason: "dependency-pending", records: [...plan.records, ...wait.records, ...(request?.send ? [request.send] : []),
    ...stats.records, ...(stats.rejectedStats ?? [])] };
}

function earlyAcquisition(item) {
  if (!item.summary?.current) return false;
  if (["A2", "A7", "A10", "Magnet", "Recovery", "Webseed"].includes(item.row)) return true;
  // A preconnected channel can be adopted before the current action's A2
  // envelope exists. Its exact link and physical start prove that work.
  return ["A2.2m", "A2.2c"].includes(item.row) && ["active", "held", "completed"].includes(item.summary.state) &&
    item.records.some(record => record.event === "opening-op" && record.phase === "start");
}

function directSuccess(item, browser, cut, through = cut.sequence) {
  if (!["A17", "Webseed"].includes(item.row) || !item.summary?.current || item.summary.state !== "completed" ||
      item.first.producer !== "browser" || cut.link === undefined) return;
  const success = item.records.findLast(record => successful(record) && record.sequence < through);
  const settlement = item.records.findLast(record => record.event === "opening-link" && record.phase === "satisfy" &&
    record.sequence < through && sameEdge(item.first, record));
  if (!success || !settlement || success.sequence > settlement.sequence) return;
  const witnesses = browser.filter(record => record.event === "opening-witness" && record.phase === "adopt" &&
    record.producer === "browser" && samePhysical(item.first, record) && record.attempt === cut.attempt && record.link === cut.link &&
    (record.scope === undefined || sameScope(record.scope, cut.scope)) && comparable(record, item.first, ["request"]) &&
    (cut.request === undefined || record.request === cut.request) && record.sequence > success.sequence && record.sequence < through);
  if (witnesses.length === 1) return [item.first, success, settlement, witnesses[0]];
}

/**
 * Reconstruct an exact, live prefix. No close marker is required, and no
 * information emitted after a witnessed watermark is borrowed to close a row.
 */
export function reconstructOpeningCut(records, options) {
  const { page, action, revision, attempt, kind, sequence: atSequence, expectedAtomIds } = options ?? {};
  const gaps = new Map();
  const rows = {};
  const gap = (reason, owner, row) => {
    const entry = { reason, ...(owner === undefined ? {} : { owner }), ...(row === undefined ? {} : { row }) };
    gaps.set(JSON.stringify(entry), entry);
  };
  const finish = cut => ({
    cut, coverage: gaps.size === 0, gaps: [...gaps.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, item]) => item), rows
  });
  if (typeof records?.[Symbol.iterator] !== "function" || !Array.isArray(expectedAtomIds) || !expectedAtomIds.length ||
      expectedAtomIds.some(row => !ROWS.has(row)) ||
      !isOpeningId(page) || !isOpeningId(action) || !Number.isSafeInteger(revision) || revision < 0 ||
      !isOpeningId(attempt) || !OPENING_CUT_KINDS.includes(kind) || atSequence !== undefined && !sequence(atSequence)) {
    gap("invalid-cut-selector");
    return finish(null);
  }
  const streams = indexTape(records);
  const browserStream = streams.get(page);
  const cuts = candidates(browserStream).filter(record => record.event === "opening-cut" && record.kind === kind &&
    record.scope.action === action && record.scope.revision === revision && record.attempt === attempt &&
    (atSequence === undefined || record.sequence === atSequence));
  if (cuts.length !== 1) {
    gap(cuts.length > 1 ? "ambiguous-cut" : "missing-cut", page);
    return finish(null);
  }
  const [cut] = cuts;
  const browser = readPrefix(browserStream, cut.sequence, reason => gap(reason, page));
  if (!browser) return finish(cut);
  if (!cutOrigin(browser, cut)) {
    gap("unverified-origin", page);
    return finish(cut);
  }
  const requests = browserRequests(browser, cut, gap);
  const observed = scopedFacts(browser, cut, [], gap);
  if (cut.kind === "early" && !observed.some(earlyAcquisition)) {
    gap("missing-cut-witness", page);
  }
  let direct = [];
  if (cut.kind === "no-plan") {
    const accepted = new Map();
    for (const item of observed) {
      const proof = directSuccess(item, browser, cut);
      if (proof) accepted.set(JSON.stringify([item.first.row, item.first.op, item.first.resource]), proof);
    }
    if (accepted.size !== 1) gap("missing-cut-witness", page);
    else direct = [...accepted.values()][0].concat(cut);
  }
  // Shared rows normally use browser evidence. With no current local
  // PlanWait, the selected plan's exact remote bracket can supply just that row.
  const remote = expectedAtomIds.some(row => !ownsOpeningRow("browser", row));
  const onlyPlanWait = !remote && cut.kind === "plan" && expectedAtomIds.includes("PlanWait") &&
    !observed.some(item => item.row === "PlanWait" && (item.summary?.current || item.claim && supportsClaim(item.claim, observed, cut)));
  if (remote || onlyPlanWait) {
    for (const entries of causalPrefixes(streams, browser, observed, requests, cut, expectedAtomIds, gap, onlyPlanWait).values()) {
      const latest = entries.reduce((a, b) => a.through >= b.through ? a : b);
      observed.push(...scopedFacts(latest.records, cut, entries, gap, onlyPlanWait ? "PlanWait" : undefined));
    }
    for (const request of requests.values()) {
      if (request.remoteRow !== undefined) observed.push({ row: request.remoteRow, records: [request.adopt] });
    }
  }
  const metadata = observed.flatMap(item => item.metadata ?? []);
  const rejectedPlan = [...requests.values()].find(request => request.rejectedPlan)?.rejectedPlan;
  const selected = [...requests.values()].find(request => request.selected);
  const workerPending = cut.kind === "first-dispatch" && selected?.send.row === "A4" ? pendingRegistration(observed, selected.send) : undefined;
  const filePending = selected && selectedStats(selected, cut) ? pendingPlan(observed, requests, selected) : undefined;
  for (const row of new Set(expectedAtomIds)) {
    rows[row] = rowProjection(cut, observed.filter(item => item.row === row), observed, row, gap,
      WORKER_SNAPSHOTS.includes(row) ? metadata : [], DIRECT_BYPASS.includes(row) ? direct : [],
      DIRECT_BYPASS.includes(row) ? rejectedPlan : undefined,
      WORKER_SNAPSHOTS.includes(row) ? workerPending : DIRECT_BYPASS.includes(row) ? filePending : undefined);
  }
  return finish(cut);
}
