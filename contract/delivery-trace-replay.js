/** Offline cut projection. Each producer is read in its own publication order. */
import { actualTraceRecordKey, isOpeningId, matchesCaptureCheckpointReceipt, validateActualTrace } from "./actual-trace.js";
import { DELIVERY_COORDINATES, DELIVERY_ROW_IDS, DELIVERY_SCOPE_FIELDS, hasDeliveryScope, sameDeliveryScope } from "./delivery-trace.js";

const tuple = (...values) => JSON.stringify(values);
const compare = (a, b) => a === b ? 0 : a == null ? 1 : b == null ? -1 :
  typeof a !== typeof b ? typeof a === "number" ? -1 : 1 : a < b ? -1 : 1;
const by = (...fields) => (a, b) => {
  for (const field of fields) {
    const diff = compare(a[field], b[field]);
    if (diff) return diff;
  }
  return 0;
};
const ordinal = value => Number.isSafeInteger(value) && value >= 0;
const same = (a, b, fields) => fields.every(field => a[field] === b[field]);
const choose = (record, fields) => Object.fromEntries(fields.filter(field => record?.[field] !== undefined).map(field => [field, record[field]]));
const group = (values, key, charge) => {
  const result = new Map();
  for (const value of values) {
    charge?.(1);
    const name = key(value);
    if (result.has(name)) result.get(name).push(value);
    else result.set(name, [value]);
  }
  return result;
};
const unique = (values, key, charge) => [...new Map(values.map(visit(charge, value => [key(value), value]))).values()];
const ref = row => ({ owner: row.incarnation, sequence: row.sequence });
const visit = (charge, fn) => charge ? (...args) => { charge(1); return fn(...args); } : fn;
const sameRecord = (left, right) => Boolean(left && right && actualTraceRecordKey(left) === actualTraceRecordKey(right));
const refs = (rows, charge) => unique(rows.map(visit(charge, ref)), value => tuple(value.owner, value.sequence), charge).sort(visit(charge, by("owner", "sequence")));
const scopeKey = scope => tuple(...DELIVERY_SCOPE_FIELDS.map(field => scope?.[field]));
const scopeOrder = (a, b) => by(...DELIVERY_SCOPE_FIELDS)(a.scope, b.scope);
const edge = row => row.event === "delivery-edge";
const edgeOf = (row, kind, phase) => edge(row) && row.kind === kind && (phase === undefined || row.phase === phase);
const append = row => /^B1[02]\.[va]$/.test(row.row);
const loader = row => ["B5", "B6.v", "B6.a.p", "B6.a.i", "B7.v", "B7.a"].includes(row.row);
const atSequence = by("incarnation", "sequence");
const gapFields = ["row", "op", "item", "request", "wire"];
const statusOf = record => {
  const { outcome, phase, kind, reason } = record;
  if (["failed", "timeout", "refused"].includes(outcome)) return "failed";
  if (outcome === "superseded" || outcome === "cancelled") return outcome;
  if (["not-required", "not-applicable"].includes(reason)) return "inapplicable";
  if (reason === "not-reached") return "not-reached";
  if (kind === "playlist-retained") return "unknown";
  if (["page-retained", "init-retained", "list-retained", "clock-retained"].includes(kind) &&
      ["ready", "end", "observe", "ack"].includes(phase)) return "held";
  if (["success", "no-change"].includes(outcome) || kind === "clock-consumed" && phase === "release") return "completed";
  if (phase === "block") return "blocked";
  if (phase === "queue") return "queued";
  if (["begin", "dispatch", "receive", "release"].includes(phase)) return "active";
  return "unknown";
};
const failedOutcome = outcome => ["failed", "timeout", "refused", "cancelled", "superseded"].includes(outcome);
const meaningfulTail = (operations, charge) => operations.findLast(visit(charge, row => failedOutcome(row.outcome))) ??
  operations.findLast(visit(charge, row => ["end", "ack", "discard"].includes(row.phase) && row.outcome !== undefined)) ?? operations.at(-1);
const recordKeyOrder = value => {
  if (Array.isArray(value)) return value.map(recordKeyOrder);
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, recordKeyOrder(value[key])]));
  return value;
};

function partition(records, charge, accept, { entryView = false, cohortPage } = {}) {
  const owners = new Map();
  const conflicts = new Map();
  for (const input of records) {
    charge?.(1);
    const raw = entryView ? input?.record : input;
    if (validateActualTrace(raw)) continue;
    const record = recordKeyOrder(raw);
    if (accept && !accept(record, input)) continue;
    const { incarnation, sequence } = record;
    if (!owners.has(incarnation)) owners.set(incarnation, { stream: new Map(), rows: [], scopes: new Map(), ordered: true, last: 0 });
    const state = owners.get(incarnation);
    const { stream } = state;
    const prior = stream.get(sequence);
    if (prior && actualTraceRecordKey(prior) !== actualTraceRecordKey(record)) {
      if (!conflicts.has(incarnation)) conflicts.set(incarnation, new Set());
      conflicts.get(incarnation).add(sequence);
    } else if (!prior) {
      if (sequence <= state.last) state.ordered = false;
      state.last = sequence;
      stream.set(sequence, record);
      state.rows.push(record);
      // Index the same first-valid native rows, in the same owner order as
      // the canonical stream. Irrelevant historical cohorts need no rescan.
      if (cohortPage !== undefined && incarnation !== cohortPage && record.scope) {
        appendGroup(state.scopes, scopeKey(record.scope), record);
      }
    }
  }
  const streams = new Map(), slots = new Map();
  const cohorts = cohortPage === undefined ? null : new Map();
  for (const [owner, { stream, rows, scopes, ordered }] of owners) {
    charge?.(1);
    streams.set(owner, ordered ? rows : rows.sort(visit(charge, by("sequence"))));
    slots.set(owner, stream);
    for (const [key, values] of scopes) {
      charge?.(1);
      if (!cohorts.has(key)) cohorts.set(key, new Map());
      cohorts.get(key).set(owner, ordered ? values : values.sort(visit(charge, by("sequence"))));
    }
  }
  return { streams, conflicts, slots, cohorts };
}

function admitStream(stream, through, conflicts, note, owner, charge, accept) {
  let sequence = 1;
  let previousTime = null;
  let producer = null;
  let ended = false;
  const result = [];
  for (const row of stream) {
    charge?.(1);
    if (row.sequence > through) break;
    if (row.sequence !== sequence) note("missing-sequence", { owner }, [row]);
    sequence = row.sequence + 1;
    if (conflicts?.has(row.sequence)) {
      note("conflicting-duplicate", { owner }, []);
      continue;
    }
    if (ended || producer !== null && producer !== row.producer ||
        previousTime !== null && (row.observedAt ?? row.at) < previousTime) {
      note("wrong-epoch", { owner }, [row]);
      continue;
    }
    producer = row.producer;
    previousTime = row.observedAt ?? row.at;
    ended = row.event === "stream" && row.phase === "end";
    if ((row.event === "loss" || row.event === "discontinuity") &&
        (row.owner === undefined || row.owner === row.incarnation)) note("capture-gap", { owner }, [row]);
    result.push(row);
    accept?.(row);
  }
  if (sequence <= through) note("missing-sequence", { owner }, []);
  return result;
}

const native = row => row.wire !== undefined && row.request !== undefined && row.association !== undefined && row.lane !== undefined;
const endpoint = row => ({ owner: row.incarnation, association: row.association, lane: row.lane });
const endpointKey = row => tuple(row.incarnation, row.association, row.lane);
const nativeKey = row => tuple(scopeKey(row.scope), row.request, row.wire);
const witnessRef = (row, target) => row?.predecessor && target && row.predecessor.owner === target.incarnation &&
  row.predecessor.op === target.op && row.predecessor.phase === target.phase && row.predecessor.sequence === target.sequence;
const activeBrowserObservation = (row, cut) => (edge(row) || row.event === "delivery-range") && sameDeliveryScope(row.scope, cut.scope);
const activeBrowserEdge = (row, cut) => edge(row) && sameDeliveryScope(row.scope, cut.scope);
const nativeReceipt = row => native(row) && row.direction === "down" &&
  (edgeOf(row, "done-marker", "receive") || edgeOf(row, "response-receive", "receive"));
const finalDispatch = row => edgeOf(row, "done-marker", "dispatch");
const onEndpoint = (a, b) => same(a, b, ["incarnation", "association", "lane", "request", "wire", "op", "direction", "traffic"]) &&
  sameDeliveryScope(a.scope, b.scope);
const checkedBody = row => edgeOf(row, "native-send") && row.frameKind === "body";
const headerReceipt = row => edgeOf(row, "response-receive", "receive") && row.frameKind === "header";
const bodyReceipt = row => edgeOf(row, "response-receive", "receive") && row.frameKind === "body";
const finalReceipt = row => edgeOf(row, "done-marker", "receive");

// A sample is the owner's cumulative application count at one measured
// boundary. A payload count, a lane total or a later frame isn't that sample.
function boundarySamples(stream, row, layer, boundary, before = false, charge) {
  const previous = before ? stream.findLast(visit(charge, event => event.sequence < row.sequence && onEndpoint(event, row) && boundary(event))) : row;
  const next = before ? row : stream.find(visit(charge, event => event.sequence > row.sequence && onEndpoint(event, row) && boundary(event)));
  return stream.filter(visit(charge, event => event.event === "delivery-counter" && event.layer === layer &&
    event.sequence > (previous?.sequence ?? 0) && (!next || event.sequence < next.sequence) &&
    event.mark !== "first" && event.reason !== "unobserved" && onEndpoint(event, row)));
}

function ordinaryProof(receipt, browser, stream, proxyEdges, intake, conflicts, charge) {
  const use = browser.filter(visit(charge, row => onEndpoint(row, receipt) && row.sequence <= receipt.sequence));
  const frames = use.filter(visit(charge, bodyReceipt));
  const headers = use.filter(visit(charge, headerReceipt));
  if (headers.length !== 1 || headers[0].sequence >= frames[0]?.sequence) return null;
  const header = headers[0];
  const initial = unique([true, false].flatMap(visit(charge, before => boundarySamples(browser, header,
    "application-received", nativeReceipt, before, charge))), row => row.sequence, charge).filter(visit(charge, sample => sample.bytes === header.sizeBytes));
  if (initial.length !== 1) return null;

  const transmissions = proxyEdges.filter(visit(charge, row => row.incarnation === intake.incarnation && row.op === intake.op &&
    row.sequence > intake.sequence && checkedBody(row)));
  const ambiguity = proxyEdges.filter(visit(charge, row => row.incarnation === intake.incarnation && row.op === intake.op &&
    row.sequence > intake.sequence && edgeOf(row, "native-ambiguous")));
  const remoteBoundary = row => checkedBody(row) || finalDispatch(row);
  const proxyCounts = (row, layer) => unique([true, false].flatMap(visit(charge, before =>
    boundarySamples(stream, row, layer, remoteBoundary, before, charge))), sample => sample.sequence, charge).filter(visit(charge, sample =>
      !conflicts?.has(sample.sequence) && stream.every(visit(charge, prior => prior.sequence <= intake.sequence ||
        prior.sequence >= sample.sequence || prior.event !== "delivery-counter" || prior.layer !== layer ||
        !onEndpoint(prior, sample) || !conflicts?.has(prior.sequence) && prior.counter === sample.counter && prior.bytes <= sample.bytes))));
  // The unique encoded header count identifies which side this browser
  // writes samples on. A neighbor's count must not prove this receipt.
  const before = initial[0].sequence < header.sequence;
  let previous = initial[0];
  let last;
  for (const seen of frames) {
    charge?.(1);
    const samples = boundarySamples(browser, seen, "application-received", nativeReceipt, before, charge)
      .filter(visit(charge, row => row.counter === previous.counter && row.sequence > previous.sequence && row.bytes - previous.bytes >= seen.sizeBytes));
    const peers = transmissions.filter(visit(charge, row => row.phase === "dispatch" && row.sizeBytes === seen.sizeBytes &&
      (!last || onEndpoint(last, row) && row.sequence > last.sequence)));
    const proved = samples.flatMap(visit(charge, received => {
      const bytes = received.bytes - header.sizeBytes;
      return peers.flatMap(visit(charge, sent => {
        const attempted = proxyCounts(sent, "application-attempted").filter(visit(charge, sample => sample.bytes === bytes));
        if (attempted.length !== 1) return [];
        const next = transmissions.find(visit(charge, row => onEndpoint(row, sent) && row.sequence > sent.sequence && row.phase === "dispatch"));
        const returns = transmissions.filter(visit(charge, row => row.phase === "observe" && onEndpoint(row, sent) && row.sizeBytes === sent.sizeBytes &&
          row.sequence > sent.sequence && (!next || row.sequence < next.sequence))).filter(visit(charge, row =>
            proxyCounts(row, "application-admitted").filter(visit(charge, sample => sample.bytes === bytes)).length === 1));
        if (returns.length !== 1 || ambiguity.some(visit(charge, row => onEndpoint(row, sent) && row.sequence < returns[0].sequence))) return [];
        return [{ received, sent }];
      }));
    }));
    if (proved.length !== 1) return null;
    previous = proved[0].received;
    last = proved[0].sent;
  }
  return last;
}

