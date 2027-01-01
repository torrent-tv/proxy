import { readTraceClock } from "./actual-trace.js";
import { sameRequest } from "./forecast-prediction-binding.js";
import { keyOf, ownerKey, typedClockKey } from "./forecast-prediction-index.js";
import { FORECAST_CONTEXT, predictionMark } from "./forecast-prediction-record.js";

const point = mark => [mark, mark];
const exact = bounds => bounds && bounds[0] === bounds[1] ? bounds[0] : null;
const failed = reason => ({ bounds: null, reason });
const close = (a, b, scale = 0) => Math.abs(a - b) <= 4 * Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b), scale);

function clockProof(index, scope, proxyOwner, proxyEpoch) {
  const identity = readTraceClock({ ...Object.fromEntries(FORECAST_CONTEXT.map(field => [field, scope[field]])),
    owner: proxyOwner, epoch: proxyEpoch });
  if (!identity || !predictionMark(Number(proxyEpoch))) return failed("missing-bracket");
  const tuple = typedClockKey(identity);
  return index.memo("clock-proof", tuple, () => {
    const groups = ["send", "receipt", "accept", "prepare"].map(phase => index.get("clock-witness", ...tuple, phase));
    const clock = index.get("clock", ...tuple);
    if ([clock, ...groups].some(bucket => bucket.disputed)) return failed("clock-discontinuity");
    if (groups.some(bucket => bucket.rows.length !== 1) || clock.rows.length !== 1) return failed("missing-bracket");
    const [send, receipt, accept, prepare] = groups.map(bucket => bucket.rows[0]);
    const [numeric] = clock.rows;
    const [s, r, a, p] = [send, receipt, accept, prepare].map(row => row.boundaryAt);
    const browser = ["browser", scope.page];
    const proxy = ["proxy", proxyOwner];
    if (numeric.producer !== "browser" || numeric.incarnation !== scope.page || numeric.reason !== undefined ||
        numeric.sentAt !== s || numeric.receiptAt !== r || numeric.receivedAt !== a || numeric.preparedAt !== p ||
        ![s, r, a, p, numeric.at].every(predictionMark) || s - a > r - p ||
        send.sequence >= receipt.sequence || receipt.sequence >= numeric.sequence ||
        accept.sequence >= prepare.sequence || r > numeric.at) return failed("missing-bracket");
    if (index.interrupted(browser, send.sequence, numeric.sequence) || index.gap(browser, send.sequence, numeric.sequence) ||
        index.interrupted(proxy, accept.sequence, prepare.sequence) || index.gap(proxy, accept.sequence, prepare.sequence)) {
      return failed("clock-discontinuity");
    }
    return { browser, proxy, send, receipt, numeric, accept, prepare, browserRange: [s, r], proxyRange: [a, p], offset: [s - a, r - p] };
  });
}

/** Compare an independently admitted mark, not a row's publication time. */
function translate(index, header, match, mark, nativeRecord) {
  if (!predictionMark(mark)) return failed("missing-actual");
  const source = ownerKey(match.bind);
  const target = ownerKey(header);
  if (keyOf(source) === keyOf(target)) {
    if (match.bind.epoch !== header.epoch) return failed("clock-epoch");
    const begin = Math.min(header.sequence, match.bind.sequence, nativeRecord.sequence);
    const end = Math.max(header.sequence, match.bind.sequence, nativeRecord.sequence);
    if (index.changedEpoch(source, begin, end)) return failed("clock-epoch");
    if (index.interrupted(source, begin, end, false)) return failed("clock-discontinuity");
    return { bounds: point(mark), reason: null };
  }
  const proxyToBrowser = source[0] === "proxy" && target[0] === "browser";
  if (!(proxyToBrowser || source[0] === "browser" && target[0] === "proxy") ||
      !sameRequest(header.scope, match.bind.scope)) return failed("missing-bracket");
  const [proxy, browser] = proxyToBrowser ? [match.bind, header] : [header, match.bind];
  const proof = clockProof(index, header.scope, proxy.incarnation, proxy.epoch);
  if (!proof.offset) return proof;
  if (browser.incarnation !== proof.browser[1]) return failed("missing-bracket");
  const browserSequence = proxyToBrowser ? browser.sequence : nativeRecord.sequence;
  const proxySequence = proxyToBrowser ? nativeRecord.sequence : proxy.sequence;
  const browserSpan = [Math.min(browser.sequence, proof.send.sequence, browserSequence),
    Math.max(browser.sequence, proof.numeric.sequence, browserSequence)];
  const proxySpan = [Math.min(proxy.sequence, proof.accept.sequence, proxySequence),
    Math.max(proxy.sequence, proof.prepare.sequence, proxySequence)];
  if (index.changedEpoch(proof.browser, ...browserSpan) || index.changedEpoch(proof.proxy, ...proxySpan)) return failed("clock-epoch");
  if (index.interrupted(proof.browser, ...browserSpan, false) || index.interrupted(proof.proxy, ...proxySpan, false)) {
    return failed("clock-discontinuity");
  }
  const [lower, upper] = proxyToBrowser ? proof.proxyRange : proof.browserRange;
  if (mark < lower || mark > upper) return failed("outside-bracket");
  const [minOffset, maxOffset] = proof.offset;
  const bounds = proxyToBrowser ? [mark + minOffset, mark + maxOffset] : [mark - maxOffset, mark - minOffset];
  return { bounds, reason: null };
}

