# Test plan: opening-work evidence (#597), proxy and shared contract

## 1. Scope and risk

- Shared wire and diagnostics: `contract/{actual-trace,opening-trace-replay,envelope}.js`, package export/publish lists, actual-record producer and sinks (`utils/wait-trace.js`, client logs and worker relay), pure replay command and `services/viewer/playback-readiness.js` manifest. The replay, actual-action-trace-boundaries, and startup-work tests cover these. Attribution and private-field handling are high risk: a superficially valid snapshot must not turn a remote, foreign, or unavailable fact into readiness.
- Source/worker: source registry/routes, worker pool adapter, job ownership, protocol/channel/client/worker ports, torrent pool, private adapter, swarm-lifecycle marks, whole-source retention. The source-observation and adjacent source/worker no-torrent tests cover these. Cold vs retained and startup boundaries are high risk. The source runs with fake metadata, store, peers and IPC only.
- File/range: ContainerOrchestrator and declaration readers, MediaReadRequests/Params, KeyframeTables, ProbeRequests, probe packets, playback-plan route/planner and await-plan, media route, SegmentSourceRanges, direct segment input, PlaybackResolution, DownloadMaps, ViewerRequests and composition/controller trace ports. File-observation and existing queue/map/keyframe/probe/plan regressions cover these. Read ownership, interruptions and stale file/map identity are high risk. Tracing must not alter the served media or the scheduling decision.
- Signal: tunnel-client and WebRTC manager with synthetic tunnel input and a fake native peer; offer identity and non-interference are high risk. CLI/root wiring is composition; the transport test observes the message already produced by the real manager.
- Existing browser and relay UI/timers, estimator, download demand policy, continuity window and playback/discovery algorithms are not implemented or modified by these tests. The browser/relay writer tests browser timers, preconnection, permissions, fallback and browser admission. Real WebTorrent and real-media verification are intentionally not local tests. Package publishing and installation are checked by release CI and field evidence; document-only changes have no separate runtime suite.

## 2. Levels and exact runners

Do the static safety check before each executable test command:
`node scripts/check-tests-start-no-torrent.mjs`.

Unit (AC1–4, wire grammar, replay, canonical manifest):
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/opening-trace-replay.test.js test/no-torrent/actual-action-trace-boundaries.test.js test/no-torrent/startup-work.test.js`.

Production paths with fake edges (AC1 source/share/unknown; AC2 request and Signal; AC3 file/range; AC4 actual capture and coverage):
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/opening-source-observation.test.js test/no-torrent/opening-file-observation.test.js test/no-torrent/opening-signal-observation.test.js test/no-torrent/metadata-refusal.test.js`.

Whole-repository pass/fail (all AC plus old behavior and records): `npm test` (lint, then guarded node:test). On a pushed candidate, prefer exact-head required CI for the full check.

Real end-to-end AC4 and non-interference: only from the Home Assistant proxy and the paired browser/relay deployment. On the existing repeatable fixture, capture opt-in early before accepted progress and admitted plan, then replay both sanitized windows with `node scripts/replay-opening-trace.mjs --browser browser.ndjson --proxy proxy.ndjson --relay relay.ndjson`. Pass requires all 33 expected inputs at each cut as observable facts or scoped unknowns, no invented durations/hold, and no new request, readiness policy or continuity rule. Match cold and retained separately against tracing off; include first audio-ready frame, already required continuity window, stalls, and trace volume/CPU observations. Field evidence does not substitute for deterministic fakes, and vice versa.

## 3. Cases and independent facts

