# Independent first-frame evidence, by scope and observation time

## Facts and placement

- The planning pins are proxy `09987f246a7f3` (proxy 2.123.0 / contract
  0.18.0), server `cdd357b69b0c` (0.79.5), and add-on `6e083878afb7`
  (0.110.0). These are independently tagged source revisions, not running
  installation claims. Re-read released pins at integration and record them
  separately from installed versions.
- `contract/actual-trace.js` validates exact version-2 event fields and
  serialized size at `validateActualTrace`, generates per-incarnation
  sequence and closure at `createActualTrace`, and already reconstructs job
  authority, link lifetimes and scoped service at `reconstructActualTrace`.
  That last API is whole-stream verification, not an as-of API or an
  expectation oracle. Do not treat its aggregate `complete` or `reasons`
  as the new verdict.
- `reconstructOpeningCut` (`contract/opening-trace-replay.js`) and
  `reconstructDeliveryCut` (`contract/delivery-trace-replay.js`) already
  implement precise ownership, receipts, milestones and physical proof for
  their own cut kinds. Opening returns row projections and locators, not all
  admitted records. Delivery returns admitted-prefix bounds, exact item and
  resource observations and proof-related gaps, not every producer boundary.
  Existing delivery proof may certify an earlier dispatch without admitting a
  later supporting record (active OpenSpec, exact encoded-header-count
  scenario). That retrospective authority is not automatically visible to
  the browser at an arbitrary earlier cut.
- `scripts/replay-opening-trace.mjs` and `scripts/replay-delivery-trace.mjs`
  precede this tool in the published proxy package. The dated
  `meta/research/forecast-atomic-audit-2026-10-24-ttv185-replay.mjs` pins a
  historical predictor rather than providing compatible actual-event logic.
  Keep it unchanged. The new executable belongs by the current replays in
  proxy, with its offline modules under `scripts/first-frame-trace/`; no
  public shared-package entry point is needed. Reuse the released functions
  as black-box validators on their own genuine markers, and do not change
  their code, API or behavior. Run them on approved bounded input, never
  manufacture a focused marker for a generic cut, and never cache across
  different admissible prefixes. An arbitrary cut may cite earlier witnessed
  focused evidence plus separately observed exact local facts; lack of a new
  proof stays unavailable. Do not duplicate their joins or rerun a focused
  replay once for every accepted event.
- Browser #264 released behavior is present in server
  `public/components/loading/loading.js` (presentation key, live
  dependencies, sample and canonical-frame handling around lines 1168–1327),
  `public/components/player/player.js` (video-frame callback around 202–212),
  and `public/components/waiting/waiting.js` (visibility and numeric render
  around 333–371). Treat a callback, confirmation, scoped presentation
  service and UI render as related but different evidence. DOM visibility
  and a decoded-audio counter mean neither physical paint nor audible sound.
- `43cb2287` and the archived #574 `delivery-trace-session-retry` spec
  delete the typed `SessionRetry` producer. Server commits `cdd357b6`,
  `074953b7` and `2b1828ec` change the direct webseed and recovery routes
  after the audit. Review the current route decisions for existing inventory
  coverage; register any genuinely new boundary or report its unmapped
  decision. Never treat a legacy emitted event as evidence that the retired
  boundary still exists on the new version.

## Input and verification contract

One command accepts local regular files: a bounded, versioned scenario/capture
manifest, browser and proxy files, and a relay file when the path needs that
owner. Support sanitized NDJSON and the existing explicit `[wait-trace]`
wrapper; retain each file role and physical line number after extraction.
Input order is not ownership; records have canonical structural identity
`(incarnation,sequence)`. Reject or explicitly report unknown/invalid
versions, wrong owner, unrecognized event types, unsafe field names, malformed
UTF-8/JSON, conflicts, truncation and count/byte/line/graph limits. Do not
silently discard a flagged trace line after failed parse or echo raw payloads,
media addresses, credentials or torrent identifiers. Apply byte bounds
before decoding/allocation; read only regular files, never a URL, socket,
device, archive member or pipe. The retained archive is unpacked and
sanitized outside the checker; the checker reads only the resulting local
bounded artifacts with provenance back to line/entry. Historical parsers are
explicit version adapters, accept only source-anchored fields of the actually
released historical format, and cannot satisfy missing current typed proofs.

