# Tasks: bound-forecast-marks-cost (torrent-tv/meta#247, proxy part)

Branch `fix/ttv-247-forecast-marks-cost`, worktree `proxy-ttv-247`, from `origin/main` ec269797. The server part of the
issue (`reconnect-during-loading`) is another repository's change and independent of this one.

## Pass/fail command

The repository's command is `npm test` (`biome lint .`, then every `test/no-torrent` test under the refuse-torrent
preload); CI runs it on the pull request. Locally only the files of this change run, each run under `timeout 173`
(the `Checks` job of the last successful `Main` run on `main`, run 51074510906, took 173 s from start to end):

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/forecast-marks-cost.test.js test/no-torrent/viewer-requests-request-demand.test.js \
  test/no-torrent/stored-forecast-noise.test.js test/no-torrent/progress-forecast-state.test.js \
  test/no-torrent/viewer-forecast-state.test.js
```

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-1 | For every forecast input the no-torrent scenes capture and for the 3092-segment scene of AC-2, `forecastMarks(input)` is deep-equal to the frozen 2.108.58 `marksOf`/`isNoise` | `forecast-marks-cost.test.js` (`support/forecast-marks-v2-108-58.js`); `npm test` |
| AC-2 | In `waitingViewerScene(t, { pieces: 3092, soundtrack: true, storageBytes: 1e12 })`, `forecastMarks` of one progress answer's input takes at most one tenth of the oracle's time, as the median of 5 runs of each in one process (one tenth is chosen) | `forecast-marks-cost.test.js`; `npm test` |
| AC-3 | In that scene the logged `readiness parts` line contains `marks <n>ms` between `start forecast` and `in all`; `docs/logs.md` describes the field | `forecast-marks-cost.test.js`, `viewer-requests-request-demand.test.js`; `npm test`; `rg -n "readiness parts" docs/logs.md` names `marks` |

## Tasks

1. [x] Planner: this change.
2. [ ] Test writer (skill `writing-tests`): the tests of AC-1 to AC-3 marked `{ todo: '<AC id>' }`, each shown failing for
       its AC's reason (AC-1 is a preservation check: see part 4); no torrent. Mutation pass after the implementer's
       commit, by a fresh test writer, on the new tests only.
3. [ ] Implementer (fresh, from the test commit): `services/viewer/stored-forecast.js` (the per-call `Map`),
       `services/server/ViewerRequests.js` (`marks <n>ms`), `docs/logs.md` and, if it names the parts, the P14 row of
       `docs/first-frame-wait-model.md`; the spec delta archived (`openspec archive bound-forecast-marks-cost`) and its
       changeset in the same commit as the code and the applied unmark patch.
4. [ ] Reviewer: one reviewer, every lens.

## Test plan

Written by the test writer (skill `writing-tests`).

### 1. Scope and risk

Files in scope and the tests covering each:

| file | tests |
|---|---|
| `services/viewer/stored-forecast.js` (`forecastMarks`, `marksOf`) | `forecast-marks-cost.test.js`: AC-1 on the inputs of four scenes and on nine hand-built shapes; AC-2 on the 3092-segment input. The existing `stored-forecast-noise.test.js`, `viewer-forecast-state.test.js` and `progress-forecast-state.test.js` (which call `forecastMarks` and `stillTrue`) run unchanged |
| `services/server/ViewerRequests.js` (`readiness parts` line) | `forecast-marks-cost.test.js`: a computed run and a kept answer (AC-3); `viewer-requests-request-demand.test.js`, the test of the line's figures, states the `marks` field in its pattern (AC-3) |
| `docs/logs.md` | `forecast-marks-cost.test.js`: a paragraph that names the `readiness parts` line names `marks` (AC-3) |

Files out of scope:

1. `docs/first-frame-wait-model.md` (row P14): the row names `readiness parts … in all <ms>` as the breakdown and no part of it
   but the kept answer; a test of prose restates the document. The implementer reads the row and changes it if it names the parts.
2. `services/viewer/ViewerPlaybackState.js` and `stillTrue`: only the cost of computing the marks changes; their behaviour is
   covered by the unchanged files above, which fail if a mark differs.

Depth per risk area:

1. The waiting model (the kept result's marks): high. AC-1 compares the result with the frozen 2.108.58 code on every input the
   scenes capture and on the shapes each branch of the walk handles.
2. Waiting (the main thread blocked per request): high. AC-2 bounds the time against the oracle's on the same input.
3. Logging (the `readiness parts` line): medium. The computed line, the kept line and the docs paragraph.
4. Torrent startup: none. The film, the source statistics, the encoder and the page's report are plain values;
   `scripts/check-tests-start-no-torrent.mjs` passes and the file runs under `refuse-torrent.cjs`.

### 2. Types and levels

All `node:test` under `test/no-torrent/`, with
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/forecast-marks-cost.test.js`.

