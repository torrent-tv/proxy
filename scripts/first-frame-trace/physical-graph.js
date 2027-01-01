import { clockWitnessKey, clockInterruptionKey, namedClockInterruption, resolveClockQuartet } from "./evidence.js";
import { actionFields, actionIdentity, actionKey, compatible, diagnostic, emptyBounds, entryKey, exact, group, identity,
  locators, measure, same, scoped, tuple, unionRanges } from './physical-utils.js';

// Limits apply to the graph as a whole, not only to any one owner or cut.
const MAX_EDGES = 50_000;
export const MAX_TRAVERSAL = 100_000;
export const MAX_CLOCK_COMPARISONS = 100_000;
const nodeKind = record => ['action', 'input', 'job', 'opening-op', 'delivery-edge'].includes(record.event) && record.kind !== 'playlist-retained';
const physicalAt = record => record.endedAt ?? record.at;
const nodeId = entry => tuple(entry.record.incarnation, entry.record.sequence);

// Graph construction and one graph query share the original comparison
// allowance. A reused graph starts each new query at the *construction*
// baseline, never at the previous query's consumed budget or diagnostics.
function clockComparisonBudget(diagnostics, baseline = { comparisons: 0, limited: false }) {
  let { comparisons, limited } = baseline;
  return {
    charge(count) {
      comparisons += count;
      if (comparisons <= MAX_CLOCK_COMPARISONS) return true;
      if (!limited) diagnostics.push(diagnostic('limit-exceeded', null, { field: 'clock-constraints' }));
      limited = true;
      return false;
    },
    snapshot: () => ({ comparisons, limited })
  };
}

// Only native intervals from the same owner-local epoch can place an event.
// A balanced, start-ordered tree retains all overlapping intervals (including
// equal/zero-length endpoints); subtree bounds prune irrelevant time ranges.
// The index is private and is never mutated after construction.
function clockIntervalIndex(brackets, charge) {
  const exhausted = Symbol();
  const reserve = () => { if (!charge(1)) throw exhausted; };
  const buckets = new Map();
  try {
    for (const [owner, intervals] of brackets) for (const [ordinal, bracket] of intervals.entries()) {
      reserve();
      const key = tuple(owner, bracket.remoteEpoch);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push({ bracket, ordinal });
    }
    function tree(rows, from, to) {
      if (from >= to) return null;
      reserve();
      const mid = from + Math.floor((to - from) / 2);
      const { bracket } = rows[mid];
      const left = tree(rows, from, mid), right = tree(rows, mid + 1, to);
      return { bracket, left, right, minFrom: left?.minFrom ?? bracket.from,
        maxTo: Math.max(bracket.to, left?.maxTo ?? -Infinity, right?.maxTo ?? -Infinity) };
    }
    const index = new Map();
    for (const [key, rows] of buckets) {
      // A single interval needs no tree traversal: its ordinary compound
      // candidate/scope check has the existing one-bracket accounting.
      if (rows.length === 1) {
        reserve();
        index.set(key, { single: rows[0].bracket });
        continue;
      }
      rows.sort((a, b) => {
        reserve();
        return a.bracket.from - b.bracket.from || a.bracket.to - b.bracket.to || a.ordinal - b.ordinal;
      });
      index.set(key, { root: tree(rows, 0, rows.length) });
    }
    return index;
  } catch (error) {
    if (error !== exhausted) throw error;
    // Never use a partial index to produce a numeric bound.
    return null;
  }
}

