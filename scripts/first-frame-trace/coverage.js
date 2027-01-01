import { inventory, rowsByKey } from "./inventory.js";

const axes = ["logging", "measurement", "calculation", "integration"];
const strata = ["full", "partial", "missing", "unavailable", "inapplicable", "retired", "undecided"];
const statusRank = ["retired", "inapplicable", "undecided", "full", "unavailable", "partial", "missing"];
const closed = new Set(["completed", "cached", "failed", "cancelled", "external"]);
const unmeasured = new Set(["workload-unknown", "device-service-unobserved", "native-internals", "unsupported",
  "unavailable", "not-observed", "first-peer-pending", "no-usable-wire"]);

function status(operation, axis, linked, causal) {
  const { applicability, state, evidence, work, service, reason, bounds } = operation;
  if (applicability === "retired") return "retired";
  if (applicability === "excluded") return "inapplicable";
  if (applicability === "undecided") return "undecided";

  // Playlist lineage is a current disposition, not a second measured
  // transfer or an integration edge borrowed from the original parser.
  if (operation.key === "B6.a.p" && operation.identity.kind === "playlist-retained" &&
    (state === "cached" || ["missing-bound", "missing-predecessor", "missing-identity", "unobserved"].includes(reason))) {
    return axis === "logging" ? "full" : "unavailable";
  }
  if (["missing-operation", "missing-operation-begin", "missing-terminal", "blocked-by-version"].includes(reason)) return "missing";
  if (axis === "logging") {
    if (closed.has(state) || unmeasured.has(reason)) return "full";
    return evidence.length || state === "eligible" ? "partial" : "missing";
  }

  // An explicit scoped unknown is an actual response, not a missing or
  // numerically measured value, even for an optional query/event row.
  if (!work && !service && unmeasured.has(reason)) return "unavailable";
  if (rowsByKey.get(operation.key)?.type !== "W") return "inapplicable";
  if (axis === "integration" && causal && closed.has(state)) return "full";
  const measured = work?.provenance === "measured" || service?.provenance === "measured";
  if (axis === "measurement") {
    if (work?.provenance === "measured" && service?.provenance === "measured") return "full";
    if (measured || [bounds.start.min, bounds.start.max, bounds.end.min, bounds.end.max].some(value => value !== null)) return "partial";
    return "unavailable";
  }
  const exactZero = state === "completed" && work?.remaining === 0 && work.provenance === "measured";
  const dimension = work?.unit === "seconds" ? "media-seconds/s" : work?.unit === "ms" ? "ms" : work && work.unit + "/s";
  const compatible = work?.remaining != null && work.provenance !== "projected" && service?.value > 0 &&
    service.provenance !== "projected" && service.unit === dimension;
  if (!exactZero && !compatible) return measured ? "partial" : "unavailable";
  return axis === "calculation" || linked ? "full" : "partial";
}

const loc = ref => JSON.stringify([ref.owner, ref.sequence]);
function integrationEvidence(graph, paths) {
  const nodes = new Map((graph.nodes ?? []).map(node => [node.id, node]));

  const known = new Set();
  const causal = new Set();
  const edges = paths === null ? graph.edges ?? [] : paths.flatMap(path => path.edges);
  for (const edge of edges) {
    if (edge.kind !== "dependency" || edge.invalid) continue;
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    const crossesJobs = from?.jobId != null && to?.jobId != null && from.jobId !== to.jobId;
    for (const reference of [...edge.evidence, ...from?.evidence ?? [], ...to?.evidence ?? []]) {
      known.add(loc(reference));
      if (crossesJobs) causal.add(loc(reference));
    }
  }
  return { known, causal };
}

export function coverageFor(operations = [], graph = {}, paths = [], selectedInventory = inventory) {
  const { known, causal } = integrationEvidence(graph, paths);
  const byKey = new Map();
  for (const operation of operations) {

    const linked = operation.evidence.some(reference => known.has(loc(reference)));
    const integrated = operation.evidence.some(reference => causal.has(loc(reference)));
    const group = byKey.get(operation.key) ?? [];
    group.push({ operation, stats: Object.fromEntries(axes.map(axis => [axis, status(operation, axis, linked, integrated)])) });
    byKey.set(operation.key, group);
  }
  const baseline = selectedInventory.rows.map(row => {
    let occurrences = byKey.get(row.key) ?? [];
    if (occurrences.some(({ operation }) => operation.applicability === "required")) {
      occurrences = occurrences.filter(({ operation }) => operation.applicability === "required");
    }
    const stats = Object.fromEntries(axes.map(axis => {
      const values = occurrences.map(value => value.stats[axis]);
      const fallback = row.mapping.status === "retired" ? "retired" : "undecided";
      return [axis, values.reduce((worst, value) => statusRank.indexOf(value) > statusRank.indexOf(worst) ? value : worst, values[0] ?? fallback)];
    }));
    return { key: row.key, stats, type: row.type };
  });
  const required = [...byKey.entries()].flatMap(([key, values]) => values.filter(({ operation }) => operation.applicability === "required")
    .map(({ operation, stats }) => ({ key: JSON.stringify([key, operation.identity]), stats })));
  const unique = new Map(required.map(entry => [entry.key, entry]));
  return {
    all: totals(baseline),
    work: totals(baseline.filter(row => row.type === "W")),
    applicable: totals([...unique.values()])
  };
}

function totals(rows) {
  const table = { denominator: rows.length };
  for (const axis of axes) {
    const counts = Object.fromEntries(strata.map(key => [key, 0]));
    const missing = [];
    for (const row of rows) {
      counts[row.stats[axis]] += 1;
      if (row.stats[axis] === "missing") missing.push(row.key);
    }
    table[axis] = { counts, missing: missing.sort() };
  }
  return table;
}
