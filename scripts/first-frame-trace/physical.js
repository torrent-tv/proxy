import { hasObservationRequest, observationRequestKey, observationRequests } from './evidence.js';
import { MAX_AUDIT_RECORDS } from './intake.js';
import { buildGraph } from './physical-graph.js';
export { MAX_TRAVERSAL } from './physical-graph.js';
import { projectResources, projectWork } from './physical-work.js';
import { actionFields, actionIdentity, choose, clockEpochs, compatible, diagnostic, emptyBounds, entryKey, eventState, group,
  interval, locators, ownerSequence, same, tuple } from './physical-utils.js';

const MAX_GRAPH_NODES = MAX_AUDIT_RECORDS;
export const MAX_LINK_EXPANSION = 100_000;
const openingKey = record => tuple(record.incarnation, record.row, record.op, record.resource);
const genericKey = record => tuple(record.incarnation, record.job);
const scopeKey = record => tuple(...actionFields.map(field => (record.scope ?? {})[field]));

const parseAttempt = record => ['B8.v', 'B8.a'].includes(record.row) ? record.attempt : undefined;

const deliveryKey = record => parseAttempt(record) === undefined ? tuple(record.incarnation, record.op, scopeKey(record), record.row) :
  tuple(record.incarnation, record.op, scopeKey(record), record.row, parseAttempt(record));
const physicalDelivery = record => record.event === 'delivery-edge' && record.kind !== 'playlist-retained';
const deliveryBinding = record => tuple(record.incarnation, record.op, scopeKey(record));
const lifecycleStart = new Set(['start', 'begin', 'dispatch', 'acquire']);
const lifecycleFinish = new Set(['end', 'discard']);
const modelState = (record, kind) => kind === 'opening' && record.phase === 'release' ? 'executing' : eventState(record);

function makeModel(kind, owner, job, resource, qualifier = null) {
  return { id: tuple(kind, owner, job, resource, qualifier), owner, job, resource, kind, dependants: [], scopeWitnesses: [],
    satisfied: [], entries: [], lifecycle: [], lifecycleValid: true, start: null, end: null, state: 'unknown',
    intervals: [], work: null, service: null, evidence: [], reason: null };
}

// These are dispositions at a diagnostic owner, not alternatives to a
// missing execution lifecycle. The marker/cache/state and terminal must
// belong to the same native operation and clock segment.
function openingDisposition(model, end, epochs) {
  const r = end.record;
  if (r.phase !== 'end') return null;
  const before = model.entries.filter(entry => entry.record.sequence < r.sequence && entry.record.at <= r.at &&
    epochs.of(entry) === epochs.of(end));
  const markers = before.filter(({ record }) => record.event === 'opening-op' && record.phase === 'milestone');
  const branch = reason => markers.filter(({ record }) => record.mark === 'branch-selected' && record.reason === reason);
  // Preserve the existing route disposition: a browser may first retain it
  // after its terminal. That still needs independent route applicability.
  if (r.outcome === 'success' && r.reason === 'route-not-used' && branch(r.reason).length === 1) {
    return { kind: 'route', reason: r.reason };
  }
  const active = new Map(), disputed = new Set();
  for (const entry of before) {
    const record = entry.record;
    if (record.event !== 'opening-link') continue;
    const prior = active.get(record.edge);
    if (record.phase === 'attach') {
      if (prior) disputed.add(record.edge);
      else active.set(record.edge, entry);
    } else if (prior && !sameOpeningEdge(prior.record, record)) disputed.add(record.edge);
    else if (record.phase === 'detach') active.delete(record.edge);
  }
  const attached = [...active.values()].filter(entry => !disputed.has(entry.record.edge));
  if (!attached.length) return null;
  const proof = (kind, reason, witnessed = attached) => witnessed.length ? { kind, reason, attached: witnessed } : null;
  const beforeMarker = marker => attached.filter(entry => entry.record.sequence < marker.record.sequence);

  if (r.outcome === 'success') {
    if (r.row === 'A4' && [undefined, 'already-held'].includes(r.reason) && branch('already-held').length === 1) return proof('held', 'already-held', beforeMarker(branch('already-held')[0]));
    if (r.row === 'A9' && r.reason === 'not-required' && branch(r.reason).length === 1) return proof('not-required', r.reason, beforeMarker(branch(r.reason)[0]));
    if (['P3', 'P5'].includes(r.row)) {
      const expected = r.row === 'P3' ? ['container', 'returned-container'] : ['keyframes', 'answer-returned'];
      const returned = before.filter(({ record }) => record.event === 'opening-cache' && record.cache === 'hit' &&
        record.kind === expected[0] && record.proof === expected[1]);
      if (returned.length === 1) {
        return proof('cache', 'cache-hit', beforeMarker(returned[0]));
      }
    }
  }
  if (r.outcome === 'no-change' && r.reason === 'no-change' && ['P4', 'P4.1', 'P4.2'].includes(r.row) &&
      markers.filter(({ record }) => record.mark === 'no-change' &&
        (record.reason === undefined && r.row === 'P4' || record.reason === 'no-change' ||
          r.row === 'P4.2' && record.reason === 'stale-result')).length === 1) return proof('no-change', r.reason);
  if (r.outcome === 'skipped' && (r.row === 'X1' && r.reason === 'skipped-native' ||
      ['P4', 'P4.1'].includes(r.row) && r.reason === 'not-reached') && branch(r.reason).length === 1) return proof('skipped', r.reason);
  if (r.row === 'P4.2' && r.outcome === 'pending' && ['dependency-pending', 'source-ranges-missing'].includes(r.reason)) {
    const blocked = before.filter(({ record }) => record.event === 'opening-state' && record.state === 'blocked' &&
      record.reason === r.reason && same(record, r, ['output', 'segment']) &&
      attached.some(({ record: attach }) => same(attach.scope, record.scope, actionFields) &&
        same(attach, record, ['attempt', 'request']) && attach.sequence < record.sequence));
    if (blocked.length === 1) {
      const reading = blocked[0].record;
      return proof('blocked', r.reason, attached.filter(({ record: attach }) =>
        same(attach.scope, reading.scope, actionFields) && same(attach, reading, ['attempt', 'request']) && attach.sequence < reading.sequence));
    }
  }
  return null;
}