The manifest describes independently controlled inputs and provenance:
published producer/application versions and pinned schema, file roles and
capture boundaries, named action selector and expected cohort setup (open or
seek request/target, known cache preparation, selected audio/subtitles/path
when imposed, known actions and controls). Include input line ranges and
preserved opaque IDs when sanitizing without changing source boundaries.
A bounded source is complete only with evidence for both ends. Full stream
uses actual begin and matching end/high-water plus contiguous distinct
sequences. A window of a live producer need not fake its shutdown: require
independently captured owner/window bounds and verified prefix coverage
between witnessed boundaries, exact endpoint or bounded disposition, and a
positive basis for every pre-window retained dependency. Absent counterpart,
unproved high-water, dropped-tail or unproved retained history is a capture
gap; the final remaining line is not a boundary by definition. Never produce
a fake stream-end to satisfy the whole-stream reader. A restricted manifest
cannot declare an operation completed or invent a remote watermark, work,
cache proof or timestamp. The main fixtures provide independent expected
results for tests, not purported evidence passed to the executable.

Use pinned historical and current published schemas only. Do not load a
network, application/server runtime, player, peer, encoder process, torrent
client or worker. Bounded limits must cover total lines/bytes, rows, graph
nodes/edges and report/cut expansion, with explicit limit diagnostics instead
of a partial pass. Select mutually exclusive terminal status and suitable
documented process exits: analysis complete (even if outcome failed or no
numerical estimate exists), incomplete evidence, and invalid input/usage.
Keep evidence and playback outcome separate in machine-readable output.

### Version 1 command and machine interface

```sh
node scripts/check-first-frame-trace.mjs --scenario scenario.json \
  --browser browser.ndjson --proxy proxy.ndjson [--relay relay.ndjson] \
  [--page PAGE --action ACTION] [--max-records N]
```

As in the existing replay commands, successful invocation writes one JSON
report to stdout, with no logging noise. Select every action in the manifest
unless both page and action filters are supplied; never infer a unique action
from its name alone. Optional `--max-records` is a positive integer that may
lower, but not raise, the built-in safe record limit. Unknown flags or invalid
usage exit 2. Analysis exits 0 for complete logging/causal evidence, including
an explicitly failed playback or unmeasurable service; 1 for incomplete or
contradictory trace evidence; 2 for invalid usage, malformed or unsupported
input, or safety-limit refusal. Commands that can produce a report use this
same shape on all three statuses. A malformed record is invalid input;
a well-formed record with an impossible lifecycle is trace evidence with a
diagnostic, not a usage error.

Required scenario manifest keys (JSON, not code):

- `version`: integer 1.
- `producerVersions`: object with `proxy`, `contract`, `server` version
  strings; historical unavailable versions are explicit nulls. `addon` is
  optional. These identify provenance, not proof of installation.
- `captures`: object with `browser` and `proxy` entries; `relay` when its
  file is supplied. Each entry has `format` (`typed-v2` or `legacy`),
  `mode` (`stream`, `window`, or `partial`) and `owners` (array of
  owner declarations, possibly empty for unknown legacy owners).
  Each declaration has `incarnation`; for a window use
  `fromSequence`, `throughSequence`, `start`, `end`, independently
  evidenced inclusive owner sequence bounds and source locators, not
  observed minima/maxima chosen from the audited tape. Missing or unknown
  bounds are null or absent and yield a capture diagnostic, not trusted
  closure. For `stream`, real begin/end records establish bounds. For
  `partial`, never claim capture completeness. A source locator is an
  object with `role` (`browser`, `proxy`, or `relay`), `line`
  (one-based physical input line), optional `owner` and `sequence`.
  Preserve source attribution for an independent capture-boundary statement
  separately from the audited events.
- `actions`: nonempty array of objects each with `page`, `action`,
  `kind` (`open`, `playlist`, `seek`, `switch`, or `unknown`) and
  `setup` (object). All revisions of the original action remain in scope.
  `setup` carries only independently controlled case inputs; every field
  below is optional, and omission or `unknown` does not exclude work:
  `inputKind` (`torrent`, `magnet`, `unknown`), `fileCount`
  (positive count), `connection` (`new`, `retained`, `unknown`),
  `source` (`cold`, `retained`, `unknown`), `route`
  (`hls`, `direct`, `webseed`, `unknown`), `audio`
  (`none`, `muxed`, `separate`, `unknown`), `subtitles`
  (`off`, `required`, `unknown`), `seek` (`buffered`,
  `unbuffered`, `unknown`), `targetSeconds` (nonnegative media
  seconds), `controls` (ordered array of independently issued stimulus
  names: `select-file`, `pause`, `resume`, `cancel`, `retry`,
  `reconnect`, `switch`, `seek`). Inputs do not assert that a cache,
  outcome, request or control was successfully adopted. Validate actual
  retained/cached/released work with producer proof. No supplied duration,
  future work value or expected verdict is trusted evidence.

