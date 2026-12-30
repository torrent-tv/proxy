# Proxy shared contract and replay: round-two acceptance checks

## Scope and risk

This supplements `tasks.md` for `delivery-trace.test.js` and
`delivery-trace-replay.test.js`. Writer and validator tests cover the shared
envelope, delivery dictionary, and published package entry points. Replay and
offline reader tests cover the causal prefix, native occurrence and lane joins,
logical attempts, counters, clocks, page append and current ranges, and the
reader's result and process exit. These are high-risk proof boundaries: cover
valid witnesses, one-field conflicts, absence, and late or reused witnesses.
Proxy producer count/cap and live application boundaries are tested separately.
No native connection, real media, browser, service, or deployed host is needed.

## Levels and exact commands

- Unit and CLI integration (AC-1 through AC-5):
  `timeout --kill-after=2s 7s node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-reporter=spec test/no-torrent/delivery-trace.test.js test/no-torrent/delivery-trace-replay.test.js`.
- The CLI integration uses the shipped script in a guarded Node subprocess with
  temporary plain/wrapped NDJSON files and no network. The process and the parent
  test have fixed backstops, not sleeps.
- Application integration and the Home Assistant field check remain in the
  primary plan.

## Cases and oracle

- AC-1/2/5: A valid write returns its exact sink object and only that object.
  Compare observed zero and absent state. Invalid, lost, and post-close writes
  cannot expose a valid predecessor. Compare actual response outcome status
  100/503/599 to invalid limits, fractional status, abort and serialize begin.
  Position adoption need not dispatch, but request owners need their locator.
  Exact body identity, explicit missing identity, endpoint role and lane,
  pending-unknown init size, and typed final versus anonymous counters.
- AC-2/5: Native dispatch, intake, final send-dispatch, proven receive and
  semantic loader acceptance are separately supplied. Vary each immutable
  scope coordinate and request, wire, owner/ref operation/phase/sequence, order
  and endpoint routing; report admitted prefix boundary and exact pair witnesses.
  Cover distinct up/down aliases, a genuinely conflicting admitted lane and a
  later same-owner lane witness that does not affect an earlier cut. Compare
  future proxy-only init against an explicitly witnessed earlier page-held init
  and missing, wrong or proxy-only retention evidence. Preserve physical arrival
  without logical completion for provisional and refused/late attempts.
- AC-3: Exact current MAIN clock consumed by audio versus wrong CC and not yet
  consumed. Append queue/execute/ack and exact range fragments prove a buffer;
  range-only cannot complete the path. Change execution retry, omit one snapshot
  slice, fail the same execution before updateend, remove ranges, and retire
  the buffer. Retain only as-observed ranges and report missing evidence.
- AC-4: Mixed append queue/dispatch/ack, a later publication distinct from
  captured ack, and a second overlapping append; compare exact projections and
  independent sum/union. A scoped counter key distinguishes different
  representations and directions; a conflicting scope or loss in its stream
  prevents a complete delta. Explicit native internals remain unavailable
  rather than being counted as processor time or unexplained required loss.
- AC-5: Original input before any canonical action, linked original action,
  and changed/missing/later link and conflicting generations; expected exact
  selector, causal cut, and structured gaps. Compare the module and CLI result
  for reordering, final line without newline, actual missing witness, file role,
  capped input and invalid selector. Verify both package manifests and the
  contract's explicit replay export.

## Rules and exit

Run the static no-torrent guard first. Use only owner-authored synthetic facts
with fixed clocks and names; missing-row adversaries remove or change an
otherwise valid observed fact, not its expected result. Each new TODO fails
on the frozen baseline for the acceptance behaviour in its assertion: the
new records/API/package or offline CLI are not yet present; absence is asserted
directly, not via a missing import. Existing historical arithmetic cases keep
their distinct measurements. The complete pass/fail command is `npm test` in
required project CI. An independent mutation pass verifies the resulting tests.