function clockProjection(entries, entryModels, opts, epochs, diagnostics, sameSegment) {
  const key = (scope, request, phase) => tuple(scope.page, scope.action, scope.revision, request, phase);
  const witnesses = group(entries.filter(({ record }) => record.event === 'opening-witness' && record.scope && record.epoch && record.request !== undefined),
    ({ record }) => key(record.scope, record.request, record.phase));
  const dedicated = opts.clockWitnesses === true;
  const witnessBuckets = dedicated ? group(entries.filter(({ record }) => record.event === "clock-witness"), ({ record }) => clockWitnessKey(record)) : null;
  const namedInterruptions = dedicated ? group(entries.filter(({ record }) => namedClockInterruption(record)), ({ record }) => clockInterruptionKey(record)) : null;
  const quartetEvidence = new Map();
  const brackets = new Map();
  const discontinuities = group(entries.filter(({ record }) => record.event === 'discontinuity'), ({ record }) => record.owner ?? record.incarnation);
  const budget = clockComparisonBudget(diagnostics);
  const charge = budget.charge;
  for (const entry of entries) {
    const record = entry.record;
    if (record.event !== 'clock') continue;
    if (record.reason || record.epoch === 'unknown') {
      diagnostics.push(diagnostic(record.reason === 'clock-epoch' || record.epoch === 'unknown' ? 'clock-epoch' : 'missing-dependency', entry,
        { field: 'epoch', affects: ['measurement', 'integration'] }));
      continue;
    }
    if (dedicated) {
      const interruptions = namedInterruptions.get(clockInterruptionKey(record)) ?? [];
      if (!charge(interruptions.length)) continue;
      const quartet = resolveClockQuartet(entry, phase => {
        const candidates = witnessBuckets.get(clockWitnessKey(record, phase)) ?? [];
        return charge(candidates.length) ? candidates : [];
      }, { scope: opts.scope, sameSegment, interruptions });
      if (!quartet) {
        diagnostics.push(diagnostic('missing-dependency', entry, { field: 'clock-witness', affects: ['measurement', 'integration'] }));
        continue;
      }
      const { send, receipt, accept, prepare, min, max } = quartet;
      const scope = actionIdentity(send.record);
      const prior = brackets.get(record.owner) ?? [];
      if (!charge(prior.length)) continue;
      const remoteEpoch = epochs.of(prepare), browserEpoch = epochs.of(receipt);
      const overlapping = prior.filter(b => b.remoteEpoch === remoteEpoch && b.browserEpoch === browserEpoch &&
        b.to >= record.receivedAt && b.from <= record.preparedAt && scoped(b.scope, scope));
      const conflicting = overlapping.filter(b => b.epoch !== record.epoch || b.min > max || b.max < min);
      if (conflicting.length) {
        diagnostics.push(diagnostic('clock-epoch', entry, { field: 'epoch', affects: ['measurement', 'integration'] }));
        for (const previous of conflicting) quartetEvidence.delete(entryKey(previous.entry));
      } else quartetEvidence.set(entryKey(entry), [send, receipt, accept, prepare].map(witness => witness.source));
      prior.push({ entry, min, max, scope, from: record.receivedAt, to: record.preparedAt, epoch: record.epoch,
        browserEpoch, remoteEpoch });
      brackets.set(record.owner, prior);
      continue;
    }
    const find = (phase, owner, at) => {
      const available = witnesses.get(key(record, record.request, phase)) ?? [];
      return charge(available.length) ? available.filter(({ record: row }) =>
        row.incarnation === owner && row.epoch === record.epoch && row.at === at) : [];
    };
    const matches = [find('send', record.incarnation, record.sentAt), find('accept', record.owner, record.receivedAt),
      find('prepare', record.owner, record.preparedAt), find('receipt', record.incarnation, record.receiptAt)];
    if (!matches.every(rows => rows.length === 1)) {
      diagnostics.push(diagnostic('missing-dependency', entry, { field: 'epoch', affects: ['measurement', 'integration'] }));
      continue;
    }
    const [sendEntry, acceptEntry, prepareEntry, receiptEntry] = matches.map(([value]) => value);
    const [send, accept, prepare, receipt] = [sendEntry, acceptEntry, prepareEntry, receiptEntry].map(value => value.record);
    if (![accept, prepare, receipt].every(row => row.link === send.link && same(row.scope, send.scope, actionFields) && !row.reason) ||
        send.reason || send.attempt !== receipt.attempt || !compatible(accept, prepare, ['attempt']) ||
        epochs.of(sendEntry) !== epochs.of(receiptEntry) || epochs.of(receiptEntry) !== epochs.of(entry) ||
        epochs.of(acceptEntry) !== epochs.of(prepareEntry) ||
        send.sequence >= receipt.sequence || accept.sequence > prepare.sequence || receipt.sequence > record.sequence) {
      diagnostics.push(diagnostic('clock-epoch', entry, { field: 'epoch', affects: ['measurement', 'integration'] }));
      continue;
    }
    const min = record.sentAt - record.receivedAt;
    const max = record.receiptAt - record.preparedAt;
    if (min > max) {
      diagnostics.push(diagnostic('clock-epoch', entry, { field: 'epoch', affects: ['measurement', 'integration'] }));
      continue;
    }
    const interrupted = discontinuities.get(record.owner) ?? [];
    if (!charge(interrupted.length)) continue;
    if (interrupted.some(({ record: row }) => row.incarnation === record.owner ?
        row.sequence >= accept.sequence && row.sequence <= prepare.sequence : row.incarnation === record.incarnation &&
        row.sequence >= send.sequence && row.sequence <= record.sequence)) {
      diagnostics.push(diagnostic('clock-epoch', entry, { field: 'epoch', affects: ['measurement', 'integration'] }));
      continue;
    }
    const prior = brackets.get(record.owner) ?? [];
    if (!charge(prior.length)) continue;
    const remoteEpoch = epochs.of(prepareEntry);
    const browserEpoch = epochs.of(receiptEntry);
    const overlapping = prior.filter(b => b.remoteEpoch === remoteEpoch && b.browserEpoch === browserEpoch &&
      b.to >= record.receivedAt && b.from <= record.preparedAt && scoped(b.scope, send.scope));
    if (overlapping.some(b => b.epoch !== record.epoch || b.min > max || b.max < min)) {
      diagnostics.push(diagnostic('clock-epoch', entry, { field: 'epoch', affects: ['measurement', 'integration'] }));
    }
    prior.push({ entry, min, max, scope: send.scope, from: record.receivedAt, to: record.preparedAt, epoch: record.epoch,
      browserEpoch, remoteEpoch });
    brackets.set(record.owner, prior);
  }
  const intervalIndex = clockIntervalIndex(brackets, charge);
  const unavailable = () => ({ ...emptyBounds(), clock: null });
  const projector = queryCharge => (entry, at = physicalAt(entry.record), selected = opts.scope) => {
    const record = entry.record;
    if (!Number.isFinite(at)) return unavailable();
    const epoch = epochs.of(entry);
    if (record.producer === 'browser') return selected && selected.page !== record.incarnation ? unavailable() :
      { ...exact(at), clock: tuple(record.incarnation, epoch) };
    const model = entryModels.get(entryKey(entry));
    const scopes = record.scope ? [record.scope] : record.page ? [actionIdentity(record)] : model?.scopeWitnesses ?? [];
    const bucket = intervalIndex?.get(tuple(record.incarnation, epoch));
    if (!bucket || !scopes.length) return unavailable();

    let min = -Infinity, max = Infinity, signature = null, clock = null, conflict = false;
    // Intersect all relevant compatible candidates, not only the nearest
    // interval. The reduction is order independent; the original bracket
    // creation order still controls quartet evidence and diagnostics above.
    const match = b => {
      if (!queryCharge(scopes.length)) return false;
      if ((selected === undefined || scoped(b.scope, selected) && compatible(b.scope, selected, actionFields)) &&
        scopes.some(scope => scoped(scope, b.scope) && compatible(scope, b.scope, actionFields))) {
        const key = tuple(b.scope.page, b.epoch, b.browserEpoch);
        if (signature !== null && signature !== key) conflict = true;
        signature = key;
        clock = tuple(b.scope.page, b.browserEpoch);
        min = Math.max(min, b.min + at);
        max = Math.min(max, b.max + at);
      }
      return true;
    };
    function visit(node) {
      if (!node) return true;
      if (!queryCharge(1)) return false;
      if (at < node.minFrom || at > node.maxTo) return true;
      const b = node.bracket;
      if (at >= b.from && at <= b.to && !match(b)) return false;
      return visit(node.left) && visit(node.right);
    }
    if (bucket.single) {
      const b = bucket.single;
      if (at < b.from || at > b.to) {
        queryCharge(1);
        return unavailable();
      }
      if (!match(b)) return unavailable();
    } else if (!visit(bucket.root)) return unavailable();
    if (signature === null || conflict || min > max || max < 0) return unavailable();
    return { min: Math.max(0, min), max, clock };
  };
  return { project: projector(charge), clockEvidence: source => quartetEvidence.get(tuple(source.owner, source.sequence)) ?? null, queryFactory() {
    const baseline = budget.snapshot();
    return queryDiagnostics => projector(clockComparisonBudget(queryDiagnostics, baseline).charge);
  } };
}

const strictScope = (a, b) => a.scope && b.scope && same(a.scope, b.scope, actionFields);
const mediaFields = ['player', 'selection', 'stream', 'track', 'item', 'sn', 'part', 'level', 'cc', 'chunk', 'buffer', 'attempt', 'request', 'wire'];
const retainedPredecessor = (row, target) => ['page-retained', 'buffer-attached'].includes(row.kind) && row.reason === 'retained-page' &&
  row.producer === 'browser' && target.producer === 'browser' && row.incarnation === target.incarnation &&
  row.player !== undefined && row.selection !== undefined && same(row, target, ['player', 'selection']) &&
  ((row.buffer !== undefined && row.buffer === target.buffer) || (row.item !== undefined && row.item === target.item)) &&
  same(row.scope, target.scope, ['page', 'consumer']);
const reportPredecessor = (row, target) => row.producer === 'proxy' && target.producer === 'proxy' && row.incarnation === target.incarnation &&
  ['report-adopted', 'demand-snapshot'].includes(row.kind) && target.row === 'C2' && row.consumer !== undefined &&
  same(row, target, ['consumer', 'op', 'wire', 'association', 'lane', 'direction', 'traffic']) &&
  (row.scope === undefined && target.scope === undefined || strictScope(row, target)) &&
  (target.kind === 'replica-wire' && target.phase === 'receive' || target.kind === 'report-adopted' && target.outcome === 'success');
function deliveryRelation(row, target) {
  if (retainedPredecessor(row, target) || reportPredecessor(row, target)) return true;
  const allocation = row.row === 'B4.alloc' && row.reason === 'seek-changed' && target.row === 'B4.alloc' &&
    row.incarnation === target.incarnation && same(row, target, ['request', 'wire']) &&
    same(row.scope, target.scope, actionFields.filter(field => field !== 'seekId'));
  if (!strictScope(row, target) && !allocation) return false;
  // Delivery witnesses may cross owner-local association/lane names. Their
  // exact request and wire are required on a native transport receipt.
  if (row.incarnation !== target.incarnation) return row.row === 'Drain' && target.row === 'Drain' &&
    ['response-receive', 'done-marker'].includes(row.kind) && row.request !== undefined && row.wire !== undefined &&
    same(row, target, ['request', 'wire']) && target.phase === 'dispatch' &&
    (row.kind === 'done-marker' ? target.kind === 'done-marker' : target.kind === 'native-send');
  if (row.kind === 'parse-dispatch') return compatible(row, target, mediaFields) &&
    (['transfer-accepted', 'body-validated'].includes(target.kind) && target.outcome === 'success' &&
      same(row, target, ['attempt', 'request', 'wire']) ||
      row.row === 'B8.a' && target.kind === 'clock-consumed' && target.phase === 'release');
  if (row.kind === 'parse-result') return target.kind === 'parse-dispatch' && target.phase === 'dispatch' && row.op === target.op &&
    same(row, target, ['attempt', 'request', 'wire']) && compatible(row, target, mediaFields);
  if (row.kind === 'transfer-accepted') return ['done-marker', 'response-receive'].includes(target.kind) &&
    target.phase === 'receive' && row.op === target.op && compatible(row, target, ['request', 'wire']);
  if (row.kind === 'buffer-attached' && target.kind === 'buffer-created') return same(row, target, ['player', 'selection', 'buffer']) &&
    row.buffer !== undefined && compatible(row, target, ['trackType']);
  return compatible(row, target, mediaFields);
}