For testable interoperability, the version-1 JSON report always has these
top-level fields:

| Field | Shape and meaning |
|---|---|
| `version` | 1 (checker report schema, not wire version). |
| `verdict` | Object with `logging`: `complete`, `incomplete` or `invalid`; `readiness`: `ready`, `unavailable` or `incomplete`. Ready means all applicable required numerical facts are supported, not playback permitted. |
| `inventory` | Object with `rows` (all baseline entries, each `key`, `id`, `group`: original or supplement, `type`, `producerIssue`, current mapping and verification cases); `extensions` (separate array). |
| `actions` | Deterministically ordered action results, each `page`, `action`, `actual` (retrospective object), `cuts` (array), and action-local `verdict`. |
| `physical` | Object with actual `jobs`, `edges` and `resources` arrays; physical shared jobs appear once globally. |
| `coverage` | Object with `all`, `work`, and `applicable`; each population has `denominator`, and independently named `logging`, `measurement`, `calculation`, `integration` axes, each containing `counts` and `missing` (row/occurrence keys). |
| `diagnostics` | Array of actionable global findings; each has `code`, `row`, `identity`, `source`, `field`, `edge`, `affects` (nonapplicable fields null; do not fabricate locators). |

Each action's `actual` contains `originAt` (browser ms or null),
`outcome` (success, failed, cancelled, superseded, timeout, no-frame or
unknown), `terminal` (null or object with `at` and `observedAt` in
browser ms and an evidence locator), `operations` (array), `criticalPath`
(object with `edges`, `alternatives`, `unexplained` arrays), and
`diagnostics`. An operation projection identifies `key` (contextual
inventory row), `identity` (exact instance scope, not necessarily every
coordinate), `applicability` (`required`, `excluded`, `retired`,
`undecided`), `state` (`eligible`, `queued`, `executing`,
`paused`, `cached`, `cancelled`, `completed`, `failed`,
`blocked`, `external`, `unknown` or `not-applicable`), `evidence`
(array of locators), `work` and `service` (null or unit-bearing scoped fact
objects), and `reason` (null or specific missing/exclusion reason). Missing
required instances remain in this array even when no events exist.
Coverage axes classify entries as `full`, `partial`, `missing`,
`unavailable`, `inapplicable`, `retired`, or `undecided`; every entry
belongs to exactly one stratum of each applicable population/axis.

Each member of `cuts` has `kind` (`intent`, `first-second`, `render`,
`evidence-change`, `terminal`), `at` (browser publication-clock ms),
`sequence` (last included browser observation sequence; null when unknown),
`scope` (page/action plus witnessed revision/attempt/generation), and
`facts`. This last object has `operations` (same projection shape),
`physical` (same three arrays, restricted to admitted facts), `estimate`
(null if unobserved, otherwise scoped observed value/reason),
`coverage` and `diagnostics`. The entire cut object is prefix-stable,
not just its estimate. Put retrospective deadline applicability and
late-render judgments under `actual`, not in a prior cut. Unknown values
are null with the specific reason, not numeric sentinels. An entirely empty
input returns explicit missing evidence.

Reserve stable diagnostic codes for the deliberately separate AC3 failures:
`missing-operation`, `missing-terminal`, `missing-dependency`,
`missing-unit`, `missing-resource`, `missing-capture-boundary`,
`duplicate-counter`, `invalid-order`, `dependency-cycle`,
`clock-epoch`, `truncated-stream`, `stale-identity`, `invalid-input`,
`limit-exceeded`, `missing-stream`, `unmapped-producer` and
`orphan-requirement`. Additional precise codes are allowed. A required
malformed field can yield both an invalid-input and a field diagnostic; it
must not disappear into a generic failure. Sort lists by stable scoped
identities/locators and cuts by their chronology/tie-breaker, not physical
cross-file merge order. Extra nested report fields may carry additional
evidence; do not change the required names or overload the verdict.

## Independent inventory and activation

