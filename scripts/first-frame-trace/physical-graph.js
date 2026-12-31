import { actionFields, actionIdentity, actionKey, compatible, diagnostic, emptyBounds, entryKey, exact, group, identity,
  locators, measure, same, scoped, tuple, unionRanges } from './physical-utils.js';

// Limits apply to the graph as a whole, not only to any one owner or cut.
const MAX_EDGES = 50_000;
export const MAX_TRAVERSAL = 100_000;
export const MAX_CLOCK_COMPARISONS = 100_000;
const nodeKind = record => ['action', 'input', 'job', 'opening-op', 'delivery-edge'].includes(record.event);
const physicalAt = record => record.endedAt ?? record.at;
const nodeId = entry => tuple(entry.record.incarnation, entry.record.sequence);

function clockProjection(entries, entryModels, opts, epochs, diagnostics) {
  const key = (scope, request, phase) => tuple(scope.page, scope.action, scope.revision, request, phase);
  const witnesses = group(entries.filter(({ record }) => record.event === 'opening-witness' && record.scope && record.epoch && record.request !== undefined),
    ({ record }) => key(record.scope, record.request, record.phase));
  const brackets = new Map();
  const discontinuities = group(entries.filter(({ record }) => record.event === 'discontinuity'), ({ record }) => record.owner ?? record.incarnation);
  let comparisons = 0;
  let limited = false;
  const charge = count => {
    comparisons += count;
    if (comparisons <= MAX_CLOCK_COMPARISONS) return true;
    if (!limited) diagnostics.push(diagnostic('limit-exceeded', null, { field: 'clock-constraints' }));
    limited = true;
    return false;
  };
  for (const entry of entries) {
    const record = entry.record;
    if (record.event !== 'clock') continue;
    if (record.reason || record.epoch === 'unknown') {
      diagnostics.push(diagnostic(record.reason === 'clock-epoch' || record.epoch === 'unknown' ? 'clock-epoch' : 'missing-dependency', entry,
        { field: 'epoch', affects: ['measurement', 'integration'] }));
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
  const unavailable = () => ({ ...emptyBounds(), clock: null });
  return (entry, at = physicalAt(entry.record), selected = opts.scope) => {
    const record = entry.record;
    if (!Number.isFinite(at)) return unavailable();
    const epoch = epochs.of(entry);
    if (record.producer === 'browser') return selected && selected.page !== record.incarnation ? unavailable() :
      { ...exact(at), clock: tuple(record.incarnation, epoch) };
    const model = entryModels.get(entryKey(entry));
    const scopes = record.scope ? [record.scope] : record.page ? [actionIdentity(record)] : model?.scopeWitnesses ?? [];
    const candidates = brackets.get(record.incarnation) ?? [];
    if (!charge(candidates.length * Math.max(1, scopes.length))) return unavailable();
    const matching = candidates.filter(b => b.remoteEpoch === epoch && at >= b.from && at <= b.to &&
      (selected === undefined || scoped(b.scope, selected) && compatible(b.scope, selected, actionFields)) &&
      scopes.some(scope => scoped(scope, b.scope) && compatible(scope, b.scope, actionFields)));
    if (!matching.length || new Set(matching.map(b => tuple(b.scope.page, b.epoch, b.browserEpoch))).size !== 1) return unavailable();
    const min = Math.max(...matching.map(b => b.min + at));
    const max = Math.min(...matching.map(b => b.max + at));
    if (min > max || max < 0) return unavailable();
    return { min: Math.max(0, min), max, clock: tuple(matching[0].scope.page, matching[0].browserEpoch) };
  };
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
  const projectClock = clockProjection(entries, entryModels, opts, epochs, diagnostics);
  // The actual owner-local order survives a missing browser alignment, but
  // not a clock discontinuity or an unobserved part of that owner stream.
  const continuous = new Map();
  const previous = new Map();
  for (const entry of entries) {
    const { record } = entry;
    const owner = record.incarnation;
    const prior = previous.get(owner);
    const interruption = ['discontinuity', 'loss'].includes(record.event) && (!record.owner || record.owner === owner);
    const segment = !prior || interruption || record.sequence !== prior.record.sequence + 1 ||
      (record.observedAt ?? record.at) < (prior.record.observedAt ?? prior.record.at) || epochs.of(entry) !== prior.epoch ?
      record.sequence : prior.segment;
    previous.set(owner, { record, epoch: epochs.of(entry), segment });
    continuous.set(nodeId(entry), tuple(owner, epochs.of(entry), segment));
  }
  const bounds = (entry, at, selected) => { const { min, max } = projectClock(entry, at, selected); return { min, max }; };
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
  const actionEvents = group(entries.filter(({ record }) => record.event === 'action'), ({ record }) =>
    tuple(record.page, record.action, record.revision));
  const terminalOf = scope => {
    const values = (actionEvents.get(tuple(scope.page, scope.action, scope.revision)) ?? []).filter(({ record }) => record.phase === 'end');
    return values.length === 1 ? values[0] : null;
  };
  for (const model of models.values()) {
    if (model.kind === 'delivery' || envelopeIds.has(model.id) || !model.end) continue;
    for (const satisfied of model.satisfied ?? []) {
      const terminal = terminalOf(actionIdentity(satisfied.record));
      if (!terminal) continue;
      add(model.end, terminal, 'dependency', satisfied);
    }
  }
  for (const entry of entries) {
    const record = entry.record;
    if (record.event === 'delivery-edge') {
      if (!record.predecessor) {
        if (['parse-dispatch', 'parse-result'].includes(record.kind)) missing(entry);
        continue;
      }
      const preceding = nodeEntries.get(tuple(record.predecessor.owner, record.predecessor.sequence));
      const target = preceding?.record;
      if (target?.event !== 'delivery-edge' || target.op !== record.predecessor.op || target.phase !== record.predecessor.phase) missing(entry);
      else if (!deliveryRelation(record, target)) diagnostics.push(diagnostic('stale-identity', entry, { field: 'predecessor',
        edge: { from: nodeId(preceding), to: nodeId(entry) } }));
      else add(preceding, entry, 'dependency', entry);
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
  function criticalPath({ page, action, originAt, terminal }) {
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
      diagnostics.push(diagnostic('limit-exceeded', target, { field: 'criticalPath' }));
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
      const times = viable.map(edge => bounds(nodeEntries.get(edge.from), undefined, selected));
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
        const start = bounds(model.start, span.start, selected);
        const end = bounds(model.end, span.end, selected);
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
  return { nodes, edges: graphEdges, bounds, criticalPath };
}
