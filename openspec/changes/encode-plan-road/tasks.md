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
      the lookup out of `makeRunAt` (`:772–780`), used by `makeRunAt` and by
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
3. [ ] Reviewer approves on the current head; CI green; merge by rebase.
4. [ ] Release; HA add-on update; AC-4 and AC-5 on the HA host; logs attached
   to the issue.
5. [ ] Separate issue for design §6 (the open measured from the run's first
   speed reading), opened by the coordinator.

## Test plan

Written by the test writer.
