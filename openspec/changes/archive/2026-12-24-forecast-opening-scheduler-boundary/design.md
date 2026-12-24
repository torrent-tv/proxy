# Design

## Existing facts

The base is proxy 90d9941283f4de48d2f68a74a519977efe3e33f9.

- In `services/viewer/startup-work.js`, `captureMatches` reconstructs
  P4.1 identity and checks the owner, unit, source, pass, revision and range
  details. The rate and capture keys are selected in a branch for
  `prior-compatible-merge`. These facts belong to the operation owner.
- `PlaybackResolution.startupWorkOf` inspects the current projection only
  while its map and selected opening are current. Its measured sample is
  retrieved by the exact raw range array in a WeakMap, within the current
  source lifetime and piece length. The synchronous merge is timed in the
  actual operation, after the pending observation and before registration.
- `ViewerRequests.#openingWorkOf` derives required input from the continuity
  result, then synthesizes the same P4.1 operation ID, unit and unknown record
  as the resolver. The required input is the route's responsibility; its
  operation record is not.
- `PriorityOrchestrator` passes the first segment on the selected published
  grid and a current-position check. Readiness separately selects first
  required pieces using placed media ranges and their clocks. These are
  different questions. Neither geometry algorithm changes in this task.
- `docs/component-architecture.md` requires one owner per fact, narrow
  injected interfaces and a composition root that connects rather than owns
  facts.

The original AC1–4 remain in the issue and the existing OpenSpec requirements.
The result at meta#255 issuecomment-8031379604 records the live acceptance:
on the deployed proxy 2.108.70 / add-on 0.101.67, a second output at segment
zero (pass 13, revision 15, distinct current action) used a compatible
previous output's segment-zero merge (pass 6, revision 6, prior action).
The source lifetime was 1 and piece length 65,536 bytes; remaining work was
2 input ranges. The owner logged a scheduled 0.000504623-second atom from
3,963.354821 ranges/s at 11:28:01.635 UTC. Its matching resolution end came
2.557061 ms after the pending observation. The enclosing P4.1 span was
4.063136 ms, not the synchronous merge measurement. Uncovered opening atoms
remained explicitly unknown. This release's check must retain the actual
pending observation and its provenance, not reclassify the completed span.

## Contract

Use a single value-only record contract. Fields not needed for a positive
measured pending work record (completed work, disabled work, non-work,
external waits or unknown work/service) retain their current semantics.

Positive measured pending work:

```text
{
  id, actionId, operationId,
  kind: "work", state: "pending",
  remainingWork: { amount, unit },
  dependsOn?,
  observation?,
  service: {
    key, unit, rate, rateKey,
    appliesTo: { id, actionId, operationId, amount, unit },
    capture: {
      id, validity, owner, clockEpoch, startedAt, completedAt, ageMs,
      ...ownerProvenance
    }
  }
}
```

- `id`: stable logical work identity. `actionId`: the original action
  represented by this record, not the action which produced the sample.
  `operationId`: owner-issued opaque current-operation identity, distinct
  when a different live pass/revision/lifetime/operation is represented.
- `service.key`: serial execution lane. `service.rateKey`: owner-issued
  rate-consistency scope. `service.capture.id`: identity of the immutable
  completed measurement. Each is a nonempty string. A scope may represent
  the whole service or a measurement of one operation; the scheduler neither
  requires nor branches upon these interpretations.
- `service.appliesTo`: owner-issued binding to this exact record (logical
  identity, action, current operation, amount, unit). The operation owner
  checks the sample's actual compatibility before issuing the binding. The
  prior sample's original action and operation retain their own identities
  in `capture`. It is not relabelled as a measurement of the current action.
- The scheduler accepts positive finite amount/rate, exact matching unit,
  nonempty identities/owner, valid capture, finite clock epoch and interval,
  positive elapsed measurement, and finite nonnegative age. It rejects a
  missing or unequal binding, missing/invalid identities, inconsistent
  scope or evidence, unknown predecessor, duplicate record ID or mixed
  action IDs. Retain the current diagnostic reasons: invalid/missing service
  or binding produces `startup-work-service-unknown:<id>`; conflicting
  scope or capture evidence produces `startup-work-service-mismatch:<id>`.
  Duplicate logical work or mixed action identity retains its existing
  identity/action-mismatch reason. Complete and zero-remaining work do not need measured service.
