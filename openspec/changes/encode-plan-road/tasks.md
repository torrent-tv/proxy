# Tasks: encode-plan-road (torrent-tv/meta#478)

Branch `fix/ttv-478-plan-road`. Pass/fail command: `npm test` in the proxy.
No check on this Mac starts a real torrent: `planEncoders` gets a
`CoverageMap` and plain values; `EncodeOrchestrator` gets fake runs, a fake
`makeRun` and a fake clock; `EncodeInputs` gets a fake `resolve` and
`readRanges` as in `test/no-torrent/encode-inputs.test.js`; `EncodeRuns` gets
a fake host. Every new test file runs with
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test <file>`.

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-1 | The cause is named by the replay (issue AC-1). | Done: meta `research/encode-plan-churn-2026-12-13.md`, readings 11–19. |
| AC-2 | Consecutive plans with unchanged inputs keep the same runs (issue AC-2): spec scenarios "Consecutive plans … (AC-2, 2026-12-12)", "(AC-2, 2026-12-13)" and "A closed loop makes the film instead of cycling". | `test/no-torrent/encode-plan-road.test.js` (new): passes after the change; with `roadFrom` absent the 2026-12-12 state answers a stop or a move. |
| AC-3 | No run is stopped before it writes a segment unless the plan's inputs changed since it started (issue AC-3): spec scenarios "A run whose first segment comes after the measured start cost" and "A changed input may stop a young run, and says so". | `test/no-torrent/encode-orchestrator-young-run.test.js` (new), fake runs and fake clock. |
| AC-4 | The span that stalled twice plays without a stall (issue AC-4). | HA host only (skill `ha-field-check`): Firefly S01E01 from 1277 s to 1540 s in Chrome Canary on the Mac, muted; page log has no `ADVANCING -> STALLED`. |
| AC-5 | A paused viewer does not keep the encoder cycling (issue AC-5). | HA host only: pause 9 min after the cushion is full; the proxy log of that window has no `encode-run stopped … (0 segment(s))` line containing `the plan's inputs since it started are unchanged`. |
| AC-R | `EncodeInputs.roadFrom` and `EncodeRuns.roadFromAt` answer as the spec's second requirement says, without side effects. | `test/no-torrent/encode-inputs-road.test.js` (new). |
| AC-L | The two log additions of the spec's last requirement. | In the AC-3 test file, with a recording logger. |
| AC-D | Existing plan tests pass unchanged with `roadFrom` absent; `docs/encode-architecture.md` and a `fix` changeset are present; `npm test` exits 0 after every commit. | CI, review. |

## Tasks

1. [ ] Test writer (fresh, skill `writing-tests`): write the test plan under
   "Test plan" below; write the tests of AC-2, AC-3, AC-R and AC-L marked
   `{ todo: '<AC id>' }`; show each fails for its AC's reason on this commit;
   commit `test(encode-plan): AC-2 AC-3 AC-R AC-L road of a start #ttv-478`.
   - AC-2 inputs: the table "Replay inputs" of the research note, with the
     windows JSON of 12-12 log line 1197237 and census log line 393239 copied
     into the test as data (not read from the logs at test time). The live
     runs are plain objects `{ id, from, to, head, speedX: 0, fixedEnd: true,
     startedAt }` with `startedAt = now - age`; each is claimed in the
     `CoverageMap` for its own number. The closed loop follows reading 18 of
     the research note.
   - AC-3: an `EncodeOrchestrator` built as in
     `test/no-torrent/encode-orchestrator.test.js`, with `now` a fake clock,
     `roadFrom: (address, at) => at`, a `makeRun` that returns a fake run
     (`fixedEnd: true`, `to = from`, `head = from`, `isAlive`, `stop(because)`
     recording the reason, `startedAt` from the fake clock) whose head moves
     past `from` and which ends when the clock passes
     `startedAt + 1090 ms + one piece at the plan's speed`.
