# Tasks: identity-cut-removed (torrent-tv/meta#239, field check of 2026-12-22, round 3)

Branch `fix/ttv-239-field-3`, worktree `proxy-ttv-239-r3`, from `origin/main` 080e1e5c. Paired server change:
`server/openspec/changes/live-request-key-kept` (AC-42; it merges after the add-on release carrying this commit: design 3).
Diagnosis: meta `research/diagnosis-ttv239-ac9-round3-2026-12-22.md`. Third proxy commit.

## Pass/fail command

The repository's command is `npm test` (`biome lint .`, then every `test/no-torrent` test under the refuse-torrent
preload); CI runs it on the pull request. Locally only the files of the change in hand run, under `timeout` set from the
first measured passing run of the same files (none measured yet):

```
npx biome lint . && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/request-demand.test.js test/no-torrent/request-demand-forecast-report.test.js \
  test/no-torrent/playback-readiness-demand.test.js test/no-torrent/progress-forecast-state.test.js \
  test/no-torrent/viewer-report-request-demand.test.js test/no-torrent/viewer-requests-request-demand.test.js \
  test/no-torrent/stored-forecast-noise.test.js test/no-torrent/forecast-tail.test.js \
  test/no-torrent/speculative-hold.test.js test/no-torrent/readiness-browser-processing.test.js
```

The test writer adds the existing test files of every shared file the commit changes
(`services/viewer/request-demand.js`) from `git grep -l` on 2026-12-22 or later. No check starts a real torrent: plain
values and fake reports.

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-43 | A report without `cut.identity` is read: `requestDemandSnapshot` keeps `cut` `{ open: 0, closed: 0 }` and `demandJobsOf` is not unavailable. A report with `identity: true` (an old page) is read and its kept `cut` has no `identity`. No `identity-cut` detail exists (the three tests that expected it are replaced). `duplicate-id` and `open-cut` still refuse; a `cut` lacking a count, or with a negative or fractional count, is dropped. | unit, `test/no-torrent/request-demand.test.js`, `request-demand-forecast-report.test.js`, `playback-readiness-demand.test.js` |
| AC-42 | Server: the page keeps a request's number while it is in the report window. | server change `live-request-key-kept` |
| AC-35 | Field, with the other changes of the branch: reading (1), 0 `request-demand-invalid` after the encode-rate line. | end to end on HA |

## Tasks

1. [x] Planner: this change, from the diagnosis of 2026-12-22 (round 3).
2. [ ] Test writer (fresh, skill `writing-tests`): the test plan below, filled; tests of AC-43 marked `{ todo: 'AC-43' }`,
       each shown failing for its AC's reason; fakes only; mutation pass on the new and changed tests only.
3. [ ] Implementer (fresh, from the test commit): design 2 and 4 as one atomic commit
       `fix(viewer): drop the identity-cut refusal #ttv-239` with code, tests, docs, this change archived
       (`openspec archive identity-cut-removed`) and its changeset (`fix`).
4. [ ] Reviewer: one reviewer, every lens; design 2 against the diff.
5. [ ] Coordinator: merge by rebase; release; add-on update; then the server change.

## Test plan

Written by the test writer (skill `writing-tests`) from the issue and this change only.

### 1. Scope and risk

1. In scope: `services/viewer/request-demand.js` (`cutOf`, `requestDemandSnapshot`, the `cut` checks and `summary.report.cut` of
   `demandJobsOf`). Tested in `request-demand.test.js`, `request-demand-forecast-report.test.js`, `playback-readiness-demand.test.js`
   (through `predictPlaybackReadiness`), and where the snapshot is kept and echoed: `viewer-report-request-demand.test.js`
   (`Viewer.report`), `viewer-requests-request-demand.test.js`, `progress-forecast-state.test.js` and `stored-forecast-noise.test.js`
   (the real input and the evidence line).