const contradictedFinal = (marker, remote, charge) => {
  const next = remote.find(visit(charge, row => row.sequence > marker.sequence && onEndpoint(row, marker) && finalDispatch(row)));
  return remote.some(visit(charge, row => onEndpoint(row, marker) && edgeOf(row, "done-marker", "discard") && row.sequence > marker.sequence &&
    (!next || row.sequence < next.sequence)));
};
function establishPeers(browser, streams, cut, note, index, charge, lineage = false) {
  const dispatch = group(browser.filter(visit(charge, row => activeBrowserEdge(row, cut) && native(row) && row.direction === "up" &&
    edgeOf(row, "request-dispatch", "dispatch"))), nativeKey, charge);
  const remote = [...streams.values()].flatMap(visit(charge, rows => { charge?.(rows.length); return rows; })).filter(visit(charge, row => row.producer === "proxy" && activeBrowserEdge(row, cut) && native(row) && !index.conflicts.get(row.incarnation)?.has(row.sequence)));
  const intakes = group(remote.filter(visit(charge, row => edgeOf(row, "request-intake", "receive") && row.direction === "up")), nativeKey, charge);
  const sends = group(remote.filter(visit(charge, row => row.direction === "down" && (finalDispatch(row) || checkedBody(row) ||
    edgeOf(row, "native-ambiguous")))), nativeKey, charge);
  const pairs = [];
  const prefixes = new Map();
  const provedReceipts = new Map(), receiptEvidence = lineage ? new Map() : null;
  const anchor = (target, witnesses) => {
    const prior = prefixes.get(target.incarnation);
    if (!prior || prior.through < target.sequence) prefixes.set(target.incarnation, { through: target.sequence, witnesses });
  };
  const received = group(browser.filter(visit(charge, row => activeBrowserEdge(row, cut) && nativeReceipt(row))), nativeKey, charge);
  for (const [key, browsers] of dispatch) {
    charge?.(1);
    const peers = intakes.get(key) ?? [];
    const responses = received.get(key) ?? [];
    const markers = sends.get(key) ?? [];
    for (const receipt of responses) {
      charge?.(1);
      const actualDispatches = browsers.filter(visit(charge, row => row.sequence < receipt.sequence));
      if (!finalReceipt(receipt) && !bodyReceipt(receipt)) continue;
      const supported = marker => peers.filter(visit(charge, intake =>
        intake.incarnation === marker.incarnation && intake.sequence < marker.sequence));
      const finalMarkers = markers.filter(visit(charge, row => finalDispatch(row) && !contradictedFinal(row, remote, charge)));
      const exact = finalReceipt(receipt) ? finalMarkers.filter(visit(charge, target => !receipt.predecessor || witnessRef(receipt, target)))
        .flatMap(visit(charge, target => supported(target).map(visit(charge, intake => ({ intake, target }))))) :
        peers.flatMap(visit(charge, intake => {
          const target = ordinaryProof(receipt, browser, streams.get(intake.incarnation), markers, intake, index.conflicts.get(intake.incarnation), charge);
          return target && (!receipt.predecessor || witnessRef(receipt, target)) ? [{ intake, target }] : [];
        }));
      if (actualDispatches.length > 1 || exact.length > 1 || exact.length === 1 &&
          finalReceipt(receipt) && finalMarkers.some(visit(charge, target => target.incarnation !== exact[0].target.incarnation && supported(target).length))) {
        note("ambiguous-peer", receipt, [receipt, ...actualDispatches]);
        continue;
      }
      if (actualDispatches.length !== 1 || exact.length !== 1) {
        note("missing-peer", receipt, [receipt]);
        continue;
      }
      const { intake, target } = exact[0];
      anchor(target, [receipt, target]);
      provedReceipts.set(receipt, target);
      receiptEvidence?.set(receipt, [actualDispatches[0], intake, receipt, target]);
      pairs.push({ browser: actualDispatches[0], proxy: intake, direction: "up" });
      pairs.push({ browser: receipt, proxy: target, direction: "down" });
    }
    // Only the admitted browser prefix can identify an unproved peer.
    for (const receipt of responses) {
      charge?.(1);
      if (receipt.predecessor && !prefixes.has(receipt.predecessor.owner)) prefixes.set(receipt.predecessor.owner, { through: null, witnesses: [] });
    }
  }
  // A direct response can carry a narrower, independently witnessed HTTP
  // predecessor. This never supplies a native lane or app counter.
  for (const receipt of browser.filter(visit(charge, row => activeBrowserEdge(row, cut) && edgeOf(row, "response-receive", "receive") &&
      row.wire === undefined && row.request !== undefined && row.predecessor))) {
    const candidates = (streams.get(receipt.predecessor.owner) ?? []).filter(visit(charge, target => target.producer === "proxy" &&
      target.row === "HTTP" && target.wire === undefined && target.request === receipt.request &&
      ["headers", "local-eof"].includes(target.kind) && sameDeliveryScope(target.scope, receipt.scope) &&
      witnessRef(receipt, target) && !index.conflicts.get(target.incarnation)?.has(target.sequence)));
    if (candidates.length === 1) {
      const [eof] = candidates;
      const local = (streams.get(eof.incarnation) ?? []).filter(visit(charge, row => row.producer === "proxy" && row.row === "HTTP" &&
        row.kind === "direct-http" && row.wire === undefined && row.request === eof.request && sameDeliveryScope(row.scope, eof.scope) &&
        row.phase === "begin" && row.sequence < eof.sequence));
      if (local.length === 1 && eof.kind === "local-eof" && eof.outcome === "success" && receipt.status === eof.status &&
          receipt.sizeBytes === eof.sizeBytes && receipt.status >= 200 && receipt.status < 300 && ordinal(receipt.sizeBytes)) {
        anchor(eof, [receipt, eof]);
        provedReceipts.set(receipt, eof);
        receiptEvidence?.set(receipt, [receipt, local[0], eof]);
      } else {
        note("missing-peer", receipt, [receipt]);
      }
    } else note("missing-peer", receipt, [receipt]);
  }
  // A receipt can expose a missing peer even where our dispatch evidence was lost.
  for (const [key, list] of received) {
    charge?.(1);
    if (!dispatch.has(key) && list.some(visit(charge, row => row.predecessor))) note("missing-peer", list[0], list);
  }
  const candidates = group(pairs, pair => tuple(endpointKey(pair.browser), endpointKey(pair.proxy)), charge);
  const fromBrowser = group(pairs, pair => endpointKey(pair.browser), charge);
  const fromProxy = group(pairs, pair => endpointKey(pair.proxy), charge);
  const lanePairs = [];
  const unsafe = new Set();
  for (const entries of candidates.values()) {
    charge?.(1);
    const { browser: b, proxy: p } = entries[0];
    if (new Set(fromBrowser.get(endpointKey(b)).map(visit(charge, pair => endpointKey(pair.proxy)))).size !== 1 ||
        new Set(fromProxy.get(endpointKey(p)).map(visit(charge, pair => endpointKey(pair.browser)))).size !== 1) {
      note("ambiguous-peer", b, entries.map(visit(charge, pair => pair.browser)));
      unsafe.add(p.incarnation);
      continue;
    }
    lanePairs.push({ browser: endpoint(b), proxy: endpoint(p),
      directions: ["up", "down"].filter(visit(charge, direction => entries.some(visit(charge, entry => entry.direction === direction)))),
      evidence: refs(entries.flatMap(visit(charge, entry => [entry.browser, entry.proxy])), charge) });
  }
  for (const owner of unsafe) {
    charge?.(1);
    prefixes.set(owner, { through: null, witnesses: [] });
  }
  for (const [receipt, target] of provedReceipts) {
    charge?.(1);
    if (unsafe.has(target.incarnation)) provedReceipts.delete(receipt);
  }
  return { prefixes, provedReceipts, receiptEvidence, lanePairs: lanePairs.filter(visit(charge, pair => !unsafe.has(pair.proxy.owner)))
    .sort(visit(charge, (a, b) => by("owner", "association", "lane")(a.browser, b.browser) || by("owner", "association", "lane")(a.proxy, b.proxy))) };
}

const clockIdentity = ["player", "selection", "track", "item", "stream", "sn", "part", "cc", "chunk"];
const priorRecord = (row, admitted) => row.predecessor && admitted.get(tuple(row.predecessor.owner, row.predecessor.sequence));
const currentOwner = (row, target) => target?.incarnation === row.incarnation &&
  target.sequence < row.sequence && sameDeliveryScope(row.scope, target.scope);

function mainClockProof(ready, admitted, precedents, earlier) {
  if (!edgeOf(ready, "clock-available", "ready") && !edgeOf(ready, "clock-retained", "ready")) return false;
  if (ready.stream !== "main") return false;
  const prior = priorRecord(ready, admitted);
  if (!currentOwner(ready, prior) || !witnessRef(ready, prior)) return false;
  if (ready.kind === "clock-retained") {
    return same(ready, prior, clockIdentity) && edgeOf(prior, "clock-available", "ready") &&
      mainClockProof(prior, admitted, precedents, earlier);
  }
  return same(ready, prior, clockIdentity.filter(field => field !== "track")) &&
    (prior.track === undefined || prior.track === ready.track) && prior.row === "B8.v" &&
    Boolean(parseDispatch(prior, earlier, precedents));
}

function consumesMainClock(row, ready, admitted, precedents) {
  if (!currentOwner(row, ready) || !same(row, ready, ["player", "cc"]) ||
      row.stream !== "alt-audio" || ready.stream !== "main" || row.player === undefined || row.cc === undefined) return false;
  const earlier = [...admitted.values()].filter(record => currentOwner(row, record));
  const sameContext = record => same(row, record, ["player", "cc"]);
  const applied = earlier.findLast(record => edgeOf(record, "picture-quality", "end") &&
    record.outcome === "success" && record.player === row.player);
  if (applied && ready.selection !== applied.selection) return false;
  const anchored = earlier.findLast(record => sameContext(record) && mainClockProof(record, admitted, precedents, earlier));
  return ready === anchored && (!applied || ready.sequence > applied.sequence);
}

const physicalBufferKey = row => tuple(row.incarnation, row.player, row.buffer);
const sameBufferOwner = (row, target) => row.scope && target.scope && same(row.scope, target.scope, ["page", "consumer"]);

const bufferRetired = row => edgeOf(row, "buffer-retired", "end") && row.outcome === "success" ||
  edgeOf(row, "buffer-retired", "discard") && row.outcome === "superseded" && row.reason === "replaced";
const bufferCreated = row => edgeOf(row, "buffer-created", "end") && row.outcome === "success";

const observedSoundSelection = row => row.selection !== undefined && row.outcome === "success" &&
  (row.row === "AudioList" && edgeOf(row, "inventory", "end") && row.audioState === "separate" ||
    row.row === "AudioChange" && edgeOf(row, "soundtrack", "end"));

function pendingSoundRebind(row, target, admitted, picture) {
  if (!picture || !sameDeliveryScope(row.scope, picture.scope) || row.player !== picture.player) return true;
  const observations = [...admitted.values()].filter(event => currentOwner(event, row) &&
    logicalBuffer(event, row) && same(event, row, ["item", "stream"]));
  const dispatch = observations.findLast(event => edgeOf(event, "append-media", "dispatch") && event.row === "B12.a");
  if (!dispatch || observations.some(event => event.sequence > dispatch.sequence &&
      same(event, dispatch, ["op", "attempt", "chunk"]) && ["ack", "end", "discard"].includes(event.phase))) return true;
  // This item has a native append still in flight at the picture cut. A
  // physical rebind alone does not establish the current selected sound.
  // HLS can select it automatically: its observed inventory is authoritative
  // even before a manual switch notification completes.
  const selected = [...admitted.values()].findLast(event => observedSoundSelection(event) &&
    event.incarnation === row.incarnation && sameDeliveryScope(event.scope, row.scope) &&
    event.player === row.player && target.sequence < event.sequence);
  return selected?.selection === row.selection;
}

function witnessedBufferLifetime(row, target, history, precedents, admitted, picture) {
  if (row.row !== "B9" || !edgeOf(row, "buffer-attached", "end") || row.outcome !== "success" ||
      target?.producer !== "browser" || target.row !== "B9" ||
      !(bufferCreated(target) || edgeOf(target, "buffer-attached", "end") && target.outcome === "success" && precedents.has(target)) ||
      row.producer !== "browser" || !actualBuffer(row, target) || target.sequence >= row.sequence ||
      !["player", "buffer"].every(field => row[field] !== undefined && row[field] === target[field]) ||
      row.selection === undefined || target.selection === undefined ||
      !sameBufferOwner(row, target)) return false;
  const retained = row.reason === "retained-page";
  const sameType = row.trackType !== undefined && row.trackType === target.trackType;
  const sameScope = sameDeliveryScope(row.scope, target.scope);
  // Changing the selected ordinary track need not create a physical buffer.
  // Only the current scope may establish that new logical selection, and the
  // lifetime witness cannot transfer any of the preceding selection's work.
  const ordinaryRebind = !retained && sameScope && sameType &&
    ["audio", "video"].includes(row.trackType) && row.stream !== "muxed" && target.stream !== "muxed";
  if (row.selection !== target.selection) {
    if (!ordinaryRebind) return false;
    if (row.trackType === "audio" && row.stream === "alt-audio" &&
        !pendingSoundRebind(row, target, admitted, picture)) return false;
  }
  // A muxed logical child names its same-scope physical A/V membership.
  const muxedChild = !retained && sameScope &&
    row.stream === "muxed" && row.track && ["audio", "video"].includes(row.trackType) && target.trackType === "audiovideo" &&
    compatible(row, target, ["item"]);
  if (!sameType && !muxedChild ||
      retained && (!edgeOf(target, "buffer-attached", "end") || row.item !== target.item || !logicalBuffer(row, target))) return false;
  return !history.get(physicalBufferKey(row))?.some(change =>
    change.sequence > target.sequence && change.sequence < row.sequence && (bufferRetired(change) || bufferCreated(change)));
}

function preceding(row, admitted, precedents, bufferHistory, note, picture) {
  // This cross-revision value lineage has its own native transfer proof.
  if (!row.predecessor || row.kind === "playlist-retained") return null;
  const target = priorRecord(row, admitted);
  const adoption = row.row === "B4.alloc" && row.reason === "seek-changed" && target?.row === "B4.alloc" &&
    row.incarnation === target.incarnation && same(row, target, ["request", "wire"]) &&
    same(row.scope, target.scope, DELIVERY_SCOPE_FIELDS.filter(field => field !== "seekId"));
  const retention = ["page-retained", "buffer-attached"].includes(row.kind) && row.reason === "retained-page" &&
    target?.producer === "browser" && row.incarnation === target.incarnation &&
    row.player !== undefined && row.selection !== undefined && same(row, target, ["player", "selection"]) &&
    ((row.buffer !== undefined && row.buffer === target.buffer) || row.item !== undefined && row.item === target.item) &&
    same(row.scope, target.scope, ["page", "consumer"]);
  const report = row.kind === "report-adopted" ||
    row.kind === "demand-snapshot" && (row.consumer !== undefined || target?.row === "C2");
  const reportRelation = report && row.producer === "proxy" && row.consumer !== undefined &&
    target?.producer === "proxy" && target.row === "C2" &&
    row.incarnation === target.incarnation && same(row, target, ["consumer", "op", "wire", "association", "lane", "direction", "traffic"]) &&
    (row.scope === undefined && target.scope === undefined || sameDeliveryScope(row.scope, target.scope)) &&
    (edgeOf(target, "replica-wire", "receive") ||
      row.kind === "demand-snapshot" && edgeOf(target, "report-adopted", "end") &&
      target.outcome === "success" && precedents.has(target));
  let match = edge(target ?? {}) && target.kind !== "playlist-retained" && witnessRef(row, target) &&
    (report ? reportRelation : row.row === "B9" && edgeOf(row, "buffer-attached", "end") && row.outcome === "success" ?
      witnessedBufferLifetime(row, target, bufferHistory, precedents, admitted, picture) :
      sameDeliveryScope(row.scope, target.scope) || adoption || retention) &&
    (target.incarnation !== row.incarnation || target.sequence < row.sequence);
  if (match && edgeOf(row, "clock-consumed", "release")) {
    match = consumesMainClock(row, target, admitted, precedents);
  }
  if (match && row.kind === "clock-consumed" && ["ack", "end"].includes(row.phase)) {
    match = edgeOf(target, "clock-consumed", "release") && currentOwner(row, target) &&
      same(row, target, clockIdentity) && precedents.has(target);
  }
  if (match && edgeOf(row, "parse-dispatch", "dispatch") && target.kind === "clock-consumed") {
    match = row.row === "B8.a" && target.phase === "release" && currentOwner(row, target) &&
      same(row, target, ["player", "selection", "item", "stream", "sn", "part", "cc"]) &&
      compatible(row, target, ["track", "chunk"]) && precedents.has(target);
  }
  if (match && nativeReceipt(row)) match = same(row, target, ["request", "wire"]) &&
    (finalReceipt(row) ? finalDispatch(target) : bodyReceipt(row) && checkedBody(target) && target.phase === "dispatch");
  if (match && row.row === "Drain" && row.incarnation !== target.incarnation) {
    match = row.kind === "response-receive" || nativeReceipt(row);
  }
  if (!match) {
    note("missing-predecessor", row, [row]);
    return null;
  }
  return target;
}