function lifecycle(model, epochs, diagnostics) {
  const isGeneric = model.kind === 'job';
  const events = model.entries.filter(({ record }) => record.event === (isGeneric ? 'job' : 'opening-op'));
  let phase = null;
  let previousState = 'unknown';
  for (const entry of events) {
    const record = entry.record;
    const disposition = !isGeneric && !model.start && !phase && !model.end && !model.disposition && model.lifecycleValid &&
      openingDisposition(model, entry, epochs);
    if (disposition) {
      model.disposition = entry;
      model.dispositionProof = disposition;
      model.reason = disposition.reason;
      model.state = disposition.kind === 'cache' ? 'cached' : disposition.kind === 'blocked' ? 'blocked' : 'unknown';
      continue;
    }
    if (model.end || model.disposition || record.phase === 'suspend' && (isGeneric && !model.start || previousState === 'paused') ||
        record.phase === 'resume' && previousState !== 'paused' ||
        isGeneric && lifecycleStart.has(record.phase) && model.start ||
        lifecycleFinish.has(record.phase) && !model.start && !phase && record.phase !== 'discard') {
      diagnostics.push(diagnostic('invalid-order', entry, { field: 'phase' }));
      model.lifecycleValid = false;
      continue;
    }
    if (record.phase === 'milestone') continue;
    const state = modelState(record, model.kind);
    if (state === 'unknown') continue;
    if (!model.start && (lifecycleStart.has(record.phase) || !isGeneric && record.phase === 'suspend')) model.start = entry;
    const epoch = epochs.of(entry);
    const changedEpoch = phase && epochs.of(phase) !== epoch;
    if (changedEpoch) {
      model.intervals.push(interval(phase.record.at, null, previousState, [model.id], [phase.source], { epoch: epochs.of(phase) }));
      diagnostics.push(diagnostic('clock-epoch', entry, { field: 'at', affects: ['measurement', 'integration'] }));
    } else if (phase && state !== previousState && record.at >= phase.record.at) {
      model.intervals.push(interval(phase.record.at, record.at, previousState, [model.id], [phase.source, entry.source], { epoch }));
    }
    if (phase && !changedEpoch && record.at < phase.record.at) {
      diagnostics.push(diagnostic('invalid-order', entry, { field: 'at' }));
      model.lifecycleValid = false;
    }
    if (state !== previousState || !phase || changedEpoch) phase = entry;
    previousState = state;
    model.state = state;
    model.lifecycle.push(entry);
    if (lifecycleFinish.has(record.phase)) {
      model.end = entry;
      phase = null;
    }
    if (record.reason) model.reason = record.reason;
  }
  if (phase && !['completed', 'cached', 'cancelled', 'failed'].includes(previousState)) {
    model.intervals.push(interval(phase.record.at, null, previousState, [model.id], [phase.source], { epoch: epochs.of(phase) }));
  }
  if (!model.lifecycleValid) {
    model.intervals = [];
    model.state = 'unknown';
    model.reason = 'invalid-order';
  }
}

