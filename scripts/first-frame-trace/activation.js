import { currentOccurrenceScope, scoped, slot } from "./action.js";
import { isFrameScopeQuery } from "./inventory.js";

const words = text => text.split(" ");
const first = (after, ...keys) => keys.map(key => after.get(key)).find(Boolean);
const ready = record => record.outcome === "success" || ["ready", "ack", "satisfy"].includes(record.phase);
const known = value => value !== undefined && value !== "unknown";

// These are adoption/decision witnesses, not the boundary being audited.
// An unobserved decision is not evidence that a branch was bypassed.
const predecessors = new Map([
  ["A0.2", "A1"], ["A1", "A4"], ["A2", "A3 A4 A9 A10"],
  ["A2.1", "A2.2"], ["A2.2.1", "A2.2.2 A2.2.3"], ["A2.2.2", "A2.2.3 A2.2.4"],
  ["A2.2.3", "A2.2.4"], ["A2.2.5", "A2.2m A2.2c"], ["A2.2m", "A2.J"], ["A2.2c", "A2.J"],
  ["A3", "A3r"], ["A3r", "A9r"], ["A4", "A6 A12"], ["A5", "A11"], ["A6", "FileChoice"],
  ["A8", "A10"], ["A9", "A9r"], ["A10", "A12"], ["A12", "A15 B1"], ["A15", "B1"],
  ["P1", "A6 W1"], ["P2", "P3 P5"], ["P3", "A12"], ["P4", "P4.1 Merge"], ["P4.1", "Merge"],
  ["P6.v", "P7.v"], ["P6.a", "P7.a"], ["P7.v", "P8.v"], ["P7.a", "P8.a"],
  ["P8.v", "F1.v"], ["P8.a", "F1.a"], ["F1.v", "F2.v"], ["F1.a", "F2.a"],
  ["F2.v", "P11.v"], ["F2.a", "P11.a"], ["W1", "W2 W5"], ["W2", "W3"], ["W6", "W9"], ["W8", "W9"],
  // The retired SessionRetry timer could only follow a refused B1 allocation:
  // server's published pre-#574 torrent-session.js (parent of 86bf4165).
  // A historical timer is admissible but is not its missing allocation.
  ["B1", "B4.alloc SessionRetry"], ["B3", "PlaylistRetry"], ["B5", "B6.v"], ["B8.v", "B12.v"],
  ["B8.a", "B12.a"], ["B9", "B10.v B10.a B12.v B12.a"], ["P12.v", "B7.v"], ["P12.a", "B7.a"],
  ["AudioList", "B6.a.p"], ["C1", "C4"], ["C1.1", "C1.2"], ["C1.2", "C1.3"], ["C4", "C5"],
  ["S1.1", "B4.seek S1.4"], ["S1.4", "S2.7"], ["S2.1", "S2.2"], ["S2.2", "S2.4 S2.7"],
  ["SubPackets", "SubCues"], ["SubCues", "SubDelivery"], ["Present", "Confirm"], ["Confirm", "Outcome"]
].map(([key, witnesses]) => [key, words(witnesses)]));

const audioOnly = new Set(words("B6.a.p B6.a.i B7.a B8.a B10.a B12.a P12.a P13.a P6.a P7.a P8.a P11.a F1.a F2.a AudioClock"));
const seekRequests = new Set(words("S1.5 B4.seek S1.6 S2.1 S2.2 S2.3 S2.4 S2.5 S2.6 S2.7 SeekSupply SeekHold"));
const subtitles = new Set(words("C3 SubPackets SubCues SubDelivery SubVeto"));
const frame = new Set(words("C6 C7 Present Confirm Outcome"));
const heldPicture = new Set(words("B7.v B8.v B12.v"));

