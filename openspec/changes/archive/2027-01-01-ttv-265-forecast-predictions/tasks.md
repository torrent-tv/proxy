- [x] AC1 (proxy/shared implementation): preserve immutable model-cut predictions and exact actual bindings; implement independently derived local/inherited-error report and deterministic fake fixtures.
- [x] AC2 (proxy/shared implementation): validate bounded typed records and cut completeness, preserve unknowns; package offline command, reject invalid/oversize inputs and raw values.
- [x] AC3 (proxy/shared implementation): distinguish retained polls from new cuts, preserve terminal/incomplete outcomes and trace-disabled behavior.
- [x] AC4 (source artifact): document schema and deterministic offline report, include both package changesets and verify the protected proxy/shared fixtures.
- [ ] AC4 (publication): complete CI and review on the folded commit, publish proxy and contract, and establish the exact dependent add-on and server versions. Browser producer integration and independent checks belong to the server change; no field run is required for these ACs.

## Proxy/shared implementation evidence

On the R2 integrated source candidate `bada41c58b635f95fe51157461915abaa6b3243f`, the five guarded test suites passed all 65 tests (zero failures, skips or TODOs) under Node 24.22.2 and npm 11.19.1. The preceding run on the identical protected fixtures with the old source had 63 passes and the expected two failures: loss of the original scoped overflow header, and the exact detached demand's missing cancellation outcome. The independent coordinator mutation gate reported 39/39 killed. No full local suite, Home Assistant connection, real torrent, media or browser ran. The source was rebased onto proxy `311c2729bd2a3c23faddcff8447e041f364627ce` (2.123.6; contract 0.19.0), preserving the tested prediction sources and fixtures. The base release adds the #603 checker helper paths, which remain in the proxy allowlist. The [fixed two-owner report](../../../../docs/forecast-prediction-trace.md#reproduce-a-report-from-fixed-local-evidence) reproduces the serial split and canonical frame comparison offline. These are implementation checks, not publication or field-accuracy evidence.

The R3 review of folded `95c8bd08374b4fe2d976005539f47a6286fe62e0` found seven precise causal gaps. On that exact prior source, the amended 72 protected tests reproduced eight failures (two independently exercising early running references) and 64 passes. The corrected integrated candidate `1777469b654695592e26541b51892ffd1a3c284c` passed all 72 under the same pins and no-torrent guard, with no failures, skips or TODOs. The independent coordinator mutation gate reported 16/16 scoped kills. The corrected implementation is limited to five prediction replay modules and the proxy publisher's optional sample age; the model, #603 checker, and previous overflow/detach controls are unchanged. The released base remains `311c2729bd2a3c23faddcff8447e041f364627ce`; the full hosted CI, review and publication gates still apply.

The R4 amended protected tests reproduced 14 failures on the preceding exact source (66/80 passed), including native final receipt proof, continuity origins with incomplete captures, scoped frame custody and bounded action evidence, exact demanded prerequisite availability, and admitted native job relation/order. Corrected integrated source `36d14e4a53112ffdc371602325a197803424527f` passed all 80. The strengthened real Merge fixture also proves the cancelled and successful demands share the same physical actual, without changing its native producer.

R5 reproduced two failures on that exact source (85/87 passed): separately emitted reader-wait and backpressure/low-water telemetry on the same wire incorrectly rejected a valid native transfer. The isolated late job attachment and same-sequence browser custody dispute controls already passed. Corrected `0a3f8972bbeff316461fbd921936662f49442601` passed all 87 protected tests, including competing native send and contradicted final rejection, under the same pins and guard. Only native sender selection changed in R5.

