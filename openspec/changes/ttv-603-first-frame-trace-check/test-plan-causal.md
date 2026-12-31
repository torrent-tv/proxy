# Causal and as-of test plan (#603, AC2–4)

## Scope and risk

- `scripts/check-first-frame-trace.mjs` and its private
  `scripts/first-frame-trace/` graph, resource, observation and verdict
  modules: check the command's report against hand-calculated facts and
  witnessed locators in `test/no-torrent/first-frame-trace-causal.test.js`.
  The inputs use released `contract-v0.18.0` trace records. Fixtures and
  source mappings live in `test/no-torrent/fixtures/first-frame-trace/causal/`.
- High risk: causal identity and edge direction, lifecycle/terminal,
  resource overlap and service scope, clock conversion, as-of publication,
  suffix stability and verdict axes. These are separately exercised below.
- Out of scope here: independent 179-row inventory completeness, manifest
  boundary/limit fuzzing, archive/legacy mapping, and published package
  contents (other tests in this change); predictor, player, live capture,
  current opening/delivery replay behavior, and #601 producers are not
  dependencies of these checks. AC5 is the separate published field gate.

## Levels and commands

Integration at the local command boundary, with independent synthetic clocks
and a small sanitized retained excerpt as files (AC2, causal AC3, AC4). It
exercises the actual intake and report projection together; a unit-only test
would miss future-record leaks across those stages. No test starts a player,
network, proxy server, torrent, worker, or encoder.

```sh
node scripts/check-tests-start-no-torrent.mjs
timeout 25s node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/first-frame-trace-causal.test.js
```

Full pass/fail: `npm test` (`scripts/check.sh test` in required CI). The full
suite is left to required CI, not repeated locally. No end-to-end live test
is part of this test-writer handoff.

## Cases and independent oracles

| AC | Witnessed inputs varied | Expected reconstruction |
| --- | --- | --- |
| 2 | Serial local work, with containing envelope and a parallel independent operation | 2 s + 5 s + 1 s = 8 s; an incidental predecessor is not inferred, and envelope time is not added. |
| 2 | Two unequal effective measured episodes on one resource, with sample IDs, workload and brackets | 1 media second at 1× and 9 at 3× give 2.5 media seconds per elapsed second, not arithmetic mean 2×; queue/suspension is not active service. |
| 2 | Shared media link with audio released at 1 s and picture at 10 s; reverse order and absent/late audio as separate cases | One second transfer each, second completion at 11 s in either ordering; absent audio is not inventively scheduled. |
| 2, 3 | Exact 2 s transfer -> 1 s parse; wrong owner/op/scope, missing proof, same-time neighbor | 3 s covered by the ordered intervals, not a joined edge without exact witness. Delete proof without erasing the required operation. |
| 2 | #262 audit V0:385,389,392,394,409,437: parser, init and media application intervals with overlaps | 72.7 ms raw, 45.6 ms union; neither is pure processor service and nested time is not added. |
| 2 | Distinct owner clock offsets, request-matched round-trip bounds, same-clock exact finish, overlapping alternatives, and unequal/unknown epochs | Preserve possible-last branches and feasible bounds, not a fabricated offset point. Only an independent constraint can rule out a branch. |
| 2, 3 | Shared or pre-existing job; attach/detach/satisfy, claims, resource/epoch and two viewers | Keep the one physical job and uninterrupted current demand; do not infer cache from a pending join or lend its service across owners. Unproved pre-window history is a gap. |
| 2, 3 | Exact current generation/selection vs stale selection, pause/suspend/resume and old revision, cancellation/retry; buffered/unbuffered seek | Only the witnessed current scope satisfies the dependent; retries retain the original action origin; stale completion cannot win. A prepared target is not a request/reload; absent target proof is not equivalent to a retained buffer. |
| 3 | Equal repeat of the same record vs second duplicate counter; decreasing cumulative counter; missing unit and resource; invalid ordering/cycle; missing terminal and capture boundary | Repeat is idempotent; precise diagnostic for each contradiction. Remove links or ends independently of stream closure; full sequence does not imply semantic completion. |
| 4 | Same-cut suffix removal and mutation: valid late replacement, duplicate/conflict, remote receipt, backdated frame; same-time observations and one-second boundary | Entire earlier cut, not only estimate, is invariant. Later records can change retrospective conclusion; terminal remains unavailable before observation. |
| 4 | Real #600 send 288 / focused cut 289 / receipt 305, proxy accept 21 / prepare 26; frame record seq 2194 | No admitted remote acceptance at cut 289; compare cut with deleted/altered/duplicate never-yet-visible remote evidence. Physical frame 43809.7 ms != observation 43851.9 ms. |
| 4 | Explicit failure and explicitly unavailable measurement vs missing required stage/terminal | Playback failure and evidence incompleteness are separate; an unavailable number cannot become zero or calculation success. |

Other bounded values: zero is an observed value, not a default; collection
and safety limits are covered by the independent input tests. #601-only
subtitle veto, debounce, paint, and estimator decisions are not forged as
current typed evidence. Released scope/target facts and explicit pre-release
absence exercise the complementary negative checks until the field gate.

## Rules and red-at-baseline exit