Use a versioned literal requirement inventory in
`scripts/first-frame-trace/inventory.js` and an independent pinned baseline
fixture in the focused tests. Verified multiset, from the pinned audit and
the `Assigned inventory` sections of #596, #597, #598, #600 and #601:

| Producer | Historical rows |
|---|---:|
| #596 action and clocks | 6 |
| #597 opening | 62 |
| #598 source/output work | 22 |
| #600 delivery | 38 |
| #601 release and presentation | 51 |

The 121 originals have 120 original identifiers; 58 supplements give 179
rows, 178 distinct raw IDs, and 117 historical type-W rows. Keep canonical
row keys independent of display ID: `B4.alloc` (#600, allocation restatement,
registry spelling already used by the delivery contract) and `B4.seek` (#601,
live seek report) each retain raw ID `B4`. P15 is an originally retired row;
FrameScope is separate. SessionRetry remains in the baseline counts and maps
to historical producer #600 when reading the corresponding old schema; for
current schema record explicit #574 retirement and no producer. New rows, if
needed, are a versioned extension with separate denominator, not changes to
the baseline 179/178/117. Never equate 37 currently active delivery row IDs
with only 37 historical requirements.

Each row has `key`, raw `id`, baseline group, audit type, producer issue and
current code/schema anchor or retirement, owned event selectors (producer,
family/kind/phase/row, allowable reason), required field and evidence policy,
independent activation rule, occurrence key/due rule, and case IDs for
applicable and excluded/unavailable paths. Map both directions over released
row registries and producer call-site/family inventories: every static
producer variant used by the checker maps to a row or a named non-operation
role (e.g. capture boundary, identity witness), and every requirement maps
to a current or retired/blocked-by-version producer and concrete case.
Check actual cross-component emitter inventories against their published
revision at acceptance (extract/cache them during build/review; no network
or sibling checkout at runtime). A previously unseen record/decision fails
as unmapped or unsupported, never gets classified off-path by default.
Static presence, an enclosing span and a similarly named process label do
not establish end-to-end coverage. For #601, pin the 51 row definitions and
activation cases now; runtime typed evidence is accepted only from released
schema/producer anchors, not a local imitation.

Activation takes scenario parameters, admissible controls and independent
upstream or sibling decision witnesses, **not the target row's occurrence**.
Rows may be required (instances grounded in an independent scope, with
appropriate required stages), excluded with positive evidence, retired,
or applicability unresolved with the exact missing decision and source.
At an early cut obligations not yet due stay eligible, blocked or unresolved;
at completion missing prerequisites and expected unsatisfied stages are
gaps. Absence of either a target span or a branch choice is not a negative
decision. A downstream adoption can independently require an upstream stage
even if all its records are deleted; a derived or forged absence label in the
same deleted family is not independence. Verify that every supported case
still flags a required stage if begin, end and its counters are removed,
incoming sequence is made contiguous, and the capture end stays intact.

Representative case rules:
- Intent/choice: an original open with one playable file keeps its initial
  browser time; playlist choice sets the preparation origin; cancelled
  input and superseded revisions retain their own terminal. Recovery and
  retry do not restart the action clock.
- Connection and opening: route, holder, plan-selected source/file, and
  accepted file choice activate the appropriate requests. Witnessed completed
  preconnection or matching ready returned source/file/range can exclude
  work; join of an in-flight operation requires its owner and does not imply
  a cache hit. Missing peer arrival or unknown workload remains explicit.
- Production: selected copy/encode outputs, track/segment demands,
  priority-map selections, source availability and claims drive shared work.
  Picture and separate sound require independent needs; one physical pass or
  source job may satisfy both; cached, refused and cancelled stages never
  fabricate useful work.
- Delivery: allocation routing/position-change decision activates B4.alloc;
  actual seek/report decision activates B4.seek separately. Known selected
  media/init, native vs direct transport, parser/clock readiness and current
  track buffer lifetime separate transfer and page processing. A prepared
  seek with target proof can omit only the known unneeded report/reload; an
  unprepared seek cannot. Retained matching buffer and missing evidence never
  have the same verdict. Explicit route proof covers a direct webseed path.
- Release, subtitles and presentation: requirement decisions determine no,
  muxed, separate or unavailable audio; actual selected subtitles and veto
  determine dependencies. A canceled or paused evaluation cannot succeed via
  a later resume. Actual overlays and estimates are separate from physical
  paint and actual endpoint. Scope matching quantity from the #264 tail only
  where the original playing mark and matching uninterrupted sample are
  available; a buffered seek may finish with no new playing mark or overlay.

