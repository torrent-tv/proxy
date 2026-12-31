import { reconstructActualTrace } from '../../contract/actual-trace.js';
import { actionFields, compatible, diagnostic, entryKey, group, interval, locators, measure, numeric, same,
  tuple, unionRanges } from './physical-utils.js';

const measured = record => record.provenance === 'measured';
const available = record => ['measured', 'derived', 'projected'].includes(record.provenance);
const workUnit = record => record.unit === 'seconds' && record.kind === 'processing' ? 'media-seconds' : record.unit;
const dimension = record => `${workUnit(record)}/s`;
const amount = (record, field) => numeric(record[field]) ? record[field] : null;
function workValue(record, source) {
  if (!available(record) || !record.unit) return null;
  const total = amount(record, 'total');
  const done = amount(record, 'done');
  const remaining = amount(record, 'remaining');
  if (total === null && done === null && remaining === null) return null;
  if (total !== null && done !== null && remaining !== null && Math.abs(remaining - (total - done)) > Number.EPSILON * total) return null;
  return { value: remaining, unit: workUnit(record), total, done, remaining, provenance: record.provenance, evidence: source ? [source] : [] };
}

const sampleProfileFields = ['kind', 'scope', 'model', 'calibration', 'output', 'configuration', 'codec', 'path', 'capacity', 'capacityUnit', 'unit'];
function serviceSample(entries, model, epochs, diagnostics) {
  const currentEpoch = epochs.of(model.end ?? model.lifecycle.at(-1) ?? model.entries.at(-1));
  const relevant = entries.filter(entry => epochs.of(entry) === currentEpoch && measured(entry.record) && entry.record.unit &&
    numeric(entry.record.done) && numeric(entry.record.activeMs) && entry.record.activeMs > 0 && entry.record.sampleStart < entry.record.sampleEnd);
  const samples = [];
  for (const entry of relevant) {
    const record = entry.record;
    if (record.resource !== model.resource) {
      diagnostics.push(diagnostic('missing-resource', entry, { field: 'resource', affects: ['measurement', 'calculation'] }));
      continue;
    }
    if (!model.lifecycleValid || !model.start || epochs.of(model.start) !== currentEpoch ||
        record.sampleStart < model.start.record.at || model.end && record.sampleEnd > model.end.record.at) {
      diagnostics.push(diagnostic('invalid-order', entry, { field: 'sampleStart', affects: ['measurement', 'calculation'] }));
      continue;
    }
    const active = model.intervals.filter(span => span.state === 'executing' && span.epoch === currentEpoch).map(span =>
      [Math.max(record.sampleStart, span.start), Math.min(record.sampleEnd, span.end ?? record.sampleEnd)]);
    if (measure(unionRanges(active)) < record.activeMs) {
      diagnostics.push(diagnostic('invalid-order', entry, { field: 'activeMs', affects: ['measurement', 'calculation'] }));
      continue;
    }
    samples.push(entry);
  }
  if (!samples.length) return null;
  // Samples of differently configured work remain evidence, never one
  // averaged rate. Disjoint episodes of the same effective service can be
  // weighted by observed useful work divided by active time.
  const compatibleSamples = group(samples, ({ record }) => tuple(record.resource, ...sampleProfileFields.map(key => record[key])));
  if (compatibleSamples.size !== 1) return null;
  const ordered = [...compatibleSamples.values()][0].sort((a, b) => a.record.sampleStart - b.record.sampleStart || a.record.sequence - b.record.sequence);
  for (let i = 1; i < ordered.length; i++) if (ordered[i].record.sampleStart < ordered[i - 1].record.sampleEnd) return null;
  const first = ordered[0].record;
  const last = ordered.at(-1).record;
  const activeMs = ordered.reduce((sum, { record }) => sum + record.activeMs, 0);
  const done = ordered.reduce((sum, { record }) => sum + record.done, 0);
  const value = done / (activeMs / 1000);
  if (!Number.isFinite(value)) return null;
  return { value, unit: dimension(first), provenance: 'measured', sampleStart: first.sampleStart, sampleEnd: last.sampleEnd,
    owner: first.incarnation, resource: first.resource, scope: first.scope, model: first.model,
    evidence: locators(ordered.map(entry => entry.source)) };
}