function resolvedBuffer(entry, bySlot, entries, selected) {
  const { record } = entry;
  if (record.event !== "delivery-range" || record.phase !== "retained" || record.targetPosition === undefined ||
    known(selected.setup.targetSeconds) && selected.setup.targetSeconds !== record.targetPosition ||
    !record.ranges.some(([lower, upper]) => lower <= record.targetPosition && record.targetPosition < upper)) return null;
  const before = entries.filter(({ record: fact }) => fact.incarnation === record.incarnation && fact.sequence < record.sequence && fact.buffer === record.buffer);
  const witness = before.findLast(({ record: fact }) => fact.event === "delivery-edge" && fact.kind === "buffer-attached" &&
    fact.op === record.op && fact.scope?.action === selected.action && fact.scope.revision === record.scope.revision &&
    fact.scope.generation === record.scope.generation && fact.item === record.item);
  const prior = witness?.record.predecessor;
  if (!prior || prior.owner !== record.incarnation || prior.sequence >= witness.record.sequence) return null;
  const trace = [witness, entry];
  let reference = prior;
  let ceiling = witness.record.sequence;
  let created = null;
  while (reference && reference.owner === record.incarnation && reference.sequence < ceiling) {
    const found = bySlot.get(slot(reference.owner, reference.sequence));
    const held = found?.record;
    if (!held || held.op !== reference.op || held.phase !== reference.phase ||
      held.buffer !== record.buffer || held.player !== record.player || held.selection !== record.selection ||
      held.outcome !== "success") return null;
    trace.unshift(found);
    if (held.kind === "buffer-created") {
      created = held;
      break;
    }
    if (held.kind !== "buffer-attached" || held.item !== record.item || held.track !== record.track) return null;
    ceiling = held.sequence;
    reference = held.predecessor;
  }
  if (!created || witness.record.outcome !== "success" ||
    before.some(({ record: fact }) => fact.sequence > created.sequence && fact.kind === "buffer-retired")) return null;
  for (let sequence = created.sequence; sequence <= record.sequence; sequence++) {
    const fact = bySlot.get(slot(record.incarnation, sequence))?.record;
    if (!fact || ["loss", "discontinuity"].includes(fact.event)) return null;
  }
  return { entries: trace, witness };
}

const same = (left, right, fields) => fields.every(key => left?.[key] === right?.[key]);
const ownerScope = ["page", "action", "revision", "consumer"];
const deliveryScope = [...ownerScope, "generation", "seekId"];

function frameQueries(active, clockWitnesses = false) {
  const byRequest = new Map();
  for (const entry of active) {
    const { record } = entry;
    if (!isFrameScopeQuery(record)) continue;
    const queries = byRequest.get(record.request) ?? [];
    queries.push(entry);
    byRequest.set(record.request, queries);
  }
  const observations = new Map();
  for (const entry of active) {
    const { record } = entry;
    if (record.event !== "clock" || record.producer !== "browser") continue;
    const observed = observations.get(record.request) ?? [];
    observed.push(entry);
    observations.set(record.request, observed);
  }
  return [...byRequest.values()].map(queries => {
    const query = queries[0];
    const record = query.record;
    // The released request producer binds frameScope to its exact transport
    // request. The clock callback holds that same captured context; neither
    // response time nor a later reused action string can provide the join.
    const candidates = (observations.get(record.request) ?? []).filter(({ record: answer }) =>
      answer.incarnation === record.incarnation && answer.sequence > record.sequence &&
      same(answer, record, ["page", "action", "revision", "request", "seekId"]) &&
      (!clockWitnesses || answer.consumer !== undefined && answer.consumer === record.consumer) &&
      !["stale-revision", "request-mismatch"].includes(answer.reason) &&
      (answer.sentAt === undefined || answer.sentAt >= record.at) &&
      (answer.receiptAt === undefined || answer.receiptAt <= (answer.observedAt ?? answer.at)));
    const conflicting = queries.length !== 1 || candidates.length > 1;
    return { query, queries, candidates, answer: !conflicting && candidates.length === 1 ? candidates[0] : null, conflicting };
  });
}

