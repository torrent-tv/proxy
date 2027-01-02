# Use the real source registry in the route fixture

Issue: torrent-tv/meta#629, proxy tranche A02 (issue acceptance criteria 2, 3 and 5).

The shared Fastify route fixture represented the source registry with a `get`
that always returned null (`test/no-torrent/support/all-routes.js`, `nothingHeld`).
This could check refusals but could not register even synthetic metadata
through the real HTTP handler. A02 replaces that registry stub with the actual
local registry and body-admission owner, without opening a socket or creating a
torrent client.
The pre-existing broad `torrentPool` stub remains unchanged: default production
wiring starts a worker, while this fixture starts none, and the stub preserves
refusals and registered stats pending. `WorkerTorrentPool` accepts an injected
client, so a narrower candidate is possible, but would need exact parity across
the stats, files/subtitles, and warm consumers. A02 does not certify the existing
stub as the smallest necessary boundary.

## Acceptance

- **A02.1:** The default fixture owns a fresh real registry and a fresh real
  `BodyRoom` per app. The fake registry count goes from one to zero and no fake
  admission owner is introduced. Review the fixture diff and its import graph.
- **A02.2:** A new injection test checks missing inputs (400, exact detail),
  absent canonical key (404, exact detail), a successful in-memory metadata
  POST (200, exact canonical key and playback map version), pending stats
  (202, exact body), and the same absent key (404, exact detail) in a second app.
  Check that it is red against the original fixture for the failed valid POST,
  and green against the real fixture. Fault controls must demonstrate that
  it distinguishes lookup, initial absence and isolation regressions.
- **A02.3:** Keep all 27 direct routes and their negative and HEAD assertions,
  all deliberate dependency overrides (spread last), and the rest of the
  existing assertions. Review the diff, check fault override precedence by a
  targeted control, and require normal proxy CI. The necessary fake torrent
  boundary remains unchanged and has concrete justification at its definition.

No change in proxy runtime, HTTP contract, package dependencies, safety guards,
or existing consumer assertions. No live field or deployment check for this
test-only change. This is not completion of the project-wide audit. No
canonical product requirements change; this proposal and its test plan specify
the harness change only.
