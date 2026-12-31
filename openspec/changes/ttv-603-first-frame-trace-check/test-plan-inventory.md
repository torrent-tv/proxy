# Test plan: inventory, intake and coverage

Issue torrent-tv/meta#603, AC1, AC3 (intake and capture) and AC4 (coverage).
The checker is a black-box CLI. Retain the literal oracle independently of it.

## Scope and risk

- `scripts/check-first-frame-trace.mjs`, its private input/capture readers
  and `scripts/first-frame-trace/inventory.js`, activation, and coverage:
  `test/no-torrent/first-frame-trace-inventory.test.js`.
- High risk: omission of an entire operation, conflation of historic
  contexts/retirements, false acceptance of blocked producer paths, capture
  admission/closure, unsafe input, and falsely favorable coverage. Exercise
  both path and disposition independently of event presence.
- Existing opening and delivery replays and their public wire registries
  are precedents and controls, not replacement expectation logic. Detailed
  causal, actual endpoint, physical work, and as-of-cut work lives in the
  other offline suites. No #601 private fixture or live data; installed
  cross-component evidence belongs to the AC5 field gate.

## Level and runner

CLI integration using fixed published wire fixtures. `node:test` runs the
child with the same torrent refusal preload; all reads use per-test temporary
files. No application, player, peer, encoder, server or network is started.

```sh
node scripts/check-tests-start-no-torrent.mjs
timeout 30 node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/first-frame-trace-inventory.test.js
```

Project exit is `npm test` through the proxy required CI checks.

## Cases

| Claim | Varied input and independent expectation |
|---|---|
| AC1 historical baseline | Compare all 179 contextual tuples against the pinned audit and assigned issue census. Compare the 62 opening and 37 live delivery IDs against their released registries; preserve both B4 contexts, 178 distinct raw IDs, both retirements and 117 historical W rows. The independent activation matrix supplies each row’s boundary, unique positive/historical and exclusion case IDs, and the witness/control pair. |
| AC1 independent activation | Distinguish torrent file read and parse from magnet registration, automatic single-file from playlist choice, source/connection setup from proved completion, unbuffered seek reporting from allocation positioning, selected separate audio/HLS from nonselected tracks, current retirement from legacy compatibility. Keep branch-unknown distinct from proven exclusion. |
| AC1 deletion control | Independently adopted parsed source survives deletion of the browser file-read start, end and work lines. Renumber contiguous browser records and independently close both streams. The whole operation is still required; locate the gap at the surviving adoption. |
| AC1 ownership and release | A schema-valid but unregistered emitted process is not off path. An unknown record and retired SessionRetry cannot fill live evidence. On the planning-era releases a required #601 seek report remains unavailable as evidence, not a pass and not supplied by B4.alloc or a scenario claim. |
| AC3 file syntax and privacy | Manifest, line and marker malformed JSON, invalid UTF-8, future versions, wrong file-role owner, unknown event, prohibited payload/field names, duplicate identity conflict, regular files only and one paired selector. Keep rejected raw text, paths to media, credentials and torrent identifiers out of reports and stderr. |
| AC3 capture | Exact begin/end, missing beginning, dropped tail, sequence hole, empty named owner, partial source, missing window bounds, and a live owner with witnessed bounds but no invented stream end. Serialize as NDJSON, literal marker and JSON sink marker; preserve physical line; canonicalize out-of-order owner sequences and treat exact repeated records as idempotent. |
| AC3 bounds | Zero, one, fractional, over-safe-integer and exact/one-over lowered record limit; single oversized record/line; no successful prefix result on a safety-limit refusal. |
| AC4 coverage | All=179, work=117 on empty and populated input, no density inflation from events or repeat reads, each axis reconciles the denominator, retired stays separate from missing and undecided, and a valid observation does not fabricate measurement, a number, integration or readiness. |
| AC3/AC4 terminal | An explicit outcome remains separate from logging; empty input is incomplete, a malformed record is invalid, an impossible lifecycle is incomplete rather than malformed, a pre-acquisition cancellation is complete with unavailable readiness, and playback failure is returned as an outcome. |

Scenario values not exposed as deterministic case claims (particular ICE
candidate, route retry, exact track/segment, arbitrary released native or
unsupported private decision) require an independent producer witness rather
than an invented setup field. #601 positive acceptance uses subsequently
released producers only. Fixed built-in byte and graph capacities not yet
specified as public numbers are not frozen here; the tests check public
limit status and the released wire limit.

## Rules and exit