- Per rate scope, the scheduler requires the same lane, unit, rate, capture
  ID and immutable generic provenance (owner, clock epoch and measurement
  interval). Per capture ID, the unit, rate, owner, clock epoch and interval must agree. Changing
  valid age of the same captured measurement alone is not a mismatch. The
  owner chooses the scope and measurement identity. Scope does not determine
  concurrency. All records of the same lane are scheduled serially, different
  lanes may overlap, and only actual predecessors delay work.
- Positive work must have a finite positive duration and a finite finish
  strictly later than its scheduled start. Division can overflow or underflow
  to zero despite finite positive operands; addition can overflow or round
  back to its start. Such work stays explicitly unknown, and following work
  on its lane or with that unfinished predecessor stays blocked. Independent
  finite finishes survive; the total is unknown. No bounds, rounding
  adjustments or substitute durations are chosen.
- No scheduler path examines domain-specific capture fields, observation
  contents, operation IDs, unit names or provenance relation values. It
  retains diagnostics without interpreting them. The generic scheduler has
  no opening atom inventory; readiness supplies its unchanged inventory as
  coverage to the scheduler. A partial numeric atom does not make the full
  opening time numeric.

No compatibility path for the older positive service-record shape is needed:
all producers and consumers within the proxy change together. Preserve
existing diagnostic field names and values when still applicable; new
generic identities and binding are additive to those diagnostics.

## Operation ownership and port

Keep all P4.1 policy and work-record construction with the range-merge owner.
The owner looks up exact raw arrays by identity, not by count or equality of
contents. At lookup it validates the existing map and demand currency,
requested consumer/generation/wait/action/output, active turn's pinned input
or in-flight unknown read, queued unresolved segment, merge availability
and source lifetime. Do not read source bytes, mutate caches or yield for a
lookup. Once attempted/withdrawn, obsolete or already resolved, it is not
live pending work.

The owner checks capture compatibility before issuing service on that
record: correct owner/clock, current source and file, source lifetime, piece
length, raw input count and array identity, finite positive rate and elapsed
clock interval, nonnegative finite age, nonfuture pass; same-pass capture
has matching revision and is a distinct operation; original actionIds
provenance retains its single-action-or-null convention. A new lifetime or
different array/piece length cannot reuse the sample. With known work and
no compatible capture, service is null; with unknown input, amount is null.
The measured rate is derived from the synchronous merge's input count and
elapsed time, never from a containing pass or wait. Keep measurement and
observation identities separate. Use opaque, collision-free owner-issued
strings for current operation, prior rate scope and immutable capture ID.
The prior operation's scope remains stable for repeated uses of the same
measurement. The owner does not create a second raw input cache.

One owner helper builds logical P4.1 identity, work unit and record, including
the unknown representation. `startupWorkOf(request)` remains a live-only
lookup (the pre-merge diagnostic uses it and emits nothing for a missing
record). Extend its request with `includeUnknown: true` for progress: return
one required record, either live matching work or the unknown representation.
Requests carry the current action, consumer/generation/wait, source/file,
output/segment and trackIndex. Null geometry stays null; distinct unresolved
track indices distinguish unknown outputs. Incomplete geometry cannot enter
live lookup. A known required but now cached/withdrawn operation cannot be
reported as live work. Progress filters already-produced segments as before
and otherwise requests the owner representation even when no current map,
source identity, output identity or timeline permits a match. If the owner
port is absent, its default is the same owner-owned unknown constructor
connected at composition time, not copied into the request handler.
Progress consumes records of its current action only; the resolver owns
validation of the exact requested source/output/segment and stable record
identity. It does not derive IDs in the request handler to check them.

No concrete torrent dependency is imported into the viewer scheduler.
The composition root and forwarding port (`server.js`,
`services/server/wire-outputs.js`) pass owner interfaces/values only.
Do not add another operation-specific policy callback to the scheduler.

Owner-edge and progress diagnostic paths use the same readiness scheduler.
Keep the current synchronous observation before actual merge and registration.
The diagnostic emits the current observation and previous sample's provenance.
Its full coverage remains incomplete when other atom records are absent.
Readiness change detection must consider generic current operation, rate scope
and immutable capture identity in addition to the required work and reason;
sample age alone is not a new observation. This is diagnostic only: no changed
readiness response, displayed ETA, first-segment geometry, map ordering,
download demand or media behavior.

## Supplemental acceptance criteria (AC5–AC9)

5. **Generic scheduler.** Arbitrary operation and owner names, units and
   opaque rate scopes schedule using their generic fields. Distinct scopes on
   one lane serialize; different lanes can overlap. A repeated scope with
   conflicting service/capture evidence is unknown. Same immutable capture
   observed at different valid ages is consistent. Generic scheduler has no
   process catalog, operation branches, specific owner/unit names or
   reconstructed domain identity. A CI architecture regression check and
   operation-neutral behavioral tests establish this boundary.