## Causal and resource reconstruction

At intake validate owner, sequence, observation clock, epoch and units before
constructing typed facts. Accept out-of-order file delivery by canonical
owner sequence, not out-of-order lifecycle or decreasing observation time
inside that sequence. Use `observedAt ?? at` for availability and `at` for
a witnessed physical mark; keep both. Reject conflicting duplicates rather
than selecting the first. Exact repetition of a record is idempotent and
reported without counting work twice; a second counter assertion for an
already-counted increment/bracket, conflicting sample or decreasing
cumulative value in the same epoch is a distinct error. Legitimate retries
have separate attempts. Reset is valid only with a documented witnessed new
counter epoch and no cross-epoch subtraction.

Build indexed, event-level directed edges over the relevant component of the
graph. Physical job key is owner incarnation, job/operation ID and its
validated resource/lifetime. Action key keeps the original browser/page and
action, with revision, attempt, consumer generation, seek/request and
selection as separate coordinates. Use track, run, segment, buffer and
resource identity where applicable, not one universal fallback key.
Different viewers/attempts may depend on one physical job through different
demand edges; stale results remain auditable but never satisfy a current
viewer, revision or replacement owner. Pre-existing work outside the action
is visible as retained or in-flight only through an exact witness and a
proved positive history/window. One viewer leaving removes its demand, not
another's work. Separate observed dependency, resource contention, and
envelope/alias relations. An envelope is never another service interval.
Edges require exact locators and lifecycle evidence; equal timestamp,
adjacency or ordering in a log file are not predecessor proof. Report
dangling or multiply matched edges, cycles, impossible terminal/order
combinations and missing owner/identity separately. Keep stale and unrelated
observations traceable without converting a supported replacement to a
failure merely because legitimate old work remains in the window.

Use active lifecycle transitions and claim/member changes (grant, release,
resize, refusal, suspend/resume, cancellation), with half-open intervals on
one owner epoch. Maintain resource occupancy by actual resource and owner,
membership changes, active amounts and capacity when observed, and separate
eligible, queued, executing, paused, cached and cancelled state. Queue and
external waits are not service. Do not equate active wall time with CPU time
or charge a refused/unknown grant. Keep normalized useful byte ranges as
unions, physical transmitted/requested traffic additive only across unique
attempts, and held/written/readable changes distinct. For shared/reused or
nested jobs report physical totals once, even if attribution has several
labels. Rate compatibility requires dimensions, sample provenance and
interval, same valid clock, resource/epoch, work and contention scope,
configuration/track where supplied, and valid total/done/remaining identities.
Never add independent host resource clocks; do not model contention twice
when effective measured service already includes it. W10 Unix-millisecond projected availability is not a
worker-monotonic interval or measured readability. Attach explicit
noncomputability for native or opaque work without usable units/service.

Normalize same-clock atomic intervals at the measured precision. For remote
elapsed marks derive only feasible browser-time bounds from exact witnessed
send/receive and preparation relationships. For #596 clock records the
browser RTT is `receiptAt - sentAt`, the remote internal durations are
measured on that remote clock, and the contracted age bounds are
`preparedAt - captureEnd` and
`RTT - (captureStart - receivedAt)`. Use a remote interval's same-owner
duration plus anchored inequalities; do not align different wall/monotonic
origins, assume symmetric transit, or split round-trip time in half. An
unrelated epoch cannot shrink a bound. Intersect only compatible witnessed
bounds and reject an empty feasible intersection. Missing bracket = bounded
by known scope if possible, otherwise unavailable; no invented point.

Work backwards from the canonical endpoint or explicit terminal along the
reconciled predecessor graph; each join keeps every eligible last
predecessor not ruled out by the constraints. A local ordering or cross-clock
constraint can disqualify an earlier finish; an overlap of independent
feasible bounds alone does not disambiguate. Report the resulting critical
edges or alternatives, parallel activity and resource unions separately
from causal attribution. Do not use sum of nested or overlapping node
durations as the path length. On the browser clock, partition the anchored
intent-to-terminal window into covered portions, declared external/observed
opaque portions and unexplained portions; use same-clock unions and bounded
coverage for uncertain placements, with evidence for each. Report both
guaranteed and possible covered portions when they differ, leaving uncertain
remainder explicit; do not subtract a bound as though it were a point or
take a union over mutually exclusive alignments as guaranteed time. A
terminal failure is a valid outcome if it is explicit and all evidence
required by that path exists. A gap does not become reconciled by matching
aggregate elapsed time.