- **AC1:** Drive the actual worker source-job owner with one deferred physical add and multiple exact request identities. Detach the older one and prove one physical acquisition and only the active edge satisfies. Replace/forget a source while its former add is pending; a late result cannot satisfy the replacement. Use successful single and multiple files, pending magnet metadata, a first wire not yet present, metadata arriving without a wire, and retained handle/whole-source proof. Measure file count only on accepted metadata, never take peer count as rate or assign a completion duration to an external pending first wire. Use the actual pool's metadata event with no argument on a multi-file torrent stand-in: accepted file count is two, yet no wire exists and no earlier peer completion can be inferred. Inject the pinned library's verification callback path with one bitfield-sample check and a separate three-check fallback only when the sample completes unsuccessfully; finish fallback callbacks out of order. The settled count cannot reach three before the third callback. Source ownership is checked against exact request and producer marks, not the recorder's own return value.
- **AC2:** Feed distinct media/control offers into the production manager and release the fake native callbacks in reverse order. A uniquely matching answer may echo only its own nonce; stale/ambiguous/malformed/absent nonce cannot be credited and cannot alter ordinary signaling. Proxy request capture uses two exact contexts and a late old close; wrong generation/request cannot replace or satisfy the new edge. In replay, timed retry 1000/3000/3200/3210 and event-driven wake are distinct; malformed due and invalid/private inputs fail closed. Browser permission/recovery/client-retry ownership is covered in its own repository.
- **AC3:** With literal deferred grants, inspect one active file statement and queued competing read(s), a cancelled requester, and cache returned alongside the wait. Compare physical counters and monotonic marks supplied by the fixture; no service start for queued cancel and no queue time reused as service. Compare one physical table read with independent logical requests and subsequently retained table; pending join is not a cache hit. Completed strict reads [0,7] and [4,11] cover 12 bytes; a missing/short read or another file does not add credit to that file. Trigger a delayed revision-7 direct index result after revision 8 takes over and cover missing index and subsequent partial map; assert current condition using independently advanced revision, not returned label alone. Mutate shared-job discrimination, accepted range geometry, cache proof and stale credit separately.
- **AC4:** Validate literal records for every typed variant and owner, known zero vs absent amount, partial measurement, invalid numeric/provenance, proof-kind pair, malformed interval, late-capture/time, request identity, private field and length caps. Replay a live exact prefix, shuffled/duplicate lines, later results, dropped/conflicting rows, unrelated owner or epoch, wrong attempt/generation or resource, and unsupported generic state. Coverage uses the scheduler's read-only exported 33 entries, and any deleted applicable row must produce a gap rather than silent zero. A named blocker is not a browser-visible successful reply. Check actual client-log admission and legacy fixture validity; do not test rendered text as evidence.
- Boundary cases: zero only when known, first and last byte of a closed interval with half-open normalization, adjacent and overlapping input handled as separate completions then union, zero elapsed service gives no rate; sequence starts at one, repeated identical sequence vs conflict, explicit stream loss, live prefix distinct from whole-window close, replacement before old response and physical result after selected cut. No CPU/ETA inference or synthetic retry.

## 4. Rules and exit

Use `node:test` only. Events/deferred promises, controlled clocks and fake native APIs instead of sleeps, peers or storage services; bound operations that can block. No project entry point, real worker, torrent pool/client or Home Assistant access in local tests. Every added test is committed with its AC todo marker after a substantive red: rejected new valid typed/shared record; missing expectation of scoped/witnessed input; missing real owner lifecycle/cache/nonce evidence when existing underlying behavior already passes. Syntax, import errors, fake errors and pure timeout are not valid reds. The local test-only commit excludes this plan (the coordinator integrates its exact copy), and keeps markers until the separate implementation work. A marker-only patch unmarks the tested assertions. Mutation uses the actual changed owner path after implementation, and exact folded CI runs `npm test`.

Retained whole-source eviction has an existing whole-source-owner regression; the isolated source tests do not start a true worker to measure storage-backed eviction. The worker/source seam tests use the published observation-only port and the existing fake pool, not the legacy v1 logger. Clean target CI supplies the native-dependent full pass for the folded candidate. These limitations do not relax any acceptance criterion.

# AC3 map-revision test-plan addendum

Scope: correct only the delayed direct-index revision fixture in `test/no-torrent/opening-file-observation.test.js`; all other cases and production files remain unchanged. The high-risk area is current-versus-obsolete file-map observation. The fixture uses fake reads, an injected clock, no torrent, and the real projection, source-range and download-map owners. The existing broader test plan remains in force.

Unit/integration command (bounded, guarded): `node scripts/check-tests-start-no-torrent.mjs && timeout 30s node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-name-pattern='a delayed direct index from revision 7' test/no-torrent/opening-file-observation.test.js`. The full exit command remains `npm test`; CI is preferred for the full check. No real torrent, client, peer, network or HA action is involved in this case.

Coverage: revision 7 starts the direct read [0,4) at clock 70 and remains pending. Revision 8 requests [4.25,8) at clock 80; the projection's reach 5 intersects both segment 0 [0,4) and segment 1 [4,8). Assert two fresh, separate operations and [100,110) merged byte geometry for each before the old read finishes. Resolve old [2,10) at 95; assert no old bytes, stale-operation satisfaction or subsequent publication/current merged observation. Each interval in trace assertions is half-open; the underlying `noteSegmentInput` reports inclusive [100,109]. Different source/file or unrelated layouts are outside this correction and remain covered by the broader plan.


# #597 AC4: proxy-side paired-cut contract supplement

## Scope and risk

The shared trace validator and public prefix replay exported by the proxy contract are exercised by `test/no-torrent/opening-trace-replay.test.js`. Admission and resource reuse are high risk: accepting a marker or stale completion on the wrong input, clock prefix, or attempt can falsely certify readiness. This supplement uses literal event tapes independent of the application producers. Browser producer completeness, cross-host and IPC pairing, map/range accounting, and playback equivalence are covered separately by the paired browser/integration fixtures and original test plan; this supplement is not the 33-input integration or a Home Assistant field pass.

## Level and command

Unit/contract, AC4 only. From the proxy test worktree, after the static no-torrent check:

```sh
node scripts/check-tests-start-no-torrent.mjs
timeout 15s node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-name-pattern='before-file early cut|later file action' test/no-torrent/opening-trace-replay.test.js
```