The compatibility candidate `9ffab19c6aa90f41758f2e0716b5e414201bcd70` integrates those sources over the versioned #601 base `ddab32d65c9a36453661d3356baad9aed21890ba` (proxy 2.123.8; contract 0.20.0), retaining native subtitle-publication validation, successful submission acknowledgement, reconstruction and prior #603 helper allowlists. The guarded focused run passed 96/96 (87 prediction and nine subtitle provenance checks, zero failures, skips or TODOs). Protected file parity and offline package dry runs passed on that base. The documented fixed two-owner report was executed again after native scope/order corrections and reproduced its exact counts and error intervals. No release version has been assigned to this change; CI, exact folded-head review and publication remain pending.

R6 found three mismatches with the saved native RTC and direct HTTP owner records (76/90 passed on the preceding exact source). The repair matches owner-local transfer endpoints, the earlier proven Drain acceptance of an HLS semantic terminal, and the separately aliased direct HTTP begin and exact EOF. Two protected assertion corrections retain the frozen physical-key versus terminal-key distinction and classify contradictory local lane/association claims as `ambiguous`, with no key, outcome or error; the remaining unjoined-peer negatives remain `unmapped`. Corrected source `19c0672c5e43bb1407231a8cd56496bcd85d46ba` passed 99/99 guarded checks (90 prediction plus nine subtitle provenance); the independent coordinator mutation gate reported 23 targeted kills across 25 assertions. The exact R6 test-plan appendix below is retained with these diagnostic clarifications.

After integration on released #603 base `4de91f807a94b5452a84056c5f30614e872e73c3` (proxy 2.123.9; contract 0.20.0), the same bounded guarded command passed 99/99, zero failures, skips or TODOs. All R6 product source paths are byte-identical to the corrected source except the current proxy version in its manifest. The documented two-owner fixture still yields the exact original count and error intervals. No release version has been assigned to this change; CI, exact folded-head review and publication remain pending.

R7 reproduced three explicit contradiction false positives on the preceding exact source (90/93 passed): a different RTC intake pointer, contrary direct HTTP envelope status, and a same-sender failed final hidden by a different traffic value. Corrected source `93be487db51063b50558aa36c0e86dccf52b4ec3` passed 102/102 (93 forecast plus nine subtitle provenance checks), retaining the valid omitted and matching explicit pointer, independently keyed HTTP operations, and independent native telemetry controls. The corrections are limited to native delivery proof validation.

The compatibility candidate `10d535f190089dbb95c169d46ad162fe0d5330d6` integrates that exact source over official #603 checkpoint base `e45988267dd3a4d3a10c14177366e9eb1006ef0f` (proxy 2.123.10; contract 0.21.0). Exporting the unchanged native epoch validator under the prediction alias preserves the newly added checkpoint callers, as well as prior #601 subtitle provenance. The guarded focused run passed 107/107 (93 forecast, nine subtitle and five checkpoint), zero failures, skips or TODOs. No release version has been assigned to this change; CI, exact folded-head review and publication remain pending.

Hosted PR244 check `53176522691` on `5502da2dd0237f1423691e2f5c381cb631ad8236` ran the full repository gate: 12,515 passed, 11 failed, one skipped. All reported failures concerned exact package/export allowlists, the existing forecast-input interception signature, an absent current-custody callback in a partial subtitle observation, or the unchanged contract source-word policy. The revised protected tests extend the exact allowlists and forward the optional observation through the existing real model hook. Production now treats a missing or non-callable current-custody callback as unavailable prediction evidence without disrupting readiness; two comment words changed without runtime effect.

Corrected local source `23d536c79a5b2d125af4423804cfbd3831992486` reproduced the two targeted subtitle failures on the preceding source (0/2), then passed 107/107 bounded focused controls with pinned tools: five exact package/export/policy checks, nine named real forecast-hook/subtitle cases spanning the failed suites, and 93 prediction regressions. All sixteen protected file paths match the amended test commit plus its exact marker patch. The named old integration cases used a verified executable path containing neither FFmpeg nor FFprobe; no media executed. The complete old suites and full pass/fail gate remain hosted CI work. This correction retains the official base `bd098058d293eb1a1b70f82c7d9071fdd491998f` (proxy 2.123.11; contract 0.21.0); fresh exact-head review, hosted CI and release remain pending.