const counterCoordinates = ['request', 'wire', 'op', 'traffic'];
function deliveryCounters(entries, entryModels, epochs, diagnostics) {
  const counters = group(entries.filter(({ record }) => record.event === 'delivery-counter'), entry => {
    const { record } = entry;
    return tuple(record.incarnation, record.counter, record.layer, record.direction, record.association, record.lane, epochs.of(entry));
  });
  const result = [];
  for (const samples of counters.values()) {
    const first = samples[0].record;
    let last = null;
    let total = null;
    let damaged = false;
    const assertions = new Set();
    for (const entry of samples) {
      const record = entry.record;
      const signature = tuple(record.at, record.mark, record.bytes, record.totalBytes, record.backlogBytes);
      if (assertions.has(signature) || last?.mark === 'terminal' || last?.mark === 'last' || last && record.mark === 'first') {
        diagnostics.push(diagnostic('duplicate-counter', entry, { field: 'counter', affects: ['logging', 'measurement', 'calculation'] }));
        damaged = true;
      } else if (last && record.bytes < last.bytes || !same(first, record, counterCoordinates) ||
          ((first.scope || record.scope) && !same(first.scope ?? {}, record.scope ?? {}, actionFields)) ||
          total !== null && record.totalBytes !== undefined && record.totalBytes !== total || total !== null && record.bytes > total) {
        diagnostics.push(diagnostic('invalid-order', entry, { field: 'bytes', affects: ['logging', 'measurement', 'calculation'] }));
        damaged = true;
      }
      assertions.add(signature);
      total = record.totalBytes ?? total;
      last = record;
    }
    if (damaged) continue;
    const model = entryModels.get(entryKey(samples[0]));
    if (!model || epochs.of(samples[0]) !== epochs.of(model.end ?? model.lifecycle.at(-1) ?? model.entries.at(-1))) continue;
    const independentlyComplete = first.layer === 'body-accepted' && last.totalBytes === last.bytes || first.mark === 'first' && first.bytes === 0;
    const evidence = locators(samples.map(entry => entry.source));
    const work = total === null || !independentlyComplete ? null : { value: total - last.bytes, unit: 'bytes', total,
      done: last.bytes, remaining: total - last.bytes, provenance: 'measured', evidence };
    const delta = last.bytes - first.bytes;
    const spanMs = last.at - first.at;
    const observed = ['body-read', 'body-received'].includes(first.layer) && first.mark === 'first' && spanMs > 0;
    const rate = observed ? delta / (spanMs / 1000) : null;
    const service = Number.isFinite(rate) ? { value: rate, unit: 'bytes/s', provenance: 'measured', sampleStart: first.at, sampleEnd: last.at,
      owner: first.incarnation, resource: model.resource, model: 'effective', evidence } : null;
    result.push({ model, work, service, evidence, layer: first.layer });
  }
  return result;
}

function rangesFor(jobs, accepted, entryByKey) {
  const rangeRows = accepted.filter(record => record.event === 'work-range');
  for (const rows of group(rangeRows, record => tuple(record.incarnation, record.job, record.source, record.coordinate,
    record[record.coordinate], record.phase)).values()) {
    const first = rows[0];
    const model = jobs.get(tuple(first.incarnation, first.job));
    if (!model) continue;
    model.ranges ??= [];
    const evidence = locators(rows.map(record => entryByKey.get(tuple(record.incarnation, record.sequence))?.source));
    if (first.phase === 'arrival-projected') {
      model.ranges.push({ source: first.source, coordinate: first.coordinate, index: first[first.coordinate], phase: first.phase,
        projections: rows.map(record => ({ from: record.from, to: record.to, availableAt: record.availableAt })), evidence });
      continue;
    }
    // Useful range coverage and actual traffic are separate. A retransmitted
    // byte is useful only once, but is traffic once per valid physical try.
    const ranges = unionRanges(rows.map(record => [record.from, record.to]));
    const attempts = ['requested', 'arrived', 'failed', 'cancelled'].includes(first.phase);
    model.ranges.push({ source: first.source, coordinate: first.coordinate, index: first[first.coordinate], phase: first.phase,
      ranges, usefulBytes: measure(ranges), physicalBytes: attempts ? rows.reduce((sum, record) => sum + record.to - record.from, 0) : null, evidence });
  }
}