Pure in-memory validated records with fixed producer sequences and monotonic sample times. Only the contract, generated pure envelope validators and Node built-ins are imported by the fixture. The guard refuses torrent discovery and construction. No real timer, peer, browser, worker, remote service, proxy process or Home Assistant.

## Cases

- A pre-file early cut before accepted progress belongs to the exact same-page input begin at revision zero and the accepted input origin. A pre-intent media-channel start appears once under browser ownership when adopted to the provisional input; an otherwise valid cut with no frame action is not automatically rejected.
- Keep the data and marker shape valid but vary the input ID, origin, revision, or the real input's page. A scope identity lookalike or matching input begin after the cut cannot supply original input proof. A wrong non-early marker kind cannot reuse this exception.
- Follow the same page into an actual file action with its own accepted playlist-choice origin and exact input association. Its scoped current links admit both the actual retained parse result and one live preconnection, preserving original start/result records instead of minting another physical start.
- Keep the current cut valid while removing or changing adoption evidence. An old-attempt link, old scope dimensions, different operation or holder, or first current link after the cut must not credit the current row. A current held state with no exact earlier operation is not sufficient. Record presence and physical keys are inspected using the public projection, not reducer internals.

## Red and exit

On frozen proxy base `58b3e270c42a6cfc916f75debefd0040b8ece679`, each added todo check must execute and fail on AC4 (starting with its first opening record rejected by the old contract), not on syntax, dependencies or an imported symbol. With the new implementation, all literal variants run and active checks must pass. Repository exit remains `npm test` (lint plus guarded no-torrent tests); full verification is left to coordinated CI.

# #597 proxy test supplement: selected opening view and late retained source

## 1. Scope and risk

- AC4/A3: the shared opening-cut replayer and its trace validation, exercised by `test/no-torrent/opening-trace-replay.test.js`. Selection and causal admission are high risk: omitting remote tape must not alter independently proved browser rows or mask gaps when remote evidence is requested.
- AC1/W1: guarded owner-side proof at the late retained-source handoff, exercised against the production source-add-jobs and whole-sources modules in `test/no-torrent/opening-late-source-proof.test.js`. The real callback that enters this handoff is private to the worker entrypoint, which resolves DHT and constructs the worker pool. The test drives the approved production observation seam rather than starting that entrypoint, and does not claim coverage of the caller routing. No copied command implementation, source regex, local worker/client, or guard bypass.
- Existing browser- and proxy/worker-paired full 33-row checks, raw transport, live field runs, and playback are unchanged. The browser-only test set does not substitute for the full acceptance manifest.

## 2. Level and runner

AC4 is a unit test of the public, pure contract atop complete literal browser input/action/identity, operation and exact witnessed-plan records. Use:
```sh
timeout 15s node scripts/check-tests-start-no-torrent.mjs
timeout 15s node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-name-pattern='selected plan view' test/no-torrent/opening-trace-replay.test.js
```
AC1 is a unit test of the worker owner and real whole-source verification with the acquisition and stored file lookup faked. Its guarded command is:
```sh
timeout 15s node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/opening-late-source-proof.test.js
```
The repository exit command remains `npm test` (CI for the full run).

## 3. Cases

- A completed local parse and an active local media open are independently linked to the exact browser action/attempt. An admitted remote plan has its own complete accept/start/attach/end/satisfy/prepare bracket on a different clock. With or without that remote tape the requested browser rows are identical down to provenance and operations, and they complete the exact browser view.
- Add P3 to the same selection: full tape completes and yields owner evidence; removing the remote tape yields an explicit missing proxy bracket and incomplete coverage, without altering either browser row.
- With remote tape still absent, a same-looking browser receipt for another attempt, a same-looking adopt for another generation, a broken browser prefix and a local proof tied to another attempt must each fail the browser-only view.
- W1: register one accepted ADD_SOURCE witness with no described retained source, leave its fake acquisition pending, register the remembered description and return an unusable handle. Run the existing description check against the two held file identities. At the positive handoff require one current W1 whole-source hit and a matching retain on the original exact scope/resource before its single IPC reply, never a second physical start. With the second file absent, the real description check returns no held source, no held proof is emitted and the original witness still has exactly one IPC pair. A complete description without an accepted witness also produces no proof. Calling the production worker command itself remains out of scope.

## 4. Rules and exit

Run only after the static no-torrent check with the runtime guard loaded; the selected-view fixture uses no processes, timers, storage or network. Expected semantic regression on an implementation before the clarification: browser-only view without the remote tape is incomplete despite the valid local proofs; the mixed view must remain incomplete. Frozen production parent `58b3e270`: 3 AC4 checks failed at "opening-cut must admit the stated intent fact" (invalid-fields), and 3 AC1 checks failed at "the source owner can observe the accepted ADD_SOURCE command" (owner has no `ipc` method). The parent predates the typed replay grammar and safe owner witness seam itself. These are prerequisite failures, not exact semantic reds. Keep new checks marked with their AC todo in the protected commit; unmark only by a marker-only patch. Run the exact semantic red against a disjoint, authorized implementation that predates the clarification when available.

