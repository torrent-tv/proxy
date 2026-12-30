# Proxy producer mutation follow-up

Supplement to [the original test plan](tasks.md), using the same issue,
dictionary, and clarification of which B4 observations own a request.

## Scope and risk

- High risk, AC-1: real allocation route, ViewerRequests, viewer seek and
  OutputCatalog: immutable accepted locator, delayed current seek consumption,
  refusal before placement, output lifetime and audio representation.
- High risk, AC-2/5: real SegmentServing, SegmentStore and HTTP observation
  hooks: direct and forwarded identity, exact publication and derivation,
  retry and close, measured HTTP interval and bounded evidence.
- High risk, AC-2/5: actual RTC forwarding and native dispatch callbacks with a
  fake channel, actual ViewerStores reader/writer, and the progress HTTP
  serializer. Compare stage, attempts, admission, EOF, backlog and release to
  real fake-edge events; distinguish scoped reports from anonymous traffic.
- Contract decoder and cut reducer unit tests are separate. Browser facts
  remain browser-owned; no local e2e, deployment, live torrent, or native
  air-time claim. The field checks in the original plan still apply.

## Levels and commands

Integration uses actual guarded route/stores with Fastify injection or a
loopback-only listener for an actual socket close, and direct fake native
channel callbacks. No composition root or swarm is used. First run
`timeout 15s node scripts/check-tests-start-no-torrent.mjs`, then
`timeout --kill-after=2s 7s node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/delivery-trace-producers.test.js`.
Tests that await a pending owner callback have explicit runner bounds, not
sleeps. The complete CI pass/fail command remains `npm test`.

## Producer cases

- AC-1 (P02, P15, P16): start on adopted A, delay actual placement, adopt B,
  and verify the new consumed position is owned by B without moving the
  accepted A request to B. Resolve exact prior adoption rather than accepting
  any ref. Compare admission refusal and empty/one distinct audio-track
  branch (absent, muxed, separate) to real placement/response. Reusing a live
  object preserves its lifetime; replacing the object at a reusable address
  does not.
- AC-2/5 (P17–21, P23–26, P36, P41, X13): compare correct seek/request/method/
  address and active native lifetime to wrong seek, no forwarding metadata,
  disagreement with the native scope, wrong route, and overlapping same-ID
  lifetimes. Verify body/status unchanged and absence of a false owner proof.
  Wrong fragment index and unrelated or retired output wake cannot certify
  release; genuine publication resolves a concrete earlier edge. Concurrent
  derive under separate scopes cannot claim another generation's work as
  same-generation proof. Compare response close vs finish and retryable 503
  vs success, with independently advanced owner clock.
- AC-2/5 (P27–34, P37–38, P40, X10–12, C19): true vs false native admission,
  independently recorded staged bytes and queue gauge, logical body vs native
  frame lengths, low-water wake vs nonzero callback vs abort, final marker
  dispatch before native callback, and no-success on an interrupted transfer.
  Real progress serialization and actual coalesced envelope use different
  owners; old-seek and foreign/anonymous envelope traffic never gain current
  report scope. Compare on to ordinary off/unscoped traffic, different native
  lanes on an actual association and suppression of an own log upload.
  Drive native send bursts and repeated real route/store wakes to exercise
  sample and per-request caps, without invented samples or added timers.

## Rules and exit

Original tests remain marked and preserved except where an assertion is
strengthened. New tests must reach the actual control response or owner
callback on the old baseline and fail on absent or incorrect evidence for the
marked criterion. A separate mutation stage verifies the amended coverage
against implementation. P35 is equivalent on its actual caller; replay-only
P12 belongs with the separately tested reducer. No guarded local run replaces
the full CI command or field evidence.