function cycles(nodes, edges) {
  const incoming = new Map(nodes.map(node => [node.id, 0]));
  const successors = group(edges.filter(edge => edge.kind === 'dependency'), edge => edge.from);
  for (const edge of edges) if (edge.kind === 'dependency') incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
  const queue = [...incoming].filter(([, count]) => !count).map(([id]) => id);
  for (let cursor = 0; cursor < queue.length; cursor++) for (const edge of successors.get(queue[cursor]) ?? []) {
    const count = incoming.get(edge.to) - 1;
    incoming.set(edge.to, count);
    if (!count) queue.push(edge.to);
  }
  return new Set([...incoming].filter(([, count]) => count > 0).map(([id]) => id));
}

export function buildGraph(entries, models, entryModels, genericJobs, openingJobs, opts, epochs, diagnostics) {
  // The actual owner-local order survives a missing browser alignment, but
  // not a clock discontinuity or an unobserved part of that owner stream.
  const continuous = new Map();
  const previous = new Map();
  const authorizedSegments = new Set();
  for (const entry of entries) {
    const { record } = entry;
    const owner = record.incarnation;
    const prior = previous.get(owner);
    const interruption = ['discontinuity', 'loss'].includes(record.event) && (!record.owner || record.owner === owner);
    const segment = !prior || interruption || record.sequence !== prior.record.sequence + 1 ||
      (record.observedAt ?? record.at) < (prior.record.observedAt ?? prior.record.at) || epochs.of(entry) !== prior.epoch ?
      record.sequence : prior.segment;
    previous.set(owner, { record, epoch: epochs.of(entry), segment });
    const segmentKey = tuple(owner, epochs.of(entry), segment);
    continuous.set(nodeId(entry), segmentKey);
    if (!prior && !interruption && (record.sequence === 1 && record.event === "stream" && record.phase === "begin" || opts.boundedOwners?.get(owner)?.fromSequence === record.sequence)) authorizedSegments.add(segmentKey);
  }
  const sameSegment = (first, last) => {
    const segment = continuous.get(nodeId(first));
    return authorizedSegments.has(segment) && segment === continuous.get(nodeId(last));
  };
  const clock = clockProjection(entries, entryModels, opts, epochs, diagnostics, sameSegment);
  const projectClock = clock.project;
  const makeBounds = project => (entry, at, selected) => { const { min, max } = project(entry, at, selected); return { min, max }; };
  const bounds = makeBounds(projectClock);
  const entryScopes = entry => entry.record.scope ? [entry.record.scope] : entry.record.page ?
    [actionIdentity(entry.record)] : entryModels.get(entryKey(entry))?.scopeWitnesses ?? [];
  let edgeComparisons = 0;
  let orderLimited = false;
  const commonClockOrder = (from, to, proof) => {
    const left = entryScopes(from);
    const right = group(entryScopes(to), actionKey);
    for (const scope of left) for (const other of right.get(actionKey(scope)) ?? []) {
      if (++edgeComparisons > MAX_CLOCK_COMPARISONS) {
        if (!orderLimited) diagnostics.push(diagnostic('limit-exceeded', proof ?? to, { field: 'clock-order-comparisons' }));
        orderLimited = true;
        return true;
      }
      if (!compatible(scope, other, actionFields)) continue;
      const selected = { ...scope, ...other };
      const a = projectClock(from, undefined, selected);
      const b = projectClock(to, undefined, selected);
      if (a.clock !== null && a.clock === b.clock && a.min !== null && b.max !== null && a.min > b.max) return false;
    }
    return true;
  };
  const nodeEntries = new Map();
  const nodes = [];
  for (const entry of entries) {
    const { record, source } = entry;
    if (!nodeKind(record) && entryModels.get(entryKey(entry))?.kind !== 'observation') continue;
    const id = nodeId(entry);
    nodeEntries.set(id, entry);
    const job = entryModels.get(entryKey(entry));
    nodes.push({ id, jobId: job?.id ?? null, phase: record.phase ?? record.event, identity: identity(record), evidence: [source],
      bounds: bounds(entry) });
  }
  const edges = new Map();
  const edgeSources = new Map();
  const envelopeIds = new Set();
  for (const entry of entries) {
    const { record } = entry;
    if (record.event === 'work-link' && record.relation === 'envelope') {
      const model = genericJobs.get(tuple(record.relatedJobOwner, record.relatedJob));
      if (model) envelopeIds.add(model.id);
    }
    if (record.event === 'opening-op' && record.role === 'envelope') {
      const model = entryModels.get(entryKey(entry));
      if (model) envelopeIds.add(model.id);
    }
  }
  const add = (from, to, kind, proof, checkOrder = true) => {
    if (!from || !to) return;
    const a = nodeId(from);
    const b = nodeId(to);
    if (!nodeEntries.has(a) || !nodeEntries.has(b)) return;
    const id = tuple(a, b, kind);
    if (!edges.has(id) && edges.size >= MAX_EDGES) {
      if (!diagnostics.some(row => row.code === 'limit-exceeded')) diagnostics.push(diagnostic('limit-exceeded', proof, { field: 'edges' }));
      return;
    }
    const sameOwner = from.record.incarnation === to.record.incarnation;
    const invalid = checkOrder && (sameOwner ? epochs.of(from) === epochs.of(to) &&
      physicalAt(from.record) > physicalAt(to.record) : !commonClockOrder(from, to, proof));
    const edge = edges.get(id) ?? { from: a, to: b, kind, evidence: [] };
    edge.evidence = locators([...edge.evidence, from.source, to.source, proof?.source]);
    if (invalid) {
      edge.invalid = true;
      diagnostics.push(diagnostic('invalid-order', proof ?? to, { edge: { from: a, to: b } }));
    }
    edges.set(id, edge);
    if (proof) edgeSources.set(id, proof);
  };
  const missing = (entry, field = 'predecessor') => diagnostics.push(diagnostic('missing-dependency', entry,
    { field }));
  for (const model of models.values()) {
    if (model.kind === 'delivery') continue;
    // These edges represent explicit transitions of the same authorized job,
    // not inferred dependencies between adjacent jobs.
    const lifecycle = model.lifecycle.filter(entry => nodeEntries.has(nodeId(entry)));
    if (model.lifecycleValid !== false) for (let i = 1; i < lifecycle.length; i++) {
      add(lifecycle[i - 1], lifecycle[i], envelopeIds.has(model.id) ? 'envelope' : 'dependency', lifecycle[i]);
    }
  }
  // Capture the exact native revision's scope at its terminal, not a later
  // identity/cut's scope. Some generic dependency records carry only the
  // page/action/revision vocabulary; compare every additional coordinate
  // that both native assertions actually supply.
  const actionTerminals = new Map(), revisionScopes = new Map(), terminalScopes = new Map();
  const revisionKey = scope => tuple(scope.page, scope.action, scope.revision);
  for (const entry of entries) {
    const row = entry.record, scope = actionIdentity(row);
    if (row.producer !== 'browser' || row.incarnation !== scope.page || scope.action === undefined || scope.revision === undefined ||
      !['action', 'identity', 'opening-cut', 'delivery-cut'].includes(row.event)) continue;
    const id = revisionKey(scope);
    const current = { ...revisionScopes.get(id), ...scope };
    if (row.event === 'identity' && actionFields.includes(row.relation) && row.value != null) current[row.relation] = row.value;
    revisionScopes.set(id, current);
    if (row.event === 'action' && row.phase === 'end') {
      // A disputed/multiple terminal cannot establish a unique dependency.
      actionTerminals.set(id, actionTerminals.has(id) ? null : entry);
      terminalScopes.set(nodeId(entry), current);
    }
  }
  const publication = row => row.observedAt ?? row.at;
  const nonCausalRole = role => ['optional', 'competing', 'envelope', 'external'].includes(role);
  for (const model of models.values()) {
    if (model.kind === 'delivery' || envelopeIds.has(model.id) || !model.end || model.lifecycleValid === false) continue;
    for (const satisfied of model.satisfied ?? []) {
      const { record } = satisfied, scope = actionIdentity(record);
      const terminal = actionTerminals.get(revisionKey(scope));
      if (!terminal) continue;
      const currentScope = terminalScopes.get(nodeId(terminal));
      const demand = model.satisfactionDemands?.get(satisfied)?.record;
      if (!compatible(scope, currentScope, actionFields) || nonCausalRole(record.role) || nonCausalRole(demand?.role) ||
        record.relation === 'envelope' || demand?.relation === 'envelope') continue;
      // A satisfy is an independent witnessed transition, not retroactive
      // permission to make any eventual job completion a frame predecessor.
      // Compare native publication to the physical terminal (which may be
      // published later); never compare unaligned remote raw timestamps.
      if (record.incarnation === terminal.record.incarnation) {
        if (record.sequence >= terminal.record.sequence || continuous.get(nodeId(satisfied)) !== continuous.get(nodeId(terminal)) ||
          publication(record) > physicalAt(terminal.record)) continue;
      } else {
        const placed = projectClock(satisfied, publication(record), currentScope);
        const target = projectClock(terminal, physicalAt(terminal.record), currentScope);
        const aligned = value => value.clock !== null && value.clock === target.clock;
        const afterTerminal = value => aligned(value) && value.min !== null && target.max !== null && value.min > target.max;
        if (afterTerminal(placed)) continue;
        const beforeTerminal = aligned(placed) && placed.max !== null && target.min !== null && placed.max <= target.min;
        if (!beforeTerminal && afterTerminal(projectClock(model.end, physicalAt(model.end.record), currentScope))) continue;
        // An exact current attach/satisfy is a logical demand relation even
        // without a browser clock. Its bounds stay unknown; do not compare
        // raw remote times or discard its true owner-local predecessors.
        // If a witnessed earlier satisfy contradicts a proven late end,
        // add() still diagnoses that impossible causal order.
      }
      if (epochs.of(model.end) !== epochs.of(satisfied)) continue;
      if (model.end.record.incarnation === record.incarnation && physicalAt(model.end.record) > publication(record)) {
        diagnostics.push(diagnostic('invalid-order', satisfied, { field: 'phase', edge: { from: nodeId(model.end), to: nodeId(terminal) } }));
        continue;
      }
      add(model.end, terminal, 'dependency', satisfied);
    }
  }
  // The graph consumes native owner sequence order. Only earlier, verified
  // dispatches and physical membership witnesses can authorize these edges.
  const parseFields = ['player', 'selection', 'item', 'chunk', 'track', 'stream', 'sn', 'level', 'cc', 'part', 'attempt'];
  const scopeKey = row => actionFields.map(field => row.scope?.[field]);
  const parseKey = row => tuple(row.incarnation, scopeKey(row), row.op, row.row, ...parseFields.map(field => row[field]));
  const transferKey = row => tuple(row.incarnation, scopeKey(row), row.request, row.wire, row.player, row.selection, row.item, row.stream);
  const bufferKey = row => tuple(row.incarnation, row.player, row.buffer);
  const rangeKey = row => tuple(row.incarnation, scopeKey(row), row.op, row.player, row.selection, row.buffer, row.track, row.trackType, row.item);
  const retainedRanges = new Set(entries.filter(({ record }) => record.event === 'delivery-range' && record.phase === 'retained' &&
    record.ranges?.length > 0).map(({ record }) => rangeKey(record)));
  const dispatches = new Map(), transfers = new Map(), boundaries = new Map(), proved = new Set();
  let nativeComparisons = 0;
  let nativeLimited = false;
  const chargeNative = (entry, count) => {
    nativeComparisons += count;
    if (nativeComparisons <= MAX_CLOCK_COMPARISONS) return true;
    if (!nativeLimited) diagnostics.push(diagnostic('limit-exceeded', entry, { field: 'native-predecessor-comparisons' }));
    nativeLimited = true;
    return false;
  };
  const earlier = (row, target) => row.incarnation === target.incarnation && target.sequence < row.sequence &&
    (target.observedAt ?? target.at) <= (row.observedAt ?? row.at);
  // The ReadQueue predecessor names the lock held when the request queues,
  // not a job that must already have finished. Index each exact lock's
  // lifecycle once; intervening locks may run before this queue acquires.
  const readLocks = new Map();
  const lockIdentity = ['incarnation', 'producer', 'row', 'resource', 'file', 'lane'];
  function readLock(model, proof) {
    if (!model || model.lifecycleValid === false) return null;
    if (readLocks.has(model.id)) return readLocks.get(model.id);
    if (!chargeNative(proof, model.lifecycle.length)) return null;
    const phases = new Map();
    const first = model.lifecycle[0];
    let valid = first?.record.row === 'ReadQueue' && first.record.file !== undefined && first.record.lane !== undefined;
    for (const phase of model.lifecycle) {
      const row = phase.record;
      if (!same(first.record, row, lockIdentity) || continuous.get(nodeId(phase)) !== continuous.get(nodeId(first)) ||
          phases.has(row.phase)) valid = false;
      phases.set(row.phase, phase);
    }
    const value = valid ? phases : null;
    readLocks.set(model.id, value);
    return value;
  }
  function readQueuePredecessor(entry, predecessor) {
    const own = readLock(entryModels.get(entryKey(entry)), entry);
    const prior = readLock(predecessor, entry);
    const priorQueue = prior?.get('queue'), held = prior?.get('acquire');
    const release = prior?.get('release'), end = prior?.get('end');
    const acquire = own?.get('acquire');
    if (!own || own.get('queue') !== entry || !priorQueue || !held) {
      missing(entry);
      return;
    }
    if (!same(entry.record, held.record, lockIdentity) || continuous.get(nodeId(entry)) !== continuous.get(nodeId(held))) {
      diagnostics.push(diagnostic('stale-identity', entry, { field: 'predecessor' }));
      return;
    }
    const before = (a, b) => earlier(b.record, a.record) && physicalAt(a.record) <= physicalAt(b.record);
    if (!before(priorQueue, held) || !before(held, entry) || release && !before(entry, release) ||
        end && (!release || !before(release, end)) || prior.has('discard')) {
      diagnostics.push(diagnostic('invalid-order', entry, { field: 'predecessor' }));
      return;
    }
    // Still queued or discarded without acquiring: no completion edge.
    if (!acquire) {
      if (own.has('release') || own.has('end')) missing(entry);
      return;
    }
    if (!release || !end) {
      missing(entry);
      return;
    }
    if (!before(entry, acquire) || !before(end, acquire) || own.has('discard') && !before(acquire, own.get('discard'))) {
      diagnostics.push(diagnostic('invalid-order', acquire, { field: 'predecessor' }));
      return;
    }
    add(end, acquire, 'dependency', entry);
    const proof = edges.get(tuple(nodeId(end), nodeId(acquire), 'dependency'));
    if (proof) proof.evidence = locators([...proof.evidence, priorQueue.source, held.source, release.source]);
  }
  const successfulTransfer = row => ['transfer-accepted', 'body-validated'].includes(row.kind) &&
    row.phase === 'end' && row.outcome === 'success';
  const creation = row => row.row === 'B9' && row.kind === 'buffer-created' && row.phase === 'end' && row.outcome === 'success';
  const retirement = row => row.row === 'B9' && row.kind === 'buffer-retired' &&
    (row.phase === 'end' && row.outcome === 'success' || row.phase === 'discard' && row.outcome === 'superseded' && row.reason === 'replaced');
  const attachment = row => row.row === 'B9' && row.kind === 'buffer-attached' && row.phase === 'end' && row.outcome === 'success';
  const nativeItemKey = row => tuple(row.incarnation, scopeKey(row), row.player, row.selection, row.stream, row.item, row.sn);
  const nativeWireKey = row => tuple(row.incarnation, scopeKey(row), row.request, row.wire);
  const nativePlayerKey = row => tuple(row.incarnation, scopeKey(row), row.player);
  const nativeClockKey = row => tuple(nativePlayerKey(row), row.cc);
  const peerWireKey = row => tuple(scopeKey(row), row.request, row.wire);
  const itemTransfers = new Map(), wireEvidence = new Map(), peerWire = new Map(), clockAnchors = new Map(), pictureSelections = new Map(), soundSelections = new Map();
  const clockIdentity = ['player', 'selection', 'track', 'item', 'stream', 'sn', 'part', 'cc', 'chunk'];
  const itemCoordinates = ['player', 'selection', 'stream', 'item', 'sn'];
  const currentNative = (row, target) => row.producer === 'browser' && target.producer === 'browser' &&
    earlier(row, target) && strictScope(row, target);
  const successful = row => row.outcome === 'success' && row.reason === undefined;
  const bodyTransfer = row => row.kind === 'body-validated' && row.phase === 'end' && successful(row);
  const admissionTransfer = row => row.kind === 'transfer-accepted' && row.phase === 'end' && successful(row);
  const appendInitQueue = row => ['B10.v', 'B10.a'].includes(row.row) && row.kind === 'append-init' && row.phase === 'queue';
  const audioRelease = row => row.row === 'AudioClock' && row.kind === 'clock-consumed' && row.phase === 'release';
  const mainReady = row => row.row === 'AudioClock' && ['clock-available', 'clock-retained'].includes(row.kind) && row.phase === 'ready';
  const nativeRelationsNeeded = entries.some(({ record: row }) => row.event === 'delivery-edge' && row.predecessor &&
    (appendInitQueue(row) || mainReady(row) || audioRelease(row)));

  const remember = (map, key, row) => {
    const list = map.get(key) ?? [];
    list.push(row);
    map.set(key, list);
  };
  const exactItem = (row, target) => same(row, target, itemCoordinates) && compatible(row, target, ['track', 'level', 'cc', 'part']);
  // Native WebRTC final receipts need not carry an explicit predecessor. The
  // same exact admitted request/wire and unique native intake/final dispatch
  // are the independent peer proof used by the released delivery replay.
  if (nativeRelationsNeeded) for (const entry of entries) {
    const row = entry.record;
    if (row.event === 'delivery-edge' && row.producer === 'proxy' && row.scope &&
        ['request-intake', 'done-marker'].includes(row.kind) &&
        ['request', 'wire', 'association', 'lane'].every(field => row[field] !== undefined) &&
        chargeNative(entry, 1)) remember(peerWire, peerWireKey(row), row);
  }
  const exactPeer = (receipt, entry) => {
    if (receipt.wire === undefined) return proved.has(nodeId({ record: receipt }));
    if (!['request', 'wire', 'association', 'lane'].every(field => receipt[field] !== undefined) || receipt.direction !== 'down') return false;
    const peers = peerWire.get(peerWireKey(receipt)) ?? [];
    if (!chargeNative(entry, peers.length * 2)) return false;
    const intakes = peers.filter(r => r.kind === 'request-intake' && r.phase === 'receive' && r.direction === 'up');
    const finals = peers.filter(r => r.kind === 'done-marker' && r.phase === 'dispatch' && r.direction === 'down' && compatible(r, receipt, ['traffic']));
    const candidates = [];
    // Only the narrow wire's admitted candidates are examined. Charge each
    // comparison, including the intervening same-endpoint discard checks.
    for (const final of finals) {
      if (!chargeNative(entry, peers.length + finals.length + intakes.length)) return false;
      const sameEndpoint = other => same(final, other, ['incarnation', 'association', 'lane', 'request', 'wire', 'op', 'direction', 'traffic']);
      const next = finals.find(other => sameEndpoint(other) && other.sequence > final.sequence);
      if (peers.some(other => other.kind === 'done-marker' && other.phase === 'discard' && sameEndpoint(other) &&
          other.sequence > final.sequence && (!next || other.sequence < next.sequence))) continue;
      for (const intake of intakes) if (intake.incarnation === final.incarnation && intake.sequence < final.sequence) candidates.push(final);
    }
    if (candidates.length !== 1) return false;
    const [remote] = candidates;
    return !receipt.predecessor || receipt.predecessor.owner === remote.incarnation &&
      receipt.predecessor.sequence === remote.sequence && receipt.predecessor.op === remote.op && receipt.predecessor.phase === remote.phase;
  };
  // A transfer is not established by a clock release or a parser edge. For
  // the specialized relation, identify the exact earlier body and native
  // acceptance, correlated dispatch, receipt and successful header on its
  // own wire. A retained init must have its own proved prior-body reference.
  const transferWitness = (row, body, entry) => {
    if (!currentNative(row, body) || !bodyTransfer(body) || !exactItem(row, body) ||
        body.request === undefined || body.sizeBytes === undefined || body.attempt === undefined) return false;
    const evidence = wireEvidence.get(nativeWireKey(body)) ?? [];
    if (!chargeNative(entry, evidence.length)) return false;
    const own = evidence.filter(candidate => currentNative(row, candidate) && same(candidate, body, ['request', 'wire']));
    // One pass each for refusal, body, admission and receipt candidates.
    if (!chargeNative(entry, own.length * 4)) return false;
    if (own.some(candidate => candidate.event === 'delivery-edge' && ['failed', 'cancelled', 'superseded'].includes(candidate.outcome))) return false;
    const bodies = own.filter(candidate => bodyTransfer(candidate) && exactItem(body, candidate) && candidate.attempt === body.attempt);
    const admissions = own.filter(candidate => admissionTransfer(candidate) && exactItem(body, candidate) &&
      candidate.attempt === body.attempt && candidate.sizeBytes === body.sizeBytes);
    if (bodies.length !== 1 || bodies[0] !== body || admissions.length !== 1) return false;
    const [admission] = admissions;
    const receipts = own.filter(candidate => candidate.row === 'Drain' && candidate.phase === 'receive' &&
      candidate.kind === (body.wire === undefined ? 'response-receive' : 'done-marker') &&
      candidate.op === admission.op && candidate.sequence < Math.min(body.sequence, admission.sequence));
    if (receipts.length !== 1) return false;
    const [receipt] = receipts;
    if (!exactPeer(receipt, entry)) return false;
    if (body.wire === undefined) return receipt.sizeBytes === body.sizeBytes && admission.predecessor?.sequence === receipt.sequence;
    // Separate actual dispatch, header and endpoint counter traversals.
    if (!chargeNative(entry, own.length * 3)) return false;
    const endpointFields = ['association', 'lane', 'traffic'];
    const downEndpoint = candidate => candidate.direction === 'down' && same(candidate, receipt, endpointFields);
    const dispatches = own.filter(candidate => candidate.row === 'Drain' && candidate.kind === 'request-dispatch' &&
      candidate.phase === 'dispatch' && candidate.direction === 'up' && candidate.sequence < receipt.sequence &&
      candidate.association !== undefined && candidate.lane !== undefined);
    const headers = own.filter(candidate => candidate.row === 'Drain' && candidate.kind === 'response-receive' &&
      candidate.phase === 'receive' && candidate.frameKind === 'header' && candidate.op === admission.op &&
      downEndpoint(candidate) && candidate.sequence < receipt.sequence);
    if (dispatches.length !== 1 || headers.length !== 1) return false;
    const [dispatch] = dispatches, [header] = headers;
    if (dispatch.sequence >= header.sequence || header.status < 200 || header.status >= 300 || header.status === undefined ||
        dispatch.op !== admission.op || !same(dispatch, receipt, endpointFields) || !exactItem(body, dispatch) ||
        dispatch.attempt !== body.attempt || header.attempt !== dispatch.attempt || receipt.attempt !== dispatch.attempt ||
        !downEndpoint(admission) || !same(body, receipt, ['association', 'lane']) || !compatible(body, receipt, ['traffic'])) return false;
    const counterRows = own.filter(candidate => candidate.event === 'delivery-counter' && candidate.op === admission.op &&
      downEndpoint(candidate));
    const lastCount = layer => {
      if (!chargeNative(entry, counterRows.length)) return;
      const chosen = counterRows.filter(candidate => candidate.layer === layer);
      if (!chargeNative(entry, chosen.length)) return;
      const byCounter = group(chosen, candidate => candidate.counter);
      if (byCounter.size !== 1) return;
      const samples = [...byCounter.values()][0];
      if (!chargeNative(entry, samples.length)) return;
      if (samples.some((sample, i) => sample.reason === 'unobserved' || sample.reason === 'restart' ||
          i && (sample.bytes < samples[i - 1].bytes || samples[i - 1].mark === 'terminal' || sample.mark === 'first') ||
          sample.totalBytes !== undefined && sample.totalBytes !== body.sizeBytes)) return;
      return samples.at(-1);
    };
    const arrival = lastCount('body-received'), accepted = lastCount('body-accepted');
    return arrival?.sequence > headers[0].sequence && arrival.sequence <= Math.max(body.sequence, admission.sequence) &&
      accepted?.sequence > receipt.sequence && arrival.bytes === body.sizeBytes && arrival.totalBytes === body.sizeBytes &&
      accepted.bytes === body.sizeBytes && accepted.totalBytes === body.sizeBytes && accepted.mark === 'terminal';
  };
  const mapProof = (row, entry) => {
    const candidates = itemTransfers.get(nativeItemKey(row)) ?? [];
    if (!chargeNative(entry, candidates.length)) return false;
    const matching = candidates.filter(candidate => currentNative(row, candidate) && exactItem(row, candidate) &&
      candidate.row === (row.row === 'B10.v' ? 'B6.v' : 'B6.a.i'));
    if (!chargeNative(entry, matching.length)) return false;
    const provedTransfers = matching.filter(candidate => {
      if (bodyTransfer(candidate)) return transferWitness(row, candidate, entry);
      if (candidate.kind !== 'page-retained' || candidate.reason !== 'retained-page' ||
          candidate.initMode !== 'page-retained' || !['end', 'ready', 'ack'].includes(candidate.phase) ||
          !proved.has(nodeId({ record: candidate }))) return false;
      const prior = nodeEntries.get(tuple(candidate.predecessor?.owner, candidate.predecessor?.sequence))?.record;
      return prior && prior.producer === 'browser' && prior.incarnation === candidate.incarnation && bodyTransfer(prior) &&
        prior.sequence < candidate.sequence && same(candidate, prior, itemCoordinates) &&
        compatible(candidate, prior, ['sizeBytes', 'track', 'level', 'part', 'cc']);
    });
    return provedTransfers.length === 1;
  };
  const derivedInit = (row, target, entry) => currentNative(row, target) && row.sn === 'init' &&
    row.stream === (row.row === 'B10.v' ? 'main' : 'alt-audio') &&
    (row.trackType === undefined || row.trackType === (row.row === 'B10.v' ? 'video' : 'audio')) &&
    target.row === (row.row === 'B10.v' ? 'B8.v' : 'B8.a') && target.kind === 'parse-result' &&
    target.phase === 'end' && successful(target) && proved.has(nodeId({ record: target })) &&
    row.item !== undefined && target.item !== undefined && row.item !== target.item && Number.isSafeInteger(target.sn) && target.sn >= 0 &&
    ['player', 'selection', 'stream', 'chunk'].every(field => row[field] !== undefined && row[field] === target[field]) &&
    compatible(row, target, ['level', 'cc', 'part', 'track']) && mapProof(row, entry);
  const anchoredMain = (row, target) => currentNative(row, target) && row.stream === 'main' &&
    row.reason === undefined &&
    row.player !== undefined && row.selection !== undefined && row.cc !== undefined &&
    (row.kind === 'clock-retained' ? target.kind === 'clock-available' && target.phase === 'ready' &&
      same(row, target, clockIdentity) && proved.has(nodeId({ record: target })) :
      target.row === 'B8.v' && target.kind === 'parse-result' && target.phase === 'end' && successful(target) &&
      same(row, target, clockIdentity.filter(field => field !== 'track')) &&
      (target.track === undefined || target.track === row.track) && proved.has(nodeId({ record: target })));
  const selectedSound = row => soundSelections.get(nativePlayerKey(row))?.selection === row.selection;
  const exactAudioTransfer = (row, entry, matchWire) => {
    const candidates = itemTransfers.get(nativeItemKey(row)) ?? [];
    if (!chargeNative(entry, candidates.length)) return false;
    return candidates.filter(candidate => candidate.row === 'B7.a' && bodyTransfer(candidate) &&
      (!matchWire || same(row, candidate, ['request', 'wire'])) && transferWitness(row, candidate, entry)).length === 1;
  };
  const consumesClock = (row, target, entry) => currentNative(row, target) && row.reason === undefined && row.stream === 'alt-audio' && target.stream === 'main' &&
    mainReady(target) && row.player !== undefined && row.cc !== undefined && same(row, target, ['player', 'cc']) &&
    row.selection !== undefined && row.item !== undefined && row.selection !== target.selection && row.item !== target.item &&
    selectedSound(row) && clockAnchors.get(nativeClockKey(row)) === target && exactAudioTransfer(row, entry, false) &&
    (!pictureSelections.has(nativePlayerKey(row)) || target.selection === pictureSelections.get(nativePlayerKey(row)).selection &&
      target.sequence > pictureSelections.get(nativePlayerKey(row)).sequence);
  const clockDispatch = (row, target, entry) => currentNative(row, target) && row.row === 'B8.a' && audioRelease(target) &&
    same(row, target, ['player', 'selection', 'item', 'stream', 'sn', 'part', 'cc']) &&
    compatible(row, target, ['track', 'chunk']) && selectedSound(row) &&
    proved.has(nodeId({ record: target })) && row.request !== undefined &&
    (target.request === undefined || target.request === row.request) && (target.wire === undefined || target.wire === row.wire) &&
    exactAudioTransfer(row, entry, true);
  const exactDispatch = (row, target, entry) => {
    if (!earlier(row, target) || !strictScope(row, target) || !compatible(row, target, mediaFields)) return false;
    if (target.kind === 'clock-consumed') return clockDispatch(row, target, entry);
    if (!successfulTransfer(target) || !same(row, target, ['request', 'wire']) || row.request === undefined || row.wire === undefined) return false;
    if (row.attempt !== undefined) return row.attempt === target.attempt;
    const candidates = transfers.get(transferKey(target)) ?? [];
    if (!chargeNative(entry, candidates.length)) return false;
    const attempts = new Set(candidates.filter(candidate => earlier(row, candidate) && compatible(row, candidate, mediaFields)).map(candidate => candidate.attempt));
    return attempts.size === 1 && attempts.has(target.attempt);
  };
  const liveAttachment = (row, target) => {
    if (!earlier(row, target) || row.producer !== 'browser' || target.producer !== 'browser' ||
        !target.scope || !row.scope || !same(row.scope, target.scope, ['page', 'consumer']) ||
        !['player', 'selection', 'buffer', 'trackType'].every(field => row[field] !== undefined && row[field] === target[field]) ||
        !(creation(target) || attachment(target) && proved.has(nodeId({ record: target })))) return false;
    if ((boundaries.get(bufferKey(row)) ?? -1) > target.sequence) return false;
    return row.reason !== 'retained-page' || attachment(target) && row.item !== undefined &&
      same(row, target, ['item', 'track']) && retainedRanges.has(rangeKey(row));
  };
  for (const entry of entries) {
    const record = entry.record;
    if (record.event === 'delivery-edge') {
      if (record.kind === 'playlist-retained') continue;
      const row = record;
      const preceding = row.predecessor && nodeEntries.get(tuple(row.predecessor.owner, row.predecessor.sequence));
      const target = preceding?.record;
      const explicitValid = target?.event === 'delivery-edge' && target.op === row.predecessor?.op && target.phase === row.predecessor?.phase;
      let predecessor = explicitValid ? preceding : null;
      let valid = false;
      if (row.kind === 'parse-dispatch') {
        valid = row.phase === 'dispatch' && explicitValid && exactDispatch(row, target, entry);
      } else if (row.kind === 'parse-result' && row.phase === 'end' && row.outcome === 'success') {
        const candidates = dispatches.get(parseKey(row)) ?? [];
        if (chargeNative(entry, candidates.length) && ['player', 'selection', 'item', 'chunk'].every(field => row[field] !== undefined)) {
          const matching = candidates.filter(candidate => earlier(row, candidate.record) &&
            compatible(row, candidate.record, ['request', 'wire', 'association', 'lane']));
          if (matching.length === 1 && (!row.predecessor || matching[0] === predecessor)) {
            predecessor = matching[0];
            valid = true;
          }
        }
      } else if (attachment(row)) {
        valid = explicitValid && liveAttachment(row, target);
      } else if (appendInitQueue(row)) {
        valid = explicitValid && derivedInit(row, target, entry);
      } else if (mainReady(row)) {
        valid = explicitValid && anchoredMain(row, target);
      } else if (audioRelease(row)) {
        valid = explicitValid && consumesClock(row, target, entry);
      } else if (row.kind === 'clock-consumed' && ['ack', 'end'].includes(row.phase)) {
        valid = explicitValid && currentNative(row, target) && audioRelease(target) && row.op === target.op &&
          same(row, target, clockIdentity) && proved.has(nodeId({ record: target }));
      } else if (explicitValid) {
        valid = deliveryRelation(row, target);
      }
      if (valid) {
        add(predecessor, entry, 'dependency', entry);
        const accepted = edges.get(tuple(nodeId(predecessor), nodeId(entry), 'dependency'));
        if (accepted && !accepted.invalid) proved.add(nodeId(entry));
        if (row.kind === 'parse-dispatch' && accepted && !accepted.invalid) {
          const key = parseKey(row);
          const candidates = dispatches.get(key) ?? [];
          candidates.push(entry);
          dispatches.set(key, candidates);
        }
      } else if (row.predecessor || ['parse-dispatch', 'parse-result'].includes(row.kind) || attachment(row)) {
        if (!explicitValid) missing(entry);
        else diagnostics.push(diagnostic('stale-identity', entry, { field: 'predecessor',
          edge: { from: nodeId(preceding), to: nodeId(entry) } }));
      }
      if (nativeRelationsNeeded && row.producer === 'browser' && row.scope) {
        if (row.request !== undefined && ['Drain', 'HlsCancel', 'B6.v', 'B6.a.i', 'B7.a'].includes(row.row) && chargeNative(entry, 1)) remember(wireEvidence, nativeWireKey(row), row);
        if (['B6.v', 'B6.a.i', 'B7.a'].includes(row.row) && (bodyTransfer(row) || row.kind === 'page-retained') && chargeNative(entry, 1)) remember(itemTransfers, nativeItemKey(row), row);
        if (mainReady(row) && proved.has(nodeId(entry)) && chargeNative(entry, 1)) clockAnchors.set(nativeClockKey(row), row);
        if (row.kind === 'picture-quality' && row.phase === 'end' && successful(row) && chargeNative(entry, 1)) pictureSelections.set(nativePlayerKey(row), row);
        if (row.row === 'AudioList' && row.kind === 'inventory' &&
            (row.phase === 'end' && successful(row) ||
              row.phase === 'observe' && row.audioState === 'unknown' && row.reason === 'audio-unknown') && chargeNative(entry, 1)) {
          if (row.audioState === 'separate') soundSelections.set(nativePlayerKey(row), row);
          else soundSelections.delete(nativePlayerKey(row));
        } else if (row.row === 'AudioChange' && row.kind === 'soundtrack' && row.phase === 'end' && successful(row) && chargeNative(entry, 1)) {
          soundSelections.set(nativePlayerKey(row), row);
        }
      }
      if (successfulTransfer(row)) {
        const key = transferKey(row);
        const candidates = transfers.get(key) ?? [];
        candidates.push(row);
        transfers.set(key, candidates);
      }
      if (creation(row) || retirement(row)) boundaries.set(bufferKey(row), row.sequence);
    } else if (nativeRelationsNeeded && record.event === 'delivery-counter' && record.producer === 'browser' && record.scope && record.request !== undefined && ['body-received', 'body-accepted'].includes(record.layer)) {
      if (chargeNative(entry, 1)) remember(wireEvidence, nativeWireKey(record), record);
    } else if (record.event === 'work-link' && ['predecessor', 'envelope'].includes(record.relation)) {
      const model = genericJobs.get(tuple(record.incarnation, record.job));
      const predecessor = genericJobs.get(tuple(record.relatedJobOwner, record.relatedJob));
      if (!model?.start || !predecessor?.start || record.relation === 'predecessor' && !predecessor.end) missing(entry, record.relation);
      else if (record.relation === 'envelope') add(predecessor.start, model.start, 'envelope', entry, false);
      else add(predecessor.end, model.start, 'dependency', entry);
    } else if (record.event === 'job' || record.event === 'opening-op') {
      const map = record.event === 'job' ? genericJobs : openingJobs;
      const references = ['predecessor', 'blocker', 'competing'].filter(field => typeof record[field] === 'string');
      for (const field of references) {
        const predecessor = map.get(tuple(record.incarnation, record[field]));
        if (field === 'predecessor' && record.event === 'opening-op' && record.row === 'ReadQueue' &&
            record.phase === 'queue' && record.reason === 'lock-occupied') {
          readQueuePredecessor(entry, predecessor);
          continue;
        }
        const from = field === 'predecessor' ? predecessor?.end : predecessor?.start;
        if (!from) missing(entry, field);
        else add(from, entry, field === 'predecessor' ? 'dependency' : 'resource', entry);
      }
    }
  }
  // A contradictory witness may participate in a proposed cycle, but
  // cannot appear in the admitted dependency/resource graph.
  const proposedEdges = [...edges.values()];
  const graphEdges = proposedEdges.filter(edge => !edge.invalid);
  const cyclic = cycles(nodes, proposedEdges);
  if (cyclic.size) {
    const edge = proposedEdges.find(edge => edge.kind === 'dependency' && cyclic.has(edge.from) && cyclic.has(edge.to));
    diagnostics.push(diagnostic('dependency-cycle', edge && (edgeSources.get(tuple(edge.from, edge.to, edge.kind)) ?? nodeEntries.get(edge.to)),
      { edge: edge ? { from: edge.from, to: edge.to } : null }));
  }
  const incoming = group(graphEdges.filter(edge => edge.kind === 'dependency' && !edge.invalid && !(cyclic.has(edge.from) && cyclic.has(edge.to))), edge => edge.to);
  const nodeMap = new Map(nodes.map(node => [node.id, node]));
  const actions = group(entries.filter(({ record }) => record.event === 'action'), ({ record }) => actionKey(record));
  function criticalPath({ page, action, originAt, terminal }, queryBounds = bounds, queryDiagnostics = diagnostics) {
    const target = terminal && (terminal.evidence?.owner !== undefined ? nodeEntries.get(tuple(terminal.evidence.owner, terminal.evidence.sequence)) : null) ||
      (actions.get(tuple(page, action)) ?? []).findLast(({ record }) => record.phase === 'end' && record.at === terminal?.at);
    const elapsedMs = terminal && Number.isFinite(originAt) && terminal.at >= originAt ? terminal.at - originAt : null;
    const selected = { page, action };
    const result = { edges: [], alternatives: [], unexplained: [], elapsedMs, coveredMs: emptyBounds(), unexplainedMs: emptyBounds() };
    if (!target || elapsedMs === null) return result;
    const edgeIndex = new Map();
    const requiredNodes = new Set();
    const possibleNodes = new Set();
    const pending = [{ id: nodeId(target), required: true }];
    let visits = 0;
    const limit = opts.maxTraversal ?? MAX_TRAVERSAL;
    const visit = count => {
      visits += count;
      if (visits <= limit) return true;
      queryDiagnostics.push(diagnostic('limit-exceeded', target, { field: 'criticalPath' }));
      return false;
    };
    while (pending.length) {
      if (!visit(1)) return result;
      const { id, required } = pending.pop();
      if (required ? requiredNodes.has(id) : possibleNodes.has(id)) continue;
      possibleNodes.add(id);
      if (required) requiredNodes.add(id);
      const candidates = incoming.get(id) ?? [];
      if (!candidates.length) continue;
      if (!visit(candidates.length)) return result;
      // A witnessed ancestor cannot finish after a stage that depends on
      // it, even when either owner's absolute placement is unknown.
      const starts = new Set(candidates.map(edge => edge.from));
      const ancestors = new Set();
      for (const edge of candidates.length > 1 ? candidates : []) {
        const history = new Set([edge.from]);
        const stack = [edge.from];
        while (stack.length) {
          if (!visit(1)) return result;
          const stage = stack.pop();
          const stageIncoming = incoming.get(stage) ?? [];
          if (!visit(stageIncoming.length)) return result;
          for (const predecessor of stageIncoming) {
            if (starts.has(predecessor.from)) ancestors.add(predecessor.from);
            if (!history.has(predecessor.from)) {
              history.add(predecessor.from);
              stack.push(predecessor.from);
            }
          }
        }
      }
      const independent = candidates.filter(edge => !ancestors.has(edge.from));
      const localLatest = new Map();
      for (const edge of independent) {
        const ownerEpoch = continuous.get(edge.from);
        const at = physicalAt(nodeEntries.get(edge.from).record);
        localLatest.set(ownerEpoch, Math.max(localLatest.get(ownerEpoch) ?? -Infinity, at));
      }
      const viable = independent.filter(edge => physicalAt(nodeEntries.get(edge.from).record) === localLatest.get(continuous.get(edge.from)));
      // Same job lifecycle is not a competing prerequisite. A terminal's
      // exact predecessor stages, however, may finish in either order.
      const times = viable.map(edge => queryBounds(nodeEntries.get(edge.from), undefined, selected));
      const latestMin = Math.max(...times.map(time => time.min ?? -Infinity));
      const latest = viable.filter((_edge, index) => times[index].max === null || times[index].max >= latestMin);
      if (latest.length > 1) {
        const predecessors = [...new Set(latest.map(edge => edge.from))];
        if (predecessors.length > 1 && !result.alternatives.some(row => row.node === id)) result.alternatives.push({ node: id, predecessors: predecessors.sort() });
      }
      for (const edge of latest) {
        if (latest.length === 1 && required) edgeIndex.set(tuple(edge.from, edge.to, edge.kind), edge);
        pending.push({ id: edge.from, required: required && latest.length === 1 });
      }
    }
    result.edges = [...edgeIndex.values()];
    const guaranteed = [];
    const possible = [];
    let possibleDuration = 0;
    let unknownDuration = 0;
    const coveredJobs = new Map();
    for (const id of possibleNodes) {
      const job = nodeMap.get(id)?.jobId;
      if (job === null || job === undefined || envelopeIds.has(job)) continue;
      const model = models.get(job);
      if (!model?.start || !model.end || !possibleNodes.has(nodeId(model.end))) continue;
      coveredJobs.set(job, requiredNodes.has(nodeId(model.end)));
    }
    for (const [id, required] of coveredJobs) {
      const model = models.get(id);
      for (const span of model.intervals) {
        if (epochs.of(model.start) !== epochs.of(model.end) || span.end === null || !['executing', 'paused', 'blocked', 'external', 'unknown'].includes(span.state)) continue;
        const start = queryBounds(model.start, span.start, selected);
        const end = queryBounds(model.end, span.end, selected);
        possibleDuration += span.end - span.start;
        if (start.min === null || end.max === null) {
          unknownDuration += span.end - span.start;
          continue;
        }
        if (required && start.max !== null && end.min !== null) guaranteed.push([Math.max(originAt, start.max), Math.min(terminal.at, end.min)]);
        possible.push([Math.max(originAt, start.min), Math.min(terminal.at, end.max)]);
      }
    }
    const guaranteedUnion = unionRanges(guaranteed);
    const possibleUnion = unionRanges(possible);
    const min = Math.min(elapsedMs, measure(guaranteedUnion));
    const max = Math.min(elapsedMs, Math.max(min, Math.min(possibleDuration, measure(possibleUnion) + unknownDuration)));
    result.coveredMs = { min, max };
    result.unexplainedMs = { min: Math.max(0, elapsedMs - max), max: Math.max(0, elapsedMs - min) };
    let cursor = originAt;
    for (const [from, to] of guaranteedUnion) {
      if (cursor < from) result.unexplained.push({ start: exact(cursor), end: exact(from), reason: 'causal-service-not-bounded', evidence: [target.source] });
      cursor = Math.max(cursor, to);
    }
    if (cursor < terminal.at) result.unexplained.push({ start: exact(cursor), end: exact(terminal.at), reason: 'causal-service-not-bounded', evidence: [target.source] });
    result.alternatives.sort((a, b) => a.node.localeCompare(b.node));
    return result;
  }
  // Freeze the construction accounting before any caller asks for operation
  // bounds or a terminal path. The default methods retain existing behavior.
  const queryClock = clock.queryFactory();
  const buildDiagnostics = diagnostics.slice();
  function createQuery() {
    const queryDiagnostics = buildDiagnostics.slice();
    const queryBounds = makeBounds(queryClock(queryDiagnostics));
    return { diagnostics: queryDiagnostics, bounds: queryBounds, clockEvidence: clock.clockEvidence,
      criticalPath: selection => criticalPath(selection, queryBounds, queryDiagnostics) };
  }
  return { nodes, edges: graphEdges, bounds, criticalPath, clockEvidence: clock.clockEvidence, createQuery };
}