// Opening edge IDs are native owner-prefix identities, not per-action or
// per-model IDs. Keep the first assertion and flag a conflicting reuse even
// when the foreign record never binds to this physical model.
const openingEdgeKey = row => tuple(row.incarnation, row.edge);
const sameOpeningEdge = (left, right) => same(left, right, ['incarnation', 'row', 'op', 'resource', 'peer', 'edge', 'role', 'request', 'attempt']) &&
  left.scope && right.scope && same(left.scope, right.scope, ['page', 'action', 'revision', 'consumer', 'generation']);
function openingEdgeAuthorities(entries) {
  const edges = new Map();
  for (const { record } of entries) {
    if (record.event !== 'opening-link') continue;
    const id = openingEdgeKey(record);
    const first = edges.get(id);
    if (!first) edges.set(id, { record, conflicted: false });
    else if (!sameOpeningEdge(first.record, record)) {
      first.conflicted = true;
      first.conflictSequence ??= record.sequence;
    }
  }
  return edges;
}

function dependants(model, terminals, diagnostics, epochs, audit = false, openingEdges = new Map()) {
  const history = audit ? [] : null;
  const attached = new Map();
  const allScopes = new Map();
  const pending = new Map();
  const allocationDetaches = model.kind === 'job' && model.resource === 'input-memory' ? new Map() : null;
  model.openingDemands = new Map();
  model.openingAssociations = new Map();
  const retired = new Set();
  model.satisfactionDemands = new Map();
  let cacheHit = null;
  let cacheIndex = 0;
  const cacheEntries = model.entries.filter(({ record }) => record.event === 'opening-cache' && record.cache === 'hit');
  const demandEntries = model.entries.filter(({ record }) => record.event === (model.kind === 'job' ? 'dependency' : 'opening-link'));
  for (const entry of demandEntries) {
    const record = entry.record;
    const scope = actionIdentity(record);
    const id = tuple(...actionFields.map(field => scope[field]), record.edge, record.attempt);
    const coordinates = { ...scope, ...choose(record, ['attempt', 'request', 'track', 'item', 'selection', 'output', 'segment']) };
    const key = tuple(scope.page, scope.action, scope.revision, scope.generation, scope.consumer, scope.seekId,
      record.attempt, record.request, record.edge);
    const prior = attached.get(id);
    const authority = record.event === 'opening-link' ? openingEdges.get(openingEdgeKey(record)) : null;
    const certify = (source, state) => model.openingDemands.set(entryKey(source), authority?.conflicted ? 'conflicted' : state);
    if (authority?.conflicted) certify(entry, 'conflicted');
    if (authority && !sameOpeningEdge(authority.record, record)) {
      diagnostics.push(diagnostic('stale-identity', entry, { field: 'edge' }));
      continue;
    }
    if (record.incarnation !== model.owner) {
      diagnostics.push(diagnostic('stale-identity', entry, { field: 'jobOwner' }));
      continue;
    }
    while (cacheIndex < cacheEntries.length && cacheEntries[cacheIndex].record.sequence < record.sequence) cacheHit = cacheEntries[cacheIndex++];
    const terminal = model.end ?? model.disposition;
    const completed = model.lifecycleValid && terminal?.record.outcome === 'success' && terminal.record.sequence < record.sequence;
    const afterEnd = model.kind === 'opening' && (model.end ||
      ['held', 'not-required', 'cache'].includes(model.dispositionProof?.kind)) && terminal.record.sequence < record.sequence;
    const sameCoordinates = candidate => candidate && tuple(candidate.coordinates) === tuple(coordinates) && candidate.key === key;
    if (afterEnd && record.phase === 'attach' && !prior && !retired.has(id) && !pending.has(id) && completed) {
      pending.set(id, { coordinates, key, source: entry });
      certify(entry, 'pending');
      continue;
    }
    if (afterEnd && record.phase === 'retain') {
      const waiting = pending.get(id);
      const browser = record.producer === 'browser';
      const currentCache = cacheHit && (!waiting || cacheHit.record.sequence > waiting.source.record.sequence) &&
        compatible(cacheHit.record, record, ['attempt', 'request', 'track', 'item', 'selection', 'output', 'segment']);
      if (!completed && !currentCache || prior || retired.has(id) || waiting && !sameCoordinates(waiting) || !browser && !currentCache) {
        diagnostics.push(diagnostic('invalid-order', entry, { field: 'phase' }));
        continue;
      }
      const demand = { active: true, coordinates, key, source: waiting?.source ?? entry, retainedSources: [...waiting ? [waiting.source] : [], entry] };
      if (history) {
        demand.history = { identity: coordinates, state: 'held', evidence: [...waiting ? [waiting.source.source] : [], entry.source, ...!browser && currentCache ? [cacheHit.source] : []] };
        history.push(demand.history);
      }
      for (const source of demand.retainedSources) certify(source, 'retained');
      if (waiting) model.openingAssociations.set(entryKey(entry), waiting.source);
      pending.delete(id);
      attached.set(id, demand);
      allScopes.set(key, coordinates);
      continue;
    }
    if (model.disposition && record.producer === 'browser' && record.phase === 'retain' && prior?.active &&
        sameCoordinates(prior) && prior.history?.state !== 'held') {
      if (prior.history) { prior.history.state = 'held'; prior.history.evidence.push(entry.source); }
      continue;
    }
    if (record.phase === 'attach' || record.phase === 'retain') {
      if (prior || retired.has(id) || model.end && model.end.record.sequence < record.sequence && record.phase !== 'retain') {
        diagnostics.push(diagnostic('invalid-order', entry, { field: 'phase' }));
        continue;
      }
      const demand = { active: true, coordinates, key, source: entry };
      if (history) {
        demand.history = { identity: coordinates, state: 'attached', evidence: [entry.source] };
        history.push(demand.history);
      }
      attached.set(id, demand);
      allScopes.set(key, coordinates);
      allocationDetaches?.delete(id);
    } else if (['detach', 'satisfy'].includes(record.phase)) {
      // A pending post-completion binding may be withdrawn, but historical
      // completion alone cannot satisfy it. Foreign identities were already
      // denied above, before any accepted history or live state can change.
      const waiting = pending.get(id);
      if (record.event === 'opening-link' && waiting && record.phase === 'detach' && sameCoordinates(waiting)) {
        certify(waiting.source, 'detached');
        certify(entry, 'detached');
        pending.delete(id);
        if (history) history.push({ identity: waiting.coordinates, state: 'detached', evidence: [waiting.source.source, entry.source] });
        continue;
      }
      // The input owner explicitly retires the original already-satisfied
      // association once. It does not undo the operation's completed work.
      const retiringInput = record.event === 'opening-link' && record.phase === 'detach' &&
        ['A0.0', 'A0.1', 'A0.2', 'A1'].includes(record.row) && prior?.satisfied &&
        prior.satisfied.record.sequence < record.sequence && sameCoordinates(prior) &&
        epochs.of(prior.satisfied) === epochs.of(entry);
      const dispositionAttach = !model.dispositionProof?.attached ||
        model.dispositionProof.attached.includes(prior?.source);
      if ((!prior?.active && !retiringInput) || record.event === 'opening-link' && !sameCoordinates(prior) || record.phase === 'satisfy' &&
          (prior.retainedSources || !terminal || terminal.record.sequence >= record.sequence || terminal.record.outcome !== 'success' ||
            record.event === 'opening-link' && (!completed || !dispositionAttach || epochs.of(terminal) !== epochs.of(entry) ||
              epochs.of(prior.source) !== epochs.of(terminal) || model.disposition && prior.source.record.sequence >= terminal.record.sequence))) {
        diagnostics.push(diagnostic('missing-dependency', entry, { field: 'phase' }));
        continue;
      }
      if (prior.history) {
        prior.history.state = record.phase === 'detach' ? 'detached' : 'satisfied';
        prior.history.evidence.push(entry.source);
      }
      if (record.phase === 'detach') {
        if (retiringInput) {
          retired.add(id);
          certify(prior.source, 'detached');
          certify(prior.satisfied, 'detached');
          certify(entry, 'detached');
        }
        // Retract certification on every accepted attach/retain source of
        // this exact demand, not merely the new detach record. Their original
        // physical evidence and historical state remain inspectable.
        if (prior.retainedSources) {
          for (const source of prior.retainedSources) certify(source, 'detached');
          certify(entry, 'detached');
        }
        attached.delete(id);
        allocationDetaches?.set(id, entryKey(entry));
      } else {
        prior.active = false;
        prior.satisfied = entry;
        model.satisfied.push(entry);
        model.satisfactionDemands.set(entry, prior.source);
        if (record.event === 'opening-link') model.openingAssociations.set(entryKey(entry), prior.source);
      }
    }
  }
  for (const { record } of model.entries) if (record.event === 'opening-witness' && record.scope) {
    const scope = { ...record.scope, ...choose(record, ['request', 'attempt']) };
    allScopes.set(tuple(...actionFields.map(field => scope[field]), scope.attempt, scope.request), scope);
  }
  if (model.start && !model.end) for (const demand of attached.values()) {
    const { source, coordinates } = demand;
    if (!demand.active || ['optional', 'competing', 'envelope', 'external'].includes(source.record.role)) continue;
    if (!terminals.has(tuple(coordinates.page, coordinates.action, coordinates.revision))) continue;
    diagnostics.push(diagnostic('missing-terminal', source, { field: 'phase',
      identity: { ...coordinates, owner: model.owner, resource: model.resource,
        ...(model.kind === 'opening' ? { op: model.job, row: source.record.row } : { job: model.job }) } }));
  }
  for (const demand of pending.values()) diagnostics.push(diagnostic('missing-dependency', demand.source, { field: 'retain' }));
  model.dependants = [...new Map([...attached.values()].map(item => [item.key, item.coordinates])).values()];
  model.scopeWitnesses = [...allScopes.values()];
  if (allocationDetaches) model.allocationDetaches = new Set(allocationDetaches.values());
  if (history) model.demandHistory = history;
}