## Contract and offline replay test plan

1. **Scope and risk.** The contract suite exercises `contract/actual-trace.js`
   and `contract/envelope.js` (strict grammar), `contract/forecast-prediction-replay.js`
   (capture integrity, native joining, attribution, clocks, outcomes), and
   `scripts/replay-forecast-predictions.mjs`, `package.json` and
   `contract/package.json` (offline integration and release inclusion).
   False binding, clock mapping, causal allocation, and unbounded input are
   high risk. The package check covers the public exports and allowlists.
   Live proxy/browser emitters are separate tests; the model formula, #603
   checker and actual playback are outside this suite.
2. **Levels and commands.** Run each with the pinned Node version:
   - Unit (AC1–3): `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/forecast-prediction-contract.test.js test/no-torrent/forecast-prediction-replay.test.js`
   - Offline local-file integration and package surface (AC2, AC4):
     `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/forecast-prediction-cli.test.js`
3. **Cases.** Use independent literal owner traces. Check the four variants and
   nested unions, zero vs unknown, typed IDs and bounds, count/ordinal/byte
   edges, cyclic/raw input, service unit/sample provenance, and explicit loss
   rather than a partial record. Vary native opening request, owner, edge,
   generation, seek, output and range dimensions; work jobs need native
   dependencies and corroborating identity; delivery needs the exact terminal
   sequence and handoff, not coordinate equality. Check immutable capture under
   changes to later outcomes, missing/duplicate/conflicting/cyclic rows and
   orphan cuts, repeated retained and running references, and a shared distinct
   actual denominator. Compare exact native time and the independent signed
   clock bracket; mix request, epoch or witness marks, remove a witness and
   place the actual outside it. Check the captured serial service/lane against
   an independently observed prior release (including actual-start skew);
   missing lane/replay semantics preserve unallocated error. Check canonical
   frame vs confirmation, display revision/overlay/deadline, cancellation,
   no-frame and censoring. Exercise stable CLI output under input reorder,
   wrapper/JSON forms, selector types, exit 0/1/2, role and byte/count limits,
   invalid UTF-8 and safe errors. No field run is needed.
4. **Exit.** Tests use fixed clocks or saved marks and temp files. Each marked
   test must fail on the base for its AC's missing validation, report or CLI
   behavior, not an import/syntax/fixture error. Run the static no-torrent guard
   before targeted checks; child invocations inherit that runtime guard and
   have a timeout. The final pass/fail command is `npm test` in CI only; do not
   run the full suite locally.

## Proxy producer integration test plan

1. **Scope and risk.** High risk: `ViewerRequests.js` request ownership, capture
   timing and retained/running lifetimes; `playback-readiness.js` and
   `startup-work.js` real schedule projection; `PlaybackResolution.js` and
   `opening-owner.js` exact demand, Merge lifetime, and bounded trace emission.
   `SourceWaitTrace` admits typed fake requests and the existing contract stream
   serializes the rows. Browser, offline parser/replay, and #603 analysis have
   separate coverage; media, the worker, encoders, and production transport
   cannot run in this fixture.
2. **Level and runner.** AC-1, AC-2 and AC-3: Node integration through real
   progress/forecast, startup-work and Merge owners with deterministic input
   ports and an in-process HTTP inject fixture. After the static torrent check:
   `timeout 10s node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/forecast-prediction-owner.test.js test/no-torrent/forecast-prediction-merge-owner.test.js`
   with pinned Node 24.22.2 and package-lock dependencies. AC-4 publication
   follows the separate contract/report and CI checks.