const knownIdentity = record => choose(record, DELIVERY_COORDINATES);
const compatible = (a, b, keys) => keys.every(key => a[key] === undefined || b[key] === undefined || a[key] === b[key]);
function projectRows(edges, cut, precedents, note, playlistProofs = new Map(), currentPlaylists = new Set()) {
  const logical = group(edges, row => tuple(row.row, row.incarnation, scopeKey(row.scope), row.op));
  const operations = [...logical.values()].flatMap(rows => {
    const attempts = group(rows, row => row.attempt);
    if (!append(rows[0]) || attempts.size < 2 || !attempts.has(undefined)) return [...attempts.values()];
    const sparse = attempts.get(undefined);
    const promoted = new Set();
    const groups = [...attempts.entries()].filter(([attempt]) => attempt !== undefined).map(([, execution]) => {
      const bound = execution.find(row => row.phase === "dispatch");
      const actual = sparse.filter(row => row.phase === "queue" && bound && row.sequence < bound.sequence &&
        same(row, bound, ["item", "chunk", "player", "selection"]) &&
        compatible(row, bound, DELIVERY_COORDINATES));
      for (const row of actual) promoted.add(row);
      return [...actual, ...execution].sort(by("sequence"));
    });
    return [...groups, ...sparse.filter(row => !promoted.has(row)).map(row => [row])];
  });
  const all = new Map(DELIVERY_ROW_IDS.map(id => [id, []]));
  for (const rows of operations) {
    const first = rows[0];
    const last = meaningfulTail(rows);
    const fields = Object.assign({}, ...rows.map(knownIdentity));
    const playlist = first.kind === "playlist-retained";
    const proof = playlist && rows.length === 1 ? playlistProofs.get(first) : null;
    const current = sameDeliveryScope(first.scope, cut.scope) && (!playlist || currentPlaylists.has(last)) &&
      (first.producer !== "browser" || compatible(cut, fields, playlist ? ["player"] : ["player", "selection"]) || last.outcome === "superseded");
    const matching = rows.every(row => (sameDeliveryScope(row.scope, first.scope) ||
      row.scope === undefined && first.scope === undefined && row.consumer === first.consumer) && compatible(row, fields, DELIVERY_COORDINATES));
    let state = matching ? statusOf(last) : "unknown";
    const predecessors = rows.flatMap(row => precedents.has(row) ? [precedents.get(row)] : []);
    if (!matching) note("wrong-epoch", first, rows);
    if (rows.some(row => row.predecessor && !precedents.has(row)) && !["failed", "cancelled", "superseded"].includes(state)) state = "unknown";
    if (playlist) state = proof ? "held" : "unknown";
    all.get(first.row).push({ owner: first.incarnation, op: first.op, kind: first.kind, scope: first.scope, ...fields,
      ...choose(last, ["consumer", "reportMode"]), state,
      reason: matching ? playlist && !proof && last.phase === "end" ? "missing-predecessor" : last.reason ?? (state === "unknown" ? "unobserved" : null) : "wrong-epoch",
      outcome: matching && (!playlist || proof) ? last.outcome ?? null : null,
      relation: current ? ["cancelled", "superseded"].includes(state) ? "historical" :
        state === "held" && (proof || predecessors.some(predecessor => !sameDeliveryScope(first.scope, predecessor.scope))) ? "retained" : "current" :
        first.scope === undefined ? "owner-observed" : "historical", evidence: proof ? proof.evidence : refs(rows),
      predecessors: proof ? refs([proof.parse]) : refs(predecessors) });
  }
  return Object.fromEntries([...all].sort(([a], [b]) => compare(a, b)).map(([row, values]) => {
    const ops = values.sort(by("owner", "op", "attempt"));
    const current = ops.filter(value => value.relation === "current" || value.relation === "retained");
    const states = [...new Set(current.map(value => value.state))];
    const reasons = [...new Set(current.map(value => value.reason))];
    return [row, { state: states.length > 1 ? "mixed" : states[0] ?? "unknown",
      reason: reasons.length === 1 ? reasons[0] : !states.length ? "unobserved" : null, operations: ops }];
  }));
}

const counterKeyFields = ["owner", "counter", "layer", "direction", "association", "lane"];
const counterIdentity = ["request", "wire", "op", "traffic"];
function projectCounters(admitted, gaps, note, charge) {
  const counters = group(admitted.filter(visit(charge, row => row.event === "delivery-counter")),
    row => tuple(row.incarnation, ...counterKeyFields.slice(1).map(visit(charge, key => row[key]))), charge);
  const result = [];
  for (const samples of counters.values()) {
    charge?.(1);
    const first = samples[0];
    let last = null;
    let why = null;
    let total = null;
    let backlog = null;
    for (const sample of samples) {
      charge?.(1);
      if (!same(first, sample, counterIdentity) || (first.scope || sample.scope) && !sameDeliveryScope(first.scope, sample.scope) ||
          last?.mark === "terminal" || last && sample.mark === "first" ||
          total !== null && sample.totalBytes !== undefined && sample.totalBytes !== total ||
          total !== null && sample.bytes > total) {
        why = "wrong-epoch";
        break;
      }
      if (last !== null && sample.bytes < last.bytes) {
        why = "counter-regressed";
        break;
      }
      last = sample;
      total = sample.totalBytes ?? total;
      backlog = sample.backlogBytes ?? backlog;
    }
    const damaged = gaps.some(visit(charge, gap => gap.kind === "gap" && gap.owner === first.incarnation &&
      ["missing-sequence", "conflicting-duplicate", "capture-gap"].includes(gap.reason)));
    const status = why || damaged ? "unknown" : samples.some(visit(charge, sample => sample.reason === "unobserved")) ||
      first.mark !== "first" || first.bytes !== 0 ? "bounded" : "known";
    if (why) note(why, first, samples);
    result.push({ owner: first.incarnation, ...choose(first, [...counterKeyFields.slice(1), "scope", ...counterIdentity]),
      status, reason: why ?? (damaged ? "capture-gap" : last?.reason ?? null), firstBytes: first.bytes, lastBytes: last?.bytes ?? null,
      deltaBytes: why || damaged || !last || last === first && first.mark !== "first" ? null : last.bytes - first.bytes, totalBytes: total,
      backlogBytes: backlog, terminal: !why && !damaged && last?.mark === "terminal", evidence: refs(samples, charge) });
  }
  return result.sort(visit(charge, by(...counterKeyFields)));
}

const opScopeFields = ["player", "selection"];
const itemFields = DELIVERY_COORDINATES.filter(field => !["request", "wire", "attempt", "chunk", "buffer", "output", "trackType", "track"].includes(field));
const itemKey = row => tuple(scopeKey(row.scope), row.player, row.selection, row.item);
const acceptedMarker = row => (row.kind === "body-validated" || row.kind === "transfer-accepted") && row.outcome === "success";
const rejectedMarker = row => failedOutcome(row.outcome);
const isAttemptEdge = row => loader(row) && !["parse-playlist", "page-retained", "playlist-retained"].includes(row.kind) || ["Drain", "HlsCancel"].includes(row.row);
const wireAttemptKey = row => row.request === undefined ? tuple(row.incarnation, row.op, row.attempt) : tuple(row.request, row.wire);
const activeSameWire = (rows, counter, charge) => rows.some(visit(charge, row => counter.owner === row.incarnation && sameDeliveryScope(row.scope, counter.scope) &&
  row.op === counter.op && same(row, counter, ["request", "wire", "association", "lane"])));

function projectTransfer(records, counters, required, precedents, provedReceipts, note, charge) {
  const requests = group(records.filter(visit(charge, isAttemptEdge)), wireAttemptKey, charge);
  // Requests may be known only at a native-owner callback, while a validated
  // loader edge has the same locator but no wire ID (e.g. direct HTTP).
  const attempts = [];
  for (const rows of requests.values()) {
    charge?.(1);
    const first = rows.find(visit(charge, row => edgeOf(row, "request-dispatch", "dispatch"))) ?? rows[0];
    const semantic = rows.findLast(visit(charge, row => edgeOf(row, "body-validated", "end") && row.outcome === "success" &&
      row.reason !== "missing-identity" && row.player !== undefined && row.selection !== undefined && row.stream !== undefined &&
      same(row, first, ["item", "player", "selection", "stream", "attempt"])));
    const rejected = rows.findLast(visit(charge, rejectedMarker));
    const dispatch = rows.find(visit(charge, row => edgeOf(row, "request-dispatch", "dispatch")));
    const observed = counters.filter(visit(charge, counter => counter.direction === "down" && activeSameWire(rows, counter, charge)));
    const arrivals = observed.filter(visit(charge, counter => counter.layer === "body-received" && counter.status !== "unknown"));
    const acceptedCounts = observed.filter(visit(charge, counter => counter.layer === "body-accepted" && counter.status !== "unknown"));
    const totalBytes = unique(arrivals.filter(visit(charge, counter => counter.totalBytes !== null)), counter => counter.totalBytes, charge);
    const bytes = arrivals.length === 1 ? arrivals[0].lastBytes : null;
    const total = totalBytes.length === 1 ? totalBytes[0].totalBytes : null;
    const receipts = dispatch && dispatch.wire !== undefined ? rows.filter(visit(charge, row => provedReceipts.has(row) &&
      row.sequence > dispatch.sequence && same(row, dispatch, ["op", "attempt"]))) : [];
    const finals = receipts.filter(visit(charge, row => finalReceipt(row) && finalDispatch(provedReceipts.get(row))));
    const receipt = finals.length === 1 ? finals[0] : null;
    const headers = receipt ? rows.filter(visit(charge, row => headerReceipt(row) && onEndpoint(row, receipt) &&
      row.sequence > dispatch.sequence && row.sequence < receipt.sequence)) : [];
    const admissions = receipt ? rows.filter(visit(charge, row => edgeOf(row, "transfer-accepted", "end") && row.outcome === "success" &&
      onEndpoint(row, receipt) && row.sequence > receipt.sequence && same(row, dispatch, ["item", "player", "selection", "stream", "attempt"]))) : [];
    const admission = admissions.length === 1 ? admissions[0] : null;
    const acceptedCount = acceptedCounts.length === 1 ? acceptedCounts[0] : null;
    const arrival = arrivals.length === 1 ? arrivals[0] : null;
    const onAdmission = counter => admission && counter && same(admission, counter, ["op", "request", "wire", "association", "lane"]);
    const inOrder = (counter, low, high = Infinity) => counter.evidence.some(visit(charge, mark => mark.owner === receipt.incarnation &&
      mark.sequence > low && mark.sequence <= high));
    const nativeFull = Boolean(semantic && !rejected && receipt && headers.length === 1 && headers[0].status >= 200 &&
      headers[0].status < 300 && admission && semantic.sequence > receipt.sequence && ordinal(semantic.sizeBytes) &&
      bytes === semantic.sizeBytes && total === bytes && admission.sizeBytes === bytes &&
      onAdmission(arrival) && inOrder(arrival, headers[0].sequence, Math.max(semantic.sequence, admission.sequence)) &&
      onAdmission(acceptedCount) && inOrder(acceptedCount, receipt.sequence) &&
      acceptedCount.lastBytes === bytes && acceptedCount.totalBytes === bytes);
    const directReceipt = rows.filter(visit(charge, row => row.wire === undefined && edgeOf(row, "response-receive", "receive") &&
      provedReceipts.has(row)));
    const directAdmissions = directReceipt.length === 1 ? rows.filter(visit(charge, row => row.wire === undefined &&
      edgeOf(row, "transfer-accepted", "end") && row.outcome === "success" && row.sequence > directReceipt[0].sequence &&
      precedents.get(row) === directReceipt[0] && same(row, directReceipt[0], ["request", "op", "sizeBytes", "attempt"]))) : [];
    const directFull = Boolean(directAdmissions.length === 1 && semantic && !rejected &&
      semantic.sequence > directReceipt[0].sequence && semantic.sizeBytes === directReceipt[0].sizeBytes);
    const full = nativeFull || directFull;
    const exact = nativeFull ? bytes : directFull ? directReceipt[0].sizeBytes : null;
    const accepted = nativeFull ? admission : directFull ? directAdmissions[0] : null;
    const end = rejected ?? accepted ?? semantic;
    if (totalBytes.length > 1 || arrivals.length > 1 || acceptedCounts.length > 1) note("wrong-epoch", first, rows);
    const tail = meaningfulTail(rows, charge);
    const inferred = statusOf(tail);
    const state = rejected ? statusOf(rejected) : full ? "completed" :
      ["queued", "blocked", "active", "held"].includes(inferred) ? inferred : "unknown";
    const reason = end?.reason ?? (!full ? tail.reason ??
      (semantic ? receipts.length ? "missing-bound" : "missing-peer" :
        total === null ? "missing-bound" : "unobserved") : null);
    const evidence = unique([...refs(receipt ? [...rows, provedReceipts.get(receipt)] : rows, charge),
      ...observed.flatMap(visit(charge, counter => counter.evidence))], r => tuple(r.owner, r.sequence), charge).sort(visit(charge, by("owner", "sequence")));
    attempts.push({ owner: first.incarnation, op: first.op, first, state, reason, outcome: end?.outcome ?? null,
      ...choose(first, ["request", "wire", "attempt"]), admission: accepted ? ref(accepted) : null,
      totalBytes: directFull ? exact : total, receivedBytes: directReceipt.length === 1 ? directReceipt[0].sizeBytes : bytes, acceptedBytes: exact,
      remainingBytes: full ? 0 :
        required === true && !rejected && bytes !== null && total !== null && bytes < total ? total - bytes : null, evidence });
  }
  const current = attempts.toSorted(visit(charge, (a, b) => a.first.sequence - b.first.sequence)).at(-1);
  const held = records.findLast(visit(charge, row => {
    if (!edgeOf(row, "page-retained") || !["end", "ready", "ack"].includes(row.phase) ||
        row.reason !== "retained-page" || row.initMode !== "page-retained" ||
        row.stream === undefined || rejectedMarker(row)) return false;
    const prior = precedents.get(row);
    return prior?.producer === "browser" && edgeOf(prior, "body-validated") && acceptedMarker(prior) &&
      prior.reason !== "missing-identity" && same(row, prior, ["item", "player", "selection", "stream", "sn"]) &&
      row.sn === "init" && compatible(row, prior, ["sizeBytes", "track", "level", "part", "cc"]);
  }));
  for (const record of records.filter(visit(charge, row => edgeOf(row, "page-retained") && row !== held))) {
    if (!rejectedMarker(record)) note("missing-row-evidence", record, [record]);
  }
  return {
    state: held ? "held" : current?.state ?? "unknown", reason: held ? "retained-page" : current?.reason ?? null,
    currentAttempt: !held && current ? choose(current, ["owner", "op", "attempt"]) : null,
    totalBytes: current?.totalBytes ?? null, receivedBytes: current?.receivedBytes ?? null, acceptedBytes: current?.acceptedBytes ?? null,
    remainingBytes: held ? 0 : current?.remainingBytes ?? null,
    attempts: attempts.sort(visit(charge, by("owner", "op", "attempt"))).map(visit(charge, entry => {
      const { first: _first, attempt: _attempt, ...values } = entry;
      const relation = entry === current ? "current" : ["cancelled", "superseded"].includes(entry.state) ? "competing" : "historical";
      return { ...values, relation };
    })),
    evidence: held ? refs([held, precedents.get(held)], charge) : current?.evidence ?? []
  };
}

const playlistIdentity = ["player", "selection", "item", "stream"];
const playlistAttempt = ["request", "wire", "attempt", ...playlistIdentity];
const playlistKey = row => tuple(row.scope?.consumer, row.player);
const playlistItem = row => tuple(playlistKey(row), row.selection, row.item, row.stream);
const playlistCounterKey = row => tuple(scopeKey(row.scope), row.request, row.wire);
const playlistRecord = row => edgeOf(row, "playlist-retained");
const bodyCutKey = row => tuple(scopeKey(row.scope), row.op);
const upperSequence = (records, sequence, charge) => {
  let first = 0, last = records.length;
  while (first < last) {
    charge?.(1);
    const middle = Math.floor((first + last) / 2);
    if (records[middle].sequence <= sequence) first = middle + 1;
    else last = middle;
  }
  return first;
};
const orderedPrefix = (records, sequence, charge) => {
  const end = upperSequence(records, sequence, charge);
  charge?.(end);
  return records.slice(0, end);
};
const latestBySequence = (records, sequence, charge) => records[upperSequence(records, sequence, charge) - 1];

// A historical peer is not part of the current attempt aperture. Check its
// original contiguous native owner prefix separately, once per owner, before
// using any exact historical receipt. Later slots cannot repair an earlier gap.
function cleanThrough(stream, conflicts, charge) {
  let previous;
  for (const row of stream) {
    charge?.(1);
    if (row.sequence !== (previous?.sequence ?? 0) + 1 || conflicts?.has(row.sequence) ||
        (!previous && (row.event !== "stream" || row.phase !== "begin")) ||
        previous && (previous.producer !== row.producer || previous.event === "stream" && previous.phase === "end" ||
          (row.observedAt ?? row.at) < (previous.observedAt ?? previous.at)) ||
        ["loss", "discontinuity"].includes(row.event) && (!row.owner || row.owner === row.incarnation)) break;
    previous = row;
  }
  return previous?.sequence ?? 0;
}