export function subtractBounds(actual, prediction) {
  return [actual[0] - prediction[1], actual[1] - prediction[0]];
}

export function projected(mark) {
  if (mark.state === "known") return point(mark.at);
  if (mark.state === "bounded") return [mark.minAt, mark.maxAt];
  return null;
}

function result(state, totalMs = null, inheritedMs = null, localMs = null, unallocatedMs = null) {
  return { state, totalMs, inheritedMs, localMs, unallocatedMs };
}

function durationAtCut(header, atom) {
  const service = atom.service;
  if (service.state !== "known") return null;
  let calculated;
  if (service.rate !== undefined) {
    const sample = service.sample;
    if (sample.owner !== header.incarnation || sample.epoch !== header.epoch || sample.completedAt > header.captureAt ||
        sample.ageMs !== undefined && !close(sample.ageMs, header.captureAt - sample.completedAt)) return null;
    // Divide before converting seconds to milliseconds; work is in the
    // original captured rate's own units, not an inferred track/row unit.
    calculated = atom.work.amount / service.rate * 1000;
    if (!predictionMark(calculated) || service.durationMs !== undefined && !close(calculated, service.durationMs)) return null;
  }
  return service.durationMs ?? calculated ?? null;
}

function heldMark(header, atom) {
  return atom.role !== "work" && ["already-held", "not-required"].includes(atom.binding.reason) &&
    atom.finish.state === "known" && atom.finish.at <= header.captureAt ? atom.finish.at : null;
}

function serial(index, header, item, all) {
  const { prediction: atom, match } = item;
  const resource = atom.resource;
  if (resource.state !== "known" || resource.policy !== "serial" || atom.predecessors.state !== "known" ||
      [atom.release, atom.start, atom.finish].some(mark => mark.state !== "known")) return { reason: "unsupported-schedule" };
  const time = durationAtCut(header, atom);
  const actual = exact(item.bounds);
  if (actual === null || time === null ||
      !close(atom.finish.at, atom.start.at + time, Math.max(time, atom.start.at))) return { reason: "unsupported-schedule" };

  let readiness = atom.floorAt;
  let originalReady = atom.floorAt;
  const dependencies = atom.predecessors.atoms;
  const actualStart = dependencies.length && match.start
    ? translate(index, header, match, match.start.at, match.start).bounds : null;
  for (const id of dependencies) {
    const prior = all.get(id);
    const held = heldMark(header, prior.prediction);
    const available = prior.match.outcome === "success" ? prior.match.availability : null;
    const availabilityAt = prior.match.availabilityAt ?? available?.at;
    const observed = held ?? (available ? exact(translate(index, header, prior.match, availabilityAt, available).bounds) : null);
    if (observed === null || prior.prediction.finish.state !== "known") return { reason: "missing-predecessor" };
    // A comparable total can survive a contradiction in the claimed causal
    // dependency. But a predecessor proved ready only after the actual work
    // began (or even finished) cannot justify the local/inherited split.
    if (observed > actual || match.start && (!actualStart || observed > actualStart[0])) return { reason: "missing-predecessor" };
    // Native publication marks at the same instant are ordered by sequence;
    // a separately captured earlier completion is not its publication mark.
    if (held === null && keyOf(ownerKey(prior.match.bind)) === keyOf(ownerKey(match.bind)) &&
        prior.match.bind.epoch === match.bind.epoch && availabilityAt === available.at &&
        (match.start && available.sequence >= match.start.sequence ||
          match.mark === match.terminal.at && available.sequence >= match.terminal.sequence)) {
      return { reason: "missing-predecessor" };
    }
    readiness = Math.max(readiness ?? observed, observed);
    originalReady = Math.max(originalReady ?? prior.prediction.finish.at, prior.prediction.finish.at);
  }
  if (dependencies.length && !close(atom.release.at, originalReady)) return { reason: "unsupported-schedule" };
  if (!dependencies.length) {
    const observed = exact(translate(index, header, match, match.ready, match.bind).bounds);
    if (observed === null) return { reason: "missing-predecessor" };
    readiness = Math.max(readiness ?? observed, observed);
  }

  let laneAt;
  let estimatedLaneRelease;
  if (resource.predecessor !== undefined) {
    const prior = all.get(resource.predecessor);
    laneAt = exact(prior.bounds);
    if (laneAt === null || !prior.match.lane || prior.match.lane !== match.lane ||
        prior.match.bind.epoch !== match.bind.epoch || keyOf(ownerKey(prior.match.bind)) !== keyOf(ownerKey(match.bind)) ||
        prior.prediction.resource.state !== "known" || prior.prediction.resource.lane !== resource.lane ||
        prior.prediction.resource.policy !== "serial" || prior.prediction.finish.state !== "known" ||
        keyOf(prior.match.key) === keyOf(match.key) || laneAt > actual ||
        match.start && (prior.match.terminal.sequence >= match.start.sequence || prior.match.mark > match.start.at)) {
      return { reason: "missing-resource" };
    }
    estimatedLaneRelease = prior.prediction.finish.at;
  } else {
    laneAt = match.grant ? exact(translate(index, header, match, match.grant.at, match.grant).bounds) : null;
    if (laneAt === null) return { reason: "missing-resource" };
    // With no captured prior occupant, the original scheduled start is
    // justified only by the recorded readiness, not a reconstructed lane time.
    estimatedLaneRelease = atom.release.at;
  }
  if (!close(atom.start.at, Math.max(atom.release.at, estimatedLaneRelease))) return { reason: "unsupported-schedule" };
  const counterfactual = Math.max(readiness, laneAt) + time;
  if (!predictionMark(counterfactual)) return { reason: "unsupported-schedule" };
  return { inherited: counterfactual - atom.finish.at, local: actual - counterfactual };
}