3. **Cases.** Fresh capture uses the original readiness origin and the later
   model capture mark; preserve finite stage marks and distinct unavailable
   parse/append distributions. A blocked request and repeated retained replies
   reference the proper original readiness run and do not duplicate atoms.
   Materially changed startup work keeps its own cut when continuity remains
   retained. A trace-off control leaves the answer and clock/timer work alone;
   invalid typed admission does not emit a cut. Missing startup evidence is
   explicit, not an empty success. Repeated real reads for two valid demands
   on one pending Merge share one target but require different admitted edges.
   An unavailable/cancelled or differently scoped pass cannot provide the
   old target's successful actual. Exercise the exact maximum Merge edge
   reservations and an unavailable next reservation, plus serializable
   transactions, a dropped atom, the unchanged size cap and source identifier
   exclusion.
4. **Exit.** Each new test is expected to go red on the plan base because
   the required prediction evidence is missing, after control assertions
   establish the real route/model/owner state: no cut, original result reference,
   exact Merge binding, or submitted atom exists yet. No sleeps, real torrent,
   browser, media playback, or network listener. Full `npm test` belongs to
   the required CI check only and never runs locally for this issue.

## Proxy protected test plan: independent causal controls

1. **Scope and risk.** Extend the contract validator/submission, replay,
   standalone sanitized-input reader, and native proxy owner tests above.
   High risk is false completion or attribution, implicit loss, trace-off cost,
   and release-boundary parsing. Playback/model equations, #601 generation of
   clock evidence, #603 analysis, browser production and real media are out
   of scope.
2. **Levels and commands.** With pinned Node 24.22.2 and npm 11.19.1, after the
   static no-torrent check:
   - Unit (AC1–3): `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/forecast-prediction-contract.test.js test/no-torrent/forecast-prediction-replay.test.js`
   - Guarded local-file integration (AC2/4): `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/forecast-prediction-cli.test.js`
   - In-process real-owner integration (AC1–3): `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/forecast-prediction-owner.test.js test/no-torrent/forecast-prediction-merge-owner.test.js`
3. **Cases.** Hold native custody valid while independently varying admitted
   calculation/actual seek and typed generation, request clock, alias under
   distinct demands, exact delivery terminal outcome, same-action reference,
   and pre-cut versus post-cut admission. Replay a successful physical Merge
   with both a satisfied demand and an exact stale detach, without counting or
   scoring the detached demand as success. Compare serial dependency, resource
   and fixed-floor availability that win independently; then remove exact
   lane custody/grant or prerequisite evidence, substitute parallel policy
   and a post-capture rate sample, and keep unresolved ancestry out of earliest
   attribution. Distinguish stream gaps within a transaction from later gaps,
   require all eight distinct browser operations, join revision and canonical
   frame once, and diagnose rendered deadline inconsistency without changing
   the raw display or frame comparison. Exercise boolean report flags and
   write acknowledgements for all four new trace events, plus a partial
   live sink refusal, exact submitted count and seal. Preserve the scoped
   original header/clock/result for an otherwise known but unenumerable
   capture. Check repeat-unmodified startup, unknown quantity, no extra
   schedule projection while tracing is disabled, independent target/edge
   limits and exact native generation. At the CLI boundary exercise valid
   same-role v1, wrong and malformed v2, duplicate keys, otherwise valid
   wrapper with a bad UTF-8 byte in inert metadata, valid bounded lines at
   the exact combined byte limit and one beyond, and mixed-cut exit/selection.
4. **Exit.** Keep original assertions and all new tests marked with their AC
   until integration. On the exact plan base, each amended test fails at a
   missing prediction contract, replay, CLI or native observation feature,
   not at invalid saved native data or failed playback setup. On the existing
   prediction candidate, separately verify the two reproduced cancellation
   and scoped-overflow defects before correcting them. Recheck isolated
   fault assertions and run the complete `npm test` gate in CI only. No
   browser, actual torrent, real media, or Home Assistant run is required.

## Proxy folded-head causal controls

1. **Scope and risk.** Cover exact causality and custody in the new prediction
   replay, its scoped CLI, real ViewerRequests continuity, and real
   PlaybackResolution Merge sample publication. False successful completion,
   hidden scoped conflicts and a stale service age are high risk. The
   established native opening, job, delivery and frame schemas are used as
   evidence; do not change them, the #603 analyzer, model, transport or player.
