# Tasks: forecast-inputs-known (torrent-tv/meta#239, field check of 2026-12-22; also torrent-tv/meta#537)

Branch `fix/ttv-239-forecast-gates`, worktree `proxy-ttv-239-r2`, from `origin/main` 5799eea9 (proxy 2.108.46).
Paired server changes: `server/openspec/changes/stopped-for-seek-reported` (AC-33; commit 4 reads its field; the server
change merges after the add-on release carrying this proxy) and `server/openspec/changes/playlist-wait-supply-line`
(AC-34; independent). Diagnosis: meta `research/diagnosis-ttv239-ac9-round2-2026-12-22.md`. AC numbers continue those of
torrent-tv/meta#239 (AC-14 to AC-26 are the found-in-place defects of 2026-12-22).

## Pass/fail command

The repository's command is `npm test` (`biome lint .`, then every `test/no-torrent` test under the refuse-torrent
preload); CI runs it on the pull request. Locally only the files of the change in hand run, under `timeout` set from the
first measured passing run of the same files (none measured yet). Commit 1:

```
npx biome lint . && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/host-load.test.js test/no-torrent/processor-bound-shares.test.js
```

Commit 2 adds `test/no-torrent/host-load-availability.test.js` (new, or cases in `host-load.test.js`). Commit 3:
`test/no-torrent/one-budget.test.js`, `test/no-torrent/encode-inputs-admission-of.test.js`,
`test/no-torrent/run-admission-forecast.test.js`. Commit 4:
`test/no-torrent/request-demand.test.js`, `test/no-torrent/viewer-requests-request-demand.test.js`,
`test/no-torrent/viewer-assignments.test.js`. The kept-result files run beside commits 3 and 4 as a regression check:
`test/no-torrent/progress-forecast-state.test.js`, `test/no-torrent/forecast-kept-replay.test.js`,
`test/no-torrent/stored-forecast-noise.test.js`. The test writer adds, from `git grep -l` on 2026-12-22 or later, the
existing test files of every shared file a commit changes (`services/encode/host-load.js`,
`services/encode/quality/HostLoad.js`, `services/storage/MachineBudget.js`, `services/encode/EncodeInputs.js`,
`services/server/wire-outputs.js`, `services/server/ViewerRequests.js`, `services/viewer/request-demand.js`,
`services/viewer/Assignments.js`, `services/viewer/playback-readiness.js`) and lists them here.