const publication = row => row.observedAt ?? row.at;
const audioInventory = row => row.row === "AudioList" && (edgeOf(row, "inventory", "end") && row.outcome === "success" ||
  edgeOf(row, "inventory", "observe") && row.audioState === "unknown" && row.reason === "audio-unknown" && row.outcome === undefined);
const appendGroup = (map, key, value) => {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
};

// The caller supplies already-admitted evidence and verified native prefix
// descriptors. Raw continuity never enters the transfer/receipt indexes.
function prefixAuthority(descriptors, index, browser, slots, cut, charge, { receipts, publications, interrupted: interruptions }, entryView) {
  const rawRecord = value => entryView ? value?.record : value;
  const declarations = group(Array.isArray(descriptors) ? descriptors.filter(visit(charge, value => value && typeof value === "object")) : [],
    value => value.owner, charge);
  const cache = new Map(), checked = new Map();
  const declaration = owner => declarations.get(owner)?.length === 1 ? declarations.get(owner)[0] : null;
  const validate = owner => {
    if (checked.has(owner)) return checked.get(owner);
    checked.set(owner, null);
    const d = declaration(owner);
    if (!d || !Array.isArray(d.records) || !ordinal(d.fromSequence) || d.fromSequence === 0 || !ordinal(d.throughSequence) ||
        d.throughSequence < d.fromSequence || d.records.length !== d.throughSequence - d.fromSequence + 1 ||
        !Number.isFinite(d.at) || !publications.has(d.at) || d.at > publication(browser.at(-1)) ||
        !d.startReceipt || !d.proxyStart || !d.workerStart || d.startReceipt.phase !== "start" ||
        d.startReceipt.incarnation !== cut.incarnation || !sameRecord(slots.get(tuple(cut.incarnation, d.startReceipt.sequence)), d.startReceipt) ||
        receipts.get(d.startReceipt.checkpoint)?.length !== 1 || publication(d.startReceipt) > d.at ||
        !matchesCaptureCheckpointReceipt(d.startReceipt, d.proxyStart, d.workerStart)) return null;
    const start = [d.proxyStart, d.workerStart].find(value => value.incarnation === owner);
    if (!start || start.sequence !== d.fromSequence || !sameRecord(rawRecord(d.records[0]), start)) return null;
    const partner = start.producer === "proxy" ? d.workerStart : d.proxyStart;
    if (interruptions.has(owner) || interruptions.has(partner.incarnation) || index.conflicts.get(owner)?.size ||
        index.conflicts.get(partner.incarnation)?.has(partner.sequence)) return null;
    const logicalPartner = latestBySequence(index.streams.get(partner.incarnation) ?? [], partner.sequence, charge);
    if (logicalPartner?.sequence === partner.sequence && !sameRecord(logicalPartner, partner)) return null;
    const nonces = new Set();
    let previous = -1, workerSequence = 0, matched = 0;
    const logical = index.slots.get(owner);
    for (let i = 0; i < d.records.length; i++) {
      charge?.(1);
      const record = rawRecord(d.records[i]);
      if (validateActualTrace(record) || record.incarnation !== owner || record.producer !== start.producer ||
          record.sequence !== d.fromSequence + i || publication(record) < previous || record.event === "stream" ||
          ["loss", "discontinuity"].includes(record.event) && (!record.owner || record.owner === owner || record.owner === partner.incarnation)) return null;
      previous = publication(record);
      // Raw-only filtered observations establish continuity, not delivery
      // membership. Match only first-valid canonical logical owner slots.
      const admitted = logical?.get(record.sequence);
      if (admitted) {
        if (!sameRecord(admitted, record)) return null;
        matched++;
      }
      if (record.event === "capture-checkpoint") {
        if (!same(record, start, ["capture", "page", "epoch"]) || nonces.has(record.checkpoint) ||
            record.phase === "start" && i !== 0 || record.phase === "end" && i !== d.records.length - 1) return null;
        if (record.producer === "proxy") {
          if (record.worker.owner !== partner.incarnation || record.worker.epoch !== partner.epoch || record.worker.sequence <= workerSequence) return null;
          workerSequence = record.worker.sequence;
        }
        nonces.add(record.checkpoint);
      }
    }
    if (matched !== (logical?.size ?? 0)) return null;
    const result = { d, start, partner };
    checked.set(owner, result);
    return result;
  };
  return owner => {
    if (cache.has(owner)) return cache.get(owner);
    cache.set(owner, null);
    const value = validate(owner);
    if (!value) return null;
    const { d, partner } = value;
    const peer = declarations.has(partner.incarnation) ? validate(partner.incarnation) : null;
    if (declarations.has(partner.incarnation) && (!peer || !sameRecord(peer.d.startReceipt, d.startReceipt) ||
        !sameRecord(peer.d.proxyStart, d.proxyStart) || !sameRecord(peer.d.workerStart, d.workerStart))) return null;
    if (!peer && (index.streams.get(partner.incarnation) ?? []).some(visit(charge, record => record.sequence >= partner.sequence &&
      (record.event === "stream" || ["loss", "discontinuity"].includes(record.event) && (!record.owner ||
        record.owner === owner || record.owner === partner.incarnation) || record.event === "capture-checkpoint" &&
          (!same(record, partner, ["capture", "page", "epoch"]) || record.phase === "start" && record.sequence !== partner.sequence))))) return null;
    // A native checkpoint boundary itself needs its actual paired browser
    // receipt. Other boundaries have already been admitted by the caller.
    const witnesses = [d.startReceipt, d.proxyStart, d.workerStart];
    const boundary = rawRecord(d.records.at(-1));
    if (boundary.event === "capture-checkpoint" && boundary.phase !== "start") {
      const received = receipts.get(boundary.checkpoint);
      if (received?.length !== 1 || publication(received[0]) > d.at) return null;
      const receipt = received[0];
      const peerRef = boundary.producer === "proxy" ? receipt.worker : receipt.proxy;
      if (peerRef.owner !== partner.incarnation || peerRef.epoch !== partner.epoch) return null;
      const counterpart = peer ? (peerRef.sequence >= peer.d.fromSequence && peerRef.sequence <= peer.d.throughSequence ?
        rawRecord(peer.d.records[peerRef.sequence - peer.d.fromSequence]) : undefined) :
        (index.streams.get(peerRef.owner) ?? []).find(visit(charge, row => row.sequence === peerRef.sequence));
      if (!counterpart || !(boundary.producer === "proxy" ? matchesCaptureCheckpointReceipt(receipt, boundary, counterpart) :
        matchesCaptureCheckpointReceipt(receipt, counterpart, boundary))) return null;
      witnesses.push(receipt, boundary, counterpart);
    }
    const result = { through: d.throughSequence, evidence: refs(witnesses) };
    cache.set(owner, result);
    return result;
  };
}

const nativeCutKey = row => tuple(row.scope.page, row.scope.action, row.scope.revision, row.scope.generation, row.cut);

// Collect these indexes only from the actual admitted browser order. Direct
// resolution can populate them while admitting that same order, rather than
// repeatedly traversing the complete browser aperture.
function playlistBrowserFacts(cut, { direct = false, verifiedPrefixes } = {}) {
  const current = [], life = [], slots = new Map(), precedents = new Map();
  const scopes = new Map(), items = new Map(), itemHistory = new Map(), counters = new Map(), oldCuts = new Map(), namedCuts = new Map();
  const historyByAction = new Map(), inputs = new Map(), actions = new Map(), operations = new Map(), selections = new Map();
  const inventories = [], receipts = new Map(), publications = new Set(), interrupted = new Set();
  let hasAction = false;
  const collectAuthority = Array.isArray(verifiedPrefixes) && verifiedPrefixes.length > 0;
  const add = row => {
    if (playlistRecord(row) && sameDeliveryScope(row.scope, cut.scope)) current.push(row);
    if (direct) {
      slots.set(tuple(row.incarnation, row.sequence), row);
      if (row.event === "input" || ["action", "identity"].includes(row.event) && row.action === cut.scope.action) {
        life.push(row);
        if (row.event === "action") hasAction = true;
      }
      if (edgeOf(row, "transfer-accepted", "end") && row.predecessor) {
        const prior = priorRecord(row, slots);
        if (prior && currentOwner(row, prior) && witnessRef(row, prior)) precedents.set(row, prior);
      }
    }
    if (collectAuthority) {
      publications.add(publication(row));
      if (row.event === "capture-checkpoint") appendGroup(receipts, row.checkpoint, row);
    }
    if (["loss", "discontinuity"].includes(row.event)) interrupted.add(row.owner);
    if (row.scope) appendGroup(scopes, scopeKey(row.scope), row);
    if (row.event === "delivery-counter") appendGroup(counters, playlistCounterKey(row), row);
    if (row.event === "delivery-cut") {
      appendGroup(namedCuts, nativeCutKey(row), row);
      if (row.kind === "body-accepted") appendGroup(oldCuts, bodyCutKey(row), row);
    }
    if (row.event === "action" || row.event === "identity") appendGroup(historyByAction, row.action, row);
    if (row.event === "action") appendGroup(actions, row.action, row);
    if (row.event === "input") appendGroup(inputs, row.input, row);
    if (!edge(row)) return;
    appendGroup(operations, row.op, row);
    if (row.item !== undefined) {
      appendGroup(items, itemKey(row), row);
      if (row.row === "B6.a.p") appendGroup(itemHistory, playlistItem(row), row);
    }
    if (["AudioList", "AudioChange", "Quality"].includes(row.row) || row.row === "B9" && bufferRetired(row)) {
      appendGroup(selections, playlistKey(row), row);
    }
    if (audioInventory(row) && row.scope?.consumer === cut.scope.consumer) inventories.push(row);
  };
  return { add, current, life, slots, precedents, scopes, items, itemHistory, counters, oldCuts, namedCuts,
    historyByAction, inputs, actions, operations, selections, inventories, receipts, publications, interrupted,
    get hasAction() { return hasAction; } };
}

function projectPlaylistRetentions(browser, cut, index, slots, precedents, gaps, note, origin, { verifiedPrefixes, charge, facts, entryView = false } = {}) {
  const proofs = new Map(), currentPlaylists = new Set();
  if (!facts) {
    if (!browser.some(visit(charge, row => playlistRecord(row) && sameDeliveryScope(row.scope, cut.scope)))) return { proofs, currentPlaylists };
    facts = playlistBrowserFacts(cut, { verifiedPrefixes });
    for (const row of browser) {
      charge?.(1);
      facts.add(row);
    }
  }
  const { current, scopes, items, itemHistory, counters, oldCuts, namedCuts, historyByAction, inputs, actions,
    operations, selections, inventories, interrupted } = facts;
  if (!current.length) return { proofs, currentPlaylists };
  const activeInventory = [];
  const sourceOrigins = new Map();
  const validSourceOrigin = old => {
    if (!sourceOrigins.has(old)) {
      const history = orderedPrefix(historyByAction.get(old.scope.action) ?? [], old.sequence, charge);
      const identities = new Set([old.scope.action, ...history.filter(visit(charge, value => value.event === "identity"))
        .map(visit(charge, value => value.input ?? (value.relation === "input" ? value.value : undefined))).filter(visit(charge, value => value !== undefined))]);
      sourceOrigins.set(old, originalAction([...history, ...[...identities].flatMap(visit(charge, id =>
        orderedPrefix(inputs.get(id) ?? [], old.sequence, charge)))], old, charge));
    }
    return sourceOrigins.get(old);
  };
  const latest = group(current, playlistKey, charge);
  const unresolvedOwner = current.findLast(visit(charge, row => row.phase === "observe" && row.player === undefined));
  const activeAt = row => {
    const action = latestBySequence(actions.get(row.scope.action) ?? [], row.sequence, charge);
    return action && action.phase !== "end" && action.revision === row.scope.revision;
  };
  const namelessInventory = [];
  for (const value of inventories) {
    charge?.(1);
    if (!activeAt(value)) continue;
    if (sameDeliveryScope(value.scope, cut.scope)) activeInventory.push(value);
    if (value.player === undefined && value.audioState === "unknown") namelessInventory.push(value);
  }
  const cleanBrowser = origin && browser[0]?.sequence === 1 && browser[0].event === "stream" && browser[0].phase === "begin" &&
    !gaps.some(visit(charge, gap => gap.kind === "gap" && gap.owner === cut.incarnation));
  const candidates = [];
  // Only the latest actual observation for a current native owner/stream may
  // certify it. An explicit unknown cannot resurrect an older success.
  for (const observed of latest.values()) {
    charge?.(1);
    const row = observed.at(-1);
    if (unresolvedOwner && row.sequence < unresolvedOwner.sequence) continue;
    currentPlaylists.add(row);
    if (row.phase !== "end" || !cleanBrowser || !compatible(row, cut, ["player"]) || !activeAt(row) ||
        operations.get(row.op).length !== 1) continue;
    const parse = priorRecord(row, slots);
    const body = parse && priorRecord(parse, slots);
    if (!parse || !body || !witnessRef(row, parse) || parse.incarnation !== row.incarnation ||
        !edgeOf(parse, "parse-playlist", "end") || parse.row !== "B6.a.p" || parse.outcome !== "success" ||
        !same(row, parse, playlistIdentity) || !same(row.scope, parse.scope, ["page", "action", "consumer"]) ||
        parse.scope.revision > row.scope.revision || !activeAt(parse) || parse.request === undefined || parse.attempt === undefined ||
        !witnessRef(parse, body) || !currentOwner(parse, body) || !edgeOf(body, "body-validated", "end") ||
        body.row !== "B6.a.p" || body.outcome !== "success" || body.reason === "missing-identity" ||
        !same(parse, body, playlistAttempt)) continue;
    const selected = selections.get(playlistKey(row)) ?? [];
    const lifetimeScope = value => value.scope.action === row.scope.action &&
      (sameDeliveryScope(value.scope, parse.scope) || sameDeliveryScope(value.scope, row.scope) ||
        value.scope.revision > parse.scope.revision && value.scope.revision < row.scope.revision);
    const relevantInventory = activeInventory.filter(visit(charge, value => value.player === row.player || value.player === undefined || value.audioState !== "unknown"));
    const inventory = latestBySequence(relevantInventory, row.sequence - 1, charge);
    if (inventory?.audioState !== "separate" || inventory.outcome !== "success" || !same(inventory, row, ["player", "selection"]) ||
        !same(relevantInventory.at(-1), inventory, ["player", "selection", "audioState"]) ||
        namelessInventory.some(visit(charge, value => value.sequence > parse.sequence &&
          lifetimeScope(value)))) continue;
    // The independently observed current audio selection is not the MAIN
    // cut's selection. Do not retain through a replacement of its lifetime.
    if (selected.some(visit(charge, value => value.sequence > parse.sequence && lifetimeScope(value) && activeAt(value) && (
      audioInventory(value) &&
        (value.audioState !== "separate" || value.selection !== row.selection) ||
      value.row === "AudioChange" && edgeOf(value, "soundtrack", "end") && value.outcome === "success" ||
      value.row === "Quality" && edgeOf(value, "picture-quality", "end") && value.outcome === "success" ||
      bufferRetired(value) && value.selection === row.selection && (value.stream === "alt-audio" || value.trackType === "audio") &&
        value.item === row.item)))) continue;
    if ((itemHistory.get(playlistItem(row)) ?? []).some(visit(charge, value => value.sequence > parse.sequence && !playlistRecord(value) &&
      (edgeOf(value, "parse-playlist") || edgeOf(value, "audio-playlist") || edgeOf(value, "body-validated"))))) continue;
    const sourceRows = items.get(itemKey(parse)) ?? [];
    const attemptRows = sourceRows.filter(visit(charge, value => same(value, body, playlistAttempt) && value.sequence < row.sequence));
    const dispatches = attemptRows.filter(visit(charge, value => edgeOf(value, "request-dispatch", "dispatch") && value.sequence < body.sequence));
    const asks = attemptRows.filter(visit(charge, value => value.row === "B6.a.p" && edgeOf(value, "audio-playlist") &&
      ["begin", "dispatch"].includes(value.phase) && value.sequence < body.sequence));
    const admissions = attemptRows.filter(visit(charge, value => edgeOf(value, "transfer-accepted", "end") && value.outcome === "success"));
    if (dispatches.length !== 1 || asks.length !== 1 || admissions.length !== 1 ||
        attemptRows.filter(visit(charge, value => edgeOf(value, "body-validated", "end"))).length !== 1 ||
        attemptRows.filter(visit(charge, value => edgeOf(value, "parse-playlist", "end"))).length !== 1 ||
        attemptRows.some(visit(charge, value => failedOutcome(value.outcome)))) continue;
    const admission = admissions[0];
    const old = (oldCuts.get(bodyCutKey(admission)) ?? []).find(visit(charge, value => value.sequence > body.sequence &&
      value.sequence < row.sequence && isCutMilestone(admission, value)));
    if (!old || namedCuts.get(nativeCutKey(old)).length !== 1 || !validSourceOrigin(old)) continue;
    candidates.push({ row, parse, body, admission, old, sourceRows });
  }
  // Historical receipts use the same native peer authority as an ordinary
  // delivery cut. Direct resolution already indexed canonical cohorts during
  // partition; the ordinary cut path groups only these requested scopes.
  // Neither admits historical prefixes into the selected cut's physical work.
  const cohorts = group(candidates, value => scopeKey(value.old.scope), charge);
  const remote = index.cohorts ?? new Map();
  if (!index.cohorts && cohorts.size) for (const [owner, stream] of index.streams) if (owner !== cut.incarnation) {
    for (const value of stream) {
      charge?.(1);
      if (!value.scope || !cohorts.has(scopeKey(value.scope))) continue;
      const key = scopeKey(value.scope);
      if (!remote.has(key)) remote.set(key, new Map());
      const owners = remote.get(key);
      if (!owners.has(owner)) owners.set(owner, []);
      owners.get(owner).push(value);
    }
  }
  const trusted = new Map();
  const authority = cohorts.size ? prefixAuthority(verifiedPrefixes, index, browser, slots, cut, charge, facts, entryView) : null;
  for (const [key, cohort] of cohorts) {
    charge?.(1);
    const high = cohort.reduce(visit(charge, (last, value) => value.old.sequence > last.sequence ? value.old : last), cohort[0].old);
    const historical = orderedPrefix(scopes.get(key) ?? [], high.sequence, charge);
    const paired = establishPeers(historical, remote.get(key) ?? new Map(), high, () => {}, index, charge, true);
    const receipts = new Map([...paired.provedReceipts].filter(visit(charge, ([receipt, target]) => {
      if (!trusted.has(target.incarnation)) trusted.set(target.incarnation,
        authority(target.incarnation) ?? { through: cleanThrough(index.streams.get(target.incarnation) ?? [], index.conflicts.get(target.incarnation), charge), evidence: [] });
      return target.sequence <= trusted.get(target.incarnation).through && !interrupted.has(target.incarnation) &&
        (!receipt.predecessor || witnessRef(receipt, target));
    })));
    const sourceReceipts = new Map([...receipts.keys()].map(visit(charge, receipt => [tuple(receipt.incarnation, receipt.sequence), paired.receiptEvidence.get(receipt) ?? []])));
    for (const { row, parse, body, admission, old, sourceRows } of cohort) {
      charge?.(1);
      const rows = orderedPrefix(sourceRows, old.sequence, charge);
      const samples = unique(rows.filter(visit(charge, isAttemptEdge)), playlistCounterKey, charge).flatMap(visit(charge, value =>
        orderedPrefix(counters.get(playlistCounterKey(value)) ?? [], old.sequence, charge)));
      const transfer = projectTransfer(rows, projectCounters(samples, [], () => {}, charge), true, precedents, receipts, () => {}, charge);
      const attempt = transfer.attempts.find(visit(charge, value => value.relation === "current"));
      if (transfer.state !== "completed" || attempt?.admission?.owner !== admission.incarnation ||
          attempt.admission.sequence !== admission.sequence || !same(attempt, body, ["request", "wire"]) ||
          transfer.currentAttempt?.attempt !== body.attempt) continue;
      const peerEvidence = refs(attempt.evidence.flatMap(visit(charge, value => sourceReceipts.get(tuple(value.owner, value.sequence)) ?? [])), charge);
      const aperture = unique(attempt.evidence, value => value.owner, charge).flatMap(visit(charge, value => trusted.get(value.owner)?.evidence ?? []));
      charge?.(attempt.evidence.length + aperture.length + peerEvidence.length + 4);
      const evidence = unique([...refs([row, parse, body, old], charge), ...attempt.evidence, ...peerEvidence, ...aperture], value => tuple(value.owner, value.sequence), charge).sort(visit(charge, by("owner", "sequence")));
      proofs.set(row, { parse, evidence });
    }
  }
  for (const row of currentPlaylists) if (!proofs.has(row)) {
    if (row.phase === "observe") note(row.reason, row, [row], "unavailable");
    else note("missing-predecessor", row, [row]);
  }
  return { proofs, currentPlaylists };
}