2. **Levels and commands.** Run the static no-torrent check with Node 24.22.2.
   - Saved native records (AC1/3): `timeout 10s node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/forecast-prediction-replay.test.js`
   - Scoped local offline CLI (AC4): `timeout 10s node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/forecast-prediction-cli.test.js`
   - In-process real-owner integration (AC1–3): `timeout 10s node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/forecast-prediction-owner.test.js test/no-torrent/forecast-prediction-merge-owner.test.js`
3. **Cases.** Hold the real continuity calculation in flight for two admitted
   running requests, then allow its native origin to publish before later
   retained requests. The pre-origin tape stays unresolved; the full one
   resolves to one unchanged cut. With an independently saved tape, vary
   running versus retained before and after the original begin. For opening
   and job completion vary native within-owner sequence independently of
   identical marks and exact operation keys: end before satisfy succeeds;
   reversed endpoints, late opening attach and bind before attach are not
   proof. Keep observable early detach as cancellation. Keep one serial
   lane's prior occupant and the dependent's identity/start/finish fixed,
   but move independently valid dependency readiness across that start and
   finish; only the causal case permits the dependent's local split. For
   a browser Drain transfer preserve exact scope, request, wire, association
   and native receipt while changing the cited exact peer phase/kind/traffic:
   only the applicable successful native edge can support completion.
   Foreign seek or consumer dispositions cannot close the selected browser
   frame cut; exact cancellation, absent outcome and exact confirmed frame
   remain distinct. Select one healthy and one matching conflict with two
   validated begin claims in distinct slots, then in a single disputed slot;
   an unrelated conflict is excluded and no claim becomes a header. Advance
   the monotonic clock after a real Merge service lookup; keep the prior
   sample's known identity, timestamps and duration/rate, and omit age
   unless it describes the later exact cut. Preserve the observed Merge
   total without a lane grant or local allocation.
4. **Exit.** Tests use immutable tapes, exact asynchronous barriers or fake
   clocks and local temp files. Each added guard is marked with its AC and
   goes red on the released plan base at missing prediction replay, scoped
   CLI or native publication, after validation of the native evidence;
   integration must then pass the positive and negative controls. The full
   `npm test` gate runs in CI only. No real torrent, media, browser, network
   service, or Home Assistant run is required for these cases.

## Proxy second-review native proof controls

1. **Scope and risk.** Cover false delivery completion, incomplete-origin
   identity, bounded browser action replay, foreign browser seek/consumer
   custody, physical-vs-demand availability, native job demand format, and
   the live shared Merge cancellation bridge. False successful completion,
   wrong attribution and repeated work proportional to action observations
   times selected demand cuts are high risk. Keep prediction and native
   grammars, the forecast model, #601 publication, and #603 reducers unchanged.
2. **Levels and commands.** Run the static no-torrent check with Node 24.22.2:
   - (AC1–3) Offline shared replay: `timeout 10s node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/forecast-prediction-replay.test.js`.
   - (AC1/3) Real in-process PlaybackResolution/ViewerRequests with fakes at the
     physical boundary: `timeout 10s node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/forecast-prediction-merge-owner.test.js`.