2. [ ] Implementer (fresh, worktree from the test commit, `git worktree add
   ../proxy-ttv-478-impl <test-sha>`), in this order, removing each `todo`
   marker its step makes pass; `npm test` exits 0 after each commit:
   1. `services/encode/EncodePlan.js`, `planEncoders`:
      - add the parameter `roadFrom = () => Number.POSITIVE_INFINITY` and its
        JSDoc (what it is, who answers it, why `+Infinity` is the default);
      - move `stretchAt` (now at `:579–582`) above the enumeration;
      - add `roadOfStart(at)`, memoised in a `Map` per call, computed as in
        design §3.1;
      - use `through: roadOfStart(position)` for the `"new"` encoder of the
        enumeration (`:458`) and of `encodersOf` (`:540`), and in place of
        `Number.POSITIVE_INFINITY` for a run away from its head (`:469`,
        `:535`);
      - give `gapFinderFor` a fifth parameter `roadOfStart` (default
        `() => Number.POSITIVE_INFINITY`) and use `alsoPlaced.map(roadOfStart)`
        for the roads at `:1215`; pass it from the `placeEncoders` call;
      - add `road: roadOfStart(at)` to every `start` and `move` action
        (`:589–594`, `:600–608`), to the `PlanAction` typedef, and keep it on
        `hold` actions built from starts;
      - leave `roadEndOf`, `latenessOf`, `cheaperThan`, `worseWithout` and
        `neverSec` as they are.
      Commit `fix(encode-plan): price a start with the road its run is given #ttv-478`.
   2. `services/encode/EncodeInputs.js`: `roadFrom(output, at)` as in design
      §3.2, with JSDoc; it reads `#original` and `#requests` only.
      `services/encode/EncodeRuns.js`: a private `#sessionAt(address)` taking
      the lookup out of `makeRunOrRefusal`, used by `makeRunOrRefusal` and by
      the new `roadFromAt(address, at)` of design §3.2.
      Commit `feat(encode-inputs): answer the road of a start without preparing it #ttv-478`.
   3. `services/encode/EncodeOrchestrator.js`: constructor parameter
      `roadFrom` (JSDoc; default `() => Number.POSITIVE_INFINITY`); in
      `#reconcileOne` pass `roadFrom: (at) => this.roadFrom(address, at)` and
      `now: this.now()` to `planEncoders`; print ` road #<n>` (or ` road end`)
      after each start and move in the `encode-plan on` line (`:1093–1101`);
      build the basis of design §3.5 item 2 once per `#reconcileOne`, give it
      to `#start`, which stores it in a `WeakMap` keyed by the run it made,
      and to `#stop`, which appends the reason suffix when
      `Number(run.head) === Number(run.from)`.
      `services/server/wire-outputs.js`: `roadFrom: (address, at) =>
      parts.encodeRuns.roadFromAt(address, at)` beside `makeRun` (`:1079`).
      Commit `fix(encode-orchestrator): pass the road of a start and say why a young run stops #ttv-478`.
   4. `docs/encode-architecture.md`: a section "What a start is priced to
      reach" (design §2–§4 in short) after "Why an encoder is not moved for
      nothing, and it is not a rule"; the example and text of "What the log
      says when anything is placed or taken away" with ` road #<n>`; the stop
      reason suffix. A `.changeset/*.md` of type `patch` for
      `@torrent-tv/proxy` naming the fix. Commit
      `docs(encode-plan): the road of a start and its log #ttv-478`.
   Amended 2026-12-13 after review round 1 of torrent-tv/proxy#89 (meta
   AGENTS.md, "Process" rule 3: a commit carries its docs): steps 1–4 land as
   one commit, `fix(encode-plan): price a start with the road its run is given
   #ttv-478`, holding the code of all four steps, `docs/encode-architecture.md`
   and the changeset. The same commit gives the `move` that the final pass of
   `planEncoders` makes out of a `keep` its `road` (spec requirement 1, "Every
   `start` and `move` action SHALL carry that road") and the `@param roadFrom`
   of the `EncodeOrchestrator` constructor JSDoc.
3. [ ] Reviewer approves on the current head; CI green; merge by rebase.
4. [ ] Release; HA add-on update; AC-4 and AC-5 on the HA host; logs attached
   to the issue.
5. [ ] Separate issue for design §6 (the open measured from the run's first
   speed reading), opened by the coordinator.

## Test plan

Written by the test writer (skill `writing-tests`). Level: unit for the plan,
the input admission and the road lookup; integration for the orchestrator with
the real plan, a fake run and a fake clock. No end-to-end test here: AC-4 and
AC-5 are checked on the Home Assistant host (tasks 4).

### 1. Scope and risk

Files in scope and the tests covering each:

| File | Change | Tests |
| --- | --- | --- |
| `services/encode/EncodePlan.js` | `roadFrom`, `roadOfStart`, `road` on `start` and `move` | `test/no-torrent/encode-plan-road.test.js` |
| `services/encode/EncodeInputs.js` | `roadFrom(output, at)` | `test/no-torrent/encode-inputs-road.test.js` |
| `services/encode/EncodeRuns.js` | `roadFromAt(address, at)`, `#sessionAt` | `test/no-torrent/encode-inputs-road.test.js` |
| `services/encode/EncodeOrchestrator.js` | `roadFrom`, `now`, ` road #n` in the plan line, the stop-reason suffix | `test/no-torrent/encode-orchestrator-young-run.test.js` |
| `services/server/wire-outputs.js` | wires `roadFrom` | not tested alone: a one-line wiring; the orchestrator test builds `EncodeOrchestrator` itself, and the field check AC-5 reads the real wiring on the host |
| `docs/encode-architecture.md`, `.changeset/*.md` | docs | AC-D, review |

Files out of scope: `CoverageMap.js`, `InputFailures.js`, `EncodeRun.js`
(unchanged; their behaviour is the plan's, the road lookup's and the
orchestrator's inputs here); `latenessOf`, `cheaperThan`, `worseWithout`,
`neverSec` (the spec leaves them as they are); the open measurement of design
§6 (separate issue); the existing plan tests (`encode-plan.test.js`,
`encode-orchestrator.test.js`, ...) which AC-D keeps passing unchanged.

Depth per risk area:

1. The plan's price of a start (the state machine of what runs where): high.
   Every place the spec names has its own test: the enumeration of
   arrangements, the score with and without each run, the gap finder's starts
   placed earlier in the pass, the gap offered to a run standing on made film,
   and the road's three answers (`+Infinity`, finite, not a number).
2. The orchestrator's stop and move of a young run: high. Both logged dates
   replayed whole, in the plan alone and in the orchestrator.
3. The input admission and the failure bound: high for the answer, because the
   plan trusts it without keeping a copy; its absence of side effects is
   tested.
4. The field log lines: medium. Each of the two additions has its positive
   case and the negative case that its suffix is not added where it must not
   be.
5. Torrent startup: none of the code reaches it; every test runs under
   `refuse-torrent.cjs` and builds only fakes.

### 2. Types, levels and commands

Every file runs alone with
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test <file>`:

1. Unit, AC-2: `test/no-torrent/encode-plan-road.test.js` (`planEncoders` over
   a `CoverageMap`, plain-object runs, the windows of both logged lines copied
   in as data).
2. Unit, AC-R: `test/no-torrent/encode-inputs-road.test.js` (`EncodeInputs`
   with fake `resolve`, `heldRanges`, `readRanges`; `EncodeRuns` with a minimal
   host, and with `managerWithOwnStore` where a recorded input failure is
   needed).
3. Integration, AC-3 and AC-L: `test/no-torrent/encode-orchestrator-young-run.test.js`
   (the real `EncodeOrchestrator` and `planEncoders`; a fake run that writes
   its segment `firstByteWaitSec` plus one piece after it starts; an injected
   clock; a fixed disk coverage).

The exit command is `npm test` in the proxy (lint plus every `no-torrent` test).

### 3. Case coverage

AC-2, `encode-plan-road.test.js`:

1. Positive: both logged states keep the three runs for `now` advanced by 0,
   50, 100, 300, 1000 and 5000 ms (spec scenarios "(AC-2, 2026-12-12)" and
   "(AC-2, 2026-12-13)"); a closed loop of 16 plans 70 ms apart on each date
   stops and moves nothing and writes at least one segment.
2. Each place the road is priced, from a small film (`SMALL_FILM`) so one
   state shows one place: a fresh encoder in the enumeration (a run on made
   film is moved, not stopped and replaced); starts placed earlier in the pass
   in the gap finder; a run moved away from its head in the score with and
   without each run; a run standing on made film offered the gap in front of
   it.
3. The road carried by actions: a start cut at its own stretch (`road` 1 where
   the input reaches 200); a road shorter than the stretch (`road` 2, `to` 9);
   a road of an unbounded stretch (`to` -1, `road` 2); no `roadFrom` (`road`
   `+Infinity`).
4. The road of a `move` made by the final pass out of a `keep` whose road
   reaches the next placed start (review round 1): one live run
   `{ from: 0, to: -1, head: 0 }`, no `fixedEnd`, `maxRuns` 2, windows #0..#9
   and #50..#59, no segment count; the plan moves it to #0..#49 and the move
   carries the road of a start at #0 (spec requirement 1): `+Infinity` with no
   `roadFrom`, `2` where `roadFrom(at)` is `at + 2`; with `roadFrom(at) = at`
   the plan keeps the run, and every move it returns still carries its own
   `from`.
5. Boundary and negative: a road that is not a number (`undefined`, `NaN`, a
   string) is the start; a road below the start (0) is the start.
6. Controls that hold before and after the change, so a mutant of the default
   shows: `roadFrom` absent on the logged state still stops or moves a run;
   `roadFrom` answering `+Infinity` gives the same actions as absent.

AC-3 and AC-L, `encode-orchestrator-young-run.test.js`:

1. Positive: with the road wired and every input unchanged, no run of either
   logged date's windows is stopped before it writes its segment, until the
   first three have written (AC-3).
2. A changed input says so: windows that no longer want the run's number stop
   it 200 ms after it started with a reason ending `it wrote nothing in 200ms,
   and the plan's inputs since it started are changed: windows` (AC-3); the
   ready count (`ready 431→877`), `maxRuns` (`maxRuns 3→1`), and the speed, the
   start cost and the stop cost together (`speed`, `firstByte`, `kill`, and
   `windows`) are named (AC-L).
3. An unchanged basis is said as unchanged: with the road not wired the plan
   still stops young runs and the reason ends `the plan's inputs since it
   started are unchanged` (AC-L).
4. A run the plan did not start, stopped, says `it wrote nothing, and the plan
   did not start it`; a run that has written something gets no suffix (the
   negative case).
5. The plan line: `start #154..#876 road #154` with the road wired; `road end`
   with it not wired; only a `start` and a `move` carry a road, never a `stop`
   or a `keep`.
6. The road is asked for the output's own address (the road answers
   `+Infinity` for any other).

AC-R, `encode-inputs-road.test.js`:

1. `EncodeInputs.roadFrom`: a prepared stretch answers its end; a stretch keyed
   one number before answers its end; the first and last number of a stretch
   answer its end, the number after it answers itself; a stretch keyed one
   before that ends before the start answers the start (the field case of
   torrent-tv/meta#341); nothing prepared, an input waiting for bytes and an
   output nothing was resolved for answer the start; a packet input answers
   `+Infinity`; the question changes no request, `held()`, `wanted()`,
   `required()`, resolution count or log line.
2. `EncodeRuns.roadFromAt`: no session of the address, and no input admission,
   answer `+Infinity`; with both, the admission's answer for the session of
   that address; `+Infinity` stays unbounded; a failed longer input
   (#157..#160, retried alone) bounds the answer to #156 for #154, to #157 for
   #157, and leaves #158 unbounded (160).

Cases not covered, with the reason:

1. `wire-outputs.js` wiring: see section 1.
2. `ready` basis when a set loses one number and gains another reads
   unchanged: a stated limit of the log line (design §3.5), not behaviour.
3. `+Infinity` roads reach `latenessOf` unchanged: the existing plan tests
   (AC-D) cover it; here the `+Infinity` control compares against the absent
   `roadFrom`.
4. `now` passed by the orchestrator: in 480 states searched by the test writer
   (speed 1 to 20, start cost 0.45 to 10 s, one to three runs, `maxRuns` 1 to
   3, no road given; with the road at the start in a smaller set) no action of
   the plan differed between a run aged 0 ms and one aged 10^9 ms, so no plan
   answer shows whether the orchestrator passes its clock; the tests give the
   orchestrator a clock and do not assert the pass-through.

### 4. Rules and exit

1. Every new test marked `todo` fails on the commit before the code, for the
   reason of its AC. Expected failures, from this commit's base `ecada668`
   (command: the file's own, above):
   1. AC-2, logged states: the assertion message names the plan's answer,
      `stop[#714], stop[#715], move[#716] #0..#282` (2026-12-12) and
      `stop[#155], move[#153] #0..#1, move[#154] #156..#876` (2026-12-13); the
      closed loop lists a stop and a move from plan 3 on.
   2. AC-2, one place per state: the actions' `road` is `undefined` where the
      test expects the number; the gap and the move cases also differ in their
      actions.
   3. AC-3: the stops before a write are listed with their reasons, `the film
      is no worse off without it` and `standing at #153 scores worse than
      standing at #0 ...`.
   4. AC-L: the reason or the plan line lacks the suffix or ` road ...`.
   5. AC-R: `roadFrom` and `roadFromAt` are asked with an optional call, so the
      assertion reads `undefined !== 160` (or `Infinity`); the methods do not
      exist yet.
2. Tests that pass before the change and after it, and are not marked `todo`:
   the two controls of case group 5 of AC-2, the no-suffix case of AC-L.
3. Deterministic: no timers and no real clock. The orchestrator is given a
   clock the test moves; the fake run writes when the clock passes its time;
   no wait is a grace period. The plan tests are pure functions of their data.
4. Blocking operations: the loops are bounded (16 plans, 200 plans, 12 plans);
   the orchestrator tests carry a 20 000 ms `timeout`, the `EncodeRuns` tests
   with a manager 10 000 ms, as a backstop only.
5. One behaviour per test, named by a sentence; the four AC-2 logged-state
   tests loop over the state's six ages, each age being one assertion of the
   same behaviour (the plan holds still).
6. Mutation: each new test is proved by mutating the code it checks
   (done by the test writer on a throw-away copy of the code; the copy is not
   committed).
7. Exit: `npm test` in the proxy.