// Independent C2 adoption inside the allocation's exact owner-local
// lifetime is the changed-position decision. A B4.alloc stage cannot be
// the only witness that its own disappearance is a gap.
function allocatedPosition(entries, bySlot, selected, lifecycle) {
  // The released browser allocates only after the current viewing seek
  // answer; its B1 dispatch names that exact B4.alloc terminal. A deleted
  // target does not erase the independent obligation. Never assign the
  // allocation request/attempt to the preceding operation by inference.
  const browser = entries.filter(({ record }) => record.producer === "browser" &&
    record.row === "B1" && record.kind === "allocation" && record.phase === "dispatch" &&
    scoped(record, selected) && currentOccurrenceScope({ ...record.scope, attempt: record.attempt }, lifecycle.scope) &&
    record.predecessor?.owner === record.incarnation && record.predecessor.phase === "end" &&
    record.predecessor.sequence < record.sequence);
  const browserAnchors = new Map();
  for (const witness of browser) {
    const { record } = witness;
    const predecessor = record.predecessor;
    const target = bySlot.get(slot(predecessor.owner, predecessor.sequence))?.record;
    // The slot may contain a surviving unrelated record after deletion.
    // The exact pointer still names the distinct missing seek answer.
    if (target?.op === predecessor.op && (target.event !== "delivery-edge" ||
      target.row !== "B4.alloc" || target.kind !== "allocation-seek" || target.phase !== "end" ||
      !same(target.scope, record.scope, deliveryScope))) continue;

    const identity = { ...record.scope, owner: predecessor.owner, op: predecessor.op };
    const exact = JSON.stringify([predecessor.owner, predecessor.sequence, predecessor.op, ...deliveryScope.map(field => record.scope[field])]);
    if (!browserAnchors.has(exact)) browserAnchors.set(exact, { witness, identity, changed: true });
  }
  if (browserAnchors.size === 1) return browserAnchors.values().next().value;
  if (browserAnchors.size > 1) return null;

  const groups = new Map();
  for (const entry of entries) {
    const { record } = entry;
    if (!scoped(record, selected) || record.scope?.revision !== lifecycle.scope.revision || record.producer !== "proxy" ||
      record.event !== "delivery-edge") continue;
    const group = groups.get(record.incarnation) ?? [];
    group.push(entry);
    groups.set(record.incarnation, group);
  }
  const independent = [];
  const scopeKey = (scope, fields) => JSON.stringify(fields.map(key => scope[key]));
  for (const group of groups.values()) {
    const allocations = new Map();
    const seen = new Set();
    for (const entry of group.sort((a, b) => a.record.sequence - b.record.sequence)) {
      const { record } = entry;
      const scopeId = scopeKey(record.scope, ownerScope);
      const live = allocations.get(scopeId) ?? new Map();
      allocations.set(scopeId, live);
      if (record.row === "B1") {
        const id = JSON.stringify([record.op, record.request, scopeKey(record.scope, deliveryScope)]);
        if (record.kind === "allocation" && record.phase === "begin") {
          if (seen.has(id)) { live.delete(id); continue; }
          seen.add(id);
          live.set(id, { start: entry, adopted: [] });
        } else if (record.phase === "end" && ["allocation", "output-new", "output-reused", "output-joined"].includes(record.kind)) {
          const allocation = live.get(id);
          live.delete(id);
          if (allocation && record.outcome === "success") independent.push(...allocation.adopted);
        }
        continue;
      }
      if (record.row !== "C2" || record.kind !== "report-adopted" || record.phase !== "end" || record.outcome !== "success" ||
        live.size !== 1) continue;
      const [allocation] = live.values();
      const original = allocation.start.record;
      const prior = record.predecessor;
      const receipt = prior && bySlot.get(slot(prior.owner, prior.sequence));
      const received = receipt?.record;
      if (!received || received.incarnation !== record.incarnation || received.sequence >= record.sequence ||
        received.sequence <= original.sequence || received.row !== "C2" || received.kind !== "replica-wire" ||
        received.phase !== "receive" || received.op !== prior.op || received.phase !== prior.phase ||
        received.op !== record.op || !same(received.scope, record.scope, deliveryScope) ||
        !same(received, record, ["wire", "association", "lane", "consumer"])) continue;
      allocation.adopted.push({ witness: entry, identity: { ...record.scope, owner: record.incarnation, request: original.request },
        changed: !same(record.scope, original.scope, ["generation", "seekId"]) });
    }
  }
  if (independent.length === 1) return independent[0];
  return null;
}