const bufferKeyFields = ["player", "selection", "buffer", "track", "trackType"];
const snapshotFields = [...bufferKeyFields, "item", "chunk", "attempt"];
function completeSnapshot(records) {
  const slices = group(records, row => row.slice ?? 0);
  if ([...slices.values()].some(parts => parts.some(part =>
    part.slices !== parts[0].slices || part.targetPosition !== parts[0].targetPosition ||
    JSON.stringify(part.ranges) !== JSON.stringify(parts[0].ranges)))) return null;
  const parts = [...slices.values()].map(rows => rows[0]).sort(by("slice"));
  if (parts.length !== (parts[0].slices ?? 1) || parts.some((part, i) =>
    (part.slice ?? 0) !== i || part.slices !== parts[0].slices || part.targetPosition !== parts[0].targetPosition)) return null;
  const ranges = parts.flatMap(part => part.ranges);
  return ranges.length <= 128 && ranges.every((range, i) => i === 0 || range[0] >= ranges[i - 1][1]) ? ranges : null;
}

const actualBuffer = (a, b) => same(a, b, ["incarnation", "player", "buffer"]);
const logicalBuffer = (a, b) => actualBuffer(a, b) && same(a, b, bufferKeyFields);
const retentionEdge = row => edgeOf(row, "buffer-attached", "end") && row.reason === "retained-page" && row.outcome === "success";
const physicalAppend = row => append(row) && row.buffer !== undefined && row.player !== undefined && row.selection !== undefined;
const muxedAppend = row => physicalAppend(row) && row.trackType === "audiovideo" && ["main", "muxed"].includes(row.stream);

const coversPosition = (ranges, position) => ranges?.some(([start, end]) => start <= position && position < end);
function intersectRanges(a, b) {
  const result = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const start = Math.max(a[i][0], b[j][0]);
    const end = Math.min(a[i][1], b[j][1]);
    if (start < end) result.push([start, end]);
    if (a[i][1] <= b[j][1]) i++;
    else j++;
  }
  return result;
}

function parserForInit(queue, rows, current, transfer, precedents, matchesAttempt) {
  if (!edgeOf(queue, "append-init", "queue") || queue.sn !== "init" || queue.chunk === undefined) return null;
  const exactMap = rows.some(row => ["B6.v", "B6.a.i"].includes(row.row) && row.sn === "init" &&
    row.stream === queue.stream && row.sequence < queue.sequence &&
    (transfer.state === "completed" && edgeOf(row, "body-validated", "end") &&
      acceptedMarker(row) && matchesAttempt(row) ||
      transfer.state === "held" && edgeOf(row, "page-retained") &&
      transfer.evidence.some(witness => witness.owner === row.incarnation && witness.sequence === row.sequence)));
  if (!exactMap) return null;
  const parser = precedents.get(queue);
  if (parser?.row !== (queue.row === "B10.a" ? "B8.a" : "B8.v") || !currentOwner(queue, parser) ||
      parser.item === queue.item || !ordinal(parser.sn) || !same(queue, parser, ["player", "selection", "stream", "chunk"]) ||
      !compatible(queue, parser, ["level", "cc", "part", "track"])) return null;
  return parseDispatch(parser, current, precedents) ? parser : null;
}

function runningSeparateAudio(dispatch, history, proof, retired) {
  const { precedents, parses, matchesAttempt, current, transfer } = proof;
  if (retired || transfer.state !== "completed" || dispatch.row !== "B12.a" || dispatch.stream !== "alt-audio" ||
      !edgeOf(dispatch, "append-media", "dispatch") || dispatch.track === undefined || !ordinal(dispatch.sn) || !ordinal(dispatch.cc)) return null;
  const release = precedents.get(dispatch);
  const queue = precedents.get(release);
  const sameAppend = row => row.row === dispatch.row && row.op === dispatch.op && currentOwner(dispatch, row) &&
    same(dispatch, row, ["player", "selection", "item", "chunk", "trackType", "stream", "sn", "cc"]) &&
    compatible(dispatch, row, [...DELIVERY_COORDINATES, "association", "lane"]);
  if (!release || !edgeOf(release, "append-media", "release") || !sameAppend(release) ||
      !same(dispatch, release, snapshotFields) || !queue || !edgeOf(queue, "append-media", "queue") ||
      !sameAppend(queue) || !currentOwner(release, queue)) return null;

  // The live physical membership must name this item and track. A creation
  // alone, or an older attachment before another binding, is not membership.
  const member = history.findLast(row => actualBuffer(row, dispatch) && sameBufferOwner(row, dispatch) &&
    (bufferCreated(row) || bufferRetired(row) || edgeOf(row, "buffer-attached", "end") && row.outcome === "success"));
  if (!member || !edgeOf(member, "buffer-attached", "end") || retentionEdge(member) || !precedents.has(member) ||
      !currentOwner(release, member) || !logicalBuffer(member, dispatch) ||
      !same(member, dispatch, ["item", "stream"]) || dispatch.trackType !== "audio") return null;

  const parsed = precedents.get(queue);
  if (!parses.includes(parsed) || !currentOwner(queue, parsed) || parsed.row !== "B8.a" ||
      !same(parsed, queue, ["player", "selection", "item", "chunk", "stream", "sn", "cc"]) ||
      !compatible(parsed, queue, ["track", "level", "cc", "part"]) || !matchesAttempt(queue)) return null;
  const parsing = parseDispatch(parsed, current, precedents);
  const body = precedents.get(parsing);
  if (!body || body.row !== "B7.a" || !edgeOf(body, "body-validated", "end") || !acceptedMarker(body) ||
      !currentOwner(parsing, body) || !same(body, parsing, ["player", "selection", "item", "stream", "sn", "cc"]) ||
      !compatible(body, parsing, ["request", "wire", "track", "level", "cc", "part"]) || !matchesAttempt(body)) return null;
  return [body, parsing, parsed, queue, member];
}