# Signal lease supplement: AC4

Scope: pure shared opening-cut replay only. High risk: exact peer lease, same nonce and causal cut; no runtime networking, client, worker, torrent, or HA. Existing plan covers other opening rows and boundaries.

Unit: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-name-pattern='exact Signal lease' test/no-torrent/opening-trace-replay.test.js`. The paired deterministic tapes differ at the local lease event; a live lease joins relay and proxy Signal witness, a pre-cut detach excludes both. In each, the separate accepted current plan still proves P3. Fields include scope, attempt, peer, op, resource, edge, nonce, stream owner and phase. Existing broader suite covers crossed identities, late records, gaps and conflicting prefixes. No network or clocks. Exit: static guard then CI `npm test`.

Frozen base expected red: both fixtures reject the new typed opening records, before dynamic replay import, because that grammar is not in the production base. This does not independently establish a lease-specific red: run the unmarked tests against an implementation and use an explicit detach-ignoring mutation before accepting them. Exact grammar/role matching and witness placement require independent review on the implementation head.

# #597 AC-4 independent replay proof supplement

## Scope and risk

- Cover the public version-2 event grammar and selected opening-cut reconstruction through `test/no-torrent/opening-trace-replay.test.js` only. The risk is crediting fabricated, foreign, or too-late owner facts, or reporting complete capture when the current prefix explicitly lost evidence.
- Existing detached Signal proofs are unchanged. Source acquisition, timer execution, logger delivery and playback behavior are outside this supplement: the tests provide already recorded events without instantiating the producer or playback stack. The original implementation and protected tests are the only code precedents.

## Types and levels

AC-4 is checked at the contract level with literal tapes and `node:test`. First validate every tape record; then load and exercise the shared replay module. Before the runner, the static no-torrent check must succeed.

```sh
timeout 10s node scripts/check-tests-start-no-torrent.mjs
timeout 10s node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-name-pattern 'independent opening proof:' test/no-torrent/opening-trace-replay.test.js
```

## Cases

| Case | Genuine control | Same-shape negative or boundary | Expected distinction |
| --- | --- | --- | --- |
| Owner epoch | Same-nonce proxy accept and prepare in one owner epoch | Mismatch in witness epoch alone or exact nonce only at an accept in a different, independently started proxy incarnation | Unrelated epoch cannot complete or supply owner proof for the selected plan |
| Prepare watermark | Real extra same-row owner operation, with exact scoped links, before prepare | Identical operation after the selected prepare, on the same owner clock tick | In-prefix operation is visible; after-prepare operation is absent from both owner facts and reconstructed operations without damaging the selected valid row |
| Resource retry | Exact observed wake precedes its linked real dispatch | No prior wake, a different resource's wake, or an exact wake observed only afterward | An unwitnessed dispatch cannot supply exact coverage or accepted retry evidence |
| Returned cache | Current retain and fresh same-owner proof of the returned cache answer | Retain only, older proof for the same resource from a different owner operation, or a cache answer after prepare | An otherwise matching current retain does not certify a hit without the fresh answer |
| Capture overflow | Contiguous selected prefix with completed plan evidence; an overflow only after prepare cannot affect it | Same explicit overflow on a contiguous sequence inside selected prefix, with actual plan evidence preserved | The affected current view is incomplete and reports a gap |
| Scoped retained metadata | Current P1 owner actually returns verified retained metadata and retains the exact request | Old generation on the retain or current pending promise without an accepted result | W4 held; W2/W3/W5 explicitly unknown / no-snapshot without fabricated worker work or ETA; stale or unaccepted result grants none of this |

## Rules and exit

All captures use fixed owner-local marks. Only literal records reach the replay; no real client, worker, peer, timer, service or Home Assistant path runs. Test execution is bounded by the commands above. On the pristine production baseline, valid #597 opening records must first be refused by the old contract as `invalid-fields`; the new replay module need not exist to reach this substantive grammar red. The protected tests-only commit retains AC-4 todo markers. The marker-only patch activates them with the implementation. Repository-wide exit is `npm test` via the coordinator's CI path; the local focused red is not that full gate.

# #597 independent owner-observer test plan supplement

## Scope and risk

- AC1 high: `torrent-pool`, the worker adapter's discovery/verification and swarm lifecycle, source-add IPC demand ownership and whole-source lookup. Fake peers, verifier callbacks and disk only, with the original source/jobs owner on the safe public boundary; no worker entry, native client, or external network.
- AC2 high: exact request text is reused in distinct scopes; a real loopback tunnel closes before its pending native answer, with native peers faked. No production proxy composition or native network is started.
- AC4 high: new `opening-plan-disposition.test.js` runs the actual accepted HTTP plan and real ViewerRequests, OutputCatalog and DownloadMaps query, and native versus fallback declaration owner through the real ContainerFactory, ContainerOrchestrator and ProbeRequests. Only byte storage and probe provider are fake.
- AC3 high: actual `DownloadMaps`/`PlaybackResolution`/`SegmentSourceRanges` passes, with a deferred storage/index result and a new pass after stale resolution. Test telemetry separately from existing product/cache behavior. Main positive/negative controls exercise actual partial plus complete map resolution.
- Outside this supplement: pure replay, browser/relay, forecast and HA field. These have separate checks. No change to library behavior, projection, or routing.

## Levels and commands

Each safe production-owner test is `node:test` integration; static guard first, then `timeout 30 node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/{metadata-refusal,opening-file-observation,opening-source-observation,opening-late-source-proof,opening-signal-observation,opening-plan-disposition}.test.js`. Field playback stays on Home Assistant under the main plan.

## Cases and controls

- Verification batch owns the real piece count while delayed callbacks mix elapsed I/O and CPU; assert unknown active service/rate, and retain known counts. Component discovery, first actual wire, metadata file count, and verifier batches must remain separately identified and attached only through their real worker demand.
- Two requests can share exact opaque request text but have different page/consumer/generation. The retired demand stops acquiring eligibility; its valid earlier observations remain historical. The still-live exact demand is the positive control. A late whole-source fallback can only retain against an eligible accepted command, while one original IPC reply still has its original identity. Whole source retention means every file exists at that lookup, including after a prior successful lookup.
- On a superseded direct range resolution, distinguish a late historical read from current raw/merge/cache observations. Keep existing overlapping segment geometry and actual read count. A subsequent real map pass must not adopt late proof. Partial and fully resolved maps deliberately differ in unresolved count, not in tracing mode.
- Actual in-memory MP4 declarations are compared with the same extension requiring an actual ProbeRequests operation, missing native bytes, and detached scope. Before returning the accepted plan, no relevant live outputs and no playback demand give scoped P4/P4.1 dispositions even with a preparation-only entry and unrelated live output. Live additional sidecar index, pending/acknowledged playback map, absent owner information, replaced selection, pending plan, and trace-off are controls. Reading no map cannot allocate or publish one.
- Real tunnel invalidation while the old native peer object still exists cannot establish an answer witness or attach its nonce to the transport on which ordinary routing sends the callback. A fresh peer/offer arriving on the live tunnel retains an exact nonce and earns its witness. No synthetic rows and no sleeps.

## Rules and exit

Freeze the fixture clock; all asynchronous steps await actual events or controlled promises, with a test timeout backstop. Mark new coverage todo by AC. Red on the pinned original product must be an absent/wrong owner observation following a real product operation, not a missing module. Baseline product assertions continue to pass. Required full exit: proxy `npm test` on exact CI head with no-torrent guard. HA-only outside this focused stage.

## Original baseline evidence

Pinned production `58b3e270c42a6cfc916f75debefd0040b8ece679`, protected parent `26d267af11b4f769459587b88359a789a71e70c9`. The tightened existing checks retain their original intended reds (W5 known sampled work, revision-7 operation identity, partial missing index). The new checks independently hit missing W2 physical observation, missing original W1 round trip after actual forget, missing initial fresh W1 proof before eviction, missing live-tunnel native nonce, missing scoped native X1 branch, missing scoped unreleased P4 branch, and missing actual live sidecar map-owner result. The ordinary map/peer/source/plan operations and assertion prerequisites ran first; no new red is a missing module, unexpected throw, real torrent, or timeout. `proxy-proofowners-red.log` records the targeted command's result; full `npm test` resumes on the integrated exact CI head.

# #597 AC4: exact current evidence precedence

## Scope and risk

Pure `contract/opening-trace-replay.js` selected-row precedence and causal admission for P4, P4.1, X1, W3 and W4. The only modified test file is `test/no-torrent/opening-trace-replay.test.js`. This is high-risk evidence accounting: no fabricated execution, cross-request promotion or historical state masking. Existing production observer tests cover whether the right owner emits facts; this supplement checks what typed facts mean at the cut, not production output enumeration, map resolution, media probing, IPC dispatch, scheduling, playback, logger changes, or device/peer service.

## Types and levels

AC4 is covered at the unit level by literal owner/browser streams validated with the public grammar and passed to the public pure replay function. Run from proxy after statically checking the import graph and running the repository guard:

```sh
timeout 15s node scripts/check-tests-start-no-torrent.mjs
timeout 20s node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-name-pattern='current proof precedence' test/no-torrent/opening-trace-replay.test.js
```

## Cases

- A contiguous current plan bracket contains the owner's same-row logical branch mark followed by a matching scoped state, with no manufactured physical link. Replay must cover P4/P4.1 as not released and X1 as inapplicable because native, preserving the logical evidence without claiming successful service. Change one dimension at a time: absent mark, wrong op, wrong resource, wrong incarnation, generic milestone, out-of-order mark, state for another request/generation, records before accept or after prepare.
- Add an actual current operation and exact requester lifecycle for the same selected file after each negative branch. It must take precedence, preserve raw branch facts, and retain actual operation identity. Another request's otherwise real physical activity must not replace the exact disposition.
- A contiguous exact typed IPC round trip contains a blocked W3 first-wire or W4 metadata wait, then a later successful terminal with matching owner, op, resource and demand. Compare cut results with no terminal, a later terminal after the worker reply, a terminal for another owner operation/resource or another generation, and the true completion. The original wait is still raw evidence; none of the controls can silently replace it.

- An exactly attached W3 no-arrival-snapshot or W5 actual skip selects its explicit scoped disposition over the skipped same-operation summary, with no measured or completed physical service. A stale copy of the disposition earns no current proof.

No change to the trusted browser/proxy/worker watermarks, no service-rate credit or new timers, no end-to-end/live torrent validation on the Mac.

## Rules and exit

Fixed synthetic clocks and sequences, no subprocess/network behavior from the fixture, no playback. These tests are expected to fail on the original production base at the typed grammar check, before importing the as-yet absent replay module: branch selected, real operation, IPC send, or explicit W3/W5 disposition must be admitted by the new contract. `todo: AC-4` tracks these intentional reds until implementation. The full exit remains `npm test` with the static guard; prefer required project CI over a duplicate local full run.

# #597 final proxy controls, AC-2–4

## Scope and risk

Only three protected files change: `opening-trace-replay.test.js` covers the pure
contract's retry and cache attribution; `opening-file-observation.test.js`
covers `DownloadMaps`, `PlaybackResolution`, and `SegmentSourceRanges` at a
superseded direct read and a rebuilt projection; `opening-plan-disposition.test.js`
covers the real plan route, planner, torrent contents classifier, declarations
and probe owners on the primary-plus-sidecar path. The current evidence boundary
is high risk: give false credit and the opening model learns from a result that
does not belong to this request. Main/player, workers, app composition, actual
torrent work and output decisions are out of scope; the approved change is
observational, not a playback or retry change.

## Levels and commands

Unit: typed, contiguous browser/proxy prefixes in `opening-trace-replay.test.js`
prove cache attribution (AC-4) and explicit retry identity (AC-2/4) at a
selected plan cut, and a literal selected no-plan cut proves the direct locator
(AC-4). Integration: live owner methods in the other two files prove
the real map boundary (AC-3) and accepted sidecar plan boundary (AC-4); fake only
the underlying byte/index reader, probe process and torrent file list/transport.
No application, worker, client, torrent, network or Home Assistant run.

```sh
timeout 10s node scripts/check-tests-start-no-torrent.mjs
timeout --kill-after=2s 12s node --require ./test/no-torrent/support/refuse-torrent.cjs --test   --test-name-pattern 'resource-driven retry dispatch|contents retry dispatch|current retain does not itself|refreshed projection revisits|required sidecar probe|successful direct cut'   test/no-torrent/opening-{trace-replay,file-observation,plan-disposition}.test.js
```

## Cases

- A prior successful physical table read really starts and ends on the same
  owner/op/resource/file but another exact demander. An accepted current retain
  alone is insufficient; the same prior success and exact current retain with
  a fresh owner-returned table hit are the positive control. Wrong operation,
  missing prior answer, and after-prepare negative controls already exist.
- PlanWait: same wake/dispatch operation and resource, exact ordered prefix.
  Vary declared link, edge and request one at a time; each conflict removes the
  dispatch and records invalid-retry. Omission on either side is not disagreement.
  Keep a separate FilesRetry pending timer/wake + replacement dispatch, preserving
  the earlier pending link/edge with a new request and attempt. Reject self-link
  and wrong edge. No timer is actually armed in literal replay.
- Webseed and A17 each prove a no-plan cut with an exact real success and
  adopted same-row/op/resource/current attempt and matching locator. The same
  successful operation cannot prove a wrong cut locator or another direct
  branch row.
- Hold revision 7 in a real direct range read, let revision 8 map fresh
  bytes, and then return the stale range. Revisit the same interval using an
  actual new Timeline with identical boundaries. Legacy P4.1 begin/end,
  exact source interval, cache method, physical reads and the publication
  decide whether it really visited the old key; compare traced and untraced
  products. No valid current raw/merged geometry, held-cache credit or
  completed P4/P4.1 on that stale segment. Keep old no-revisit control.
- Select a native MP4 with/without an actually matched container-backed audio
  sidecar in the real planner. Let its source list require reading its own
  track table and hold the fake process output until the genuine probe starts.
  Returning the real native-read result and its deferred observation through
  the real declaration reader must not certify X1 skipped when the sidecar
  remains required. Exact current native-only path remains positive; compare
  product reply and probe calls with trace off.

## Rules and exit

Deterministic owner clocks and deferred promises; no sleep, real timers used
as conditions, network, or external test data. Bounded async tests. Expected
red on the released base: the map and sidecar owner fixtures reach genuine
legacy work but lack the current typed observation; literal replay precedes
the typed envelope/reconstruction API in the released base and cannot
meaningfully adjudicate the semantic assertions until that production API is
present. On the released base all six focused TODOs report expected red:
two missing typed owner observations (after the true evolved product
paths complete), and four refused typed event records (no missing
import, syntax failure, or timeout). Keep the tests `todo` until the implementation pass; unmark patch
must contain only marker removal. Repository pass/fail command: `npm test`
(CI; not authorized here).

# #597 current viewer-intent bridge controls

## 1. Scope and risk

Use the protected source-observation and plan-disposition fixtures.
The typed request bridge in the trace hooks, legacy context validator,
registration/files/plan route, and actual ViewerRequests ownership are the
high-risk seam: the diagnostic browser generation must not become playback
authority or get inferred from a seek. The existing real media/probe and map
branches remain unchanged. Other protected owner and 33-row contract tests
remain untouched. No real app, worker, torrent, network, or field test.

## 2. Level and command

Integration: direct invocation of installed real request hooks and real
registration/files/plan handlers with actual Viewers and ViewerRequests, a
memory registry, fake torrent metadata/byte/probe ports, and adopted seek
through the public viewer intent owner. It proves product parity and the
validated typed proxy witness, not a mock of the acceptance algorithm.
AC-1/2/4, guarded local focused checks:

```sh
timeout 10s node scripts/check-tests-start-no-torrent.mjs
timeout --kill-after=2s 12s node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  --test-name-pattern 'magnet registers|an old request closing|current viewer-intent bridge|prepared native plan|live sidecar|accepted plan with a required sidecar' \
  test/no-torrent/opening-{source-observation,plan-disposition}.test.js
