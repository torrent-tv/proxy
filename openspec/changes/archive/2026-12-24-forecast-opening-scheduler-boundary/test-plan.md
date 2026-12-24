# Test plan

## Scope and risk

- The generic scheduler, readiness wrapper and their coverage boundary:
  `startup-work.test.js`, `playback-readiness.test.js`. High risk of
  invalid service becoming numeric, or incorrect dependency/concurrency.
- PlaybackResolution and the ViewerRequests/forwarding port:
  `viewer-forecast-parity.test.js` exercises real demand maps, pending
  resolution turns and progress. High risk of stale evidence, false
  pending records or lost independent requirements. Static boundary checks
  read the scheduler and route source without loading proxy startup.
- Composition is covered by retained composition/layer checks. No change
  to source reading, swarm selection, encoding, continuity geometry,
  UI or deployment scripts; their retained tests suffice. Docs are
  reviewed against implementation.

## Levels and runners

Unit (AC5/6/8) and integration (AC6/7/8), guarded locally and in CI:
```sh
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/startup-work.test.js test/no-torrent/playback-readiness.test.js test/no-torrent/viewer-forecast-parity.test.js
```
Architecture checks are part of the unit file, with production source read
as text. Exit: CI guard `node scripts/check-tests-start-no-torrent.mjs`,
then `npm test` (lint and all no-torrent tests).
The owner's 18:40 clarification permits bounded local guarded checks, never real
torrents. The full exit remains CI.

AC9, Home Assistant only after reviewed release: observe actual required
first-segment pending merge on an on-demand opening with distinct prior
compatible measurement; check owner observation timestamp against matching
completion/registration, input count divided by synchronous interval,
distinct current/prior identity, and named uncovered atoms. Verify proxy
and add-on versions; stop the test and clean up. Preserve 0.505 ms prior
example as historical evidence, not an expected new duration.

## Cases

- AC5: independent owners/units/scopes, same lane serial; separate lanes
  overlap with actual dependencies; same scope/capture conflict, same
  immutable capture at different ages, arbitrary provenance uninterpreted.
  No domain-specific capture fields, operation catalog or ID reconstruction
  in scheduler; no operation-ID/unit construction in progress. Finite positive
  amount and rate whose quotient overflows or underflows to zero must yield a
  named unknown, as must a serial finish whose sum overflows despite finite
  individual durations, or a positive addition rounds back to its start. Actual
  dependent work cannot complete numerically. A serial lane with unknown work
  cannot give later work a finite start, including when that unknown work was
  blocked by a predecessor on another lane. Independent finite results,
  including the first finite serial finish, remain available. These AC3/5/8 cases impose no arbitrary rate/amount bounds.
- AC6: each binding field missing or unequal, missing operation/scope/capture
  identity (including jointly absent and jointly empty current and binding
  operation IDs), empty lane/owner, nonpositive/nonfinite rate or elapsed interval,
  negative/nonfinite age, malformed unit/amount; duplicate/mixed action and
  unknown predecessor. Complete, zero and disabled records retain semantics.
  Real same-pass and distinct earlier-action fixtures assert exact binding,
  prior capture identity and stable identity across repeated observation.
  Two genuine completed distinct operations provide distinct immutable capture
  IDs; the capture operation ID matches the actual measured prior record and
  not the currently pending record. Direct lookup during a valid queued record
  rejects each wrong consumer, generation, wait and action independently.
  Retain existing raw-array equality, lifetime, piece length, map/seek/wait,
  pinned input, unresolved read, withdrawn, cached and unrelated-viewer tests.
- AC7: existing actual progress fixture with audio lacking timeline observes
  owner calls for unresolved inputs including null geometry; owner fallback
  returns a required unknown record when no map exists, while live-only
  lookup returns nothing. Retain separated soundtrack with measured video,
  and live owner-edge checks.
- AC8: retained continuity/ETA, partial numeric/unknown coverage, synchronous
  observation before registration/completion, no extra reads or yields.
  Change diagnostic current operation and immutable sample identity at fixed
  rate/time; age-only variation does not trigger a log. The owner-edge event
  observation carries the current record's actual operation ID for both known
  measured-service and unknown-service edges, while prior capture retains
  the previous measured operation ID.
- AC9: CI and HA-only field check above. No simulated deployment test and
  no fabricated live observation. No arbitrary maximum amount/age cutoff
  is asserted: contract allows finite values.

## Red and exit

New tests are todo for their AC until implementation. The old scheduler
compares captures by lane/domain, requires matching capture/action, accepts
missing or wrong generic binding and zero elapsed generic samples, and owns
the atom catalog. The old owner lacks generic IDs/binding and includeUnknown;
the old progress skips owner calls for absent geometry and reconstructs ID.
The log signature omits current operation and capture identity. The old
scheduler can schedule jointly absent or empty operation identities; the
owner cannot expose immutable capture IDs or the original/current operation
IDs at its queued lookup and edge observations. Existing invalid-demand
behavior is retained while checking the valid record's current identity.
The old scheduler also treats quotient overflow, quotient underflow and
serial finish overflow as numerical results; these must be explicitly unknown.
These are the expected failing assertions, not a missing module/import. Run
the static no-torrent guard followed by the named guarded targeted command
under a bounded timeout; the full exit command runs in CI.
The test-only work commit is not published separately. Mutation pass follows
implementation, targeting binding, scope/lane separation, compatibility and
currency, missing required input, live-only fallback and diagnostic identity.