Use deterministic tapes and per-test temporary files; no sleeps, live clocks
or external services. The subprocess and test are bounded. Validate fixture
record shape against the released contract before invoking the checker
(except the isolated schema mutation being tested). The baseline has no
checker: report/field assertions first expose missing AC behavior, not an
unhandled import exception. A fixture-validation or runner failure is not an
AC red. New tests are committed with `todo` and external unmark-only patch;
targeted green and mutation results follow the implementation.

## Review regressions (AC2–4)

The scope remains the offline report; focused producer replays, input limits,
forecast, live playback and the #601 field gate are unchanged. The high-risk
prefix tests compare a positive exact admission with controlled omissions or
mismatches. All use the bounded integration runner above and wire-valid files.

| AC | Independent timeline or single changed input | Required result |
| --- | --- | --- |
| 3, 4 | An action terminal at 180 published at 200, then a different outcome for the same slot published at 260 | Compare all facts and diagnostics of the 200 terminal cut with and without the later assertion. The conflicting slot is visible retrospectively, not at 200. |
| 4 | Browser dispatch and plan receive bracket a proxy IPC exchange and matching relay Signal lease. Vary receipt polarity, request and owner lineage independently; give each remote owner a record above its acknowledged sequence. | No worker/relay physical proof before a positive receipt, none for a rejection or wrong lineage, and only the exact prefix after positive receipt. The actual graph can still retain later witnessed records. |
| 2, 3 | Far job completion bounded to 3300–3400 ms with a browser-aligned join at 3200 ms; same-owner earlier join with no browser clock bracket; remove only cross-clock alignment as a control. | Reject impossible predecessor edges by exact link locator; no invalid-order inference solely from unrelated clocks. |
| 2, 3 | Opening service interval includes an observed 20 ms pause; a subsequent same-epoch cumulative reading falls; measured activity on one resource is separated by a witnessed clock discontinuity. | No numeric unaccounted paused service or decreasing cumulative sample. Distinct resource epochs use their own unions, not a combined time. |
| 2, 3, 4 | Completed parsed delivery depends on the exact current transfer; separately vary attempt, consumer, seek and request. Terminal success/cancellation/failure with the same due, unterminated operation, and a separate successful terminal with a missing parse predecessor. | Wrong scoped predecessor stays out of current causal coverage; terminal cuts retain the exact due condition rather than trusting playback outcome. |
| 2, 4 | Two known scoped completed jobs with a witnessed causal link only after the admitted prefix; a separate exact envelope relation alongside real dependency evidence. | At-cut integration reflects the missing edge, while the actual path can acquire it. Envelope endpoints and source locator stay containment, not service or a critical edge. |
| 4 | In one scope state A, a second poll of A, state B, then state A again and a second poll of A. | The three witnessed observations and both transitions remain; the duplicate polls create no evidence-change cut. |
| 4 | One exact same-owner copy participant is in the admitted 90 ms prefix, a second is only retrospectively known. | No numeric early service/rate or duration from the jobless sample in physical resource aggregation; the true 900 bytes / 90 ms is recovered only with both exact participants retrospectively. |
| 3, 4 | Validate a small reachable path under the normal bound, then exhaust that same critical-path traversal with `--max-traversal 1`, not oversized input. | Final report and affected action/cut include the traversal diagnostic; exit 2 and no complete verdict from the truncated graph. |

These regression assertions are red on the protected checker-free baseline
only after validating every fixture's released trace records. The actual
behavior and mutation checks require the checker and are separate from this
bounded baseline run; `npm test` remains the full required CI exit.

## Final known acceptance guards

Scope and risk stay at the high-risk offline identity, local ordering and
publication boundaries. Retain the associated positive controls, existing
cross-clock and retained-attachment checks, and the published #601 gate.
No new producer, inventory injection seam or live path is part of this check.

| AC | Independent controlled input | Expected result |
| --- | --- | --- |
| 2, 3 | Keep the current picture parse dispatch and its exact transfer; separately supply a successful parse terminal with just an old attempt, consumer or seek ID. Revision, generation and request are unchanged. Compare with the exact current completion. | The current B8.v occurrence remains required and incomplete, with a logging gap naming that row and current scope. A rejected edge alone is insufficient. |
| 2 | Two completed upstream jobs and their common successor belong to one continuous proxy owner stream, with no browser-clock bounds. Both exact dependency links survive; the owner's local ends are 1040 and 1050. | The later finish alone is the actual last predecessor of the join. The earlier edge is not critical and the pair is not an unresolved alternative. |
| 3, 4 | An ordinary job start with an exact action attachment has only `at: 200`. At publication 260 a copy with a different resource claims the same observed mark and owner slot. Compare the terminal cut at 230 with and without that suffix. | The original observation and all its cut facts remain identical at 230. The retrospective report names the conflicting slot. |

Run these checks at the bounded CLI integration level using the same commands
above. Keep all records wire-valid and independently vary only the named
coordinate, finish order input or publication conflict. There is no tie or
epoch change in the strict recency control. On the protected checker-free
baseline each TODO reaches its expected missing-CLI assertion after fixture
validation. Required CI retains the full `npm test` exit.