No check starts a real torrent: every case uses plain values, fake readers (`readSystemCpu`, `readProcessCpuSeconds`,
`readEndedChildrenCpuSeconds`, a fake clock through `Date.now` mocks), the fake manager of
`test/no-torrent/helpers/manager.js` and the scenes of `test/no-torrent/support/`. Before a run, its files are read to
confirm they construct no WebTorrent, torrent worker, DHT node or swarm.

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-27 | Shares over the `/proc/stat` interval (commit 1, fixes #537). 4 cores, two readings whose `takenAt` differ by 4.5 s, `system` counters advancing `busy` 19.2 s, `idle` 0.1 s, `iowait` 0.1 s, process 2.0 s: `systemShare` 19.2/19.4, `processShare` 2.0/19.4, `rejected` empty, `elapsedSec` 4.5 (the old divisor gives 1.067 and `rejected: ["system=107%"]`). The same counters with `takenAt` 4.85 s apart: equal shares. `busy` 4.85 s with `idle` 14.55 s over 4.5 s: `systemShare` 0.25. `system: null`: `processShare` 0.25 for 1 s of one core of four, system and iowait null. A falling `busy` counter: `systemShare` null, `rejected` names `system`. The existing cases of `host-load.test.js` pass unchanged. | `test/no-torrent/host-load.test.js` (new cases beside "waiting for a disk is counted apart from working") |
| AC-28 | One machine sample (commit 2). `HostLoad` with fake readers and clock, ticks running, running, none running, running, running: `hostAvailability.known` is true after every tick from the second and `ProcessorBudget.leftKnown()` over it is finite at each. The first tick on either path leaves `hostAvailability` unset and `leftKnown()` null. A run alive at one tick and ended at the next, with the ended-children time advanced by its counter: the encoders' share equals that counter over the interval. | `test/no-torrent/host-load-availability.test.js` (new) |
| AC-29 | Availability edge lines (commit 2). Steady known: exactly one line, `host-load: availability known`, at the second tick. One falling `busy` counter between valid readings 5 s apart: one `host-load: availability unknown (system=...%)` and 5 s later one `host-load: availability known again after 5.0s`, no other availability line. A host whose system reader answers null, three ticks: one `host-load: availability unknown (no reading of /proc/stat)`. Captured logger. | `host-load-availability.test.js` |
| AC-30 | `MachineBudget.grantableFor` (commit 3). Allowance 1 GiB, `admitted encode inputs` holding and wanting 0, `pieces in memory` wanting 3 MiB: `grantableFor("admitted encode inputs")` is 1 GiB less 3 MiB while `allowedFor` is 0. After the claimant wants exactly that and the budget divides again, it is allowed exactly that; wanting twice the allowance, at least that. Others wanting more than the allowance: the claimant's `allowedFor`. Before a measured division, with free memory unreadable, or for an unknown name: null. | `test/no-torrent/one-budget.test.js` (the file that drives `MachineBudget`) |
| AC-31 | The ledger states the grantable room (commit 3). `EncodeInputs` last allowed 0 with `grantable` answering 1 GiB less 3 MiB: `memoryOf().ledger.allowedBytes` is that; with `grantable` null or absent: 0. `acquire` with a `reviseBudget` that does not call `allow`: refused as without `grantable`. The forecast of a packet-fed run claiming 2623878 bytes (the field's `encode input #775..#791 ... ready #775..#775, 2623878 bytes`, 08:49:11.889) over that ledger: finite `delaySeconds`, no `encoder-memory-release-unknown`; with `grantable` null, `encoder-memory-release-unknown`; a claim larger than the grantable room with nothing to release: `encoder-memory-release-unknown`. | `test/no-torrent/encode-inputs-admission-of.test.js` (it already reads `memoryOf()`), `test/no-torrent/run-admission-forecast.test.js` |
| AC-32 | Seek-stopped release (commit 4). `demandJobsOf` with a video stream `STOPPED` + `stoppedFor: "seek-restatement"`, the current generation, `seekAnsweredAgeMs` 200: release `{ kind: "released", at: -0.2 }`, no unavailable, the stream's fact carries `stoppedFor`. Without `stoppedFor`: `request-release-unavailable`. With it and `seekAnsweredAgeMs` null: `request-release-unavailable`, detail `seek-answer-unknown`. `requestDemandSnapshot`: `stoppedFor: "error"` on `STOPPED`, and `seek-restatement` on `IDLE`: null; `STOPPED` with no `stoppedFor`: kept. `requestSeek` with generation 4, then 5: no record for 4, the time of the call for 5; no integer generation: no record. `requestSeek` with generation 5 at t5, then 4 later: the record of 5 stays t5. `ViewerRequests` with a fake clock: seek of generation 3 at T, report of generation 3 with the marked stream, forecast at T + 0.2 s: no `request-release-unavailable`, the readiness line's stream fact carries `stoppedFor`; the same report after generation 4 was answered does not count. | `test/no-torrent/request-demand.test.js`, `test/no-torrent/viewer-requests-request-demand.test.js`, `test/no-torrent/viewer-assignments.test.js` |
| AC-33 | Server: the page states `stoppedFor: "seek-restatement"` while it waits for the `/seek` answer. | server change `stopped-for-seek-reported` |
| AC-34 | Server: the playlist wait reads the supply line after each progress read. | server change `playlist-wait-supply-line` |
| AC-35 | Field (Home Assistant host only, skill `ha-field-check`), after the add-on carrying this proxy and both server releases are live: AC-9 of the issue again, the film `c0930.com_chijyo0073.wmv`, about 7 minutes from open to `ended` (08:43:55 to 08:50:37 on 2026-12-22). The page is driven with CDP `Input.dispatchMouseEvent` / `Input.dispatchKeyEvent` events and the player is muted before any play (`AGENTS.md`, "Process" rule 11). Readings: (1) after the encode-rate line, 0 `playback readiness` lines with `delaySeconds: null`; (2) 0 `host-load: availability unknown` lines and 0 `host-load: ignored a reading` lines in the window; (3) 0 `encoder-memory-release-unknown`; (4) every readiness stream fact of a seek-stopped stream carries `stoppedFor`; (5) 0 page samples of "Required playback measurements are unavailable" after the encode rate is measured, every sample a nonterminal wait text or the start; (6) AC-9 (3), (4), (5) of the issue as written there; (7) 0 `NotAllowedError` in the client log (this settles the assumption that CDP input events count as trusted for activation). Proxy and page logs copied first, read whole (skill `live-proxy-diagnostics`), attached to the issue. | end to end on HA |

## Tasks

1. [x] Planner: this change, from the diagnosis of 2026-12-22.
2. [ ] Test writer (fresh, skill `writing-tests`): the test plan below, filled; tests of AC-27 to AC-32 marked
       `{ todo: '<AC id>' }`, each shown failing for its AC's reason; fakes only; mutation pass on the new and changed
       tests only. Existing fakes that build a `system` reading keep working: the divisor uses the three fields they
       already have.
3. [ ] Implementer (fresh, from the test commit): design 2.1 to 2.4 as four atomic commits, each with code, tests, docs
       (design 4) and its changeset: `fix(encode): read machine shares over the /proc/stat interval #ttv-239` (the
       message names torrent-tv/meta#537), `fix(encode): keep one machine sample across idle and running #ttv-239`,
       `fix(viewer): state the memory room the budget would grant #ttv-239`,
       `fix(viewer): place a seek-stopped stream's release at the seek answer #ttv-239`. The fourth, the last commit
       of the pull request, archives this change (`openspec archive forecast-inputs-known`). Before the first push:
       `git rebase --fork-point origin/main`, the full pass/fail command, folded commits.
4. [ ] Reviewer: one reviewer, every lens; design 2.1 to 2.4 against the diff; no new dependency.
5. [ ] Coordinator: merge by rebase; release App publishes; add-on release carrying it; the server changes merge after
       it (`stopped-for-seek-reported` needs it); close torrent-tv/meta#537 after the release.
6. [ ] Field check AC-35 on the Home Assistant host; the result is recorded on torrent-tv/meta#239.

## Test plan

Written by the test writer (skill `writing-tests`), 2026-12-22. Four test commits, one per planned code commit, each test
marked `{ todo: '<AC id>' }` where it fails before its code commit.

### 1. Scope and risk

Files in scope and the tests covering each:

| code file (commit) | tests |
|---|---|
| `services/encode/host-load.js` `shareOfMachine` (1) | `host-load.test.js` (AC-27: six marked cases; two unmarked cases that keep the system-less divisor and the refusal of a falling counter), `processor-bound-shares.test.js` (fixtures only) |
| `services/encode/quality/HostLoad.js` (2) | `host-load-availability.test.js` (new: AC-28, AC-29), `host-load.test.js` |
| `services/storage/MachineBudget.js`, `services/storage/wire.js` (3) | `one-budget.test.js` (AC-30, through `MachineBudget` and through the wired surface `wireMachineBudget`) |
| `services/encode/EncodeInputs.js` (3) | `encode-inputs-admission-of.test.js` (AC-31 at the ledger and the admission), `run-admission-forecast.test.js` (AC-31 through the real forecast over `memoryOf()`) |
| `services/viewer/request-demand.js` (4) | `request-demand.test.js` (AC-32: `demandJobsOf`, `requestDemandSnapshot`) |
| `services/viewer/Assignments.js`, `services/server/ViewerRequests.js` `requestSeek` (4) | `viewer-assignments.test.js` (AC-32: the record by generation, through `requestSeek` on a manager of its own) |
| `services/server/ViewerRequests.js` forecast input, `services/viewer/playback-readiness.js` (4) | `viewer-requests-request-demand.test.js` (AC-32: the forecast of a seeking viewer, the readiness line), `viewer-forecast-state.test.js` (the age of the seek answer is noise) |

Files out of scope: `services/server/wire-outputs.js` (composition only: `grantable: () => parts.machineBudget.grantableFor(...)`;
`composition-root-states-no-facts.test.js` refuses facts in it, AC-35 shows the wiring in the field; the wired surface it
reads is tested in `one-budget.test.js`), `services/encode/memory-ledger.js` and `resource-schedule.js` (unchanged by design),
`readSystemCpu` (unchanged), the server changes (AC-33, AC-34, the server repository's own plans).

Depth per risk area. High risk (every case of part 3): the processor share (a wrong share refused or accepted decides
whether every forecast is unavailable), the availability's known state across the two paths, the edge lines, the grantable
room (a wrong lower bound admits a run the budget would refuse), the release of a stopped stream. Low risk (the main positive
case and one negative): the ledger's `allowedBytes` source and the `stoppedFor` validation. Nothing here touches torrent
startup: no test constructs a torrent client, a worker or a pool (`node scripts/check-tests-start-no-torrent.mjs` reports
none; `refuse-torrent.cjs` is loaded in every run). The memory facts reach a real `EncodeInputs` and a real
`MachineBudget`, both over fakes; the proxy-side manager is `managerWithOwnStore({ planless: true })`, which plans and spawns nothing.

### 2. Types, levels and commands

Every case is a unit test or an integration test at the lowest level that shows the AC; none needs a higher one except
AC-35 (field, not the test writer's). Each run is one file, from the repository root, under `timeout 300`:

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js
```

| commit | files | level |
|---|---|---|
| 1 | `host-load.test.js`, `processor-bound-shares.test.js` | unit (plain readings) |
| 2 | `host-load-availability.test.js`, `host-load.test.js` | unit: real `HostLoad` and `ProcessorBudget` over a fake machine (a clock, the three `/proc/stat` counters, the runs alive, the ended-children time) and a captured logger |
| 3 | `one-budget.test.js`, `encode-inputs-admission-of.test.js`, `run-admission-forecast.test.js` | unit (budget, ledger); integration (the real forecast over a real `EncodeInputs.memoryOf()`) |
| 4 | `request-demand.test.js`, `viewer-assignments.test.js`, `viewer-requests-request-demand.test.js`, `viewer-forecast-state.test.js` | unit (`demandJobsOf`, `requestDemandSnapshot`, the kept-result marks); integration (`requestSeek` and the progress route of a manager with a fake clock) |

Regression runs beside each commit (not changed by it, they must stay green): commits 3 and 4 run
`progress-forecast-state.test.js`, `forecast-kept-replay.test.js`, `stored-forecast-noise.test.js`. Existing test files of the
shared files a commit changes, from `git grep -l` on 2026-12-22 (the implementer runs the ones of the files its commit changes):

- `host-load.js`, `HostLoad.js`: `host-load.test.js`, `processor-bound-shares.test.js`, `units.test.js`.
- `MachineBudget.js`: `cold-start-measurements`, `encode-inputs`, `index-memory`, `one-budget`, `one-resource-divided`, `open-memory-local`.
- `EncodeInputs.js`: `encode-inputs-admission-of`, `encode-inputs-road`, `encode-inputs`, `failed-encoder-still-serves-what-exists`,
  `failed-run-production-goes-on`, `forecast-resources`, `input-copy-while-open`, `input-selection-diagnostics`, `open-measurement-stretch`,
  `open-measurement`, `original-input-disk`, `original-input-sharing`, `original-input-stretch`, `played-outputs-of`,
  `refused-piece-names-its-ends`, `resource-schedule`, `run-admission-forecast`, `run-copy-split-forecast`,
  `run-is-told-where-its-pieces-end`, `run-refusal-names-reason`, `run-starts-inside-its-input`, `speed-reading-scope`.
- `wire-outputs.js`: `composition-root-states-no-facts`, `helpers-renditions`, `manager-surface`, `one-authority`, `startup-readings`,
  `state-dir-resolved-once`, `units`, `viewer-changes`.
- `ViewerRequests.js`: `address-names-picture`, `encoder-projection-capture`, `last-viewer-departure`, `one-authority`,
  `progress-forecast-state`, `request-demand-forecast-report`, `run-admission-forecast`, `same-height-switch`, `segment-hold-supersede`,
  `soundtrack-opens-with-session`, `source-files-route`, `source-stats-route`, `stored-forecast-noise`, `units`,
  `viewer-forecast-parity`, `viewer-forecast-state`, `viewer-playback-state`, `viewer-requests-admission`,
  `viewer-requests-request-demand`, `viewer-requests-wait-estimate`, `viewing-generations`.
- `request-demand.js`: `audio-buffer-continuity`, `forecast-resources`, `forecast-tail`, `link-schedule`, `playback-readiness-demand`,
  `playback-readiness`, `playback-start-regressions`, `progress-forecast-state`, `readiness-browser-processing`,
  `request-demand-forecast-report`, `request-demand`, `run-admission-forecast`, `run-copy-split-forecast`, `source-arrivals`,
  `source-service`, `speculative-hold`, `stored-forecast-noise`, `viewer-report-request-demand`, `viewer-requests-request-demand`.
- `Assignments.js`: `viewer-assignments`. `playback-readiness.js`: the files of the line above and `encoder-projection-capture`,
  `pieces-only-in-pieces-js`, `progress-forecast-phase`, `progress-start-refusal`, `speed-readings`, `viewer-playback-state`.

### 3. Case coverage

Positive, negative and boundary cases, by AC. Marked cases fail before their code commit; unmarked cases pass before and
after and guard what must not move.

AC-27 (`host-load.test.js`).
- Positive (marked): a lagging `takenAt` is not rejected and `elapsedSec` stays 4.5 (the old divisor gives `system=107%`); the
  process share is 2.0 / 19.4 (the old divisor gives 0.111); the same counters over `takenAt` 4.85 s apart give equal shares
  (the old divisor gives a null `systemShare` for the lagging one); a quarter of the machine over 4.5 s reads 0.25 (the old
  divisor gives 0.269).
- Boundary (marked): machine seconds equal to zero, and below zero, give no share (the old divisor gives a share of 0); a
  process one tick over the machine seconds is kept because the allowance is of the wall interval (the old divisor gives 0.980).
- Negative (unmarked, pass before): no system counters in either or in one reading leaves the process share on the wall clock and
  the cores and the system and iowait shares null; a falling `busy` counter is refused naming `system`; a process counter
  beyond the machine seconds is refused naming `process`.
- Changed existing cases, which passed on a divisor that the specification changes: fixtures that gave `idleSeconds` 0 or none now state it so that the three counters add up to the wall time times the
  cores (`host-load.test.js`: the idle availability, the worker that never answers, the share left to a measured process, the run
  cost; `processor-bound-shares.test.js`: the startup reading and the availability under a bound). The case that refused
  `system=2422%` now refuses a process counter beyond the machine, because a system share cannot exceed 1 over its own counters
  (design 2.1); the tick-rounding case reads the process share for the same reason; the idle availability's "not a share of
  anything" is a busy counter that goes back.

AC-28 (`host-load-availability.test.js`).
- Positive (marked): ticks running, running, none, running, running keep `known: true` and a finite `leftKnown()` from the
  second; a run alive at a running tick and ended by the idle tick is counted by the ended-children time (0.6 cores of other
  work, not 1.2); a run started between an idle tick and a running tick is counted by its whole counter.
- Positive (marked): a run alive at a running tick and gone at the idle tick while the ended-children time has not advanced
  by its counter (`encoderCpuBetween` `complete: false`) leaves `hostAvailability` as the running tick set it. Unmarked: the
  same on the running path (a run gone, another started, ended-children time unchanged).
- Positive (marked): the same idle tick, with the source watched, writes one machine line (`host-load: ffmpeg=`) that says
  `(a run was not read; availability kept)`.
- Boundary: the first tick on the idle path leaves `hostAvailability` unset and `leftKnown()` null (marked); the first tick on
  the running path the same (unmarked, true before).
- Changed existing cases: `host-load.test.js` no longer asserts `known: false` after the first idle tick (now unset), and finds
  the machine line by `host-load: ffmpeg=` because `host-load: availability ...` lines now exist.

AC-29 (`host-load-availability.test.js`, captured `logger.info`).
- Positive (marked): steady known writes exactly `host-load: availability known` at the second tick and nothing at the first or
  after; one falling counter writes `unknown (system=-5%)` and, 5 s later, `known again after 5.0s`; a first determination that
  is unknown is followed by `known again after 5.0s`.
- Boundary (marked): two falling counters in a row write one unknown line, and the known-again line counts 10.0 s from it; a null
  system reader writes one `unknown (no reading of /proc/stat)` in three ticks, on the running path and on the idle path.
- Corrected and marked: counters read at both ticks that did not advance (a fourth tick of equal `/proc/stat`, on both paths)
  write `unknown (/proc/stat counters did not advance)`, not `no reading of /proc/stat`; a system reader answering the same
  counters at three ticks writes that one line.
- Positive (marked): two ticks with the same clock reading (`takenAt`) and `/proc/stat` read at both write one
  `unknown (the readings' clock did not advance)`. The rule "one function computes the machine seconds" is structural and has
  no behaviour test of its own.
- Not covered: `shareOfMachine` answering null (two ticks at one instant): the specification names no line for it.

AC-30 (`one-budget.test.js`).
- Positive (marked): allowance 1 GiB, `admitted encode inputs` holding and wanting 0, `pieces in memory` wanting 3 MiB:
  `grantableFor` 1 GiB less 3 MiB while `allowedFor` is 0; an ask of exactly that is given exactly that; of one byte more and
  of twice the allowance, at least that; the wired budget answers the same.
- Boundary (marked): others wanting more than the allowance (the claimant's `allowedFor`, a proportional share below its ask) and
  exactly the allowance (0); only claimants of the same resource are the others.
- Negative (marked): null before a measured division, when free memory is unreadable, and for an unknown name.

AC-31 (`encode-inputs-admission-of.test.js`, `run-admission-forecast.test.js`).
- Positive (marked): `memoryOf().ledger.allowedBytes` is the grantable room though the last division gave 0, and a finite 0
  replaces 7 allowed bytes; the forecast of a packet run claiming 2623878 bytes over a real `memoryOf()` with that room is finite
  and not `encoder-memory-release-unknown`; a claim of exactly the room is admitted.
- Negative (unmarked): null, absent, `NaN` or infinite `grantable` states the bytes last allowed; the forecast names
  `encoder-memory-release-unknown` with no grantable source and with one claim byte over the room; `acquire` with a `reviseBudget`
  that never allows refuses as without `grantable` and the request waits for memory.

AC-32 (`request-demand.test.js`, `viewer-assignments.test.js`, `viewer-requests-request-demand.test.js`, `viewer-forecast-state.test.js`).
- Positive (marked): a video or soundtrack stream `STOPPED` for `seek-restatement` with the seek answered 0.2 s ago is released
  at -0.2 with its fact carrying `stoppedFor`, the age of the report not added, the fragment the page does not hold (as `IDLE`)
  and not gated by the forward limit; `requestDemandSnapshot` keeps the field on `STOPPED`; the record of the seek answer is by
  generation (4 has none, 5 has the call's time), replaced by a second seek of the generation; through `ViewerRequests` the
  forecast is not `request-release-unavailable` and the readiness line carries the stream's `stoppedFor`; the age of the seek
  answer is noise of a kept result.
- Negative (marked): `stoppedFor` with no seek answer (null or absent) is `request-release-unavailable`, detail
  `seek-answer-unknown`, also through `ViewerRequests` for a seek that stated no generation; `stoppedFor: "error"` or `7` on
  `STOPPED`, and `seek-restatement` on `IDLE` or `FRAG_LOADING`, are refused; a seek stating no integer generation (`NaN`, 5.5,
  absent) makes no record and leaves the earlier one.
- Negative (unmarked, pass before): `STOPPED` without `stoppedFor` is `request-release-unavailable` whatever age a seek answer has
  and is kept by the snapshot; a report of a generation the proxy has left does not count; what the page stopped a stream for is a
  mark of a kept result.
- Interface the tests fix, named in design since 2026-12-22: `viewer.assignments.seekAnsweredAt(generation)` answers the time
  in milliseconds (`Date.now()` of the seek's call) or null, read for the viewer's current generation only; `requestSeek` writes it.
  The readiness line's stream fact is found by its `stoppedFor` anywhere in the line's `demand`.
- Not covered: a seek answer of age 0 (the specification writes the release both as `0 - age/1000` and `-(age/1000)`, which differ
  for zero as a number); a seek of a generation below the current one (the specification does not say whether it records).

### 4. Rules and exit

1. Every marked case fails before its code commit, for the reason of its AC, with the commands of part 2. Expected failures,
   seen on 2026-12-22: commit 1, six cases of `host-load.test.js`: `rejected: ["system=107%"]` for the lagging reading, shares over
   `elapsedSec x cores` (0.111, 0.269, 0.980, a null `systemShare`), a share of 0 where the counters did not advance; commit 2,
   ten cases of `host-load-availability.test.js`: `known: false` or an unset availability after a switch, no availability line in
   `logger.info`; commit 3, eleven cases of `one-budget.test.js` (`grantableFor is not a function`, which is that AC's reason: the
   method does not exist yet), two of `encode-inputs-admission-of.test.js` (`allowedBytes` 0 where 1070596096 or 0 is stated) and two
   of `run-admission-forecast.test.js` (`encoder-memory-release-unknown`); commit 4, nine cases of `request-demand.test.js`
   (`request-release-unavailable`, no `stoppedFor` kept, no `seek-answer-unknown` detail), four of `viewer-assignments.test.js`
   (`seekAnsweredAt is not a function`), three of `viewer-requests-request-demand.test.js` (`request-release-unavailable`, no
   `stoppedFor` fact in the line, no detail) and one of `viewer-forecast-state.test.js` (the seek answer's age ends the result).
2. Determinism: the clock is `Date.now` of the test (`t.mock.method` or an assignment restored in `t.after`); no timer, no
   sleep, no network; a state that did not change is shown by the next tick, never by waiting.
3. No test of an operation that can block waits for anything but its own promise: `acquire` and `poll` are awaited on fakes
   that answer.
4. One behaviour per test; the name states it.
5. Exit: `npm test` (`biome lint .`, then every `test/no-torrent` test under the refuse-torrent preload), run by CI; locally only
   the files of the commit in hand under `timeout`.
6. Mutation pass: after the implementer's commits, by a fresh test writer, on the files named in part 2 only.