function projectBuffers(rows, ranges, history, required, proof, note) {
  const { precedents, parses, matchesAttempt, current: currentEdges, transfer, positionFor, selectedItem } = proof;
  const operations = group(rows.filter(physicalAppend), row => tuple(...bufferKeyFields.map(key => row[key])));
  const current = rows[0];
  const result = [];
  const complete = (anchor, phase) => {
    const fields = phase === "retained" ? [...bufferKeyFields, "item"] : snapshotFields;
    const candidates = ranges.filter(row => row.op === anchor.op && row.phase === phase && row.sequence >= anchor.sequence &&
      sameDeliveryScope(row.scope, anchor.scope) && same(row, anchor, fields));
    const selected = [...group(candidates, row => row.snapshot).values()].at(-1);
    const observed = selected ? completeSnapshot(selected) : null;
    const changes = ranges.filter(row => row.phase === "removed" && logicalBuffer(row, anchor) &&
      sameBufferOwner(row, anchor) && row.sequence > (selected?.at(-1)?.sequence ?? anchor.sequence));
    let surviving = observed;
    let snapshot = selected?.[0].snapshot ?? null;
    // A range sample is an aggregate of this physical buffer, not the
    // attribution of any newly seen time to the earlier append.
    for (const removal of group(changes, row => tuple(row.op, row.snapshot)).values()) {
      const remaining = completeSnapshot(removal);
      surviving = surviving !== null && remaining !== null ? intersectRanges(surviving, remaining) : null;
      snapshot = surviving === null ? null : removal[0].snapshot;
    }
    const retired = history.findLast(row => bufferRetired(row) && actualBuffer(row, anchor) && sameBufferOwner(row, anchor));
    return { selected, observed, changes, surviving, snapshot, retired };
  };
  for (const edges of operations.values()) {
    const first = edges[0];
    const ack = edges.findLast(row => row.phase === "ack" && row.outcome === "success" &&
      !edges.some(other => other.attempt === row.attempt && other.op === row.op && rejectedMarker(other)));
    const anchor = ack ?? meaningfulTail(edges);
    const nativeBuffer = history.findLast(row => (bufferCreated(row) ||
      edgeOf(row, "buffer-attached", "end") && precedents.has(row)) && actualBuffer(row, anchor) &&
      sameDeliveryScope(row.scope, anchor.scope) && same(row, anchor, ["selection", "trackType"]) &&
      compatible(row, anchor, ["track", "item"]) && row.outcome === "success" && row.sequence < anchor.sequence &&
      (!row.predecessor || precedents.has(row)));
    const execution = ack && edges.filter(row => row.phase === "dispatch" && row.row === ack.row && row.op === ack.op &&
      row.sequence < ack.sequence && same(row, ack, snapshotFields) &&
      compatible(row, ack, [...DELIVERY_COORDINATES, "association", "lane"]) && (!ack.predecessor || precedents.get(ack) === row));
    const dispatch = execution?.length === 1 ? execution[0] : null;
    const queue = dispatch && rows.findLast(row => append(row) && row.row === dispatch.row && row.op === dispatch.op &&
      row.phase === "queue" && row.sequence < dispatch.sequence &&
      same(row, dispatch, ["player", "selection", "item", "chunk"]) &&
      compatible(row, dispatch, [...DELIVERY_COORDINATES, "association", "lane"]) &&
      (!dispatch.predecessor || precedents.get(dispatch) === row || precedents.get(dispatch)?.phase === "release"));
    const { selected, observed, changes, surviving, snapshot, retired } = complete(anchor, "ack");
    const physical = Boolean(ack && nativeBuffer && dispatch && queue && observed !== null);
    const init = queue && edgeOf(queue, "append-init");
    const derived = init && dispatch.kind === "append-init" && ack?.kind === "append-init" &&
      parserForInit(queue, rows, currentEdges, transfer, precedents, matchesAttempt);
    const parsed = derived || queue && parses.find(result => result.sequence < queue.sequence &&
      same(result, queue, ["player", "selection", "item", "chunk"]) &&
      compatible(result, queue, ["sn", "level", "cc", "part", "track", "stream", "request", "wire"]) &&
      (!queue.predecessor || precedents.get(queue) === result) &&
      matchesAttempt(result) && matchesAttempt(queue));
    const position = positionFor(anchor);
    const targetSurvives = position !== undefined && coversPosition(observed, position) && coversPosition(surviving, position);
    const removed = changes.length > 0 && !init && surviving !== null &&
      (!surviving.length || (position !== undefined && coversPosition(observed, position) && !targetSurvives));
    const completeRange = init || surviving !== null &&
      (!changes.length || targetSurvives || JSON.stringify(surviving) === JSON.stringify(observed));
    const historical = !selectedItem && physical && !retired && changes.length > 0 && surviving !== null &&
      !init && position !== undefined && !coversPosition(observed, position);
    const state = historical ? "inapplicable" : retired || removed ? "superseded" :
      physical && completeRange ? "completed" : rejectedMarker(anchor) ? statusOf(anchor) : ack ? "unknown" : statusOf(anchor);
    const reason = historical ? "not-applicable" : retired || removed ? "replaced" : physical && completeRange ? null : ack ?
      (selected && observed === null || changes.length && surviving === null) ? "missing-range-slice" :
        changes.length && !completeRange ? "missing-bound" : "missing-row-evidence" :
      anchor.reason ?? "buffer-pending";
    if (ack && state === "unknown") note(reason, ack, [...edges, ...changes, ...(selected ?? [])]);
    const pending = !selectedItem && required && state === "active" && runningSeparateAudio(anchor, history, proof, retired);
    const evidence = refs([...edges, ...[queue, nativeBuffer, retired, derived].filter(Boolean), ...changes, ...(selected ?? []),
      ...(pending || [])]);
    const value = { ...choose(first, bufferKeyFields), required: historical ? false : required, state, reason,
      snapshot: state === "completed" || historical ? init ? selected[0].snapshot : snapshot : null,
      ranges: state === "completed" || historical ? init ? [] : surviving : null, evidence };
    if (!muxedAppend(first)) {
      result.push({ value, ready: state === "completed" && Boolean(parsed), pending: Boolean(pending), anchor });
      continue;
    }
    // One physical append/range witnesses the actual logical members, without
    // attributing any separate transfer, buffer or byte count to either child.
    result.push({ value: { ...value, required: false }, ready: false, anchor });
    const logical = [];
    for (const member of history.filter(row => edgeOf(row, "buffer-attached", "end") && row.outcome === "success" &&
      row.stream === "muxed" && ["audio", "video"].includes(row.trackType) && row.track && row.item === first.item &&
      sameDeliveryScope(row.scope, first.scope) && actualBuffer(row, first) && row.selection === first.selection &&
      row.sequence <= anchor.sequence)) {
      const prior = precedents.get(member);
      if (!prior || !["buffer-created", "buffer-attached"].includes(prior.kind) || prior.outcome !== "success" ||
          !currentOwner(member, prior) || !actualBuffer(prior, member) || prior.selection !== member.selection ||
          !compatible(prior, member, ["item"]) || prior.trackType !== "audiovideo") continue;
      if (first.stream === "main" && (prior !== nativeBuffer || !edgeOf(prior, "buffer-attached", "end") ||
          prior.stream !== "main" || prior.item !== first.item)) continue;
      logical.push({ member, prior });
    }
    for (const type of ["audio", "video"]) {
      const members = logical.filter(entry => entry.member.trackType === type);
      if (members.length !== 1 || logical.some(entry => entry.member.trackType !== type &&
          entry.member.track === members[0].member.track)) {
        note("missing-row-evidence", { ...first, row: "B9" }, [anchor], "gap");
        continue;
      }
      const { member, prior } = members[0];
      result.push({ value: { ...value, trackType: type, track: member.track,
        evidence: [...evidence, ...refs([member, prior])].filter((entry, i, all) =>
          all.findIndex(other => same(entry, other, ["owner", "sequence"])) === i).sort(by("owner", "sequence")) },
        ready: state === "completed" && Boolean(parsed), anchor });
    }
  }
  for (const retention of rows.filter(retentionEdge)) {
    const prior = precedents.get(retention);
    const validHistory = prior && edgeOf(prior, "buffer-attached", "end") && prior.outcome === "success" &&
      prior.item === retention.item && logicalBuffer(prior, retention) &&
      !history.some(row => bufferRetired(row) &&
        actualBuffer(row, retention) && row.sequence > prior.sequence && row.sequence <= retention.sequence);
    const { selected, observed, changes, surviving, snapshot, retired } = complete(retention, "retained");
    const position = selected?.[0].targetPosition;
    const checked = validHistory && position !== undefined && observed !== null;
    const offTarget = checked && !coversPosition(observed, position);
    const covered = checked && !retired && coversPosition(surviving, position);
    const replaced = !offTarget && (retired || changes.length > 0 && surviving !== null && !covered);
    const state = offTarget ? "inapplicable" : covered ? "completed" : replaced ? "superseded" : "unknown";
    const reason = offTarget ? "not-applicable" : covered ? null : replaced ? "replaced" :
      position === undefined ? "missing-bound" : surviving === null && selected ? "missing-range-slice" : "missing-row-evidence";
    if (!covered && !offTarget) note(reason, retention, [...(selected ?? []), ...changes, retention]);
    result.push({ value: { ...choose(retention, bufferKeyFields), required: offTarget ? false : required, state, reason,
      snapshot: offTarget ? selected[0].snapshot : snapshot, ranges: offTarget ? observed : replaced ? null : surviving,
      evidence: refs([retention, ...[prior, retired].filter(Boolean), ...changes, ...(selected ?? [])]) },
      ready: Boolean(covered), anchor: retention });
  }
  if (!result.length && current && required !== false) result.push({ value: { ...choose(current, bufferKeyFields),
    required: null, state: "unknown", reason: "buffer-pending", snapshot: null, ranges: null, evidence: refs([current]) }, ready: false });
  return result.sort((a, b) => by(...bufferKeyFields)(a.value, b.value));
}

function matchingRemote(item, edges, transfer) {
  if (!transfer.currentAttempt) return [];
  const attempt = transfer.attempts.find(attempt => attempt.owner === transfer.currentAttempt.owner &&
    attempt.op === transfer.currentAttempt.op && attempt.relation === "current");
  if (!attempt || attempt.request === undefined || attempt.wire === undefined) return [];
  const row = item.sn === "init" ? (item.stream === "alt-audio" ? "P13.a" : "P13.v") :
    item.sn !== undefined ? (item.stream === "alt-audio" ? "P12.a" : "P12.v") : null;
  if (!row) return [];
  return edges.filter(value => value.producer === "proxy" && sameDeliveryScope(value.scope, item.scope) && value.row === row &&
    value.request === attempt.request && value.wire === attempt.wire && value.output !== undefined &&
    (value.sn === item.sn || value.sn === undefined && value.item === item.item));
}

const parseIdentity = ["player", "selection", "item", "chunk", "track", "stream", "sn", "level", "cc", "part", "attempt"];
function parseDispatch(result, rows, precedents) {
  if (!edgeOf(result, "parse-result", "end") || result.outcome !== "success" ||
      [result.player, result.selection, result.item, result.chunk].some(value => value === undefined)) return null;
  const candidates = rows.filter(row => edgeOf(row, "parse-dispatch", "dispatch") && row.op === result.op &&
    row.row === result.row && row.sequence < result.sequence && same(row, result, parseIdentity) &&
    compatible(row, result, ["request", "wire", "association", "lane"]) &&
    (!result.predecessor || precedents.get(result) === row) && (!row.predecessor || precedents.has(row)));
  return candidates.length === 1 ? candidates[0] : null;
}

const demandKey = row => tuple(row.request, row.attempt);

function projectDemand(rows, transfer, ledger, requestOwners, precedents) {
  const first = rows[0];
  const attempt = transfer.attempts.find(row => row.relation === "current");
  const attemptNumber = transfer.currentAttempt?.attempt;
  const joins = row => {
    if (row.item !== undefined) {
      return rows.includes(row) && (!attempt || row.request === attempt.request &&
        (attemptNumber === undefined || row.attempt === attemptNumber) && compatible(row, attempt, ["wire"]));
    }
    if (!attempt || attemptNumber === undefined || attempt.request !== row.request || attemptNumber !== row.attempt ||
        !compatible(row, attempt, ["wire"])) return false;
    const owners = (requestOwners.get(demandKey(row)) ?? []).filter(owner =>
      compatible(owner, row, ["wire"]));
    const items = unique(owners, itemKey);
    const wires = new Set(owners.map(owner => owner.wire).filter(wire => wire !== undefined));
    return items.length === 1 && itemKey(items[0]) === itemKey(first) && wires.size <= 1 &&
      (row.wire === undefined || wires.has(row.wire));
  };
  const observed = ledger.filter(joins);
  const starts = observed.filter(row => row.phase === "release");
  if (starts.length !== 1) return { state: "unknown", reason: "missing-row-evidence", evidence: [] };
  const release = starts[0];
  const ends = observed.filter(row => withinTerminal(row) && same(release, row, ["op", "request", "attempt"]) &&
    compatible(release, row, ["wire"]) && row.sequence > release.sequence &&
    (!row.predecessor || precedents.get(row) === release));
  const disposition = ends.length === 1 ? ends[0] : null;
  return { state: disposition ? statusOf(disposition) : "active", reason: disposition?.reason ?? null,
    evidence: refs(disposition ? [release, disposition] : [release]) };
}

function withinTerminal(row) {
  return ["end", "discard"].includes(row.phase) && row.outcome !== undefined;
}

function projectItems(edges, admitted, counters, cut, precedents, provedReceipts, note, playlistProofs) {
  const own = edges.filter(row => row.producer === "browser");
  const scoped = own.filter(row => sameDeliveryScope(row.scope, cut.scope));
  const current = scoped.filter(row => compatible(row, cut, ["player"]));
  const applied = (stream, player) => current.findLast(row => row.player === player &&
    (stream === "alt-audio" ? observedSoundSelection(row) : row.row === "Quality" &&
      row.outcome === "success" && row.phase === "end" && row.selection !== undefined));
  const itemStarts = group(current.filter(row => row.item !== undefined && row.player !== undefined && row.selection !== undefined &&
    (loader(row) && ["begin", "dispatch"].includes(row.phase) || edgeOf(row, "request-dispatch", "dispatch"))),
  row => tuple(row.player, row.item));
  const selected = row => {
    if (!row.stream) return compatible(row, cut, ["selection"]);
    const latest = applied(row.stream, row.player);
    if (!latest?.selection) return true;
    if (row.selection !== latest.selection) return false;
    // The selection lifetime is fixed when the observed item is requested.
    // A later body edge relabelled onto the replacement cannot move that item.
    const original = itemStarts.get(tuple(row.player, row.item))?.[0];
    return row.stream !== "alt-audio" || !original || original.selection === row.selection;
  };
  const currentItems = current.filter(row => row.item !== undefined && row.player !== undefined && row.selection !== undefined &&
    (isAttemptEdge(row) || row.kind === "demand-release" || row.kind === "page-retained" ||
      edgeOf(row, "buffer-attached", "end") && row.outcome === "success") && selected(row));
  const groups = group(currentItems, itemKey);
  for (const row of current.filter(row => acceptedMarker(row) && row.reason === "missing-identity")) {
    note("missing-identity", row, [row], cut.item && row.item === cut.item ? "gap" : "unavailable");
  }
  const browserRanges = admitted.filter(row => row.event === "delivery-range" && sameDeliveryScope(row.scope, cut.scope));
  const history = own.filter(row => row.row === "B9" && ["buffer-created", "buffer-attached", "buffer-retired"].includes(row.kind));
  const ledger = scoped.filter(row => edgeOf(row, "demand-release"));
  const requestOwners = group(scoped.filter(row => isAttemptEdge(row) &&
    [row.item, row.player, row.selection, row.request, row.attempt].every(value => value !== undefined)), demandKey);
  const result = [];
  const pictures = [];
  const details = new Map();
  const retentionSamples = group(browserRanges.filter(range => range.phase === "retained" && range.targetPosition !== undefined),
    range => tuple(range.incarnation, range.op, range.snapshot));
  const positions = [...retentionSamples.values()].filter(parts => {
    const sample = parts[0];
    return completeSnapshot(parts) !== null && parts.every(part => logicalBuffer(part, sample) && part.item === sample.item) &&
      history.some(member => member.op === sample.op && member.item === sample.item && retentionEdge(member) &&
        logicalBuffer(member, sample) && sameDeliveryScope(member.scope, sample.scope) &&
        member.sequence <= sample.sequence && precedents.has(member));
  }).map(parts => parts[0]);
  const positionFor = row => current.findLast(record => record.row === "B4.alloc" &&
    edgeOf(record, "position", "end") && record.outcome === "success" && compatible(row, record, ["player", "selection"]))?.value ??
    positions.findLast(sample => logicalBuffer(sample, row))?.targetPosition;
  for (const candidates of groups.values()) {
    const first = candidates[0];
    const rows = current.filter(row => row.item === first.item && same(row, first, opScopeFields));
    const coordinates = Object.assign({}, ...rows.map(row => choose(row, itemFields)));
    const observedStream = rows.find(row => isAttemptEdge(row) && row.stream !== undefined)?.stream;
    if (observedStream !== undefined) coordinates.stream = observedStream;
    const required = rows.some(row => ["not-required", "not-applicable"].includes(row.reason) && row.row === "Demand") ? false :
      rows.some(row => loader(row) || row.kind === "request-dispatch" || row.kind === "demand-release" ||
        edgeOf(row, "buffer-attached", "end") && row.outcome === "success") ? true : null;
    const transfer = projectTransfer(rows, counters, required, precedents, provedReceipts, note);
    const demand = required === false ? { state: "inapplicable", reason: "not-required", evidence: [] } :
      projectDemand(rows, transfer, ledger, requestOwners, precedents);
    const currentAttempt = transfer.attempts.find(row => row.relation === "current");
    const target = [...provedReceipts].findLast(([receipt]) => currentAttempt && rows.includes(receipt) &&
      same(receipt, currentAttempt, ["request", "wire"]))?.[1];
    const remote = target ? matchingRemote(first,
      edges.filter(row => row.incarnation === target.incarnation && row.sequence < target.sequence), transfer) : [];
    const successes = remote.filter(row => row.phase === "end" && row.outcome === "success");
    const answer = new Set(successes.map(row => row.output)).size === 1 ? successes.at(-1) : undefined;
    if (answer) coordinates.output = answer.output;
    const resolved = new Map();
    const matchesAttempt = (row, depth = 0) => {
      if (depth > 128 || !row) return false;
      if (resolved.has(row)) return resolved.get(row);
      let match;
      if (row.request !== undefined || row.wire !== undefined) {
        match = Boolean(currentAttempt && row.request === currentAttempt.request && row.wire === currentAttempt.wire &&
          (!isAttemptEdge(row) || row.attempt === undefined || row.attempt === transfer.currentAttempt.attempt));
      } else if (edgeOf(row, "parse-result")) {
        match = matchesAttempt(parseDispatch(row, rows, precedents), depth + 1);
      } else if (row.predecessor && precedents.has(row)) {
        match = matchesAttempt(precedents.get(row), depth + 1);
      } else {
        match = transfer.attempts.length <= 1;
      }
      resolved.set(row, match);
      return match;
    };
    const clock = rows.filter(row => row.row === "AudioClock" && (edgeOf(row, "missing-picture-clock", "block") ||
      edgeOf(row, "clock-consumed", "release") && precedents.has(row)));
    const blocked = clock.at(-1)?.phase === "block";
    const pageEdges = rows.filter(row => (append(row) || /^B8\./.test(row.row)) && matchesAttempt(row));
    const parses = pageEdges.filter(row => parseDispatch(row, rows, precedents));
    const processing = pageEdges.at(-1);
    const state = required === false ? "inapplicable" : blocked ? "blocked" : !processing ? "unknown" : statusOf(processing);
    const pageEvidence = [...clock, ...pageEdges];
    const page = { state, reason: blocked ? "clock-pending" : processing?.reason ?? (!processing ? "unobserved" : null),
      remainingWork: null, evidence: refs(pageEvidence),
      predecessors: refs(pageEvidence.flatMap(row => precedents.has(row) ? [precedents.get(row)] : [])) };
    const selectedItem = cut.item === undefined || cut.item === first.item;
    const projected = projectBuffers(rows, browserRanges, history, required, {
      precedents, parses, matchesAttempt, current, transfer, positionFor, selectedItem
    }, note);
    const playlist = transfer.state === "completed" && rows.findLast(row => {
      const body = precedents.get(row);
      return ["B5", "B6.a.p"].includes(row.row) && edgeOf(row, "parse-playlist", "end") && row.outcome === "success" &&
        currentOwner(row, body) && edgeOf(body, "body-validated", "end") && acceptedMarker(body) &&
        same(row, body, ["row", "item", "player", "selection", "stream"]) && matchesAttempt(row) && matchesAttempt(body);
    });
    const membership = projected.filter(entry => entry.value.required === true);
    const retained = membership.some(entry => entry.ready && retentionEdge(entry.anchor));
    const inNewWork = transfer.state === "completed" && membership.every(entry => entry.ready);
    const currentBuffers = projected.map(entry => entry.value);
    const muxed = coordinates.stream === "muxed" || rows.some(muxedAppend);
    const hasMuxedProof = !muxed || ["audio", "video"].every(type =>
      membership.some(entry => entry.value.trackType === type && entry.ready));
    if (!blocked && (playlist || membership.length && (retained && membership.every(entry => entry.ready) || inNewWork) && hasMuxedProof)) {
      page.state = "completed";
      if (playlist) {
        page.evidence = refs([...pageEvidence, playlist]);
        page.predecessors = refs([precedents.get(playlist)]);
      }
      page.reason = null;
      page.remainingWork = { value: 0, unit: "operations" };
    } else if (!blocked && page.state === "completed") {
      page.state = processing && append(processing) ? "unknown" : "active";
      page.reason = "buffer-pending";
    }
    const offTarget = projected.length > 0 && projected.every(entry => entry.value.state === "inapplicable") &&
      rows.every(row => !isAttemptEdge(row) && !append(row));
    if (required && selectedItem && !offTarget && ["body-accepted", "buffer-observed"].includes(cut.kind) && !retained &&
        !["completed", "held", "failed", "cancelled", "superseded"].includes(transfer.state)) {
      note("missing-row-evidence", first, candidates);
    }
    const unfinished = !["failed", "cancelled", "superseded"].includes(transfer.state) && page.state !== "completed";
    if (cut.kind === "buffer-observed" && selectedItem && required && !offTarget && unfinished) {
      note("missing-row-evidence", first, [...rows, ...remote]);
    }
    const missingOutput = required && target && first.sn !== undefined && transfer.state === "completed" && !answer;
    if (missingOutput && selectedItem && ["body-accepted", "buffer-observed"].includes(cut.kind)) {
      note("missing-row-evidence", first, [...rows, ...remote]);
    }
    const entry = { scope: first.scope, item: first.item, required: offTarget ? false : required,
      ...coordinates, demand, transfer, page, buffers: currentBuffers, evidence: refs([...rows, ...remote]) };
    if (cut.kind === "buffer-observed" && selectedItem && entry.required && coordinates.sn !== "init" &&
        ["main", "muxed"].includes(coordinates.stream ?? cut.stream)) pictures.push(entry);
    details.set(entry, { first, rows, remote, missingOutput, membership });
    result.push(entry);
  }
  for (const picture of pictures) {
    const { first } = details.get(picture);
    const inventory = current.findLast(row => row.row === "AudioList" && row.audioState !== undefined &&
      row.player === picture.player && (row.audioState === "separate" || compatible(row, picture, ["selection"])));
    if (inventory?.audioState === "separate") {
      const sound = applied("alt-audio", picture.player);
      const candidates = result.filter(item => item.player === picture.player && item.selection === sound?.selection &&
        item.stream === "alt-audio" && item.required && item.sn !== "init");
      const pictureBuffers = picture.buffers.filter(buffer => buffer.state === "completed" && buffer.trackType === "video");
      const pictureRanges = pictureBuffers.flatMap(buffer => buffer.ranges ?? []);
      const target = pictureBuffers.map(buffer => positionFor({ ...first, ...buffer }))
        .find(position => position !== undefined && coversPosition(pictureRanges, position));
      const matching = candidates.filter(item => item.page.state === "completed" && item.buffers.some(buffer =>
        buffer.required && buffer.trackType === "audio" && buffer.state === "completed" &&
        (target !== undefined ? coversPosition(buffer.ranges, target) :
          pictureRanges.some(([start, end]) => buffer.ranges?.some(([a, b]) => start < b && a < end)))));
      if (edgeOf(inventory, "inventory", "end") && inventory.outcome === "success" && inventory.selection !== undefined) {
        if (matching.some(item => !details.get(item).missingOutput)) continue;
        // This is a picture cut, not a future audio ACK. A buffer whose exact
        // selected append is still executing is observed, but not completed.
        const inFlight = candidates.filter(item => {
          const { missingOutput, membership } = details.get(item);
          const pending = membership.filter(buffer => buffer.pending);
          return pending.length === 1 && !missingOutput && item.page.state === "active" &&
            ["active", "completed"].includes(item.demand.state) &&
            details.get(picture).membership.some(buffer => buffer.ready && buffer.value.trackType === "video" &&
              edgeOf(buffer.anchor, "append-media", "ack") && currentOwner(cut, pending[0].anchor) &&
              ordinal(buffer.anchor.cc) && buffer.anchor.cc === pending[0].anchor.cc);
        });
        if (picture.page.state === "completed" && pictureRanges.length && inFlight.length === 1) continue;
      }
      for (const item of candidates) {
        const detail = details.get(item);
        if (item.demand.state === "active" || item.demand.state === "completed" || detail.missingOutput) {
          note("missing-row-evidence", detail.first, [...detail.rows, ...detail.remote]);
        }
      }
    } else if (inventory && inventory.audioState !== "unknown") continue;
    note("audio-unknown", { ...first, row: "AudioList" }, inventory ? [inventory] : []);
  }
  // The old measured load remains historical. This current value lineage is
  // neither a transfer attempt nor a new parse or buffer membership.
  for (const [row, proof] of playlistProofs) {
    if (result.some(value => itemKey(value) === itemKey(row))) continue;
    const { evidence } = proof;
    result.push({ scope: row.scope, ...choose(row, playlistIdentity), required: true,
      demand: { state: "unknown", reason: "unobserved", evidence: [] },
      transfer: { state: "held", reason: "retained-page", currentAttempt: null, totalBytes: null,
        receivedBytes: null, acceptedBytes: null, remainingBytes: null, attempts: [], evidence },
      page: { state: "held", reason: "retained-page", remainingWork: null, evidence, predecessors: refs([proof.parse]) },
      buffers: [], evidence });
  }
  return result.sort((a, b) => scopeOrder(a, b) || compare(a.item, b.item) || by(...opScopeFields)(a, b));
}