const pageEnvelope = record => record.row.startsWith('B8.') || record.row === 'B9' || record.kind.startsWith('append-');
function deliveryResource(rows) {
  const first = rows[0].record;
  if (first.row === 'Drain') return rows.find(({ record }) => record.association)?.record.association ??
    rows.find(({ record }) => record.lane)?.record.lane ?? 'link-observed';
  if (pageEnvelope(first)) return 'page-envelope';
  if (first.row === 'R6') return 'contention';
  if (['FileRead', 'Rewrite', 'MediaList', 'MasterList'].includes(first.row)) return 'local-work';
  return 'request-envelope';
}
const mediaFields = ['player', 'selection', 'request', 'wire', 'item', 'track', 'output', 'sn', 'cc', 'part', 'chunk', 'buffer', 'attempt'];
function deliveryLifecycle(model, epochs, diagnostics) {
  const rows = model.entries.filter(({ record }) => record.event === 'delivery-edge');
  if (!rows.length) return;
  const first = rows[0].record;
  const last = rows.at(-1).record;
  model.state = eventState(last);
  model.reason = rows.findLast(({ record }) => record.reason)?.record.reason ?? 'not-measured';
  model.scopeWitnesses = first.scope ? [first.scope] : [];
  model.dependants = model.scopeWitnesses;
  const spans = new Map();
  const finishes = rows.filter(({ record }) => record.endedAt !== undefined);
  const startsByKind = group(rows.filter(({ record }) => record.phase === 'begin' || record.phase === 'queue' || record.phase === 'dispatch'),
    ({ record }) => record.kind);
  for (const end of finishes) {
    const record = end.record;
    // Use only an independently reported interval. Queue/parse envelopes
    // do not supply CPU service. Drain's received done marker reports the
    // whole transfer once, not every nested response callback.
    if (record.row === 'Drain' && record.kind !== 'done-marker' || record.row === 'HTTP' && record.kind === 'local-eof' &&
        finishes.some(({ record: other }) => other.kind !== 'local-eof' && other.startedAt === record.startedAt && other.endedAt === record.endedAt)) continue;
    const matching = (startsByKind.get(record.kind) ?? []).filter(({ record: start }) => start.sequence < record.sequence &&
      (start.startedAt ?? start.at) === record.startedAt && compatible(start, record, mediaFields));
    const start = matching.length === 1 ? matching[0] : null;
    const epoch = epochs.of(end);
    const boundary = epochs.boundary(record.incarnation, epoch);
    if (start && epochs.of(start) !== epoch || !start && boundary && record.startedAt < boundary.at) {
      diagnostics.push(diagnostic('clock-epoch', end, { field: 'startedAt', affects: ['measurement', 'integration'] }));
      continue;
    }
    const state = record.reason === 'native-internals' || record.kind === 'parse-bound' ? 'unknown' :
      record.kind.startsWith('append-') ? 'unknown' : 'executing';
    const id = tuple(epoch, record.startedAt, record.endedAt, record.kind);
    if (spans.has(id)) {
      diagnostics.push(diagnostic('duplicate-counter', end, { field: 'endedAt', affects: ['measurement', 'integration'] }));
      continue;
    }
    spans.set(id, interval(record.startedAt, record.endedAt, state, [model.id], [start?.source, end.source], { epoch }));
  }
  for (const start of rows.filter(({ record }) => record.startedAt !== undefined && record.endedAt === undefined)) {
    const epoch = epochs.of(start);
    if (finishes.some(entry => epochs.of(entry) === epoch &&
        entry.record.kind === start.record.kind && entry.record.startedAt === start.record.startedAt)) continue;
    if (start.record.row === 'Drain' && start.record.kind !== 'done-marker') continue;
    const id = tuple(epoch, start.record.startedAt, null, start.record.kind);
    if (!spans.has(id)) spans.set(id, interval(start.record.startedAt, null, 'unknown', [model.id], [start.source], { epoch }));
  }
  model.intervals = [...spans.values()].sort((a, b) => a.start - b.start || (a.end ?? Infinity) - (b.end ?? Infinity));
  model.start = rows.find(({ record }) => ['begin', 'dispatch', 'queue'].includes(record.phase)) ?? null;
  model.end = rows.findLast(({ record }) => ['end', 'ack', 'discard'].includes(record.phase) || record.endedAt !== undefined) ?? null;
}

