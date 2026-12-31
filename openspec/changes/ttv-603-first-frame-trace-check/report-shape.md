# #603 report, version 1 — nested machine oracle

This clarifies the version-1 JSON shape in the committed design
(`b2656b58`), not the playback or trace-wire contract. All listed fields are
present; unknown scalar values are null, unavailable lists are empty with a
diagnostic or reason. Extra evidence fields are allowed. No inferred zero.

## Operations, measurements and scopes

An `actual.operations[]` or `cuts[].facts.operations[]` entry:

```json
{
  "key": "P8.v",
  "identity": {"page":"page1","action":"a1","revision":0,"attempt":"attempt1","generation":1,"owner":"proxy1","job":"job1","resource":"copy1"},
  "applicability": "required",
  "state": "executing",
  "evidence": [{"role":"proxy","line":5,"owner":"proxy1","sequence":5}],
  "work": {"value":60,"unit":"bytes","total":100,"done":40,"remaining":60,"provenance":"measured"},
  "service": {"value":20,"unit":"bytes/s","provenance":"measured","sampleStart":0,"sampleEnd":2000,"owner":"proxy1","resource":"copy1"},
  "bounds": {"start":{"min":100,"max":100},"end":{"min":null,"max":null}},
  "reason": null
}
```

- `key` is the canonical contextual inventory key, never the ambiguous
  raw B4. `identity` contains every witnessed applicable coordinate,
  omitting unavailable coordinates; required identity absence is diagnosed.
  Its vocabulary is the existing contract: page/action/revision/attempt/
  generation/consumer/request/seekId/owner/job/op/resource/epoch/track/
  output/selection/run/segment/item/buffer as relevant. `owner` is the
  actual incarnation, not the generic producer role. An uninstantiated
  required operation still has its independent scenario/scope identity.
- Applicability is `required|excluded|retired|undecided`. State is
  `eligible|queued|executing|paused|cached|cancelled|completed|failed|blocked|
  external|unknown|not-applicable`. For excluded/retired use
  `not-applicable` except a witnessed cache may be `cached`. A missing
  due occurrence is required + unknown with reason `missing-operation`;
  a validly observed unknown has its own positive evidence and reason.
- Work/service are null when unavailable; if present, both have
  `value`, `unit`, `provenance`. Work `value` is remaining
  work (same as `remaining`), with `total`, `done`, `remaining`
  separately retained as finite nonnegative numbers or null. Service
  `value` is the compatible rate or measured per-operation service
  duration, with explicit dimension (`bytes/s`, `media-seconds/s`,
  `packets/s`, `ms`, etc.; never an unlabelled scalar). Service
  has sampleStart/sampleEnd in its owner monotonic milliseconds, owner,
  resource. Provenance uses contract measured/derived/projected;
  unavailable is null with reason. A projected value never counts as
  retrospective measured work. Preserve exact scopes and alternative
  read/service samples in additional fields if needed.
- Bounds object contains start/end each {min,max} in **browser clock
  milliseconds**; null extrema indicate unavailable bounds, equal
  finite extrema exact within stated resolution. Physical owner-local
  marks remain separate. No numeric bound is emitted solely from a
  cross-clock subtraction.
- Each evidence locator has `role`, one-based `line` or null if only
  owner evidence exists, `owner` and `sequence` (or null for legacy).
  Never fabricate a missing line.

## Physical graph and interval representation

Both top-level `physical` and a cut's admitted `physical`:

- `jobs[]`: `id` (stable opaque composite key; same physical job has
  same id in every scope), `owner`, `job` (local instance ID),
  `resource`, `dependants` (array of the exact scoped identity
  objects), `state` (above operation state enum), `intervals` (below),
  `work`/ `service` (same measurement object or null), `evidence`.
  Distinct same-name jobs in distinct owner incarnations have different IDs.