const reportReceipt = row => row.row === "C2" && row.producer === "proxy" && edgeOf(row, "replica-wire", "receive");
const transmittedReport = row => row.row === "C2" && row.producer === "browser" && edgeOf(row, "replica-wire", "end");
function projectReports(edges, cut, lanePairs, precedents, note) {
  const local = edges.filter(row => row.row === "C2" && row.producer === "browser");
  const inbound = edges.filter(reportReceipt);
  const reports = [];
  for (const rows of group(local, row => tuple(row.incarnation, scopeKey(row.scope), row.op)).values()) {
    if (!sameDeliveryScope(rows[0].scope, cut.scope)) continue;
    const captures = rows.filter(row => edgeOf(row, "report-capture", "begin"));
    const sent = rows.filter(transmittedReport);
    const wire = sent.length === 1 ? sent[0] : null;
    const publications = rows.filter(row => edgeOf(row, "report-published", "end") && row.outcome === "success" &&
      (!wire || row.sequence < wire.sequence));
    const publication = publications.length === 1 ? publications[0] : null;
    const coalesced = publication && rows.find(row => edgeOf(row, "report-published", "discard") &&
      row.reason === "coalesced" && row.sequence > publication.sequence && (!wire || row.sequence < wire.sequence));
    const refused = rows.findLast(row => edgeOf(row, "report-published", "discard") && row.outcome === "refused" &&
      row.reason !== "coalesced");
    const capture = captures.length === 1 ? captures[0] : null;
    const transmitted = capture && publication && wire && !coalesced && capture.sequence < publication.sequence &&
      compatible(wire, publication, ["reportMode"]) &&
      (!wire.predecessor || precedents.get(wire) === publication);
    const sharesWire = row => row.wire === wire.wire && (row.consumer ?? row.scope?.consumer) === wire.scope.consumer;
    const possible = transmitted && !local.some(row => row !== wire && transmittedReport(row) && sharesWire(row)) ?
      inbound.filter(row => sharesWire(row) && (!row.scope || sameDeliveryScope(row.scope, wire.scope)) &&
        compatible(row, wire, ["sizeBytes"]) && !lanePairs.some(pair =>
          same(pair.browser, endpoint(wire), ["owner", "association", "lane"]) !==
          same(pair.proxy, endpoint(row), ["owner", "association", "lane"]))) : [];
    const received = possible.length === 1 ? possible[0] : null;
    const dispositions = received ? edges.filter(row => row.row === "C2" && edgeOf(row, "report-adopted") &&
      withinTerminal(row) && precedents.get(row) === received) : [];
    const adopted = dispositions.length === 1 ? dispositions[0] : null;
    const snapshots = adopted?.outcome === "success" ? edges.filter(row => row.row === "Demand" &&
      edgeOf(row, "demand-snapshot") && (precedents.get(row) === adopted || precedents.get(row) === received)) : [];
    const snapshot = snapshots.length === 1 ? snapshots[0] : null;
    if (wire && !adopted) note(possible.length > 1 || dispositions.length > 1 ? "ambiguous-peer" : "missing-peer",
      wire, [wire], "unavailable");
    const observe = row => row ? { state: statusOf(row), reason: row.reason ?? null, evidence: refs([row]) } :
      { state: "unknown", reason: "unobserved", evidence: [] };
    const mode = transmitted ? wire.reportMode ?? publication.reportMode ?? null : publication?.reportMode ?? null;
    const demand = observe(snapshot);
    if (mode === "reduced" && demand.state === "completed") {
      demand.state = "unknown";
      demand.reason = "missing-row-evidence";
    }
    reports.push({ op: rows[0].op, scope: rows[0].scope, mode, capture: observe(capture),
      publication: observe(publication ?? refused), wire: observe(transmitted ? wire : null),
      disposition: coalesced ? "coalesced" : transmitted ? "sent" : refused ? "refused" : null,
      adoption: { ...observe(adopted), evidence: refs([received, adopted].filter(Boolean)) }, demand });
  }
  return reports.sort(by("op"));
}

function intervalGroup(row) {
  if (row.row === "R6") return "contention";
  if (row.row === "AudioClock" || ["producer-wait", "response-ready", "fragment-held", "file-released"].includes(row.kind)) return "producer-wait";
  if (["FileRead", "Rewrite", "MediaList", "MasterList"].includes(row.row)) return "local-work";
  if (/^B8\./.test(row.row) || row.row === "B9" || append(row)) return "page-envelope";
  if (row.row === "Drain" && ["native-send", "response-receive", "done-marker", "backpressure", "low-water"].includes(row.kind)) return "link-observed";
  return "request-envelope";
}
const httpEnvelope = row => row.row === "HTTP" && ["in-process", "loopback", "handler", "direct-http"].includes(row.kind);
const sameHttpRequest = (a, b) => a.request !== undefined && currentOwner(b, a) &&
  same(a, b, ["request", "wire"]) && compatible(a, b, ["association", "lane"]);

function closedHttpEnvelopes(edges) {
  const envelopes = edges.filter(httpEnvelope);
  const finishes = edges.filter(row => row.row === "HTTP" && edgeOf(row, "local-eof", "end") &&
    row.endedAt !== undefined);
  const pairs = [];
  for (const begin of envelopes.filter(row => row.phase === "begin" && row.startedAt !== undefined)) {
    const terminals = envelopes.filter(row => withinTerminal(row) && row.endedAt === undefined &&
      row.op === begin.op && row.kind === begin.kind && sameHttpRequest(begin, row));
    if (terminals.length !== 1) continue;
    const [terminal] = terminals;
    if (terminal.phase === "discard" ? terminal.outcome !== "cancelled" : !["success", "failed"].includes(terminal.outcome)) continue;
    // The request's observed duration does not depend on its disposition.
    const matching = finishes.filter(eof => sameHttpRequest(begin, eof) && sameHttpRequest(eof, terminal) &&
      eof.startedAt === begin.startedAt && same(eof, terminal, ["outcome", "status"]));
    if (matching.length === 1) pairs.push({ begin, terminal, eof: matching[0] });
  }
  return pairs.filter(pair => pairs.filter(other => other.eof === pair.eof).length === 1);
}

function projectIntervals(edges, gaps, note) {
  const closed = closedHttpEnvelopes(edges);
  const matched = new Set(closed.flatMap(({ begin, eof }) => [begin, eof]));
  const nestedEof = row => edgeOf(row, "local-eof", "end") && edges.some(other => other.row === "HTTP" &&
    ["in-process", "loopback", "handler", "direct-http"].includes(other.kind) && other.phase === "end" &&
    row.request !== undefined && same(row, other, ["incarnation", "request", "wire", "startedAt", "endedAt"]) &&
    sameDeliveryScope(row.scope, other.scope) && (row.op === other.op || witnessRef(row, other)));
  const groups = group(edges, row => tuple(row.incarnation, scopeKey(row.scope), row.row, row.op, row.attempt));
  const spans = [];
  const add = (row, group, startAt, endAt, evidence, bounded = false) => {
    const known = startAt !== null && endAt !== null;
    const reason = (bounded ? row.reason ?? "native-internals" : null) ?? (known ? null : row.reason ?? "missing-bound");
    spans.push({ owner: row.incarnation, row: row.row, op: row.op, ...choose(row, ["attempt", "item"]), group, kind: row.kind,
      status: known && !bounded ? "known" : startAt !== null ? "bounded" : "unknown", reason,
      startAt, endAt, durationMs: known ? endAt - startAt : null, evidence: refs(evidence) });
  };
  for (const { begin, terminal, eof } of closed) {
    add(begin, intervalGroup(begin), begin.startedAt, eof.endedAt, [begin, eof, terminal]);
  }
  for (const rows of groups.values()) {
    const tail = meaningfulTail(rows);
    const marks = rows.filter(row => row.startedAt !== undefined && !matched.has(row));
    const finished = marks.filter(row => row.endedAt !== undefined);
    const opaque = row => ["native-internals", "unsupported", "missing-bound"].includes(row.reason) || row.kind === "parse-bound";
    for (const record of finished) if (!append(record) && !nestedEof(record)) {
      add(record, intervalGroup(record), record.startedAt, record.endedAt, [record], opaque(record));
    }
    for (const record of marks) if (!append(record) && record.endedAt === undefined && !finished.some(value =>
      value.startedAt === record.startedAt || value.startedAt >= record.startedAt && intervalGroup(value) === intervalGroup(record))) {
      add(record, intervalGroup(record), record.startedAt, null, [record], opaque(record));
    }
    if (append(tail)) {
      const dispatch = rows.findLast(row => row.phase === "dispatch");
      const queue = rows.find(row => row.phase === "queue") ?? edges.find(row => row.incarnation === tail.incarnation &&
        row.row === tail.row && row.op === tail.op && row.phase === "queue" && (row.attempt === undefined || row.attempt === tail.attempt) &&
        sameDeliveryScope(row.scope, tail.scope) && same(row, tail, ["item", "chunk", "player", "selection"]) &&
        compatible(row, tail, ["buffer", "track", "trackType"]));
      const ack = rows.findLast(row => row.phase === "ack");
      if (queue && (queue.attempt === tail.attempt || dispatch || ack)) {
        // The queue timestamp and the ack's actual publication bound the
        // whole operation. An explicitly enclosed execution is narrower.
        const start = queue.startedAt ?? queue.at;
        const end = ack ? ack.endedAt ?? ack.at : null;
        if (end === null || end >= start) add(tail, "page-envelope", start, end, ack ? [queue, ack] : [queue], true);
      } else if (ack?.startedAt !== undefined && ack.endedAt !== undefined && !dispatch) {
        add(ack, "page-envelope", ack.startedAt, ack.endedAt, [ack], true);
      }
      if (queue && dispatch && dispatch.sequence > queue.sequence && dispatch.at >= queue.at) add(dispatch, "page-queue", queue.at, dispatch.at, [queue, dispatch]);
      if (dispatch && ack && ack.sequence > dispatch.sequence && (ack.endedAt ?? ack.at) >= dispatch.at) {
        add(ack, "page-execution", dispatch.at, ack.endedAt ?? ack.at, [dispatch, ack], opaque(ack));
      }
    }
  }
  const measurements = unique(spans, span => tuple(...["owner", "row", "op", "attempt", "group", "kind", "startAt", "endAt"].map(key => span[key])))
    .sort(by("owner", "group", "startAt", "row", "op", "attempt", "kind"));
  const totals = [];
  for (const spans of group(measurements, value => tuple(value.owner, value.group)).values()) {
    const { owner, group: category } = spans[0];
    const complete = spans.every(span => span.durationMs !== null) && !gaps.some(gap => gap.kind === "gap" && gap.owner === owner);
    const intervals = spans.filter(span => span.durationMs !== null);
    let end = null;
    let union = 0;
    let sum = 0;
    for (const { startAt, endAt, durationMs } of intervals) {
      sum += durationMs;
      union += Math.max(0, endAt - Math.max(startAt, end ?? startAt));
      end = Math.max(endAt, end ?? endAt);
    }
    totals.push({ owner, group: category, sumMs: intervals.length ? sum : null, unionMs: intervals.length ? union : null,
      complete, evidence: unique(spans.flatMap(span => span.evidence), ref => tuple(ref.owner, ref.sequence)).sort(by("owner", "sequence")) });
  }
  for (const span of measurements.filter(span => span.reason === "native-internals" || span.reason === "unsupported")) {
    note(span.reason, span, [], "unavailable");
  }
  return { spans: measurements, totals: totals.sort(by("owner", "group")) };
}