// The two producer-owned #601 brackets report elapsed local service, not
// work quantities, CPU occupancy or a prediction of another computation.
// A retained or running result is a reference to a run, never another job.
function observedServices(entries, epochs, diagnostics) {
  const requests = observationRequests(entries);
  const observations = entries.filter(({ record }) => record.producer === 'proxy' &&
    ['readiness-observation', 'subtitle-observation'].includes(record.event));
  const ownersByRequest = group(observations, ({ record }) => observationRequestKey(record));
  const origins = group(observations.filter(({ record }) => record.event === 'readiness-observation' &&
    ['computed', 'failed', 'stale'].includes(record.phase)), ({ record }) => tuple(record.incarnation, record.result));
  const responses = group(observations.filter(({ record }) => record.event === 'readiness-observation'),
    ({ record }) => observationRequestKey(record));
  const samples = group(observations.filter(({ record }) => record.event === 'readiness-observation' && record.phase === 'computed' ||
    record.event === 'subtitle-observation' && record.phase === 'read'), ({ record }) => record.event === 'readiness-observation' ?
    tuple(record.event, record.incarnation, record.result) :
    tuple(record.event, record.incarnation, observationRequestKey(record), record.consumer, record.selection, record.track,
      record.serviceStart, record.serviceEnd));
  const result = [];
  for (const [id, rows] of samples) {
    const [entry] = rows;
    const { record } = entry;
    const readiness = record.event === 'readiness-observation';
    const row = readiness ? 'P14' : 'SubCues';
    const request = observationRequestKey(record);
    if (!hasObservationRequest(requests, record)) {
      diagnostics.push(diagnostic('missing-identity', entry, { row, field: 'request' }));
      continue;
    }
    if (new Set(ownersByRequest.get(request).map(({ record }) => record.incarnation)).size !== 1 ||
      readiness && (origins.get(tuple(record.incarnation, record.result)).length !== 1 || responses.get(request).length !== 1) ||
      rows.length !== 1) {
      diagnostics.push(diagnostic('conflicting-duplicate', entry, { row, field: readiness ? 'result' : 'serviceStart' }));
      continue;
    }
    const epoch = epochs.of(entry);
    const boundary = epochs.boundary(record.incarnation, epoch);
    if (boundary && record.serviceStart < boundary.at) {
      diagnostics.push(diagnostic('clock-epoch', entry, { row, field: 'serviceStart', affects: ['measurement', 'integration'] }));
      continue;
    }
    const model = makeModel('observation', record.incarnation, readiness ? record.result : id,
      readiness ? 'readiness-observed' : 'subtitle-read-observed', id);
    model.state = 'completed';
    model.start = entry;
    model.end = entry;
    model.scopeWitnesses = [{ ...actionIdentity(record), request: record.request }];
    model.dependants = model.scopeWitnesses;
    const evidence = [entry.source];
    model.intervals = [interval(record.serviceStart, record.serviceEnd, 'executing', [model.id], evidence, { epoch })];
    model.service = { value: record.serviceEnd - record.serviceStart, unit: 'ms', provenance: 'measured',
      sampleStart: record.serviceStart, sampleEnd: record.serviceEnd, owner: record.incarnation,
      resource: model.resource, model: 'effective', evidence };
    result.push({ model, entry });
  }
  return result;
}