## As-of cuts and output

A cut has a stable key (action, revision/attempt scope, browser time and
event/sequence tie-breaker when witnessed). Determine cut content solely
from the browser prefix and exact causally admitted owner watermarks through
that prefix; no compare-by-relative-looking timestamp. For synthetic
first-second boundary, choose browser observations available at or before
`t0+1000 ms` within the bounded capture; ties follow known observed sequence
and otherwise preserve ambiguity. Emit origin, applicable one-second,
all prior renders including initial no-number state when witnessed,
actual changed evidence, and terminal observation cuts; a poll repeating an
unchanged fact is not a transition. A short wait gets the estimate-during-wait
rule, not a usability pass from an estimate after the frame. Deadline
applicability/late-render classification may be retrospective metadata;
it may not annotate or mutate the cut's facts using the later endpoint.
Record witnessed candidate frame time as endpoint time when later canonical
confirmation validates it, and confirmation observation separately.
Observations after a cut may change the retrospective explanation but can
neither certify nor invalidate its facts. Keep proof-only remote records,
if needed for retrospective replay, outside the as-of prefix unless their
availability was proved by that cut. Freeze the same cut with later records
changed/removed (including a late conflicting authority, sample participant,
duplicate, reported decision and delayed confirmation); compare canonical
cut facts, quantities, service and cut-local gaps, not just displayed times. Concrete released
regression controls: browser seq 288 send / 289 first-dispatch / 305 receipt
and proxy seq 21 accept / 26 prepare in the sanitized #600 tape. Deleting
proxy seq 21 changes the existing focused bracket diagnostic at cut 289
(`missing-bracket` appears), but SHALL NOT change #603 as-of cut 289. The
same tape records canonical frame physical time 43809.7 ms and publication
43851.9 ms; no cut in the intervening 42.2 ms knows that completion.


Report action/physical graph and evidence by trace locator; each diagnostic
names operation key, expected/observed identity, source file and line or
owner/sequence, offending/missing field or edge and the result it blocks.
For an absent event point to the independent decision and capture location
rather than invent a line. Distinguish invalid/reconstructed/unknown/out of
scope/retired/failed-outcome; identify a complete, explicitly observed unknown
as trace-complete but not numerically ready. No predicted point is
`unavailable-for-evaluation`; it is not zero or a successful estimate.
Use #265 records only when actually present and exactly matching the
action/revision/cut. Do not score prediction errors here.

Emit four independent coverage tables for logging, measurement, calculation
and integration, with status counts, explicit denominator and missing rows
for both all 179 baseline rows and the 117 historical type-W subset. Report
the same axes for this capture's applicable obligations with separate
inapplicable, retired, undecided, and unavailable strata; unique physical
job counts are diagnostics, not the inventory denominator. A bound can
establish partial measurement without usable service; calculation coverage
requires compatible work and service at the cut (or valid zero residual,
grounded in earlier exact completion); integration also requires usable
causal linkage into the intended outcome. Preserve the audit baseline's
status separately rather than force its values on present reports.

## File placement and evidence ownership

- `scripts/check-first-frame-trace.mjs`: CLI, selected files only, validated
  capture manifest, text/JSON summaries and process status.
- `scripts/first-frame-trace/`: inventory/activation, validated bounded input,
  evidence and as-of projection, graph/resource/coverage and diagnostic logic.
  These are private implementation files for the offline command, not a new
  trace wire API. Reuse existing replay results for owned joins without
  changing the producer or replay modules.
- `test/no-torrent/first-frame-trace-check.test.js` and
  `test/no-torrent/fixtures/first-frame-trace/`: independent scenarios,
  hand-calculated expected outputs, pinned baseline inventory projection
  and small sanitized fixture excerpts. Raw or full retained logs stay out
  of Git and are linked from the issue with provenance.
- `docs/logs.md`, the active `first-frame-action-trace` OpenSpec, and proxy
  `package.json` files list: document command flags and evidence semantics,
  publish the executable and local modules. Proxy patch changeset; if and
  only if a shared package export actually changes, coordinate its affected
  package changeset and released pin. No unnecessary producer rewrite.