3. **Cases.** Validate all native evidence independently before replay.
   - Vary the exact RTC receipt/dispatch, order, rejection, header status
     and body/acceptance byte evidence; no generic begin or partial or
     peerless receipt can prove completion. Confirm valid final acceptance
     and semantic loader completion independently of proven direct HTTP.
   - Resolve in-flight and retained references to an intact admitted
     overflow begin, leaving zero work and incomplete capture. Early
     retained, missing, disputed or unadmitted original stays unresolved.
   - Generate valid bounded scoped cuts sharing an active action and
     many typed claims and action observation rows. Count deterministic
     action evidence inspections with a budget proportional to the saved
     records and cuts, independently of elapsed time. Keep exact matched,
     cancelled and unknown outcomes and exercise two scene sizes.
   - Hold owner/action/revision constant while varying the independently
     typed opening claim's seek or consumer. Missing custody with one exact
     lifecycle is admissible, but competing claims cannot be resolved by a
     lone later frame or cancellation. Compare an exact opening witness
     request against a foreign seek/consumer even when the forecast request
     remains independently admitted. Keep unknown unscored.
   - Hold a physical predecessor terminal, dependent start and finish,
     and the exact prior lane occupant fixed. Move the predecessor's
     demand satisfaction before/after start, after finish and to both sides
     of the dependent start's producer order at the same mark. Preserve
     comparable total and physical identities, allocate only causal
     readiness, and keep a detached demand as cancellation.
   - Native owner dependency rows omit the optional relation; exact
     lifecycle still matches. Explicit predecessor/envelope relationships
     are not demands. Move attach after successful end at the same
     monotonic mark, retaining shape-valid distinct sequence.
   - In the existing real two-demand Merge, require both typed bind rows
     and their distinct native edges before the one physical start. Replay
     both unchanged cuts, retaining matched success and cancellation on
     one shared actual key, and do not score cancellation.
4. **Exit.** Targeted offline red checks on the released plan base stop
   at missing replay or producer evidence, not malformed fixtures or
   harness setup. Use deterministic records and mock clocks. Run the
   complete `npm test` gate in CI only. No HA, browser, network service,
   actual torrent or real media is involved.

## Proxy native sender telemetry and isolated existing guards

1. **Scope and risk.** Cover false delivery rejection and false positive
   transfer selection in the offline replay, using the released native
   transport observer as the source of same-wire evidence. Separately
   isolate native job attachment and browser typed-custody chronology.
   False completion, wrong outcome, and unintended timing allocation are
   high risk. The source producer, model equations, grammar, #601/#603,
   field playback, and the two independently masked single-guard removals
   from the previous review are out of scope.
2. **Levels and commands.** Run the static no-torrent check with Node 24.22.2:
   `node scripts/check-tests-start-no-torrent.mjs`. For AC1/AC3, run
   `timeout 10s node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/forecast-prediction-replay.test.js`.
   Job/custody fixtures are deterministic replay unit cases; delivery
   integrates the real transport observer in process with only a local
   trace sink, deterministic clock, and synchronous fake send return.
3. **Cases.**
   - Compare the same protected RTC final-dispatch/acceptance control with
     and without actual reader-wait and sampled backpressure/low-water
     telemetry, injected separately. Each row passes the released native
     validator and preserves exact owner, request, scope, wire, association,
     lane and traffic, with independently assigned operation identities
     and exact original handoff references kept. Require one matched
     successful physical transfer with unchanged signed error interval
     `[-3,7]`. On that same wire, a genuinely emitted competing body/final
     send operation remains unmapped. A contradicted final remains unmapped
     even in the presence of legitimate telemetry; neither negative scores.
   - Vary only the relative equal-mark order of the native no-relation
     dependency attach, bind and successful job end. Keep the exact bind
     before end, and a later satisfaction, in both scenes. Require a
     matched positive for attach and bind before end, and unmapped with
     a scope mismatch for bind then end then attach then satisfy.
   - Vary a second individually valid seek claim at the same producer
     sequence before a complete browser cut with no declared seek
     custody. Check the sole exact-looking later frame and cancellation
     independently; the clean one-claim control resolves each, but the
     disputed capture stays complete, censored and unscored. Existing
     distinct-slot controls remain untouched.
4. **Exit.** New marked checks on the released plan base stop at the missing
   frozen replay export after all native fixture checks pass, not at layout,
   imports, or setup. Keep the original marked tests intact, remove only
   TODO markers in the handoff patch, and verify all new cases on the
   protected correction. Full `npm test` is a CI gate only. No local
   full suite, network, browser, Home Assistant, real media or torrent.