```

## 3. Cases

- A currently registered viewer with no adopted seek accepts a strict wire
  context with seekId=null and a separately provided generation=ordinal 0.
  Numeric/opaque string variants under a real adopted seek are preserved
  distinctly in the validated current proxy witness, never in the wire seek
  identity. The same source request and metadata result are made with no
  tracing; product response, metadata read count and selected viewer/seek
  state are unchanged.
- Under a real current adopted seek, invalid/missing/duplicate generation,
  malformed or legacy (generation-bearing) strict context, absent context,
  wrong consumer or old/wrong/null seek, and opt-out do not produce any
  typed scope/remote adoption. Legitimate ordinary #574 identity records
  remain in well-formed current-context cases. The native strict six-field
  context continues accepting null and opaque seek IDs and rejecting the
  old generation-only shape.
- Existing old-close fixture uses current strict accepted contexts and two
  distinct typed opening generations; old close cannot retire the new scope.
- Existing plan tests run with an actual previously adopted selection;
  a stale request is superseded by a real new seek while declarations await.
  Preserve the native/required sidecar/probe, map absence/partial demand,
  untraced parity, and owner uncertainty assertions.

Check application behavior with trace on and off, protect exact test contents,
and use required CI for the full repository command.

### #597 protected repeated plan/read retry checks

**Scope and risk.** AC-2 and AC-4 verify the real `PlaybackPlanner.getReadyPlan` source subscription (`services/media/playback-planner.js`, `services/media/await-plan.js`), `MediaReadRequests` byte/memory rechecks, and reconstruction of their exact joined owner prefix. Repeating a still-pending recheck must not reuse the previous retry operation or invent a timer, operation, or successful result. Trace-off execution must keep the same ordinary order and returned data. No actual player, WebRTC endpoint, torrent, worker, disk, hardware buffer, or date-based deadline is required here. Fallback provenance has a separate owner check.

**Levels and commands.** Run the deterministic service boundary/integrated replay cases with `timeout 12s node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/opening-repeat-cycles.test.js`. The browser request/accept/prepare bracket is a literal, exact same-request fixture; the retry records inside it must come from the production owner. The new tests live in `test/no-torrent/`. Guard with `node scripts/check-tests-start-no-torrent.mjs`; lint only that file. Required full proxy exit: `npm test` in CI.

**Cases.** (1) A source subscription is installed before the initial plan read. Two distinct actual wake callbacks consume rechecks that still return pending before a third recheck returns the real plan. The first pair of callback notifications arrives while the initial read is gated; only the first uncoalesced callback wakes the deferred recheck. The clock distinguishes that original wake from the duplicate and the eventual dispatch. Each consumed callback has one distinct exact current operation, matching wake and dispatch in order, same resource and authenticated request, no scheduled deadline, and a true terminal. An idle notification cannot schedule an extra read. (2) A real callback while a plan read is in flight is withdrawn by an abort before the callback can start a recheck. The subscription ends, the old read does not restart, late notifications do not dispatch, and traced cancellation receives no credit as successful preparation. (3) A file statement starts waiting for ranges, returns pending after two actual byte-change retries (switching to memory on the second), and completes only after memory changes. A wrong-resource or other-file event does not dispatch. Distinct consumed operations retain the exact physical file and current request and replay cleanly. Both traces are replayed with the exact real dispatch list, then an extra valid-shaped wake at a new sequence on the already-dispatched first operation must be rejected. The enabled and disabled product traces are compared at the service boundary. The clock moves only at the cited stimulus; promises release exact controlled reads. No sleeps, network, real torrents or timers.

# #597 fallback range provenance, AC-3

## Scope and risk

- Exercise real `SegmentSourceRanges` packet fallback, `PlaybackResolution` and `DownloadMaps`. A range array legitimately remains in the ordinary cache after its map is superseded, but is high-risk evidence for the next projection: reusing the array does not prove current byte work.
- The direct indexed path has independent protected coverage. Network, actual torrents, worker acquisition, encode, retry loops and release are out of scope; none can make a retired range proof current.

## Types and levels

- One guarded process integration: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/opening-file-observation.test.js`. Fake only the source packet provider, clock, and map sinks. Two real nested async continuations and a microtask model the ordering without new waits in the product.

