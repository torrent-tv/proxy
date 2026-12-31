// Pure helpers used by the bounded offline physical projection.
export const tuple = (...fields) => JSON.stringify(fields);
export const entryKey = entry => tuple(entry.record.incarnation, entry.record.sequence);
export const locatorKey = source => tuple(source.owner, source.sequence, source.role, source.line);
export const ownerSequence = (a, b) => a.record.incarnation.localeCompare(b.record.incarnation) || a.record.sequence - b.record.sequence;
export const byLocator = (a, b) => (a.owner ?? '').localeCompare(b.owner ?? '') || (a.sequence ?? -1) - (b.sequence ?? -1) ||
  (a.role ?? '').localeCompare(b.role ?? '') || (a.line ?? -1) - (b.line ?? -1);
export const locators = sources => [...new Map(sources.filter(Boolean).map(source => [locatorKey(source), source])).values()].sort(byLocator);
export const group = (records, key) => {
  const result = new Map();
  for (const record of records) {
    const id = key(record);
    if (!result.has(id)) result.set(id, []);
    result.get(id).push(record);
  }
  return result;
};
export const choose = (record, fields) => Object.fromEntries(fields.filter(field => record[field] !== undefined).map(field => [field, record[field]]));
export const compatible = (a, b, fields) => fields.every(key => a[key] === undefined || b[key] === undefined || a[key] === b[key]);
export const same = (a, b, fields) => fields.every(key => a[key] === b[key]);
export const actionFields = ['page', 'action', 'revision', 'consumer', 'seekId', 'generation'];
export const coordinates = ['attempt', 'request', 'wire', 'player', 'selection', 'track', 'item', 'output', 'run', 'segment', 'chunk', 'buffer', 'trackType', 'stream', 'sn', 'level', 'part', 'cc', 'epoch', 'resource', 'op', 'job', 'result'];
export const identity = record => ({ ...choose(record, actionFields), ...record.scope, ...choose(record, coordinates), owner: record.incarnation });
export const actionIdentity = record => choose(record.scope ?? record, actionFields);
export const actionKey = record => tuple(record.page, record.action);
export const scoped = (left, right) => left?.page === right?.page && left?.action === right?.action;
export const emptyBounds = () => ({ min: null, max: null });
export const exact = at => ({ min: at, max: at });
// The initial segment has no explicit epoch identifier. A local
// discontinuity names the next segment by its admitted owner slot, never
// by the timestamp printed on another owner's clock.
export function clockEpochs(entries) {
  const values = new Map();
  const current = new Map();
  const boundaries = new Map();
  for (const { record } of entries) {
    const owner = record.incarnation;
    if (record.event === 'discontinuity' && (!record.owner || record.owner === owner)) {
      const epoch = 'after:' + record.sequence;
      current.set(owner, epoch);
      boundaries.set(tuple(owner, epoch), record);
    }
    values.set(tuple(owner, record.sequence), current.get(owner) ?? null);
  }
  return {
    of: entry => values.get(entryKey(entry)),
    at: source => values.get(tuple(source.owner, source.sequence)),
    boundary: (owner, epoch) => boundaries.get(tuple(owner, epoch))
  };
}

export const eventState = record => {
  if (record.phase === 'discard' || ['cancelled', 'superseded'].includes(record.outcome)) return 'cancelled';
  if (record.outcome === 'failed' || record.outcome === 'timeout' || record.outcome === 'refused' || record.outcome === 'no-frame') return 'failed';
  if (['end', 'ack', 'release'].includes(record.phase)) return 'completed';
  if (record.phase === 'cache' || record.cache === 'hit') return 'cached';
  if (['start', 'begin', 'resume', 'dispatch', 'acquire'].includes(record.phase)) return 'executing';
  if (record.phase === 'suspend') return 'paused';
  if (['queue', 'demand'].includes(record.phase)) return 'queued';
  if (record.phase === 'eligible' || record.phase === 'ready') return 'eligible';
  return 'unknown';
};
export const interval = (start, end, state, jobs, sources, more = {}) => ({ start, end, state, jobs, evidence: locators(sources), ...more });
export function unionRanges(ranges) {
  const sorted = ranges.filter(([from, to]) => Number.isFinite(from) && Number.isFinite(to) && to > from).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const result = [];
  for (const next of sorted) {
    const last = result.at(-1);
    if (last && last[1] >= next[0]) last[1] = Math.max(last[1], next[1]);
    else result.push([...next]);
  }
  return result;
}
export const measure = spans => spans.reduce((sum, [from, to]) => sum + to - from, 0);
export const numeric = value => Number.isFinite(value) && value >= 0;
export function diagnostic(code, entry, fields = {}) {
  const record = entry?.record;
  return { code, row: record?.row ?? record?.process ?? null, identity: record ? identity(record) : null,
    source: entry?.source ?? null, field: null, edge: null, affects: ['logging', 'integration'], ...fields };
}
