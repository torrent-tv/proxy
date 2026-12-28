# Tasks for torrent-tv/meta#264

## 1. Specify the paired response

- [x] 1.1 Test writer records the plan and adds pending criteria tests under `test/no-torrent`. Use the source files, statistics and progress route fakes plus the viewer forecast fakes. Capture pre-change failures in a guarded RED check.
- [x] 1.2 Cover the same action across file, pending statistics, worker response and progress, including malformed scope, viewer replacement, stale generation and lost output (acceptance criterion 1).
- [x] 1.3 Assert the original clock marks for fresh, retained and missing captures, serialized progress size and unchanged refusal paths (criterion 2). Keep fragment support separate from first-frame time (criterion 3).

## 2. Implement the contract

- [x] 2.1 Implement the scope projection in `ViewerRequests`, wire the three routes and log state changes. Preserve input provenance, measurement ownership and generation checks.
- [x] 2.2 Document the exact query and response in `docs/browser-proxy-contract.md`. Update `docs/first-frame-wait-model.md`, affected layout and diagrams, and add the proxy changeset. Remove pending test markers.

Implementation evidence: the guarded test writer recorded 15 expected RED cases. The implementation and six neighboring suites passed 83 tests. A first independent mutation pass recorded 38 killed and one equivalent. After review, two new guarded RED tests reproduced terminal picture and soundtrack failures during deferred progress reads; the corrected run of the frame and manager suites passed all 35 tests. The final independent mutation pass recorded 44 killed, one equivalent and no surviving mutant. Required CI, review, publication and paired installation remain as follow-up below.

## Workflow follow-up

- Archive with the implementation, tests and changeset in one atomic commit. Require guarded GitHub `Required checks` and reviewer approval before rebase merge.
- Record the published proxy version, add-on dependency update, release and installed add-on and proxy versions from Home Assistant on the issue (criterion 4). Pass the installed versions to the server release coordinator.

## Test plan: proxy (AC-1–3)

### Scope and risk

- High risk: `ViewerRequests.js` and the file, statistics and progress GET handlers. Exercise their real composed paths in `test/no-torrent/frame-forecast-routes.test.js`, with a real viewer, fake source metadata and held statistics; use the existing waiting viewer scene for the real progress calculation. The clock marks and result on the wire, not a particular private helper, are the contract.
- `docs/browser-proxy-contract.md`, `docs/first-frame-wait-model.md`, layout and diagrams are checked against the tested wire contract during review. The paired page's rendering and asymmetric age calculation belong to the server tests. The existing continuity scheduler, subtitle and joint-fragment scenario tests remain in scope for the full check but are not changed by this transport-only test plan. No torrent, encoder subprocess, external peer or production host is needed by these automated cases.

### Levels and commands

Integration through the three real route handlers and `ViewerRequests`, with a plain-value reply capturing the JSON written. Before the run: `node scripts/check-tests-start-no-torrent.mjs`; focused: `timeout 60s node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/frame-forecast-routes.test.js`. The existing test fixtures exercise proxy computations and the full pass/fail command is `npm test` in GitHub Required checks (not a local full-suite run). AC-4 is release and installation evidence, not an automated proxy test; use the paired installed versions and muted synthetic observations specified above. No real torrent is started for these tests.

### Cases

- AC-1: for one selected file, eligible file and source replies carry the same endpoint, action and generation with distinct request orders; each pending branch (no metadata object and pending worker result) explicitly names absent evidence, and a complete worker answer preserves its facts. An unscoped listing does not select a file; non-video and wrong-file entries do not become available evidence. Malformed action/revision/order, zero and safe-integer limits; a valid request is the positive control. Replaced viewer while metadata/statistics are held, even with identical consumer ID and selection; old evidence cannot become available to the replacement. Active progress carries the actual file scope and request order, duplicate order is unchanged, and an unavailable progress stub explicitly clears its contribution. Old source replies retain their original order and phase instead of masquerading as active answers; the page owns ordering, clearing, reconnect, cancellation and countdown. A seek or lost output during the pending progress read must retain the existing refusal, never deliver a forecast for the replacement.
- AC-2: valid file-list capture ordered inside its transport interval; worker capture uses both original boundaries and owner epoch; pending/invalid worker capture has no invented timestamp; retained active delay preserves the distinction between the original evidence and its new statement time, then the received body length is reported as actually written. Tests use controlled clock and sent body; no independent-clock subtraction at the proxy.
- AC-3: component delays and fragment values remain separate, even when finite; proxy response never states a full numeric first-frame point. A pending result still returns an explicit reason. Existing `readiness-completion-support.test.js` checks joint observations and their independent non-blocking log; the paired browser's point/overlay checks exercise full completion.

### Rules and exit

Every added test is marked `todo` with the AC; baseline red should be a missing `frameForecast` or missing required timing in a scoped answer, not a failing test setup. Negative cases pair an admissible control with changed input or state. Existing response refusal tests run unchanged; new tests do not prescribe a private projection function or require a real timer. Deferred promises release explicitly, operations have a bounded test timeout. No generated scenes are used. The coordinator records the exact red count, checks and installation evidence; the independent mutation pass follows implementation. Full `npm test` runs under guarded CI as required.