function projectOpeningWork(model, epochs, diagnostics) {
  const currentEpoch = epochs.of(model.end ?? model.lifecycle.at(-1) ?? model.entries.at(-1));
  const rows = model.entries.filter(entry => entry.record.event === 'opening-work' && epochs.of(entry) === currentEpoch);
  let previous = null;
  let previousMeasured = null;
  for (const entry of rows) {
    const { record } = entry;
    const value = workValue(record, entry.source);
    if (previous && value?.done !== null && value?.done !== undefined &&
        value.unit === previous.value.unit && previous.value.done !== null && value.done < previous.value.done) {
      diagnostics.push(diagnostic('invalid-order', entry, { field: 'done', affects: ['logging', 'measurement', 'calculation'] }));
      continue;
    }
    if (value) previous = { entry, value };
    if (record.reason && !model.reason) model.reason = record.reason;
    model.work = value;
    model.service = null;
    if (!measured(record) || !record.unit || !numeric(record.done) || !numeric(record.activeMs) || record.activeMs === 0 ||
        record.sampleStart === undefined || record.sampleEnd === undefined || record.sampleStart >= record.sampleEnd) continue;
    const active = model.intervals.filter(span => span.state === 'executing' && span.epoch === currentEpoch)
      .map(span => [Math.max(record.sampleStart, span.start), Math.min(record.sampleEnd, span.end ?? record.sampleEnd)]);
    if (!model.lifecycleValid || measure(unionRanges(active)) < record.activeMs ||
        model.end && epochs.of(model.end) === currentEpoch && record.sampleEnd > model.end.record.at) {
      diagnostics.push(diagnostic('invalid-order', entry, { field: 'activeMs', affects: ['logging', 'measurement', 'calculation'] }));
      continue;
    }
    // A cumulative counter cannot price all completed work again in a later
    // bracket. Only the exact initial span or contiguous measured reading
    // supplies the amount done in that span.
    const initial = model.start && epochs.of(model.start) === currentEpoch && record.sampleStart === model.start.record.at;
    const adjacent = previousMeasured && previousMeasured.record.unit === record.unit &&
      previousMeasured.record.sampleEnd === record.sampleStart;
    const completed = initial ? record.done : adjacent ? record.done - previousMeasured.record.done : null;
    if (completed !== null && completed >= 0) {
      const rate = completed / (record.activeMs / 1000);
      if (Number.isFinite(rate)) model.service = { value: rate, unit: dimension(record), provenance: 'measured',
        sampleStart: record.sampleStart, sampleEnd: record.sampleEnd, owner: record.incarnation, resource: record.resource,
        evidence: locators([entry.source, ...(!initial && adjacent ? [previousMeasured.source] : [])]) };
    }
    previousMeasured = entry;
  }
  if (!model.reason && !model.service) model.reason = 'not-measured';
}