export function attributePredictions(index, header, items) {
  const all = new Map(items.map(item => [item.prediction.atom, item]));
  for (const item of items) {
    const { match, prediction } = item;
    if (match.state === "inapplicable" || prediction.role !== "work") {
      item.attribution = result("inapplicable");
      continue;
    }
    if (match.state !== "matched" || match.outcome !== "success") {
      item.attribution = result("unavailable");
      item.reason ??= match.outcome ?? "missing-actual";
      continue;
    }
    const finish = projected(prediction.finish);
    const observed = translate(index, header, match, match.mark, match.terminal);
    if (observed.bounds && header.captureAt >= observed.bounds[0]) {
      item.attribution = result("unavailable");
      item.reason = "post-outcome-cut";
      continue;
    }
    item.bounds = observed.bounds;
    if (!finish || !observed.bounds) {
      item.attribution = result("unavailable");
      item.reason = observed.reason ?? prediction.finish.reason ?? "unavailable";
      continue;
    }
    const total = subtractBounds(observed.bounds, finish);
    item.attribution = result("unallocated", total, null, null, total);
  }
  for (const item of items) {
    if (item.attribution.state !== "unallocated") continue;
    const split = serial(index, header, item, all);
    if (split.reason) item.reason = split.reason;
    else item.attribution = result("allocated", item.attribution.totalMs, point(split.inherited), point(split.local));
  }
  return earliestLocal(header, items, all);
}

export const dependencyIds = atom => [
  ...(atom.predecessors.state === "known" ? atom.predecessors.atoms : []),
  ...(atom.resource.predecessor === undefined ? [] : [atom.resource.predecessor])
];

function earliestLocal(header, items, all) {
  const candidates = items.filter(item => item.attribution.state === "allocated" && item.attribution.localMs[0] !== 0);
  const ancestors = new Map();
  function ancestry(item) {
    const id = item.prediction.atom;
    if (ancestors.has(id)) return ancestors.get(id);
    const reachable = new Set();
    for (const link of dependencyIds(item.prediction)) {
      const prior = all.get(link);
      if (heldMark(header, prior.prediction) !== null) continue;
      if (prior.attribution.state !== "allocated") {
        ancestors.set(id, null);
        return null;
      }
      const transitive = ancestry(prior);
      if (!transitive) {
        ancestors.set(id, null);
        return null;
      }
      reachable.add(prior);
      for (const member of transitive) reachable.add(member);
    }
    ancestors.set(id, reachable);
    return reachable;
  }
  return candidates.filter(item => {
    const earlier = ancestry(item);
    return earlier && !candidates.some(other => other !== item &&
      (earlier.has(other) || ancestry(other) && !ancestry(other).has(item) && other.bounds[1] < item.bounds[0]));
  }).map(item => item.prediction.ordinal);
}