## Cases

- Old pass reads exact segment [0,4); a real replacement map starts from the packet result handoff after the provider has handed back the requested input and before the enclosing fallback consumes it. Confirm the old pass is suppressed for publication and the newly projected same segment revisits the real range cache under its unchanged physical interval. Untraced and traced product reads, resolved ranges, and publications are identical.
- That stale array cannot supply current raw/merged geometry, a range cache hit, or current completion/retention. A separate segment with an actually fresh fallback response must still expose positive scoped raw and merged geometry. Array contents and methods visibly distinguish the old cached result from the fresh owner read. Broader service rates and unsupported fallback inputs are out of scope for this continuation race.

Verify each exact callback, owner identity, terminal and cancelled branch; covered
physical observations retain their existing product path and currentness. The
guarded local check is followed by the required full CI command.

## Final transport and cut controls (AC-1, AC-2 and AC-4)

- Native bridge: `data-channel-viewer-lifecycle.test.js` checks real loopback headers before route sanitization. A uniquely authenticated viewer's strict context and separately validated diagnostic generation are the only typed carrier. Preserve ordinary responses and any valid legacy context when the generation is absent, invalid, noncanonical or duplicated. Check foreign ownership, the invalid native header shape and the following valid event separately.
- Reply ownership: `opening-source-observation.test.js` checks raw duplicates, an accepted null seek closed after real adoption, a next seek captured before adoption, a newly dispatched current request, and legacy-only registration. Current prepared proof belongs only to the independently bound request; neither an old reply nor an unbridged registration can become current typed evidence.
- Replay causality: `opening-trace-replay.test.js` checks the exact original opaque request when replacement FilesRetry has no explicit prior link. At a proven direct Webseed cut, preserve the selected native attach, end and adoption as evidence for the unused proxy prerequisites without inventing proxy work or quantities. A separately settled proxy plan retains its own completion evidence.
- Negative plan intake: `opening-pre-adoption-plan.test.js` holds the ordinary Fastify route result across real seek adoption. Attributed intake and reply must remain exact and negative, without becoming an accepted scope. The shared replay reports only the six named prerequisites as unknown for a unique matching bracket; wrong, missing, ambiguous or competing positive evidence does not qualify. The actual adopted route remains an independent positive control.