export function buildDecisions(entries, selected, lifecycle, marker, focused, { clockWitnesses = false, playlistRetention = false } = {}) {
  const { scope } = lifecycle;
  const active = entries.filter(({ record }) => scoped(record, selected) &&

    currentOccurrenceScope(record.scope ? { ...record.scope, attempt: record.attempt } : record, scope));
  const index = new Map(entries.map(entry => [slot(entry.record.incarnation, entry.record.sequence), entry]));
  const adopted = new Map();
  for (const entry of active) {
    const { record } = entry;
    if (record.kind !== "playlist-retained" && record.row !== undefined && (record.event === "opening-witness" && record.phase === "adopt" ||
      ["opening-link", "delivery-edge"].includes(record.event) && ready(record))) adopted.set(record.row, entry);
  }
  const audio = active.findLast(({ record }) => record.event === "delivery-edge" && record.row === "AudioList" &&
    record.kind === "inventory" && known(record.audioState));
  let playlistAudio = null;
  if (playlistRetention) for (const entry of active) {
    const { record } = entry;
    if (record.event !== "delivery-edge" || record.row !== "AudioList" || record.kind !== "inventory" ||
      record.producer !== "browser" || record.incarnation !== selected.page) continue;
    if (record.phase === "end" && record.outcome === "success") playlistAudio = entry;
    else if (record.phase === "observe" && record.audioState === "unknown" && record.reason === "audio-unknown" &&
      (record.player === undefined || !playlistAudio || record.player === playlistAudio.record.player)) playlistAudio = entry;
  }
  const parsed = first(adopted, "A0.2", "A1");
  const sourceNamed = active.findLast(({ record }) => record.event === "identity" && record.source !== undefined);
  const source = active.findLast(({ record }) => record.event === "identity" && record.source !== undefined && record.file !== undefined);
  const request = active.findLast(({ record }) => record.event === "identity" && record.seekId != null && record.request !== undefined);
  const noFile = first(adopted, "Magnet");
  const direct = (selected.setup.route === "webseed" ? first(adopted, "Webseed") : null) ??
    (selected.setup.route === "direct" ? first(adopted, "A17") : null);
  const buffer = selected.kind === "seek" ? active.map(entry => resolvedBuffer(entry, index, entries, selected)).find(Boolean) : null;
  const excluded = new Map();
  for (const observation of focused) {
    if (observation.event !== "opening-cut" || observation.marker.scope.revision !== scope.revision) continue;
    for (const [key, fact] of Object.entries(observation.proof.rows)) {
      if (!["off-path", "inapplicable"].includes(fact.state)) continue;
      const locators = [...fact.ownerFacts, ...fact.browserFacts]
        .map(record => index.get(slot(record.incarnation, record.sequence))).filter(Boolean);
      // A local explicit no-work branch is independently authorized only
      // by the same no-plan cut's witnessed successful selected route.
      const routeRow = direct?.record.row;
      const route = routeRow && observation.proof.rows[routeRow];
      const routeWitness = observation.marker.kind === "no-plan" && direct && route?.state === "completed" &&
        direct.record.link === observation.marker.link && direct.record.attempt === observation.marker.attempt &&
        route.operations?.some(op => op.owner === direct.record.incarnation && op.op === direct.record.op && op.resource === direct.record.resource) &&
        fact.reason === "route-not-used" && locators.some(({ record }) => record.event === "opening-op" && record.mark === "branch-selected" && record.reason === "route-not-used");
      if (routeWitness) excluded.set(key, { witness: direct, reason: "verified-native-route-disposition" });
      else if (locators.some(({ record }) => record.row !== key && record.event !== "opening-cut")) {
        excluded.set(key, { witness: locators[0], reason: fact.reason ?? "verified-off-path" });
      }
    }
  }
  const terminal = marker === null || marker.kind === "terminal" ? lifecycle.end : null;
  const queries = frameQueries(active, clockWitnesses);
  const poll = active.find(({ record }) => record.event === "delivery-edge" && record.row === "B2" &&
    record.kind === "progress-poll" && record.phase === "dispatch" && record.producer === "browser" &&
    queries.some(({ query, conflicting }) => !conflicting && query.record.request === record.request &&
      same(query.record, record.scope, ["page", "action", "revision", "seekId"]) &&
      (query.record.consumer === undefined || query.record.consumer === record.scope.consumer)));
  const p14Demand = active.filter(({ record }) => record.event === "dependency" && record.phase === "attach");
  const p14Bindings = new Map(p14Demand.map(entry => [JSON.stringify([entry.record.jobOwner, entry.record.job]), entry]));
  const p14Request = entries.find(({ record }) => record.event === "job" && record.process === "P14" &&
    ["begin", "start", "end"].includes(record.phase) &&
    p14Bindings.has(JSON.stringify([record.incarnation, record.job])));
  const overlay = active.findLast(({ record }) => record.event === "identity" && record.producer === "browser" &&
    (record.overlaySequence !== undefined || record.relation === "overlaySequence"));
  const allocation = allocatedPosition(entries, index, selected, lifecycle);
  return { active, adopted, audio, playlistRetention, playlistAudio, parsed, source, sourceNamed, request, noFile, direct, buffer, excluded, queries, poll, p14Request, overlay, allocation,
    terminal, success: terminal && lifecycle.outcome === "success", first: lifecycle.first, inputBegin: lifecycle.inputBegin, scope };
}