- `edges[]`: `from`, `to` (stable IDs of exact phase-boundary
  graph nodes; not row labels), `kind`
  (`dependency|resource|envelope|alias`), and `evidence`. Additional
  unresolved edges are diagnosable rather than fabricated. Stable endpoint
  node identity is made available in `nodes[]`: `id`, `jobId`
  (null for an action/external node), `phase` (observed milestone or
  lifecycle phase), `identity`, `evidence`, `bounds` ({min,max}
  browser ms). Keep a directed edge's exact inferred role explicit;
  absent predecessor never becomes an edge by adjacency.
- `resources[]`: `owner`, `resource`, `epoch`, `intervals`,
  `sumMs`, `unionMs` (same-owner intervals only, null if unavailable);
  `evidence`. Do not sum time across owner clocks. Each resource or job
  interval: `start`, `end` (owner-local monotonic ms, half-open; end
  null for open), `state` (above enum), `jobs` (set of physical job
  IDs active in this interval; empty permitted for an explicit idle
  interval), `evidence`; optional physical amount/capacity is
  `amount`/ `capacity` and `unit` when observed. `sumMs` is the
  raw sum of relevant closed timed spans; `unionMs` their interval
  union, never CPU service unless that was measured.

Actual action `criticalPath`: `edges` list of required exact directed
edge objects with the same shape above, `alternatives` list of
`{node,predecessors}` (stable node IDs for simultaneously possible last
predecessors; an empty list means no unresolved alternative), and
`unexplained` list of browser-time `{start:{min,max},end:{min,max},
reason,evidence}` portions. Include `elapsedMs` (canonical terminal at
minus original intent, null if unknown), `coveredMs` and
`unexplainedMs` ({min,max} duration bounds). An envelope alias is not
another critical service edge. Repeated polls add no work.

## Cuts, coverage and diagnostics

A cut has required `kind`, `at` (browser publication ms), `sequence`
(last included browser owner sequence or null), `scope` (page/action
plus observed revision/attempt/generation), and `facts`. Kind is
`intent|first-second|render|evidence-change|terminal`.
`facts.operations`, `facts.physical`, `facts.coverage`,
`facts.diagnostics` use the same shapes restricted to the admissible
prefix. `facts.estimate` is null if unobserved, otherwise object
`{value,unit,reason,evidence}` (finite numeric value in seconds with
unit `seconds`, or null with reason). A no-number is never granted
evaluation readiness. Retrospective confirmation must not leak into
cut facts.

Coverage has `all` (baseline denominator 179), `work` (117), and
`applicable` (actual independently applicable obligations denominator).
Each population has `denominator`, and `logging`, `measurement`,
`calculation`, `integration`. Each axis has `counts` with integer keys
`full|partial|missing|unavailable|inapplicable|retired|undecided`
(including zero counts) and `missing` (row/occurrence keys assigned
missing). Counts for each axis sum to that population's denominator.
Logging may be full while measurement/calculation unavailable.

A diagnostic has `code`, `row` (contextual key or null),
`identity` (same scoped identity object or null), `source`
(locator or null), `field` (field name or null), `edge`
({from,to} or null), `affects` (array selected from
logging/measurement/calculation/integration/outcome/capture). Actual
absence points at the independent expectation's evidence. Stable codes:
missing-operation, missing-terminal, missing-dependency, missing-unit,
missing-resource, missing-capture-boundary, duplicate-counter,
invalid-order, dependency-cycle, clock-epoch, truncated-stream,
stale-identity, invalid-input, limit-exceeded, missing-stream,
unmapped-producer, orphan-requirement. Correctly known opaque/external
or cache status is not a missing-operation error.

Report and action verdict: `logging` = complete/incomplete/invalid;
`readiness` = ready/unavailable/incomplete. CLI exit 0 = complete
evidence (legitimate failure or unavailable number still possible),
1 = incomplete/contradictory trace, 2 = invalid usage/input or limit
refusal. Machine outcome remains success/failed/cancelled/superseded/
timeout/no-frame/unknown on actual action, independent of both verdicts.