| AC | level | file |
|---|---|---|
| AC-1 | unit (`forecastMarks` on plain inputs) and integration (inputs captured at the `predict` boundary of the real manager, `support/captured-input.js`) | `forecast-marks-cost.test.js` |
| AC-2 | integration (the 3092-segment input of the real manager's answer, timed in the test process) | `forecast-marks-cost.test.js` |
| AC-3 | integration (the real manager's log) and a read of `docs/logs.md` | `forecast-marks-cost.test.js`, `viewer-requests-request-demand.test.js` |

The oracle is `support/forecast-marks-v2-108-58.js`: `marksOf`, `isNoise`, `covers`, `madeOf` and the leaves of
`NOISE_RULES` copied from `services/viewer/stored-forecast.js` of release 2.108.58 (identical to the file on `main` at ec269797),
the rules' classes and anchors left out. It never imports the module.

### 3. Case coverage

1. Positive: the marks of the inputs of a waiting viewer of ten pieces, with a soundtrack, of forty pieces with one piece unmapped, and of
   3092 pieces with a thousand made, each asked while the encoder makes pieces and the page reports (AC-1); one input of
   3092 segments timed against the oracle (AC-2); a computed run's line (AC-3).
2. Negative and boundary, AC-1, hand-built inputs: an empty input; made pieces as a plain object out of order, as a map, and a
   track with none; arrival times of source pieces that are a number, null, infinite, not a number or absent; a rule's `*` and
   an array rule's entries; `undefined`, a function and `null` among the entries of a list; a map inside a list; values that are not
   plain objects; a field the input gains later with lists in it.
3. Kept answer (AC-3): the line of a request answered from a kept result reads `start forecast 0ms (kept), marks <n>ms`.

Not covered, with the reason:

1. That the cache lives only for one call: no result of `forecastMarks` shows it (the notation's answer depends on the
   notation alone); a test of it would restate the code. The reviewer reads it.
2. The value of the timed `marks` field: it is a clock reading; the test checks its place and form.
3. A test that counts calls of `String.prototype.split` or of `isNoise`: it restates the implementation; AC-2 measures the cost.

### 4. Rules and exit

1. Every new test fails before the code exists, for the reason of its AC, except AC-1. Run 2026-12-22 on `ec269797` with the
   file command above: AC-2 fails with `forecastMarks took 338.9 ms (median of 5), the 2.108.58 code 341.9 ms: 1.0 times faster,
   ten are asked for`; the two AC-3 line tests fail with the line holding no `marks` field; the AC-3 docs test fails with the
   `readiness parts` paragraph naming no `marks`; the changed test of `viewer-requests-request-demand.test.js` fails on its pattern.
   The 13 AC-1 tests pass before the change: `forecastMarks` is the 2.108.58 code there, and AC-1 states that the change
   leaves its marks as they are. They are marked `todo` with the others so the commit holds them together; they guard the change.
   The mutation pass, after the implementer's commit, is where they are shown to fail for a changed mark.
2. No timers, no network, no files outside the repository's own `docs/logs.md` (read only). Time is read with
   `process.hrtime.bigint()` in AC-2 only; its bound is the ratio of two measurements in one process, alternating, not a fixed
   time. Measured on the unchanged code the ratio is 1.0; the candidate of the issue (a per-call `Map`) gives at least 19
   times by the issue's measurement.
3. Run time of the file before the change: 6.6 s (the 3092-segment cases take 2.1 s and 3.7 s).
4. Exit: `npm test`.