export function projectWork(entries, models, genericJobs, entryModels, epochs, diagnostics) {
  // The released verifier owns raw work-link/range/quantity/service admission,
  // including shared copy busy-period participants and sample signatures. Its
  // stream-completeness reasons are not an as-of verdict.
  // The verifier's sample IDs are owner-local. Replaying only that owner's
  // admitted clock segment also prevents an earlier counter from poisoning
  // a new segment after a real discontinuity.
  const segments = group(entries, entry => tuple(entry.record.incarnation, epochs.of(entry)));
  const allAccepted = [...segments.values()].flatMap(segment => {
    const replay = reconstructActualTrace(segment.map(entry => entry.record));
    return [...replay.work, ...replay.quantities];
  });
  const entryByKey = new Map(entries.map(entry => [entryKey(entry), entry]));
  const accepted = allAccepted.map(record => {
    const original = entryByKey.get(tuple(record.incarnation, record.sequence));
    return original && { ...original, record };
  }).filter(Boolean);
  const acceptedServices = accepted.filter(({ record }) => record.event === 'work-service');
  const repeatedServices = new Set();
  const observations = entries.filter(({ record }) => record.event === 'work-service');
  const sampleKey = entry => tuple(entry.record.incarnation, entry.record.sample, epochs.of(entry));
  const copyObservations = observations.filter(({ record }) => record.job === undefined && measured(record) &&
    record.calibration === 'copy-busy-period');
  for (const samples of group(observations, sampleKey).values()) {
    if (samples.length < 2) continue;
    for (const entry of samples.slice(1)) diagnostics.push(diagnostic('duplicate-counter', entry,
      { field: 'sample', affects: ['logging', 'measurement', 'calculation'] }));
    for (const entry of samples) repeatedServices.add(sampleKey(entry));
  }
  for (const samples of group(observations, entry => {
    const { record } = entry;
    return tuple(record.incarnation, record.job, record.resource, record.kind, record.sampleStart, record.sampleEnd, epochs.of(entry));
  }).values()) {
    if (samples.length < 2) continue;
    for (const entry of samples.slice(1)) diagnostics.push(diagnostic('duplicate-counter', entry,
      { field: 'sample', affects: ['logging', 'measurement', 'calculation'] }));
    for (const entry of samples) repeatedServices.add(sampleKey(entry));
  }
  const direct = group(acceptedServices.filter(entry => entry.record.job !== undefined &&
    !repeatedServices.has(sampleKey(entry))), ({ record }) => tuple(record.incarnation, record.job));
  const quantity = group(accepted.filter(({ record }) => record.event === 'quantity'), ({ record }) => tuple(record.incarnation, record.job));
  const shared = [];
  const sampleLinks = group(accepted.filter(({ record }) => record.event === 'work-link' && record.relation === 'sample' &&
    (record.sampleOwner ?? record.incarnation) === record.incarnation),
    entry => tuple(entry.record.incarnation, entry.record.value, epochs.of(entry)));
  const availableCopy = new Set(acceptedServices.filter(({ record }) => record.job === undefined &&
    measured(record) && record.calibration === 'copy-busy-period').map(entryKey));
  for (const entry of copyObservations) {
    const { record } = entry;
    if (repeatedServices.has(sampleKey(entry))) continue;
    const links = sampleLinks.get(sampleKey(entry)) ?? [];
    const epoch = epochs.of(entry);
    const participants = new Set();
    let valid = availableCopy.has(entryKey(entry));
    for (const link of links) {
      const row = link.record;
      const model = genericJobs.get(tuple(row.incarnation, row.job));
      if (!model?.start || row.incarnation !== record.incarnation || model.resource !== record.resource ||
          epochs.of(link) !== epoch || !model.lifecycleValid || epochs.of(model.start) !== epoch ||
          model.end && epochs.of(model.end) !== epoch || model.start.record.at > record.sampleEnd ||
          model.end && model.end.record.at < record.sampleStart) valid = false;
      else participants.add(model.id);
    }
    if (!valid || participants.size !== record.participantCount) {
      diagnostics.push(diagnostic('missing-resource', entry, { field: 'participantCount', affects: ['measurement', 'calculation'] }));
      continue;
    }
    const value = record.done / (record.periodMs / 1000);
    if (!Number.isFinite(value)) continue;
    shared.push({ owner: record.incarnation, resource: record.resource, value, unit: dimension(record), provenance: 'measured',
      sampleStart: record.sampleStart, sampleEnd: record.sampleEnd, epoch, participants: [...participants].sort(),
      evidence: locators([entry.source, ...links.map(link => link.source)]) });
  }
  for (const model of models.values()) {
    if (model.kind === 'job') {
      const id = tuple(model.owner, model.job);
      const currentEpoch = epochs.of(model.end ?? model.lifecycle.at(-1) ?? model.entries.at(-1));
      const readings = (quantity.get(id) ?? []).filter(entry => epochs.of(entry) === currentEpoch);
      const byUnit = group(readings, ({ record }) => record.unit);
      if (byUnit.size === 1) model.work = workValue(readings.at(-1).record, readings.at(-1).source);
      const observations = direct.get(id) ?? [];
      model.service = serviceSample(observations, model, epochs, diagnostics);
      if (!model.reason && !model.service) model.reason = observations.findLast(({ record }) => record.reason)?.record.reason ?? 'not-measured';
      // A shared physical sample is not a private per-job rate. Preserve its
      // availability and participants on the resource only.
      continue;
    }
    if (model.kind === 'opening') {
      projectOpeningWork(model, epochs, diagnostics);
    }
  }
  for (const facts of deliveryCounters(entries, entryModels, epochs, diagnostics)) {
    if (facts.layer === 'body-accepted' || facts.model.work === null) facts.model.work = facts.work ?? facts.model.work;
    if (facts.service && facts.model.service === null) facts.model.service = facts.service;
  }
  rangesFor(genericJobs, allAccepted, entryByKey);
  return shared;
}

