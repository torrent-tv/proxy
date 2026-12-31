# AC-2 review regressions

## Scope and risk

Subtitle packet-index observations must keep the original demand across asynchronous completion, and retained readiness must resolve to a genuine fallback verdict. These are high-risk trace ownership boundaries in PreparationReads and actual-trace replay. No media playback, torrent startup, network, or subtitle implementation changes are in scope.

## Levels and commands

Unit/integration with real PreparationReads and contract replay, deterministic fake readers and trace ports:
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/progress-subtitle-prerequisite.test.js test/no-torrent/actual-action-trace-boundaries.test.js`.
Full `npm test` belongs to CI.

## Cases

- A pending read captures an original selected track and seek, then finishes after the same track is selected for a newer seek. Missing ranges and stale outcome belong to the original request, not the replacement.
- A failed source read with a valid positive fallback verdict and scoped request identities is reused by a later retained response. The replay is complete without a missing-result finding.
- A failed read lacking the fallback verdict is not a valid origin for retained reuse, even with the same result identifier.

## Determinism

Use explicit promises for the read boundary and synthetic exact monotonic records for replay. No sleeps, no torrent.
