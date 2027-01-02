# Exercise the real output timeline reader in delivery producer tests

Issue: torrent-tv/meta#629, proxy test-only tranche OT01 after A02 (issue acceptance criteria 2, 3 and 5).

The delivery producer fixture supplied two alternatives to OutputTimes.
The serving alternative always returned index zero and start time four;
the encoder alternative returned the published start when asked for the live
one. The real HTTP serving and encoder-run owners therefore could pass with
the wrong geometry. Use the actual OutputTimes and real Timeline input data,
as provided by the production composition, without starting that composition.

## Acceptance

- **OT01.1:** In the delivery producer fixture, SegmentServing and EncodeRuns
  receive the same actual per-world OutputTimes instance. Replace the two
  authored alternatives (2 to 0), not their individual methods; keep the
  separate run-start callback and existing fault/observation boundaries.
  Check the scoped fixture diff and graph. The file retains 50 test
  declarations and 69 cases, with no new double.
- **OT01.2:** Strengthen the existing media read/rewrite test to serve two
  distinct soundtrack indices #1 and #2. With published starts 4 and 7.25
  and live starts 4.5 and 8.5, both trace-on and trace-off responses retain
  exact bodies and use the two published stamps, one actual read each.
  Keep the existing raw, stripped and rewritten byte witnesses and assert
  the new piece's independent index, output and quantities. The existing
  hold test reports viewer index 1 at time 2 on a published grid whose
  corresponding live index is 0; keep its unrelated-publication and exact
  release/byte evidence. Show both case assertions red against the old
  geometry and green after replacing it; constant or wrong-grid alternatives
  fail the stated checks.
- **OT01.3:** Strengthen the existing adopted-seek case: actual EncodeRuns
  reports live starts 4.75 and 5.25 for video #1 and audio #2 while their
  published starts both remain 4. Preserve existing original-input owner,
  physical-file, clock, delivery, replay-range and prior/current seek
  assertions. The old published-for-live alternative and mutation must fail
  the new literal diagnostic check; the real geometry must pass. The log
  captures the actual encoder-run owner's statement, not a real encoding.
- **OT01.4:** Preserve all other test assertions by diff and require normal
  proxy CI. Record the 20 selected names, the two project torrent guards,
  exact local dependency/runtime evidence and elapsed bound before any
  focused local run. The full delivery file is CI-only: two other tests
  start an actual FFmpeg cache probe and listen on loopback, respectively.
  Independently review the four named mutation controls and the test/fixture
  commit split.

No production code, contract, dependency, shared fixture, guard or workflow
change; no canonical product requirement, new runtime field, or live-field
test. This change is confined to fixture geometry and existing observations
of production behavior; a Home Assistant playback would not exercise the
artificial divergent-grid and fault stimulus or prove the absence of these
test doubles. No product entry point or real torrent is run here.
This proposal specifies a harness change only, not the closure of #629.
