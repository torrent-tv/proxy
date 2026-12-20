# Tasks: kept-result-page-traffic (torrent-tv/meta#539, follow-up)

Parent: torrent-tv/meta#539. Branch `fix/ttv-539-kept-page-traffic` on proxy `origin/main` 071d916b (it holds the merged forecast-state
change). Every commit builds and keeps the existing tests green, except the tests of "Tests the change turns" below, which the test writer
rewrites. No check on this Mac starts a real torrent: the tests use the scene of `test/no-torrent/support/forecast-state-scene.js` and the
captured input of `support/captured-input.js` (read how `stored-forecast-noise.test.js` uses them), and `request-demand.js` alone.

## Pass/fail command

Only the test files of this change and of the files it touches, never the whole `npm test` (CI runs that), each run under `timeout`, set by
its runner from the last passing run of the same files and the build (owner's rule, 2026-12-03):

```
npm run lint && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/request-demand-forecast-report.test.js \
  test/no-torrent/stored-forecast-noise.test.js \
  test/no-torrent/progress-forecast-state.test.js \
  test/no-torrent/viewer-forecast-state.test.js \
  test/no-torrent/forecast-kept-replay.test.js \
  test/no-torrent/request-demand.test.js \
  test/no-torrent/playback-readiness-demand.test.js \
  test/no-torrent/viewer-requests-request-demand.test.js \
  test/no-torrent/viewer-report-request-demand.test.js \
  test/no-torrent/forecast-tail.test.js \
  test/no-torrent/viewer-forecast-parity.test.js \
  test/no-torrent/report-replans.test.js
```

`request-demand-forecast-report.test.js` is new. The others build the viewer's report or `ViewerRequests`, or read `request-demand.js`,
`stored-forecast.js` or the answer's `demand` (`grep -ln "demand\.report\|demand\.jobs\|\.overlap\|requestDemand" test/no-torrent/*.js`).

## Acceptance criteria

The ids are this change's own.

| id | criterion | check |
|---|---|---|
| AC-1 | `forecastReportOf(report, outputs)` (`request-demand.js`) returns the report as the forecast reads it: a report that is not `available: true` as it is; `open` without the requests of kind `other` (`/api/client-logs`, an unknown `/api/...` path) and with those of kind `media`, `init`, `playlist`, `probe` and `control` (every `CONTROL_ROUTES` route, `warm`); `closed` with, for each retained open request that reaches the final sizing branch (kind `control`, or `media` with no track of the forecast), the one completed request of its method, path without query and kind that the forecast's sizing picks (smallest `closedAgeMs`), and no other; `epoch`, `forwardLimitSeconds`, `streams`, `cut`, `snapshotAt` unchanged; the stored report is not changed; a request whose kind cannot be told stays. | `request-demand-forecast-report.test.js`: one case per kind and per route, a `net-report` and a `progress` poll kept, `client-logs` cut; a `control` route with three completed twins keeps the newest and a cancelled newer one is not taken; a `media` request of a session that is no output with a completed twin and with none; a report not available; the argument deep-equal and frozen before and after; a `null` kind; the twin chosen is the one `demandJobsOf` sizes from (the same selection function). |
| AC-2 | The forecast's answer does not depend on the page's other traffic: two reports of one viewer that differ only in open `other` requests and in closed requests that no open request is sized from give the same input and the same answer in every field, `demand` included. | `progress-forecast-state.test.js` through the scene: the same waiting viewer asked with the report of a field run (open `client-logs` x2 and more, closed x39) and with none of them: the captured inputs deep-equal, the answers deep-equal. |
| AC-3 | An open `other` request opening or closing between two requests does not end the kept result: the second request is served from it and the forecast is called once; an open `control` request (a net report, a progress poll) opening or closing does. | `progress-forecast-state.test.js`: an `other` request opened and closed between two requests: `predict` counted once; a `control` request opened: a second call and the log names `requestDemand.report.open[]`. |
| AC-4 | An open `media`, `init`, `playlist`, `probe` or `control` request appearing or leaving ends it, and the log names `requestDemand.report.open[]`. | `progress-forecast-state.test.js`: one case per kind, each with a fresh `predict` call and the log line (AC-8). |
| AC-5 | A closed request that sizes no open request of the input is not in the input: adding one of any kind is served; a closed request that sizes an open `control` request (the newest completed of its route) is kept, and when it is replaced by another the result ends (`requestDemand.report.closed[]`); a `control` request with no completed twin is unavailable as before, with or without the cut. | `progress-forecast-state.test.js`: closed `media`, `init`, `playlist`, `other`, a `control` of another route added: served; the newest twin of an open `control` route replaced: ends; no twin: `competing-demand-size-unavailable` equal to the same scene on `origin/main`'s sizing (the cut changes nothing). |
| AC-6 | A request whose kind cannot be told stays in the input and its leaves stay marks, and the forecast answers `request-demand-invalid` (`other-in-report`), which is not kept; an unlisted leaf stays a mark. | `request-demand-forecast-report.test.js` (a kind `null` stays); `request-demand.test.js` (the answer); `stored-forecast-noise.test.js` (a leaf no rule names is a mark, as before). |
| AC-7 | The forecast makes no job of an `other` request and says no `competing-demand-size-unavailable` for one; an uncut `other` request reaching `demandJobsOf` is `request-demand-invalid`, detail `other-in-report`, with its id; `control` sizing and the reason for a `control`, `media`, `init`, `playlist` or `probe` request are as before. `demand.report`, `demand.jobs.open` and `demand.overlap` count what the forecast read (`control` and `probe` yes, `other` no); the `playback readiness` line is not rewritten by `other` requests alone. | `request-demand.test.js`, `playback-readiness-demand.test.js`, `viewer-requests-request-demand.test.js` (see "Tests the change turns"); a line count over the scene's two reports. |
| AC-8 | A kept result that a request finds untrue is logged once as `forecast kept <session> consumer=<id>: ended after <n>ms and <k> request(s) answered from it; <cause>`, also with `k` = 0, and `a mark changed: <name>` names the path of the first differing leaf (`[]` for an array entry; a list that gained or lost an entry is named by the list); a second request that finds the same untrue result writes nothing; a result that ends with its viewer or output without having served is unsaid. | `progress-forecast-state.test.js`: never served, once served, an untrue result found twice (a request that threw after the first), the names for the position, the buffer, an open request, a stream's state, the made pieces, `subtitles`; `viewer-forecast-state.test.js` for the path name of the changed mark over `stored-forecast.js`. |
| AC-9 | Validation is as the principle says: the shape of every raw entry is validated at the intake and the stored report is unchanged; a repeat of an id confined to an `other` entry or to a closed request nothing is sized from does not make the demand invalid; `cut.open`, `cut.identity` and the epoch still do; `requestDemand.report.cut.closed` is a `not-read` noise entry that does not end the kept result. | `request-demand-forecast-report.test.js`, `progress-forecast-state.test.js` (a repeated `other` id; `cut.closed` 0 to 1 to 2), `stored-forecast-noise.test.js` (the entry, its class, its anchor; the answer's `ready`, `delaySeconds` and `reason` equal with `cut.closed` changed alone, its echo in `demand.report.cut` excluded). |
| AC-10 | The documents say what the code does and the change ships: `docs/logs.md`, `docs/playback-start-forecast.md`, the changeset; the pass/fail command exits 0; CI `Required checks` green; released by the release App. | Grep of the documents for the removed claims (an `other` request as a job, `overlap` of `other`, `competing-demand-size-unavailable` for an `other` request, "ended" only for served results); the command; CI; the release. |
| AC-11 | On the Home Assistant host after release, on a COLD start (a torrent not prepared on the proxy; only the test films): per start wait, the requests answered from the kept result against the requests that computed, and the endings of the kept result by mark name, counted from the proxy log. | Task 3.2 (open until the release is installed). |

## 1. Tests (test writer)

- [x] 1.1 Skill `writing-tests`; the test plan is "Test plan" below. New tests are marked `{ todo: '<AC id>' }` and each fails on `origin/main`
  for its AC's reason (the second request computes: `predict` called twice; the line is missing).
- [x] 1.2 `test/no-torrent/request-demand-forecast-report.test.js` (new): AC-1, AC-6, AC-9 over `forecastReportOf` alone.
- [x] 1.3 `test/no-torrent/progress-forecast-state.test.js`: AC-2, AC-3, AC-4, AC-5, AC-8, AC-9 through the scene, and the recording of the
  input through `support/captured-input.js` (a real report with `client-logs` and `net-report` requests in its `open` list, as the page
  sends them; `linkOnlyReport` of the file keeps its own report and is not the model: the report of the field run is).
- [x] 1.4 `test/no-torrent/stored-forecast-noise.test.js`: the entry `requestDemand.report.cut.closed` (AC-9); the leaves of the real
  captured input that no rule names are listed (kept); `viewer-forecast-state.test.js`: the changed-mark path (AC-8).
- [x] 1.5 Tests the change turns (AC-7): only the cases that model an `other` request as a job; the four tests of `request-demand.test.js`
  that model a `control` request as a job (its size cut from the closed list, no size and nothing cut, no completed request of its route,
  the newest completed request's 10 bytes), the closed-cut control test of `playback-readiness-demand.test.js`, and "two progress polls in
  flight are two competing jobs" (`control`) stay valid and unchanged. The test writer reads each test that names a request of kind `other`
  (`grep -n "client-logs\|kind: \"other\"\|/api/x" test/no-torrent/request-demand.test.js test/no-torrent/playback-readiness-demand.test.js
  test/no-torrent/viewer-requests-request-demand.test.js`) and rewrites it from "an `other` request is sized from its twin" to "an `other`
  request is not read: uncut it is `other-in-report`, cut it is not in the input". A test that fails for the same reason, found by the
  pass/fail command, is reported to the coordinator with its name and the request.
- [x] 1.6 Mutation testing of these new and changed tests by the test writer only: hand mutants (an
  `other` request kept; a `control` request cut; `probe` cut; `media` cut; every closed request cut; every closed request kept; the twin of an
  open `control` request cut; an older twin kept in place of the newest; the closed twin of an unsized `media` request cut; a `null` kind
  cut; the stored report changed; the mark name the top-level field; the ended line only when served; the ended line repeated; `cut.closed`
  a mark; the repeat check on the raw lists), none committed.
- [x] 1.7 One commit, header `test(kept-result-page-traffic): check that the page's other requests do not end the kept result #ttv-539`, with
  the unmark patch for the implementer.

## 2. Code and documents (implementer, one commit)

- [x] 2.1 `services/viewer/request-demand.js`: `forecastReportOf(report, outputs)` as in design "The rule", and one selection function
  (`newestCompletedTwin`) used by it and by the final sizing branch of `demandJobsOf` (`:521-527`); `demandJobsOf`: the sizing of `other`
  removed, `request-demand-invalid` with detail `other-in-report` for an `other` request (or a `null` kind) that arrives, `open-route-twice`
  allowing two open requests of one route for `control` and `probe` only; `control` and unknown-track `media` sizing unchanged;
  `summary.report`, `summary.jobs.open` and `summary.overlap` count what `demandJobsOf` is given.
- [x] 2.2 `services/server/ViewerRequests.js`: where `input.requestDemand.report` is built (`:1371-1375`), `forecastReportOf(report, outputs)`
  with the same `outputs`; the ended line of a kept result (`:1401-1405`): written for any untrue kept result once, `k` = 0 included, and the
  name of the mark is the path of the first differing leaf.
- [x] 2.3 `services/viewer/stored-forecast.js`: `changedMark` returns the path of the first differing leaf (the notation of `NOISE_RULES`; a
  list that changed length is named by the list; the made pieces `tracks[].made.ready|sizes`); the entry `requestDemand.report.cut.closed`,
  class `not-read`, anchor «not read by predict to compute the kept answer: it words `closedCut` of an unavailable answer, which is never kept
  (request-demand.js:535), and is echoed in the evidence `demand.report.cut`». `services/viewer/ViewerPlaybackState.js`: a flag on the kept
  result that its ending was said, so a second request that finds it untrue writes nothing; `keptStillTrue` returns the ending for a result
  that served none.
- [x] 2.4 Documents: `docs/logs.md` (the `report` and `overlap` items, the `competing-demand-size-unavailable` sentence, "Forecast run lines":
  the ended line with `0 request(s)`, the mark name as a path); `docs/playback-start-forecast.md` (`:118-126` the jobs of the link without
  control and other requests, `:160-190` the cut, `overlap`, `competing-demand-size-unavailable`, `demand`); the header of `request-demand.js`;
  the `NOISE_RULES` comment of `stored-forecast.js` (the page's `other` requests and the closed requests that size nothing are not in the input). No contract text of the page changes: the page
  still reports every request.
- [x] 2.5 `.changeset/fix-ttv-539-kept-page-traffic.md`: front matter `"@torrent-tv/proxy": patch`, one plain paragraph (what the viewer gets: a
  start forecast that has said "not ready" for a time is no longer recomputed for every progress request because the page's own log
  posts and its finished requests came and went; the proxy forecasts from the page's requests that make demand of the link of the film).
- [x] 2.6 Header `fix(viewer): keep the finished start forecast across the page's own report and log posts #ttv-539` (97 characters: within the
  100 of `.githooks/commit-msg`); the unmark patch applied in the same commit.

## 3. Verification

- [x] 3.1 The pass/fail command above, each run under `timeout`, no torrent; `npm test` is CI's.
- [ ] 3.2 Home Assistant check (skill `ha-field-check`), after the proxy release is installed and the installed version read back; a COLD
  start (a torrent not prepared on the proxy), only the test films the check allows. Copy the proxy and page logs first (skill
  `live-proxy-diagnostics`). Per start wait, from the proxy log:
  1. the `readiness parts` lines carrying `start forecast 0ms (kept)` against the others (served against computed), and the sum of the
     other lines' `start forecast`;
  2. the `forecast kept` lines: each first line followed by an end line; the endings counted by cause and by mark name; a mark that ends
     the result at nearly every request is a finding to read in the code (not a number to tune); a `forecast kept … 0 request(s)` line is a
     result nobody used;
  3. no `playback readiness` line is written for a change of the page's `client-logs` or `net-report` requests alone;
  4. the page console has no new `no reading from the proxy` line; `currentTime` passes 10 s; the tab is closed; logs attached to meta#539.

## Test plan

1. `forecastReportOf` (AC-1, AC-6, AC-9): a report with `net-report`, `progress`, `seek`, `release`, `fragment-far`, `warm` (control), a probe, a
   media request, `client-logs` and an unknown `/api/x` (other) is cut to everything but the two `other` requests; three completed closed
   requests of one `control` route and a cancelled newer one keep the newest completed; a `media` request of a session that is no output keeps
   its completed closed twin, and with no twin keeps none; `closed` empty otherwise; `cut`, `streams`, `epoch`, `snapshotAt` equal; a not
   available report returned as it is; the argument is not changed.
2. The scene with the report of the field run (AC-2, AC-3): open `POST /api/client-logs` x2 and closed x39; captured input and answer equal
   to those of the same scene with a report with none; two requests, the second with the `other` requests opened and closed: `predict` called
   once, the answer has `stored`.
3. The marks that must end it (AC-4, AC-5): an open `media`, `init`, `playlist`, `probe`, `control` request appearing and leaving; the newest
   completed twin of an open `control` route replaced, and of an unsized `media` request; the log line names `requestDemand.report.open[]` or
   `requestDemand.report.closed[]`. A closed request of another route or kind added: served.
4. The log (AC-8): a result that served none ends on a request: one line, `0 request(s)`; found untrue twice: one line; a result that served
   two ends with `2 request(s)`; names for `bufferedAheadSeconds`, `positionSeconds`, `requestDemand.report.streams.video.state`,
   `tracks[].made.ready`, `subtitles`; a result that ends with its viewer without having served: no line.
5. Validation (AC-9): a repeated id between an `other` entry and a closed entry: not invalid and equal to the report without it; `cut.open` 1,
   `cut.identity` true, another `capture.epoch`: invalid, as before; `cut.closed` changed alone: served; an open `control` request with no
   completed twin: unavailable, equal with and without the cut.
6. The tests the change turns (AC-7): as in 1.5.