const selectorFields = ["page", "action", "revision", "generation"];
function provisionalOrigin(browser, cut, charge) {
  const { page, action, revision } = cut.scope;
  if (revision !== 0) return false;
  const [begin, end, extra] = browser.filter(visit(charge, row => row.event === "input" && row.page === page && row.input === action));
  return begin?.phase === "begin" && begin.originAt === cut.originAt && begin.originAt <= begin.at &&
    extra === undefined && (end === undefined || end.phase === "end" && end.kind === begin.kind &&
      end.originAt === begin.originAt && end.outcome === "success");
}

function originalAction(browser, cut, charge) {
  const { page, action, revision } = cut.scope;
  const actions = browser.filter(visit(charge, row => row.event === "action" && row.page === page && row.action === action));
  if (!actions.length) return provisionalOrigin(browser, cut, charge);
  const begin = actions[0];
  if (begin.phase !== "begin" || begin.originAt !== cut.originAt || begin.originAt > begin.at) return false;
  let current = begin;
  let terminal;
  for (const row of actions.slice(1)) {
    charge?.(1);
    if (row.originAt !== cut.originAt || row.phase === "begin") return false;
    if (row.phase === "revise") {
      if (row.revision <= current.revision || terminal && (row.kind !== "retry" ||
          !["failed", "timeout", "no-frame"].includes(terminal.outcome))) return false;
      current = row;
      terminal = undefined;
    } else {
      if (row.revision !== current.revision || terminal) return false;
      terminal = row;
    }
  }
  if (current.revision !== revision) return false;
  const inputs = new Set(browser.filter(visit(charge, row => row.event === "identity" && row.page === page && row.action === action &&
    (row.revision === undefined || row.revision <= revision) && row.sequence > begin.sequence))
    .map(visit(charge, row => row.input ?? (row.relation === "input" ? row.value : undefined))).filter(visit(charge, value => value !== undefined)));
  return inputs.size === 1 && browser.some(visit(charge, row => row.event === "input" && row.phase === "begin" &&
    row.page === page && inputs.has(row.input) && row.originAt === cut.originAt && row.originAt <= row.at &&
    row.sequence < begin.sequence));
}

function isAllocationRefusal(row, cut) {
  return row.row === "B1" && edgeOf(row, "allocation", "end") && cut.request !== undefined &&
    row.outcome === "refused" && row.reason === "terminal-response";
}

function witnessedAllocationRefusal(bound, edges) {
  // These marks come from the same browser request operation. The denial
  // alone cannot prove that this cut saw that request dispatched and answered.
  const marks = edges.filter(row => row.row === "B1" && edgeOf(row, "allocation") &&
    same(row, bound, ["incarnation", "op"]) && sameDeliveryScope(row.scope, bound.scope));
  const [dispatch, receipt, end] = marks;
  return marks.length === 3 && dispatch.phase === "dispatch" && receipt.phase === "receive" &&
    end === bound && marks.every(row => same(row, bound, ["request", "attempt", "wire", "association", "lane"]));
}

function isCutMilestone(row, cut) {
  if (playlistRecord(row)) return false;
  if (!activeBrowserObservation(row, cut) || row.op !== cut.op || row.sequence >= cut.sequence ||
      ["player", "selection", "item", "request"].some(key => cut[key] !== undefined && cut[key] !== row[key])) return false;
  const success = row.outcome === "success" || row.outcome === "no-change";
  switch (cut.kind) {
    case "allocation-ready":
      return row.row === "B4.alloc" && (edgeOf(row, "position", "end") && row.outcome === "success" && row.value !== undefined ||
        edgeOf(row, "allocation-seek") && (row.phase === "ready" || row.phase === "end" && success)) ||
        row.row === "B1" && (row.phase === "ready" || row.phase === "end" && success);
    case "body-accepted": return edgeOf(row, "transfer-accepted", "end") && success;
    case "page-blocked": return row.phase === "block" && (loader(row) && row.kind === "loader-gate" ||
      append(row) || row.kind === "missing-picture-clock");
    case "parsed": return /^B8\./.test(row.row) && edgeOf(row, "parse-result", "end") && success;
    case "append-queued": return append(row) && row.phase === "queue" && row.player !== undefined &&
      row.selection !== undefined && row.item !== undefined && row.chunk !== undefined;
    case "buffer-observed": return append(row) && row.phase === "ack" && success || retentionEdge(row) ||
      row.event === "delivery-range" && ["ack", "retained"].includes(row.phase);
    case "terminal": return isAllocationRefusal(row, cut) || withinTerminal(row) &&
      (loader(row) || ["HlsCancel", "Demand", "B11", "Drain"].includes(row.row));
    default: return false;
  }
}

function certifiedCut(bound, cut, items, edges, precedents) {
  if (!bound) return false;
  const item = items.find(value => value.item === bound.item && value.player === bound.player && value.selection === bound.selection);
  const hasProof = (refs, row) => refs?.some(value => value.owner === row.incarnation && value.sequence === row.sequence);
  if (cut.kind === "body-accepted") return item?.transfer.attempts.some(attempt => attempt.relation === "current" &&
    attempt.admission?.owner === bound.incarnation && attempt.admission?.sequence === bound.sequence);
  if (cut.kind === "buffer-observed") return item?.page.state === "completed" &&
    item.buffers.some(buffer => buffer.state === "completed" && hasProof(buffer.evidence, bound));
  if (cut.kind === "parsed") return Boolean(parseDispatch(bound, edges.filter(row => sameDeliveryScope(row.scope, cut.scope)), precedents)) &&
    item?.page.state !== "blocked";
  if (cut.kind === "terminal" && bound.row === "B1") return witnessedAllocationRefusal(bound, edges);
  if (cut.kind === "terminal" && bound.row === "Demand") return (item ? [item] : items).some(value =>
    hasProof(value.demand.evidence, bound));
  return true;
}

/** Resolve only current native playlist lineage at an actual visible browser slot. */
export function resolvePlaylistRetentions(records, options = {}) {
  return resolvePlaylistRetentionView(records, options);
}

// Internal checker adapter. Source locators are returned separately from
// the shared native proof; entries and raw prefix descriptors are already
// available, so neither needs a second conversion to a record array.
export function resolvePlaylistRetentionEntries(entries, options = {}) {
  const sources = new Map();
  const proof = resolvePlaylistRetentionView(entries, options, sources);
  return { proof, sources };
}

function resolvePlaylistRetentionView(records, { scope, throughSequence, originAt, verifiedPrefixes, charge }, sources) {
  const entryView = sources !== undefined;
  if (!Array.isArray(records) || !hasDeliveryScope(scope) || !entryView && (!ordinal(throughSequence) || throughSequence === 0) ||
      !Number.isFinite(originAt) || originAt < 0 || charge !== undefined && typeof charge !== "function") return [];
  const candidates = new Map();
  let last;
  const index = partition(records, charge, (row, input) => {
    if (row.producer === "browser") {
      if (row.incarnation !== scope.page || !entryView && row.sequence > throughSequence) return false;
      if (!last || row.sequence > last.sequence) last = row;
      if (playlistRecord(row) && sameDeliveryScope(row.scope, scope) && !candidates.has(row.sequence)) candidates.set(row.sequence, row);
    }
    if (entryView) sources.set(tuple(row.incarnation, row.sequence), input);
    return true;
  }, { entryView, cohortPage: scope.page });
  if (!candidates.size) return [];
  if (entryView) {
    // Derive the aperture's browser horizon from an actual admitted native
    // publication, not a remote clock or an asserted marker coordinate.
    throughSequence = last.sequence;
    verifiedPrefixes = verifiedPrefixes?.(last);
  }
  const gaps = [];
  const note = (reason, context, _evidence, kind = "gap") => gaps.push({ kind, reason, owner: context?.incarnation ?? context?.owner });
  const context = { incarnation: scope.page, scope, originAt };
  const facts = playlistBrowserFacts(context, { direct: true, verifiedPrefixes });
  const browser = admitStream(index.streams.get(scope.page) ?? [], throughSequence, index.conflicts.get(scope.page), note, scope.page, charge, facts.add);
  const origin = browser.at(-1)?.sequence === throughSequence && facts.hasAction && originalAction(facts.life, context, charge);
  const { proofs } = projectPlaylistRetentions(browser, context, index, facts.slots, facts.precedents, gaps, note, origin, { verifiedPrefixes, charge, facts, entryView });
  return [...candidates.values()].sort(visit(charge, by("sequence"))).map(visit(charge, row => {
    const proof = proofs.get(row);
    return { ...ref(row), scope: row.scope, state: proof ? "held" : "unknown",
      reason: proof ? "retained-page" : row.phase === "observe" ? row.reason : "missing-predecessor", evidence: proof?.evidence ?? refs([row]) };
  }));
}

/** Locate and reconstruct the witnessed state at one exact browser cut. */
export function reconstructDeliveryCut(records, selector) {
  const gaps = [];
  const note = (reason, context, evidence, kind = "gap") => {
    const owner = context?.incarnation ?? context?.owner;
    gaps.push({ kind, reason, ...(owner ? { owner } : {}), ...choose(context, gapFields), evidence: refs(evidence) });
  };
  const finish = result => {
    const ordered = unique(gaps, value => JSON.stringify(value)).sort(by("kind", "reason", "owner", ...gapFields));
    return { cut: result.cut, coverage: Boolean(result.cut && ordered.every(gap => gap.kind !== "gap")),
      gaps: ordered, rows: result.rows, items: result.items, physical: result.physical, intervals: result.intervals };
  };
  const empty = () => finish({ cut: null, rows: projectRows([], null, null, note), items: [],
    physical: { prefixes: [], lanePairs: [], counters: [] }, intervals: { spans: [], totals: [] } });
  if (!Array.isArray(records) || !selector || !["page", "action", "cut"].every(key => isOpeningId(selector[key])) ||
      !ordinal(selector.revision) || !(ordinal(selector.generation) || isOpeningId(selector.generation))) {
    note("invalid-cut-selector", null, []);
    return empty();
  }
  const index = partition(records);
  const selected = (index.streams.get(selector.page) ?? []).filter(row => row.event === "delivery-cut" && row.cut === selector.cut &&
    same(row.scope, selector, selectorFields));
  if (selected.length !== 1 || index.conflicts.get(selector.page)?.has(selected[0]?.sequence)) {
    note(selected.length ? "ambiguous-cut" : "missing-cut", { owner: selector.page }, []);
    return empty();
  }
  const cut = selected[0];
  const browser = admitStream(index.streams.get(cut.incarnation), cut.sequence, index.conflicts.get(cut.incarnation), note, cut.incarnation);
  const origin = originalAction(browser, cut);
  if (!origin) note("unverified-origin", cut, [cut]);
  const cutWitnesses = browser.filter(row => isCutMilestone(row, cut));
  const bound = cutWitnesses.findLast(edge) ?? cutWitnesses.at(-1);
  const selection = { ...choose(bound, ["player", "selection", "item", "request"]), ...cut };
  const paired = establishPeers(browser, index.streams, cut, note, index);
  const streams = [{ owner: cut.incarnation, through: cut.sequence, evidence: refs([cut]) }];
  const admitted = [...browser];
  for (const [owner, prefix] of paired.prefixes) {
    streams.push({ owner, through: prefix.through, evidence: refs(prefix.witnesses) });
    if (prefix.through !== null) admitted.push(...admitStream(index.streams.get(owner), prefix.through, index.conflicts.get(owner), note, owner));
  }
  admitted.sort(atSequence);
  const edges = admitted.filter(edge).filter(row => row.scope?.page === cut.scope.page || row.scope === undefined);
  const possiblePredecessors = new Map(admitted.map(row => [tuple(row.incarnation, row.sequence), row]));
  const precedents = new Map();
  const bufferHistory = group(edges.filter(row => row.producer === "browser" && row.row === "B9"), physicalBufferKey);
  const picture = cut.kind === "buffer-observed" && bound && edgeOf(bound, "append-media", "ack") &&
    bound.trackType === "video" ? bound : null;
  for (const row of edges) {
    const current = sameDeliveryScope(row.scope, cut.scope);
    const predecessor = preceding(row, possiblePredecessors, precedents, bufferHistory, current ? note : () => {}, picture);
    if (predecessor) precedents.set(row, predecessor);
    if (current && ["unsupported", "native-internals", "missing-bound", "missing-identity"].includes(row.reason)) {
      note(row.reason, row, [row], "unavailable");
    }
  }
  const counters = projectCounters(admitted, gaps, note);
  const { proofs: playlistProofs, currentPlaylists } = projectPlaylistRetentions(browser, selection, index, possiblePredecessors, precedents, gaps, note, origin);
  for (const [row, proof] of playlistProofs) precedents.set(row, proof.parse);
  const rows = projectRows(edges, selection, precedents, note, playlistProofs, currentPlaylists);
  const reports = projectReports(edges, cut, paired.lanePairs, precedents, note);
  if (reports.length) rows.C2.reports = reports;
  const admittedRecords = new Set(admitted);
  const provedReceipts = new Map([...paired.provedReceipts].filter(([receipt, target]) =>
    admittedRecords.has(target) && (!receipt.predecessor || precedents.get(receipt) === target)));
  const items = projectItems(edges, admitted, counters, selection, precedents, provedReceipts, note, playlistProofs);
  if (!certifiedCut(bound, selection, items, edges, precedents)) note("missing-cut-witness", cut, [cut]);
  const intervals = projectIntervals(edges.filter(row => sameDeliveryScope(row.scope, cut.scope)), gaps, note);
  return finish({ cut, rows, items, physical: { prefixes: streams.sort(by("owner")), lanePairs: paired.lanePairs, counters }, intervals });
}