export function buildPhysical(input, opts = {}) {
  const entries = input.filter(({ record }) => record.version === 2).sort(ownerSequence);
  const diagnostics = [];
  if (entries.length > MAX_GRAPH_NODES) {
    diagnostics.push(diagnostic('limit-exceeded', null, { field: 'nodes' }));
    const refused = { physical: { jobs: [], edges: [], nodes: [], resources: [] }, diagnostics,
      operationFacts: () => ({ work: null, service: null, bounds: { start: emptyBounds(), end: emptyBounds() }, reason: 'limit-exceeded' }),
      criticalPath: ({ originAt, terminal }) => ({ edges: [], alternatives: [], unexplained: [], elapsedMs: terminal && originAt !== null ? terminal.at - originAt : null,
        coveredMs: emptyBounds(), unexplainedMs: emptyBounds() }) };
    return { ...refused, createQuery: () => ({ ...refused, diagnostics: diagnostics.slice() }) };
  }
  const epochs = clockEpochs(entries);
  const terminals = new Set(entries.filter(({ record }) => record.event === 'action' && record.phase === 'end')
    .map(({ record }) => tuple(record.page, record.action, record.revision)));
  const models = new Map();
  const entryModels = new Map();
  const genericJobs = new Map();
  const openingJobs = new Map();
  const openingModels = new Map();
  const deliveryModels = new Map();
  const attach = (model, entry) => {
    model.entries.push(entry);
    entryModels.set(entryKey(entry), model);
  };
  for (const [key, rows] of group(entries.filter(({ record }) => record.event === 'job'), ({ record }) => genericKey(record)).entries()) {
    const { record } = rows[0];
    if (!rows.every(({ record: other }) => same(record, other, ['producer', 'process', 'resource']) &&
        (other.jobOwner ?? other.incarnation) === other.incarnation)) {
      diagnostics.push(diagnostic('stale-identity', rows.find(({ record: other }) => !same(record, other, ['producer', 'process', 'resource']) ||
        (other.jobOwner ?? other.incarnation) !== other.incarnation) ?? rows[0], { field: 'jobOwner' }));
      continue;
    }
    const model = makeModel('job', record.incarnation, record.job, record.resource);
    genericJobs.set(key, model);
    models.set(model.id, model);
  }
  for (const [key, rows] of group(entries.filter(({ record }) => ['opening-op', 'opening-work'].includes(record.event)), ({ record }) => openingKey(record)).entries()) {
    const { record } = rows[0];
    const model = makeModel('opening', record.incarnation, record.op, record.resource, record.row);
    openingModels.set(key, model);
    const short = tuple(record.incarnation, record.op);
    if (openingJobs.has(short)) openingJobs.set(short, null);
    else openingJobs.set(short, model);
    models.set(model.id, model);
  }
  for (const [key, rows] of group(entries.filter(({ record }) => physicalDelivery(record)), ({ record }) => deliveryKey(record)).entries()) {
    const { record } = rows[0];
    // A parse's explicit attempt is part of its physical occurrence; never
    // attach a stale attempt's terminal or service to the current dispatch.
    const model = makeModel('delivery', record.incarnation, record.op, deliveryResource(rows),
      parseAttempt(record) === undefined ? tuple(record.row, scopeKey(record)) : tuple(record.row, scopeKey(record), parseAttempt(record)));
    deliveryModels.set(key, model);
    models.set(model.id, model);
  }
  // Bind exact operation coordinates from the accepted wire. Unscoped
  // transport counters remain auditable but never attach to a guessed job.
  const deliveryIndex = new Map();
  for (const entry of entries) if (physicalDelivery(entry.record)) {
    const key = deliveryBinding(entry.record);
    const model = deliveryModels.get(deliveryKey(entry.record));
    if (!deliveryIndex.has(key)) deliveryIndex.set(key, new Map());
    deliveryIndex.get(key).set(model.id, model);
  }
  let expansion = 0;
  for (const entry of entries) {
    const { record } = entry;
    let model;
    if (record.event === 'dependency') {
      model = genericJobs.get(tuple(record.jobOwner, record.job));
      if (!model) diagnostics.push(diagnostic('missing-dependency', entry, { field: 'job' }));
    } else if (record.event === 'job' || record.event.startsWith('work-') && record.job !== undefined || record.event === 'quantity') {
      model = genericJobs.get(genericKey(record));
      if (!model && record.event !== 'job') diagnostics.push(diagnostic('missing-dependency', entry, { field: 'job' }));
    } else if (record.event.startsWith('opening-') && record.op && record.resource) {
      model = openingModels.get(openingKey(record));
      if (!model && record.event === 'opening-link') diagnostics.push(diagnostic('missing-dependency', entry, { field: 'op' }));
    } else if (physicalDelivery(record)) {
      model = deliveryModels.get(deliveryKey(record));
    } else if (['delivery-counter', 'delivery-range'].includes(record.event)) {
      const candidates = [...(deliveryIndex.get(deliveryBinding(record))?.values() ?? [])];
      expansion += candidates.length;
      if (expansion > MAX_LINK_EXPANSION) {
        diagnostics.push(diagnostic('limit-exceeded', entry, { field: 'operation-bindings' }));
        break;
      }
      const filtered = candidates.filter(item => record.event === 'delivery-counter' ? item.resource !== 'page-envelope' : item.resource === 'page-envelope');
      if (filtered.length === 1) model = filtered[0];
    }
    if (model) attach(model, entry);
  }
  const openingEdges = openingEdgeAuthorities(entries);
  for (const model of models.values()) {
    if (model.kind === 'delivery') deliveryLifecycle(model, epochs, diagnostics);
    else {
      lifecycle(model, epochs, diagnostics);
      dependants(model, terminals, diagnostics, epochs, opts.audit === true, openingEdges);
    }
    model.evidence = locators(model.entries.map(entry => entry.source));
  }
  for (const { model, entry } of observedServices(entries, epochs, diagnostics)) {
    models.set(model.id, model);
    attach(model, entry);
    model.evidence = [entry.source];
  }
  const work = projectWork(entries, models, genericJobs, entryModels, epochs, diagnostics);
  const resources = projectResources(entries, models, genericJobs, work, epochs, diagnostics);
  const graph = buildGraph(entries, models, entryModels, genericJobs, openingJobs, opts, epochs, diagnostics);
  const jobs = [...models.values()].map(model => ({ id: model.id, owner: model.owner, job: model.job, resource: model.resource,
    dependants: model.dependants, state: model.state, intervals: model.intervals, work: model.work, service: model.service,
    evidence: model.evidence, ...(model.ranges ? { ranges: model.ranges } : {}),
    ...(opts.audit && model.demandHistory ? { demandHistory: model.demandHistory } : {}) })).sort((a, b) => a.id.localeCompare(b.id));
  const physical = { jobs, edges: graph.edges, nodes: graph.nodes, resources };
  function operationFacts(evidence, queryBounds = graph.bounds) {
    const relevant = new Map();
    for (const source of evidence) {
      const model = entryModels.get(tuple(source.owner, source.sequence));
      if (model) relevant.set(model.id, model);
    }
    const values = [...relevant.values()];
    const model = values.length === 1 ? values[0] : null;
    if (!model) return { work: null, service: null, reason: values.length ? 'ambiguous-physical-identity' : 'not-measured',
      bounds: { start: emptyBounds(), end: emptyBounds() } };
    const startAt = ['delivery', 'observation'].includes(model.kind) ? model.intervals[0]?.start : undefined;
    const endAt = ['delivery', 'observation'].includes(model.kind) ? model.intervals.findLast(span => span.end !== null)?.end : undefined;
    const start = model.start ? queryBounds(model.start, startAt) : emptyBounds();
    const end = model.end ? queryBounds(model.end, endAt) : emptyBounds();
    const disposition = model.lifecycleValid && model.dispositionProof &&
      (!model.dispositionProof.attached || model.dispositionProof.attached.some(entry => evidence.some(source =>
        source.owner === entry.record.incarnation && source.sequence === entry.record.sequence)) ||
        evidence.some(source => model.openingDemands.get(tuple(source.owner, source.sequence)) === 'retained')) ?
      model.dispositionProof.kind : null;
    const allocationHeld = model.allocationHeld && !model.end;
    return { work: model.work, service: model.service, bounds: { start, end }, reason: model.reason,
      ...(model.kind === 'opening' ? { openingLifecycleValid: model.lifecycleValid, disposition } : {}),
      ...(allocationHeld ? { allocationHeld, allocationDemandReleased: evidence.some(source => model.allocationDetaches?.has(tuple(source.owner, source.sequence))) } : {}) };
  }
  function openingDemand(evidence) {
    let pending = false, detached = false, conflicted = false;
    for (const source of evidence) {
      const key = tuple(source.owner, source.sequence);
      const state = entryModels.get(key)?.openingDemands?.get(key);
      if (state === 'retained') return state;
      if (state === 'pending') pending = true;
      if (state === 'detached') detached = true;
      if (state === 'conflicted') conflicted = true;
    }
    return conflicted ? 'conflicted' : pending ? 'pending' : detached ? 'detached' : null;
  }
  // The immutable input may outlive its original revision, but only
  // an accepted native association can carry it. A later retirement does
  // not erase historical completion, and neither does a conflict which
  // lies strictly after the selected prefix.
  function openingAssociation(start, end, attach, settle, through) {
    const byRecord = record => tuple(record.incarnation, record.sequence);
    const model = entryModels.get(byRecord(settle));
    const accepted = model?.openingAssociations?.get(byRecord(settle));
    const authority = openingEdges.get(openingEdgeKey(settle));
    return Boolean(model?.kind === 'opening' && model.lifecycleValid && model.start && model.end &&
      model.end.record.outcome === 'success' && accepted && authority &&
      (authority.conflictSequence === undefined || authority.conflictSequence > through) &&
      byRecord(model.start.record) === byRecord(start) && byRecord(model.end.record) === byRecord(end) &&
      byRecord(accepted.record) === byRecord(attach) && sameOpeningEdge(attach, settle) &&
      epochs.of(model.start) === epochs.of(model.end) && epochs.of(model.end) === epochs.of(accepted) &&
      epochs.of(model.end) === epochs.at({ owner: settle.incarnation, sequence: settle.sequence }));
  }
  function createQuery() {
    const query = graph.createQuery();
    return { physical, diagnostics: query.diagnostics,
      operationFacts: evidence => operationFacts(evidence, query.bounds), openingDemand, openingAssociation, clockEvidence: query.clockEvidence, criticalPath: query.criticalPath };
  }
  return { physical, diagnostics, operationFacts, openingDemand, openingAssociation, clockEvidence: graph.clockEvidence, criticalPath: graph.criticalPath, createQuery };
}