export function activation(row, selected, facts) {
  const { key } = row;
  const { setup } = selected;
  const adopt = (...keys) => first(facts.adopted, ...keys);
  const required = (witness, due = Boolean(facts.terminal), reason = "independent-decision") =>
    ({ applicability: "required", due, witness, reason });
  const excluded = (witness, reason) => ({ applicability: "excluded", due: false, witness, reason });
  const witnessed = (witness, reason) => witness && required(witness, true, reason);
  if (row.mapping.status === "retired") return { applicability: "retired", reason: "retired-requirement" };
  if (facts.releasedObservations) {
    const rule = facts.observationAnalysis.rules.get(key);
    if (rule) return rule;
    if (["Visibility", "Render"].includes(key) && facts.overlay) return required(facts.overlay, true, "scoped-wait-overlay");
    if (row.producerIssue === 601) return { applicability: "undecided", due: false,
      reason: row.mapping.status === "unavailable" ? "released-boundary-unavailable" : "branch-decision-unobserved" };
  }
  if (key === "A0" && facts.first) return required(facts.first);
  if (key === "A0.0") {
    const witness = facts.parsed ?? facts.source ?? facts.noFile ?? facts.inputBegin ?? facts.first;
    if (setup.inputRoute === "address-payload" && setup.inputKind === "torrent" && witness) {
      return required(witness, Boolean(facts.parsed || facts.source || facts.success), "torrent-address-payload");
    }
    if (["local-file", "magnet-url"].includes(setup.inputRoute) && witness) return excluded(witness, "independent-input-route");
  }
  if (key === "B4.alloc" && facts.allocation) {
    const { witness, identity, changed } = facts.allocation;
    const rule = changed ? required(witness, true, "adopted-changed-allocation-position") :
      excluded(witness, "adopted-unchanged-allocation-position");
    return { ...rule, identity };
  }

  if (key === "P14" && (facts.poll || facts.p14Request)) return required(facts.poll ?? facts.p14Request,
    Boolean(facts.terminal || adopt("B2") || facts.p14Request?.record.phase === "end"), "readiness-progress-request");
  if (["Visibility", "Render"].includes(key) && facts.overlay) return required(facts.overlay, true, "scoped-wait-overlay");
  if (key === "A0.1" || key === "Magnet") {
    const torrent = key === "A0.1";
    if (torrent && (setup.inputKind === "magnet" && facts.noFile)) return excluded(facts.noFile, "verified-magnet-input");
    if (!torrent && setup.inputKind === "torrent" && facts.parsed) return excluded(facts.parsed, "verified-torrent-input");
    if (torrent && setup.inputKind === "torrent") {
      const positive = facts.parsed ?? facts.source;
      if (positive) return required(positive, true, "parsed-file-adopted");
      if (facts.first) return required(facts.first, Boolean(facts.success), "file-input-requested");
    }
    if (!torrent && setup.inputKind === "magnet" && facts.first) return required(facts.source ?? facts.first, Boolean(facts.source || facts.success));
  }
  if (facts.excluded.has(key)) {
    const proof = facts.excluded.get(key);
    return excluded(proof.witness, proof.reason);
  }
  if (facts.buffer && (heldPicture.has(key) || key === "B4.seek")) return excluded(facts.buffer.witness, "retained-exact-target");
  if (key === "B4.seek" && selected.kind === "seek" && setup.seek === "unbuffered" && (facts.request || facts.terminal)) {

    return required(facts.request ?? facts.first, Boolean(facts.terminal || adopt("B11")), "issued-unbuffered-seek");
  }
  if (seekRequests.has(key) && selected.kind === "seek" && facts.request && !facts.buffer) {
    return required(facts.request, Boolean(facts.success), "issued-seek");
  }
  if (["S1.1", "SeekCommand"].includes(key) && selected.kind === "seek" && facts.first) return required(facts.first);
  if (key === "B6.a.p" && facts.playlistRetention) {
    const witness = facts.playlistAudio;
    if (witness?.record.audioState === "separate") return required(witness, Boolean(facts.success || adopt("B5", "B11")), "separate-soundtrack-selected");
    if (["absent", "muxed"].includes(witness?.record.audioState)) return excluded(witness, "no-separate-soundtrack");
    return { applicability: "undecided", due: false, ...(witness ? { witness } : {}), reason: "branch-decision-unobserved" };
  }
  if (audioOnly.has(key) && facts.audio) {
    const { record } = facts.audio;
    if (["absent", "muxed"].includes(record.audioState)) return excluded(facts.audio, "no-separate-soundtrack");
    if (key === "B6.a.p" && record.audioState === "separate") return required(facts.audio, Boolean(facts.success || adopt("B5", "B11")), "separate-soundtrack-selected");
  }
  if (facts.direct && /^B(?:[1-9]|10|12)(?:\.|$)/.test(key)) return excluded(facts.direct, "witnessed-direct-route");
  if (subtitles.has(key) && setup.subtitles === "required" && facts.first) return required(facts.first, Boolean(facts.success), "mandatory-subtitles");
  if (frame.has(key) && facts.success) return required(facts.terminal, true, "successful-terminal");
  if (["FrameScope", "Age"].includes(key) && facts.queries.length) return required(facts.queries[0].query, Boolean(facts.terminal), "selected-frame-scope-query");
  if (key === "FileChoice" && (selected.kind === "playlist" || setup.fileCount > 1) && facts.first) return required(facts.first);
  if (key === "Webseed" && setup.route === "webseed" && facts.first) return required(facts.first, Boolean(facts.success));
  if (["A2", "A4"].includes(key) && ["open", "playlist"].includes(selected.kind) && facts.first &&
    (known(setup.connection) || known(setup.source))) return required(facts.sourceNamed ?? facts.first,
    Boolean(facts.success || facts.terminal && facts.sourceNamed), "readiness-branch-not-settled");
  const need = witnessed(adopt(...(predecessors.get(key) ?? [])));
  if (need) return need;
  return { applicability: "undecided", due: false,
    reason: row.mapping.status === "blocked-by-version" ? "released-producer-unavailable" : "branch-decision-unobserved" };
}