2. Existing tests that expected the field (design fact 4), restated in this commit: every `deepEqual` of a kept or echoed `cut`
   drops `identity`; the three tests of `identity-cut` are replaced (`request-demand.test.js`, `request-demand-forecast-report.test.js`,
   `playback-readiness-demand.test.js`); the cases of a malformed report no longer list "no identity" or "identity as a number";
   `releasedDemandOf` (`support/request-demand.js`), the input of the recorded tail-film answers, states the cut as `{ open, closed }`, and the
   two recordings in `fixtures/tail-film-forecast.json` lose the `identity` key of the evidence line (the note in the fixture's `.md` says
   why). The reports that still state `identity: false` (the default `NO_CUT` of the builders, the scenes) are the old page's shape: they stay,
   because the proxy reads a report with and without the field.
3. Also restated: the fake viewers of `speculative-hold.test.js` and `readiness-browser-processing.test.js` state `progressAnswerBytes`
   (the change `control-answers-sized-by-owner` reads it for the forecast input).
4. Out of scope: the page that stops sending the field (server change `live-request-key-kept`, AC-42); the docs (review).
5. Depth: the intake and the refusals are the risk area (a report refused or accepted wrongly makes the forecast unavailable or
   reads a report that repeats an id): every case of part 3.

### 2. Types and levels

Unit, plain values and the fake reports of `support/request-demand.js`; the Viewer and scene cases use the real manager with a
fake source and encoder, as the existing files do. Per file:

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js
```

for each of `request-demand`, `request-demand-forecast-report`, `playback-readiness-demand`, `viewer-report-request-demand`,
`viewer-requests-request-demand`, `progress-forecast-state`, `stored-forecast-noise`, `forecast-tail`, `speculative-hold`,
`readiness-browser-processing`.

### 3. Cases (AC-43)

| case | expected |
|---|---|
| `requestDemandSnapshot` of a report whose cut is `{ open: 0, closed: 0 }`; then `demandJobsOf` (todo) | kept `cut` `{ open: 0, closed: 0 }`; not unavailable; `summary.report.cut` `{ open: 0, closed: 0 }` |
| a cut with `identity` true, and with false: kept; the demand through `demandJobsOf`, through `demandAfterCut` and through `predictPlaybackReadiness` (todo) | kept `cut` and the evidence line have no `identity`; not unavailable; the forecast equals the one without the field |
| a cut with `identity` 0 or `"yes"` (todo) | kept, `identity` not kept |
| a report that lists one id twice, cut stating no identity (todo for the snapshot path) | `request-demand-invalid`, detail `duplicate-id`, naming the id |
| the same without an identity field, direct to `demandJobsOf` | as above (passes before: a guard) |
| `cut.open` 1, through `demandJobsOf`, the forecast report and `predictPlaybackReadiness` | `request-demand-invalid`, detail `open-cut`, `entries` and `cut` named |
| any cut, any value of `identity`, `undefined` included (todo) | never the detail `identity-cut` |
| a `cut` with no `open`, no `closed`, a negative, fractional, textual or unsafe count, with and without an `identity` of either value | the report is dropped (null) |
| `Viewer.report` of a cut with identity true or false, and one with counts only (todo) | `netReport.requestDemand.cut` is `{ open, closed }` |
| the real input's `requestDemand.report.cut` (todo) | keys `closed`, `open` only |
| `cut.open` changed alone | ends a kept result; `cut.closed` alone does not (existing); the check of `cut.identity` is removed: the leaf does not exist |
| the two recorded tail-film answers | equal on the recorded keys with `cut` `{ open: 0, closed: 0 }` |

Not covered, with the reason: that `identity` is not validated when it is of another type is covered only for 0 and `"yes"`
(the design says "ignored, not copied and not validated"); the order of the checks `open-cut`, epoch, `duplicate-id` is unchanged
and covered by the existing tests.

### 4. Rules and exit

1. Each todo test fails now for its AC's reason: a report without `identity` is dropped (the snapshot is null where a kept
   cut is expected), a cut with `identity` true is refused with `identity-cut`, and a kept or echoed cut still holds `identity`.
   Changed tests that pass before and after (the closed-cut cases with a cut stated as `{ open, closed }`) guard the counts.
2. No timer, network or file outside the temp store of the manager helper.
3. Exit: `npm test`; locally the files of part 2.
