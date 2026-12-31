# Readiness evaluation verdict: supplemental AC-2 test plan

## Scope and risk

The shared validator in `contract/actual-trace.js` owns the readiness observation wire fields. The browser decision can be fatal or can veto a proxy-ready response because of subtitle work. The original observation must survive unchanged without permitting private unbounded values or treating a request as a decision. A single focused contract unit test exercises these schema boundaries. Playback release, estimates, and producer work are covered by the existing task plan and are not changed here.

## Levels and commands

Unit: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/readiness-verdict-contract.test.js`. The test calls only the shared validator with plain records; no network, media process, timer, or torrent client starts. AC-2 covers the new decision field. The existing field procedure covers real logs under AC-5.

## Cases and observable interface

A readiness observation owned by the browser in phase `evaluated` accepts a verdict of `fatal` or `late-veto`, an opaque identifier at the 128-character limit, or an absent verdict for compatibility. It rejects an empty or 129-character value, URLs, paths, whitespace, and values of non-string types. Requested, received, scheduled, woken, released and ended observations are valid without a verdict and reject an added verdict. The supplied record retains its action, revision and request. The test does not alter playback decisions or infer a verdict from a proxy result.

## Rules and exit

Before the implementation, the focused test must fail with `invalid-fields` when validating a `fatal` evaluated readiness observation. Tests use no mutable external state or timers. The required complete pass/fail command remains `npm test` in CI. The no-torrent scan and preload apply to the focused check as well.