Run the four files under `timeout 16s node --require ./test/no-torrent/support/refuse-torrent.cjs --test` with the static no-torrent guard. These are bounded local controls; the required whole repository command remains `npm test` in CI.

## Selected join and request lifetime controls (AC-2, AC-4)

`opening-pre-adoption-plan.test.js` replays the exact selected A12→P3 bracket
for shared PlanWait. A wrong route or earlier request cannot supply it; a
cross-row reused operation or edge invalidates the selected evidence, while
an unrelated invalid retry does not spoil it or the browser-only input cut.
Complete contradictory positive and negative outcomes on the selected
request leave coverage incomplete. A distinct request's negative outcome
does not mute the ordinary completed plan. The request-only negative intake
must be outside the longer-lived legacy source-demand map even while the
ordinary reply is held, and discarded at its actual end.

Review the observer gates at the actual wait, retained container, range
resolution and warm keyframe paths. A later traced read of a cached container
must use its actual scope without an earlier capture; an untraced read cannot
allocate a diagnostic wrapper or claim work. Verify unchanged ordinary
reader identity, probe calls, retry and range outcomes with the same guarded
opening and adjacent service checks.

## Published opening replay package boundary (AC-4)

The closed contract publication list includes the pure `contract/opening-trace-replay.js` module with its exact `./opening-trace-replay.js` export mapped to itself. The proxy ships this same contract file, and the offline `scripts/replay-opening-trace.mjs` command beside the existing native installer. The explicit two added paths do not authorize a scripts directory, wildcard, or installation-time hook.

`contract-document.test.js` checks the literal contract export map and exact contract subset in both packages using `npm pack --dry-run --json --ignore-scripts`. `install-native-package.test.js` checks the proxy's exact files list, individually named scripts and lack of installation lifecycle hooks while retaining native installer portability checks. Run these guarded package suites locally; the required full CI command remains `npm test`.