6. **Compatibility and identity.** Only the operation owner binds valid
   service to the current operation/action/amount/unit and decides sample
   compatibility. Exact input-array identity, piece length, source
   lifetime, clock, pass/revision, original action provenance, current
   demand and pinned/unresolved/withdrawn state remain enforced. Prior and
   current operations remain individually identifiable. Invalid/missing
   generic binding, capture, rate, unit or duplicate/mixed-action record
   remains unknown or rejected; never becomes numeric.
7. **One record owner.** Progress obtains every unresolved required source
   input's live or unknown record from the owner, including missing output,
   segment or map. It does not synthesize operation identity or unit.
   Independent unknown audio remains explicit beside measured video; null
   geometry does not become an invented segment. The pre-merge owner edge
   reports only live work, never unknown fallback as pending.
8. **Diagnostic and coverage parity.** Old AC1–4 behavior remains: missing
   coverage prevents a full numeric estimate, recorded current/prior
   identities survive, observation is before the merge and registration, no
   work/read/yield is added and the displayed ETA remains unchanged. A
   changed current operation or immutable measurement is observable even
   with equal numeric rate; sample age alone is not. Current first-segment
   published-grid check and continuity logic remain unchanged.
9. **CI and release.** All retained and new checks pass CI. Publish the exact
   reviewed change and verify the deployed proxy/add-on using a bounded
   HA-only on-demand observation of actual required pending work with
   compatible prior measurement, preserving the already established
   0.505 ms example as prior evidence. Verify current/prior identity,
   measurement calculation, actual pending-before-completion ordering and
   named remaining unknown atoms. Do not assert the same time for a new
   run; no synthetic record, completed-span substitution, inserted proxy
   delay or fabricated demand to obtain evidence. Record any unmet live check and
   keep the issue open if required evidence is absent.

## Files and test plan requirements

Implementation: `services/viewer/startup-work.js`,
`services/viewer/playback-readiness.js`, `services/torrent/PlaybackResolution.js`
(plus an owner helper if useful), `services/server/ViewerRequests.js`,
`services/server/wire-outputs.js`, `server.js` only if the existing
composition path needs adjustment. Keep owner observation in the same path.
Update current architecture/first-frame model docs where the existing
contract is stated; archival designs remain dated evidence.

Test writer writes detailed test plan in tasks/design before implementation,
retains existing semantic coverage, and confirms new tests fail for their
AC's reason. Use the existing no-torrent fixture and runner. Cases:

- `startup-work.test.js`: operation-neutral fixtures; same lane with
  distinct rate scopes, separate lanes with dependencies, incompatible
  evidence sharing scope/capture identity, same capture changing valid age,
  wrong/missing current bindings (id/action/operation/amount/unit), bad
  capture interval/age/identity, missing units and invalid rates, duplicate
  record/mixed action; preserve all pure-work and partial-coverage cases.
  Existing readiness wrapper must still name its full missing coverage.
- Owner/integration tests in `viewer-forecast-parity.test.js` and, where
  needed, `playback-resolution.test.js`: current operation and prior
  capture provenance from a genuinely measured distinct output/action;
  same-pass distinct operation when compatible; exact raw-array, piece
  length/lifetime changes; invalid elapsed/age, current demand/revision,
  pinned known input vs in-flight unresolved read, withdrawal and cached
  work; no reads or extra turns from observation. Cover required audio with
  absent timeline/output separately from measured video, and no fabricated
  first-segment index. Live-only owner observation versus progress fallback.
  Preserve existing checks for unrelated viewers, replaced wait/map, later
  or already-resolved segment, real demand integration and synchronous
  observation before registration.
- Architecture regression checks must exercise generic behavior and forbid
  this concrete operation's scheduling policy from reappearing, not merely
  check one banned literal. Diagnostic logs change on new immutable
  measurement/current operation even when rate is unchanged, and do not
  repeat only because age changes.
- Mutation pass by test writer after implementation: remove current binding
  validation, scope instead of lane scheduling / lane instead of rate scope
  consistency, bypass sample compatibility or currency, omit independent
  unknown input, expose fallback as live, lose immutable measurement
  distinction. Changed/new tests kill appropriate mutations; equivalent
  mutants documented. Unchanged accepted tests are not mutation-tested.

Automated tests, lint, builds and replays run in CI only. No local full
suite or real torrent on Mac. Existing test-runner guard, bounded tests,
and project atomic commit / changeset / archive / release rules apply.
