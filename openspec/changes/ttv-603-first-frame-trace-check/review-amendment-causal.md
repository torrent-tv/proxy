# #603 review amendment — causal evidence and cuts

The following narrows the existing graph and as-of contract to the material
review findings. No change to the forecast, release, existing producer or
focused replay semantics. Tests use exact scoped evidence and independent
expected outcomes.

1. **Publication order is not physical sequence.** An observation published
   after a cut may assert the same earlier owner sequence/slot or an earlier
   effective mark. It can produce a retrospective conflicting-slot finding
   but cannot add, replace or invalidate a prior cut's already admissible
   evidence. When publication/visibility at the cut is actually witnessed,
   classify conflicts within that frozen prefix normally. An ambiguous
   publication time/order remains unknown, not retrospective certainty
   imported into an earlier prefix. Use same-source physical order where
   a source actually records observation order, never line order across
   files. Re-run the exact cut with a newly published conflicting earlier
   slot and with the later record removed; compare all cut facts and
   diagnostics.
2. **Admit only exact positive owner history.** A browser observation may
   admit the exact matching proxy prefix; worker or relay records require
   their actual current positive receipt/IPC/signal proof tying owner,
   incarnation, scope and observation sequence to the admitted chain.
   No owner watermark from a generic witness, negative receipt, failed
   dispatch, old generation or unrelated manifest assertion. If a valid
   match is known only retrospectively, preserve it only in the actual
   graph, not the prior cut. Current consumer, attempt, seek identity,
   generation/revision and request must all match the scoped event.
   Old work may be retained by explicit current attachment or cache
   proof, never a reused string or historical terminal alone.
3. **Order is not optional when established.** Reject a cross-owner
   predecessor relationship whose validated causal/clock bounds make it
   physically impossible. A uniquely identified same-owner predecessor
   whose required completion occurs strictly later than its successor is
   invalid-sequence/order evidence even without a browser receipt bracket.
   Report `invalid-order` or the more precise existing diagnostic;
   unverifiable unrelated clocks are unknown rather than directly
   subtracted. Before trusting an end-state result, check the exact due
   operation's missing terminal/dependency/resource; an action terminal
   (success, cancelled or failed) cannot erase an unaccounted due job.
4. **Work and occupancy.** Reject a purported opening-service sample whose
   active interval includes a witnessed paused/suspended period without
   measured active-service accounting, or whose cumulative quantity
   decreases in the same counter epoch. A real epoch reset/discontinuity
   starts new evidence; do not merge earlier and new occupancy duration
   or counters into a single resource interval/union. Missing identity,
   authority, participant links or full compatible brackets leave the
   corresponding quantity/service unknown. A jobless copy busy-period
   service sample with incomplete exact same-owner/resource participant
   proof may remain an unavailable observation/diagnostic, but no numeric
   sample or duration from it can leak into an earlier cut's
   `physical.resources` aggregate. Later participant completion must not
   upgrade a prior cut.
5. **Graph classification.** A witnessed envelope relation remains
   `kind: envelope` over exact linked evidence; never convert it into a
   causal dependency, resource service or extra critical-path time. Keep
   actual causal edge identities and separate envelope/alias evidence.
   For resource/sample/missing-edge diagnostics use exact owner/action/
   operation identities and source locators, not timestamp proximity.
6. **Actual changed evidence and coverage.** A state sequence A→B→A
   contains three observations and two genuine changes even if the last
   value previously occurred. Only consecutive semantically unchanged
   samples are repeat polls; global distinct-value dedup must not drop
   the return to A. Terminal cuts include all now-due missing operation
   and edge diagnostics in their own `facts`. At-cut integration is
   calculated from the prefix-admitted operation dependencies/paths, not
   the full graph's later successful resolution. Retrospective critical
   path and coverage remain separate.
7. **Bounded failure is visible.** A critical-path or graph traversal
   exhaustion must be reported with `limit-exceeded` and CLI exit 2.
   If a diagnostic is produced when reconstructing the path, it must
   be in the finally emitted machine report and verdict (including the
   affected action/cut); do not snapshot diagnostics before that
   derivation finishes. Exercise the exact exhaustion path; no partial
   path gets a complete verdict.

These corrections are confined to the stated findings and protected tests.
The pre-existing independent activation, quantity and interval fixtures,
cross-clock alternatives, no-double-counting and #601 completion gate
remain in force.

Final material mutation controls are the two reviewed exact comparisons:

- The opening-proxy link witnesses 7, 12, 16 and 24 retain their exact
  endpoint pairs and `kind: envelope`; no dependency edge from those
  locators. A generic assertion that some other envelope edge exists is
  insufficient.
- At browser cut sequence 10 in the protected shared copy fixture,
  `physical.resources[].samples` must not contain the measured copy-device
  busy-period rate (10,000 bytes/s) with just the header-copy participant
  and proxy sequences 7/8. Retrospective sample correctly includes both
  participants with the late proxy sequence 10. Assert both views; this
  is a resource-sample control, not just another job-operation service
  assertion.