const spanOrder = (a, b) => a.start - b.start || (a.end ?? Infinity) - (b.end ?? Infinity) || a.jobs.join(',').localeCompare(b.jobs.join(','));
const MAX_RESOURCE_EXPANSION = 100_000;

function atomicSpans(spans, diagnostics) {
  const points = new Map();
  for (const [index, span] of spans.entries()) {
    if (!points.has(span.start)) points.set(span.start, { starts: [], ends: [] });
    points.get(span.start).starts.push(index);
    if (span.end !== null) {
      if (!points.has(span.end)) points.set(span.end, { starts: [], ends: [] });
      points.get(span.end).ends.push(index);
    }
  }
  const times = [...points.keys()].sort((a, b) => a - b);
  const active = new Set();
  const result = [];
  let expansion = 0;
  for (const [index, time] of times.entries()) {
    const change = points.get(time);
    for (const stop of change.ends) active.delete(stop);
    for (const start of change.starts) if (spans[start].end !== time) active.add(start);
    if (!active.size) continue;
    const end = times[index + 1] ?? null;
    if ((expansion += active.size) > MAX_RESOURCE_EXPANSION) {
      diagnostics.push(diagnostic('limit-exceeded', null, { field: 'resource-intervals' }));
      return [];
    }
    const current = [...active].map(id => spans[id]);
    const jobs = [...new Set(current.flatMap(span => span.jobs))].sort();
    const evidence = locators(current.flatMap(span => span.evidence));
    const states = new Set(current.map(span => span.state));
    const state = states.size === 1 ? current[0].state : states.has('executing') ? 'executing' : 'unknown';
    const units = new Set(current.map(span => span.unit));
    const amount = units.size === 1 && current.every(span => numeric(span.amount)) ? current.reduce((sum, span) => sum + span.amount, 0) : null;
    result.push(interval(time, end, state, jobs, evidence, amount === null ? {} : { amount, unit: current[0].unit }));
  }
  return result;
}