Run the offline executable only after static review of its imports and the
repository guard. At the planning pin the command is absent; each TODO
reaches an AC-specific expected exit or JSON contract assertion after local
fixture validation, rather than importing a missing module. The absent
program blocks a finer red observation and no substitute implementation is
loaded. Malformed-input tests assert only diagnostics for a command that
can produce a report; pure flag parsing may instead print safe usage.
After implementation, unmark the same assertions, run the focused replay
and leave the complete `npm test` to required CI. No retries, sleeps,
test-order dependency or files outside the temporary case directory except
the repository's pinned test oracle. Mutation proving is a later,
separate test-writer pass.

## Review regressions

Scope stays at the offline intake, inventory, activation and coverage CLI;
run the same focused command above. Compare published registry membership
and captured owner facts, not an expectation exported by the checker.

| Claim | Review case and independent oracle |
|---|---|
| AC1 reverse and forward mapping | Match nonempty selectors to the pinned opening and delivery row registries (including their exact contextual keys), check the requirement census for an orphan, and retain the real unsupported producer negative control. |
| AC1 independently due stages | Vary the address-payload/local-file/magnet route without the target decoder event. Remove B4 allocation restatement records from an otherwise identical closure with actual B1 allocation and a distinct witnessed position; compare the fixed-position control. A due stage with a begin but no own terminal stays a gap after action failure. |
| AC1 retirement, optional scope, and version block | Use the same old-valid retry edge at contract 0.15.0 and the current retirement pin. Compare absent FrameScope query with an exact query and a reasoned unknown response. Use scope-matched upstream witnesses for blocked #601 readiness (P14), seek report (B4.seek), Render and Visibility; supported #597 Recovery is retained separately. |
| AC3 archived shape and mixed versions | Use exact sanitized #262/#263 excerpts at their original physical lines, with the three archival basename namespaces and paired action selectors. Diagnose all four retained malformed wrappers. Browser, proxy-main and torrent-worker v1 evidence is role-local; v2 stream boundaries with only v1 action evidence still lack typed intent/terminal. Long historical lines and the published retained physical/record sizes remain admissible; a lower caller bound refuses without a prefix pass. |
| AC3 boundary authority and conflicts | Compare an independent window witness and a trimmed/resequenced window with self-reported locators, including a known owner loss alongside intact owners. Reverse disagreeing duplicate records and reject their contested action facts. Restrict exact page and action even when the page coincides. Place invalid UTF-8 inside a valid JSON string; reject it before lossy decoding. Reject a fractional record limit as invalid input, not exhaustion. |
| AC4 coverage | Independently reconcile the baseline 179/117 and every axis of actual applicable obligations. Compare a reasoned unknown and its absent counterpart; logging can improve while measurement and calculation are unavailable. Cuts compare only the edges admitted at their publication, not final edges. |

Fixture corrections: the original positive window's own first/last rows
were not independent evidence; its positive replacement uses genuine
external capture evidence, and the original locators become a negative
case. The retired SessionRetry negative used `dueAt` on `begin`, which was
malformed even in schema 0.15.0. Use the released `queue` timer form so that
only the versioned retirement distinguishes the positive and negative.
As before, focused red checks establish fixture validity and expected
checker behavior; the absent baseline CLI prevents finer behavior-level
red verification. Full retained files stay out of Git and are used in
AC5; the committed excerpts retain exact text/locators only for the
specific parser regressions.

No typed input distinguishes a native debounce from a control-driven seek
in contract 0.18.0, and a generic HLS route does not witness the four-second
prebuffer stall. S0 and C1.4 remain blocked or undecided until their
independent due cues are available; an explicit pre-acquisition cancellation
must not activate them. The public CLI has no injectable inventory. The
forward/reverse registry check and the supported/unsupported producer cases
exercise observable mapping omissions; a positive synthetic orphan cannot
be produced without mutating the production inventory itself.

## Final known acceptance guards

The focused bounded CLI integration runner above also protects two
high-risk intake and activation controls. No production seam is needed.

| Claim | Exact fixture and independent expectation |
|---|---|
| AC1, AC3 allocation | Keep the actual browser B1 allocation dispatch and exact current scope, including its predecessor reference to the browser B4.alloc allocation-seek terminal (server `cdd357b6`, `public/domain/torrent-session.js:819–827` and `public/domain/delivery-trace.js:147`). Delete that whole B4.alloc operation while leaving B1 and the other rows intact; preserve stream completeness. Expect a logging `missing-operation` for B4.alloc located at B1, not a generic predecessor or C2 report. Retain the known fixed-position control and separate B4.seek disposition. |
| AC3 partial capture | Use an explicitly partial browser with a natural begin and matching end/high-water, and a distinct normally closed proxy without loss. Expect a browser-owner `missing-capture-boundary` affecting capture with incomplete logging, while the proxy has no capture gap. |

The focused TODO executions validate the wire and are red on the absent
protected-baseline CLI, not an import or malformed fixture. The full pass/fail
command is `npm test` in required CI. The published #601 gate is unchanged.
