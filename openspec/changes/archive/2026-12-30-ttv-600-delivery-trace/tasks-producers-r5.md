# R5 proxy owner acceptance tests

## Scope and risk

High risk: authenticated native report intake, ViewerStores and viewer intents
(AC-2, R5.6); native response header dispatch (AC-2, R5.7); the format
disposition recorded by SegmentServing (AC-2, R5.8); SourceWaitTrace HTTP
begin and completion through shared replay (AC-4/AC-5, R5.9). Tests are in
`test/no-torrent/delivery-trace-producers.test.js`. Browser clock, the
contract's other replay negatives, and deployment are covered separately.
No additions to transport, viewer or serving product behavior are required
to close the four already-correct observation controls.

## Levels and commands

Use the actual route, native callback, packed replica, and report/serving
owners with guarded local fixtures and an injected diagnostic clock. Check
`timeout 15s node scripts/check-tests-start-no-torrent.mjs` first; then run
`timeout --kill-after=1s 7s node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-reporter=spec test/no-torrent/delivery-trace-producers.test.js`
on Node 24.22.2 and npm 11.19.1. Lint only the touched test file. The full CI
pass/fail command is `npm test`; no local torrent, browser, or end-to-end run.

## Cases

- Authenticated report with a usable demand list and no independent trace
  opt-in must still affect the viewer owner exactly once but produce no
  delivery facts. Established opt-in with current viewer produces the exact
  report receipt and admission, with no inherited request scope even after
  another action/revision/generation on the same native lane. A second
  authenticated viewer using the same source, and a replacement lane and
  seek after the traced lane closes, remain untraced without their own opt-in.
- Compare actual source/file ownership independently at report intake:
  selected source/file succeeds; another source with the same file number
  is refused as wrong-source; same source with another file is refused as
  wrong-file. The typed refusal does not reinterpret the existing product
  report callback as a successful named-output admission.
- At entry to the real native header callback, the dispatch is already
  observable on the exact response occurrence and counts the encoded UTF-8
  bytes, including a non-ASCII header. The successful native return is a
  separate downstream observation and cannot be present at that entry cut.
- The actual serving read and format judge independently control whole,
  servable-but-short and non-servable short verdicts. The typed observation
  separates the latter two causes while keeping successful response versus
  hold/recheck observable from the product.
- Replay the actual timed HTTP begin, local EOF and enclosing terminal for
  the current request. At the closed cut expect one measured interval and
  equal sum/union with no unresolved start. At the earlier open cut a
  concurrent real native control reply bounds the remote prefix without
  claiming a media reply; the media interval end and duration stay unknown.

## Rules and exit

Keep changed tests marked TODO with their ACs. The R4 control must fail
trace-off silence and closed replay on their named assertions (not setup or
validation), and pass the exact reason, header and positive intake controls.
The independent mutation pass must reject zero header size, header observation
after native dispatch, folded judgment reasons and generic report refusal.
Bound blocking fixtures and use owner events, not real sleeps. The test commit
contains no product changes; send an all-marker removal patch to the coordinator.