export function projectResources(entries, models, genericJobs, shared, epochs, diagnostics) {
  const pools = new Map();
  const add = (owner, resource, spans, mode) => {
    const byEpoch = group(spans, span => span.epoch);
    for (const values of byEpoch.values()) {
      const epoch = values[0].epoch;
      const key = tuple(owner, resource, epoch);
      if (!pools.has(key)) pools.set(key, { owner, resource, epoch, raw: [], mode, shared: [] });
      const pool = pools.get(key);
      if (pool.mode !== mode) {
        // A real claim/member ledger takes precedence over an enclosing job's
        // wall interval for the same resource and clock segment.
        if (mode === 'ledger') {
          pool.raw = [];
          pool.mode = mode;
        } else if (pool.mode === 'ledger') continue;
      }
      pool.raw.push(...values);
    }
  };
  const envelopes = new Set(entries.filter(({ record }) => record.event === 'work-link' && record.relation === 'envelope')
    .map(({ record }) => genericJobs.get(tuple(record.relatedJobOwner, record.relatedJob))?.id).filter(Boolean));
  for (const model of models.values()) {
    // These local elapsed observation brackets are no claim to a shared resource.
    if (model.kind === 'observation' || envelopes.has(model.id) || model.kind === 'opening' && model.lifecycle.some(({ record }) => record.role === 'envelope')) continue;
    add(model.owner, model.resource, model.intervals.filter(span => span.state === 'executing' || model.kind === 'delivery'), 'spans');
  }
  const claims = group(entries.filter(({ record }) => record.event === 'work-claim'), entry =>
    tuple(entry.record.incarnation, entry.record.claim, epochs.of(entry)));
  for (const rows of claims.values()) {
    const first = rows[0].record;
    const { incarnation: owner, resource } = first;
    const epoch = epochs.of(rows[0]);
    const spans = [];
    let start = null;
    for (const entry of rows) {
      const record = entry.record;
      const model = genericJobs.get(tuple(owner, record.job));
      if (!model || !same(first, record, ['job', 'resource', 'kind'])) {
        diagnostics.push(diagnostic('missing-resource', entry, { field: 'claim' }));
        continue;
      }
      if (record.phase === 'granted' || record.phase === 'held') {
        if (start && start.record.amount === record.amount && start.record.unit === record.unit) {
          if (record.phase === 'granted') diagnostics.push(diagnostic('duplicate-counter', entry, { field: 'claim' }));
          continue;
        }
        if (start) spans.push(interval(start.record.at, record.at, 'executing', [model.id], [start.source, entry.source],
          { epoch, ...(start.record.amount === undefined ? {} : { amount: start.record.amount, unit: start.record.unit }) }));
        start = entry;
      } else if (record.phase === 'reused') {
        if (!start || !compatible(start.record, record, ['amount', 'unit'])) diagnostics.push(diagnostic('invalid-order', entry, { field: 'claim' }));
      } else if (['released', 'withdrawn'].includes(record.phase)) {
        if (!start) diagnostics.push(diagnostic('invalid-order', entry, { field: 'claim' }));
        else {
          spans.push(interval(start.record.at, record.at, 'executing', [model.id], [start.source, entry.source],
            { epoch, ...(start.record.amount === undefined ? {} : { amount: start.record.amount, unit: start.record.unit }) }));
          start = null;
        }
      }
    }
    const model = genericJobs.get(tuple(owner, first.job));
    if (start && model) spans.push(interval(start.record.at, null, 'executing', [model.id], [start.source],
      { epoch, ...(start.record.amount === undefined ? {} : { amount: start.record.amount, unit: start.record.unit }) }));
    add(owner, resource, spans, 'ledger');
  }
  const members = group(entries.filter(({ record }) => record.event === 'work-member' && record.kind === 'active'), entry => {
    const { record } = entry;
    return tuple(record.incarnation, record.resource, record.scope, record.job, epochs.of(entry));
  });
  for (const rows of members.values()) {
    const first = rows[0].record;
    const epoch = epochs.of(rows[0]);
    const model = genericJobs.get(tuple(first.incarnation, first.job));
    if (!model) {
      diagnostics.push(diagnostic('missing-resource', rows[0], { field: 'job' }));
      continue;
    }
    let start = null;
    const spans = [];
    for (const entry of rows) {
      if (entry.record.phase === 'join' && !start) start = entry;
      else if (entry.record.phase === 'leave' && start) {
        spans.push(interval(start.record.at, entry.record.at, 'executing', [model.id], [start.source, entry.source], { epoch }));
        start = null;
      } else diagnostics.push(diagnostic('invalid-order', entry, { field: 'phase' }));
    }
    if (start) spans.push(interval(start.record.at, null, 'executing', [model.id], [start.source], { epoch }));
    add(first.incarnation, first.resource, spans, 'ledger');
  }
  for (const sample of shared) {
    const key = tuple(sample.owner, sample.resource, sample.epoch);
    if (!pools.has(key)) pools.set(key, { owner: sample.owner, resource: sample.resource, epoch: sample.epoch, raw: [], mode: 'ledger', shared: [] });
    pools.get(key).shared.push(sample);
  }
  const resources = [];
  for (const pool of pools.values()) {
    const closed = pool.raw.filter(span => span.end !== null).map(span => [span.start, span.end]);
    const unique = [...new Map(pool.raw.map(span => [tuple(span.start, span.end, span.state, ...span.jobs), span])).values()].sort(spanOrder);
    const finished = unique.filter(span => span.end !== null).map(span => [span.start, span.end]);
    const evidence = locators([...unique.flatMap(span => span.evidence), ...pool.shared.flatMap(sample => sample.evidence)]);
    // Report every observed envelope separately (sum/union differ). For
    // claims and membership, expose the actual atomic overlap membership.
    resources.push({ owner: pool.owner, resource: pool.resource, epoch: pool.epoch, intervals: pool.mode === 'ledger' ? atomicSpans(unique, diagnostics) : unique,
      sumMs: closed.length ? measure(finished) : null, unionMs: closed.length ? measure(unionRanges(finished)) : null,
      evidence, samples: pool.shared });
  }
  return resources.sort((a, b) => a.owner.localeCompare(b.owner) || a.resource.localeCompare(b.resource) || String(a.epoch).localeCompare(String(b.epoch)));
}
