# Tasks: encoder-run-admission-forecast (torrent-tv/meta#256)

Branch `feat/ttv-256-encoder-forecast`. No check on this Mac starts a real
torrent: `predictPlaybackReadiness` takes plain values; `EncodeInputs` gets a
fake `resolve`, reads and `reserve` as in
`test/no-torrent/original-input-stretch.test.js` and
`test/no-torrent/input-copy-while-open.test.js`; `ViewerRequests` gets a fake
host as in `test/no-torrent/viewer-requests-wait-estimate.test.js`; live runs
are plain objects with a `RunClock` on a fake clock.

## Pass/fail command

Only the test files of this change and of the files it touches, never the
whole `npm test`:

```
npm run lint && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/run-admission-forecast.test.js \
  test/no-torrent/encode-inputs-admission-of.test.js \
  test/no-torrent/playback-readiness.test.js \
  test/no-torrent/forecast-tail.test.js \
  test/no-torrent/speed-readings.test.js \
  test/no-torrent/viewer-requests-wait-estimate.test.js \
  test/no-torrent/viewer-requests-admission.test.js \
  test/no-torrent/viewer-forecast-parity.test.js \
  test/no-torrent/encode-inputs.test.js \
  test/no-torrent/original-input-stretch.test.js \
  test/no-torrent/input-copy-while-open.test.js \
  test/no-torrent/original-input.test.js \
  test/no-torrent/composition-root-states-no-facts.test.js
```

The first two files are new; the rest are the existing tests of the touched
modules. CI runs the full no-torrent suite.

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-1 | 2.5x weighted rate kept; input 2 s + one 5 s opening + 1 s work = start 7 s, end 8 s. | Spec scenarios "Unequal pieces" (existing `speed-readings.test.js:13`, guard, not `todo`) and "Input at 2 s, one 5 s opening, 1 s of work" in `run-admission-forecast.test.js`. |
| AC-2 | Cached, live, paused, input-waiting runs and partial copied stretches charge only remaining work once. | Spec scenarios of "A live or prepared run charges only what remains" in `run-admission-forecast.test.js`; the remaining-opening and remaining-copy arithmetic of `ViewerRequests` and `EncodeInputs.admissionOf` in `viewer-requests-wait-estimate.test.js` and `encode-inputs-admission-of.test.js`. |
| AC-3 | Memory refusal stays pending; copy and opening overlap only as the admission executes; unknown copy service is explicit. | Spec scenarios of "Copy and opening overlap …" and "Unknown admission facts are explicit"; `EncodeInputs.admissionOf` lists a `needs-memory` request (`encode-inputs-admission-of.test.js`). |
| AC-L | Holding line and reason lines as the spec says. | `run-admission-forecast.test.js` or `viewer-requests-wait-estimate.test.js` with a recording logger. |
| AC-4 | Targeted guarded cases pass and the change is published. | Pass/fail command above exits 0; CI `Required checks` green; released by the release App (meta `AGENTS.md` Process rule 10). |
| AC-D | `docs/playback-start-forecast.md` and the comments at `playback-readiness.js:589–598` describe the run schedule; a `patch` changeset; no use of `startupRemainingSeconds`, `runSpans` or `processingStartupSecondsOf` remains in any repository. | Review; `grep -rn` across the repositories beside meta. |

## Tasks

1. [x] Planner: this change (proposal, design, spec, tasks).
2. [ ] Test writer (skill `writing-tests`): test plan below; new tests marked
   `{ todo: '<AC id>' }`, each shown to fail for its AC's reason at the
   planner's commit; existing fixtures that set `startupRemainingSeconds`,
   `runSpans` (`playback-readiness.test.js:239–258`, `forecast-tail.test.js`)
   and the reference `test/no-torrent/support/whole-film-forecast.js` move to
   the new track fields. Commit
   `test(forecast): AC-1 AC-2 AC-3 AC-L run admission, copy and one opening #ttv-256`.
3. [ ] Implementer, worktree from the test commit
   (`git worktree add ../proxy-ttv-256-impl <test-sha>`), design §4 check
   first, then §3.1–§3.8 in order; the pass/fail command exits 0; removes each
   `todo` it makes pass. One commit
   `feat(forecast): schedule each run's admission, copy and one opening #ttv-256`.
4. [ ] Reviewer: one reviewer, every lens; design §3 against the diff; no new
   dependency expected (A03).
5. [ ] Merge, release (rule 10 of meta `AGENTS.md`), result on the issue.

## Test plan

Written by the test writer.