## Proxy native RTC and direct HTTP owner-local boundary controls

1. **Scope and risk.** The offline prediction replay must honor the real
   proxy RTC sender and browser delivery owner boundaries, the semantic
   loader's exact local operation, and direct HTTP begin/EOF custody.
   High risk is false rejection, ambiguity accepted as completion, and
   scoring a wrong terminal or clock mark. Producer and contract changes,
   #601, the independent #603 analyzer, and live playback are out of scope.
2. **Levels and commands.** Run `node scripts/check-tests-start-no-torrent.mjs`,
   then run `timeout 10s node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/forecast-prediction-replay.test.js`
   with pinned Node 24.22.2. These are AC1 offline replay checks of saved
   paired native observations, including an independent released delivery
   replay control; no live service, browser, or media is used. The existing
   setup of the sender/no-torrent producer fixture only uses fake channels,
   in-process requests and deterministic clocks.
3. **Cases.**
   - Keep distinct proxy and browser association/lane aliases from the
     paired fake owner path and preserve exact typed request, scope, wire,
     direction, media role and measured sender/body/final counters. A unique
     supported native Drain acceptance proves one physical completion.
     A second fully evidenced sender, or mismatched wire or owner-local
     continuity, is not that acceptance. Check exact positive and rejected
     terminal evidence and error, not only reported success.
   - With the native semantic loader's own request, scope, wire, operation,
     owner-local aliases and bytes, and no traffic or pointer of its own,
     accept a unique earlier proved native Drain acceptance. Keep the
     semantic terminal mark and exact binding sequence. Explicit conflicting
     traffic or predecessor, competing acceptance, foreign local evidence,
     a missing final, or wrong bytes leaves the result unmapped and
     unscored. Existing explicit-reference and counter controls remain.
   - Use a saved exact no-wire HTTP receipt whose EOF includes status and
     body size, with a different native operation alias for the enclosing
     begin. The unique earlier same-owner/request/scope begin proves it.
     Vary ambiguity, wrong scope, ordering, and missing EOF size
     independently; the live EOF shape without size must not be completed.
     Preserve existing mismatched HTTP status/byte negatives.
4. **Exit.** Focused red on the released plan base reports missing frozen
   prediction replay after native fixture assertions, never a fixture,
   import or harness failure. Preserve existing TODO coverage and hand off
   only marker removals. Full `npm test` belongs to required CI, never this
   local verification. No Home Assistant, real media, torrent, or network.

## Proxy explicit native proof contradictions

1. **Scope and risk.** The offline prediction replay must not score a saved
   native transfer with explicit contradictory evidence. The risk is a false
   match and an invented error assignment. Cover exact RTC request handoff,
   direct HTTP envelope/EOF custody, and contradictory final evidence on one
   RTC sender operation. Do not change any producer, model, contract grammar,
   browser, #601, or #603 analyzer; no live checks are required.
2. **Levels and commands.** Run `node scripts/check-tests-start-no-torrent.mjs`,
   then run `timeout 10s node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/forecast-prediction-replay.test.js`
   with pinned Node 24.22.2. These are AC1 offline replay checks of the
   existing saved native owners and deterministic sender telemetry.
3. **Cases.** Validate all native records before replay. Change only the
   specified contradiction between each positive control and its rejection.
   - Saved native RTC intake without a pointer and with the exact explicit
     browser dispatch point must prove the same terminal and error. The
     equally well-formed pointer to a different admitted browser dispatch
     must not prove the completion, even though the correct dispatch remains
     present and independently matches all shared handoff fields.
   - Preserve the proven direct no-wire receipt with separately keyed
     envelope and EOF operations. Modify just the exact envelope's terminal
     status from 200 to 206; EOF and browser receipt remain 200. This must
     not prove a completion. Do not invent bytes for the genuine native EOF
     that omits size; retain the existing unproved control for that shape.
   - Preserve the exact same-wire distinct-operation reader-wait and
     backpressure positives and the genuine competitor negative. Keep the
     existing same-operation failed-final negative, then change only its
     traffic from media to init. Its exact producer/op, scope, request, wire
     and lane are unchanged, so the valid discard still defeats success.
