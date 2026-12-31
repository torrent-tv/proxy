# Test plan

Run the three focused files below through the torrent refusal guard. The
readiness fixture uses the real progress route and forecast owner with
deferred fake measurements. The subtitle read uses an in-memory packet index,
a controlled clock and the actual cue owner. The contract test replays
reordered, repeated and disputed observations.

```sh
node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-concurrency=1 test/no-torrent/actual-action-trace-boundaries.test.js test/no-torrent/progress-forecast-state.test.js test/no-torrent/progress-subtitle-prerequisite.test.js
```

- Acceptance criterion 1: a change of the adopted seek keeps the first result
  scoped to its old request and lets the new one compute independently.
- Acceptance criterion 2: pending and retained responses reuse one result
  identity. The trace preserves the stated delay's origin and the physical
  computation interval. Subtitle coverage distinguishes off, unknown, pending
  and ready. Missing packet bytes produce no completed read or publication.
  When the source statistics read fails, the pending and failed observations
  retain the same result identity and the failed reply preserves its fallback
  delay origin. Rechecks that reuse a retained result name both result and
  predecessor. Check overlapping packet ordinals, pending index ranges, stale
  missing bytes and accepted, repeated and rejected cue publication.
  The preparation owner passes the accepted subtitle scope into the real cue
  reader. An obsolete selection has its own observation even when file-wide
  cue publication succeeds.
- Acceptance criterion 5: replay preserves distinct request observations and
  removes conflicting copies. Paired playback logs on Home Assistant cover
  the cross-producer order and comparison with tracing disabled.

The contract rejects phase-only frame confirmation, rendered display and cue
publication, and independently checks omitted rendered labels, forecast
revisions and cue revisions. Replay checks missing action revisions, request
identities and original computed results separately. The packet identifier
count is checked below the overall record byte limit.