4. **Exit.** On the released baseline each new marked test validates its
   native fixture then reaches the frozen replay assertion, which remains
   unavailable before implementation. Rejection means no matched outcome,
   native key, numeric error or completed distinct actual. Retain all
   original marked controls; the handoff patch changes only their markers
   and the three new markers. Full `npm test` belongs to required CI.

## Proxy PR244 official CI integration controls

1. **Scope and risk.** The packed contract contents and the contract export map
   remain exact (`contract-document.test.js`, AC-4). The proxy manifest's
   runtime and script allowlists remain exact (`install-native-package.test.js`,
   AC-4). Name all six published `forecast-prediction-*.js` modules, only the
   public replay subpath, and both named offline script files. `predict-recorder.cjs`
   still observes the real continuity forecast input. Its existing recording
   callbacks in `captured-input.js`, `progress-forecast-state.test.js`,
   `readiness-completion-support.test.js` and `stored-forecast-noise.test.js`
   preserve the optional observation on live calls. Standalone counterfactual
   calls still use the real forecast without past request context. No new seam,
   shared fixture, fallback model, or change to protected assertions.
   `progress-subtitle-prerequisite.test.js` checks the existing public progress
   observation port (AC-3). The contract no-old-form check, native trace proof,
   original prediction tests and model equations are out of scope.
2. **Levels and commands.** Run the packing/manifest allowlists and unchanged
   contract source policy with pinned Node/npm and the repository guard:

   ```sh
   node scripts/check-tests-start-no-torrent.mjs
   node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
     --test-name-pattern "the contract's package|files lists only the runtime|files names the installer|no file of the contract's code names" \
     test/no-torrent/{contract-document,contract-envelope,install-native-package}.test.js
   ```

   The existing integration suites share the real output graph and can start the
   FFmpeg cache capability probe. Run all five forecast-input suites
   (`forecast-marks-cost`, `progress-answer-size-input`, `progress-forecast-state`,
   `readiness-completion-support`, `stored-forecast-noise`) and the subtitle suite
   in the hosted CI gate. A bounded released-base sample exercises the real
   old declaration and the two subtitle controls only with the pinned executable
   path first verified to contain neither FFmpeg nor FFprobe:

   ```sh
   node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
     --test-name-pattern "the size of the progress answer|another viewer's progress answer|the proxy readiness record distinguishes subtitles|readiness and subtitles survive" \
     test/no-torrent/{progress-answer-size-input,progress-subtitle-prerequisite}.test.js
   ```

   No browser, Home Assistant, local media process, network test or torrent is
   needed.
3. **Cases.** The two exact manifest lists and packed contract check admit the
   named files and reject any additional file or glob; the exact public export
   map rejects any private export. The hook accepts just the prior one-argument
   and new two-argument declarations and passes the same optional observation
   to the real forecast through both call paths; the existing suites retain all
   forecast input and output checks. A partial observation without `isCurrent`
   still reports an unknown subtitle; one with a truthy non-callable value still
   reports a pending subtitle. Neither can publish a prediction, and both retain
   the ordinary readiness answer and record. The original four-state subtitle
   fixture and existing natively admitted prediction controls remain intact.
4. **Rules and exit.** The four allowlist checks must be red against the released
   baseline only for absent #265 files/exports. The released baseline does not
   have the prediction path, so the subtitle preservation assertion belongs green
   there; official PR244 was red at that same public input seam with `TypeError`
   for the absent callback. The corrected result must preserve the baseline
   readiness behavior and leave the no-old-form policy unchanged. Mark only
   changed AC tests/new regression pending implementation; preserve all original
   markers. Use only `npm test` in required hosted CI for the full gate.
