# Tasks: control-answers-sized-by-owner (torrent-tv/meta#239, field check of 2026-12-22, round 3)

Branch `fix/ttv-239-field-3`, worktree `proxy-ttv-239-r3`, from `origin/main` 080e1e5c. No paired server change. Diagnosis:
meta `research/diagnosis-ttv239-ac9-round3-2026-12-22.md`. Second proxy commit, after `audio-waits-placed`.

## Pass/fail command

The repository's command is `npm test` (`biome lint .`, then every `test/no-torrent` test under the refuse-torrent
preload); CI runs it on the pull request. Locally only the files of the change in hand run, under `timeout` set from the
first measured passing run of the same files (none measured yet):

```
npx biome lint . && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/request-demand.test.js test/no-torrent/request-demand-forecast-report.test.js \
  test/no-torrent/viewer-requests-request-demand.test.js test/no-torrent/stored-forecast-noise.test.js \
  test/no-torrent/playback-readiness-demand.test.js test/no-torrent/progress-route.test.js \
  test/no-torrent/progress-answer-size-input.test.js test/no-torrent/progress-forecast-state.test.js
```

The test writer adds, from `git grep -l` on 2026-12-22 or later, the existing test files of every shared file the commit
changes (`services/viewer/request-demand.js`, `services/viewer/Viewer.js`, `services/viewer/stored-forecast.js`,
`services/viewer/playback-readiness.js`, `services/server/ViewerRequests.js`,
`routes/api/transcode-sessions/progress/get.js`) and lists them here. No check starts a real torrent: plain values, the
fake reports of `request-demand.test.js`, the fake host of `viewer-requests-request-demand.test.js`, a fake `reply`.

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-38 | Sizing in `demandJobsOf`. Open `POST .../seek #1`, `closed` empty: competing job of 0 bits, no unavailable. The same with a completed closed `POST .../seek` of 900 received bytes: still 0 bits. `net-report`, `fragment-far`: 0 bits. Open `GET .../progress?generation=1 #1`, `closed` empty, `controlAnswerBytes.progress` 37309: 298472 bits; with a completed closed progress of other size: still 298472; without `controlAnswerBytes.progress`: `competing-demand-size-unavailable`. Open `POST .../release` with no twin: `competing-demand-size-unavailable` as before; with a twin: its size. `controlRouteOf` answers the route for `/api/transcode-sessions/<id>/<route>` (query ignored) and null for `/transcode/<id>/warm` and any other path. | unit, `test/no-torrent/request-demand.test.js` |
| AC-39 | The latest progress answer reaches the forecast. A progress answer of N bytes through the progress route (fake `reply`, fake `ViewerRequests` host) is the next forecast input's `requestDemand.controlAnswerBytes.progress` for that consumer; the second answer replaces it; another consumer and a consumer never answered read null; a 404, 409 or 400 answer notes nothing; `noteProgressAnswer(-1)`, `NaN` and `1.5` are ignored. | unit, `test/no-torrent/viewer-requests-request-demand.test.js` (and a route test with a fake `reply`) |
| AC-40 | What is no longer read is not in the input, and the leaf is noise. `forecastReportOf` with an open `seek`, `net-report`, `fragment-far` or `progress` request and a completed closed twin of each: the twin is not in the result; with an open `release` or `/transcode/<id>/warm` request and a twin: kept; unowned media: kept as before. A kept not-ready result and an input that differs only in `requestDemand.controlAnswerBytes.progress`: `stillTrue` is true. | unit, `test/no-torrent/request-demand-forecast-report.test.js`, `test/no-torrent/stored-forecast-noise.test.js` |
| AC-35 | Field, with the other changes of the branch: reading (1) 0 `competing-demand-size-unavailable` after the encode-rate line; and for one closed progress request the page's `receivedBytes` equals the proxy's bytes of the answer (the assumption of design 2.3). | end to end on HA |

## Tasks

1. [x] Planner: this change, from the diagnosis of 2026-12-22 (round 3).
2. [ ] Test writer (fresh, skill `writing-tests`): the test plan below, filled; tests of AC-38 to AC-40 marked
       `{ todo: '<AC id>' }`, each shown failing for its AC's reason; fakes only; mutation pass on the new tests only.
3. [ ] Implementer (fresh, from the test commit): design 2 and 4 as one atomic commit
       `fix(viewer): size the proxy's own control answers #ttv-239` with code, tests, docs, this change archived
       (`openspec archive control-answers-sized-by-owner`) and its changeset (`fix`).
4. [ ] Reviewer: one reviewer, every lens; design 2 against the diff.
5. [ ] Coordinator: merge by rebase; release; add-on update.

## Test plan

Written by the test writer (skill `writing-tests`) from the issue and this change only.

### 1. Scope and risk

1. In scope and the tests of each:
   1. `services/viewer/request-demand.js` (`controlRouteOf`, the sizing of `demandJobsOf`, `forecastReportOf`):
      `request-demand.test.js`, `request-demand-forecast-report.test.js`, and through `predictPlaybackReadiness`
      (`playback-readiness.js` passes `controlAnswerBytes`) `playback-readiness-demand.test.js`.
   2. `routes/api/transcode-sessions/progress/get.js`: `progress-route.test.js` (fake `reply` that answers as Fastify does,
      `support/fastify-reply.js`; fake `viewerRequests`).
   3. `services/viewer/Viewer.js`, `services/server/ViewerRequests.js` (`noteProgressAnswer`, `controlAnswerBytes` of the
      input): `viewer-requests-request-demand.test.js` (the manager of the file's own `scenario`) and the new
      `progress-answer-size-input.test.js` (the input captured at `predict`, `support/captured-input.js`).
   4. `services/viewer/stored-forecast.js` (`NOISE_RULES`): `stored-forecast-noise.test.js`, and the kept result through the
      route in `progress-forecast-state.test.js`.
2. Existing fixtures that relied on what changes, restated in this commit (skill `writing-tests`, step 2): every fake `reply`
   of the progress route receives the body as the route writes it, a string of JSON (`design 2.3.2`), so the five call sites
   (`support/forecast-state-scene.js`, `support/room-scene.js`, `viewer-forecast-parity.test.js`,
   `viewer-requests-request-demand.test.js`, `progress-route.test.js`) use `support/fastify-reply.js`, and the fake
   `viewerRequests` of `progress-route.test.js` has `noteProgressAnswer`; tests that sized a `net-report`, `seek` or `progress`
   request from a closed twin size a `release` request instead (`request-demand.test.js`, `request-demand-forecast-report.test.js`,
   `playback-readiness-demand.test.js`, `progress-forecast-state.test.js`, `stored-forecast-noise.test.js`,
   `viewer-requests-request-demand.test.js`), and tests of progress polls state `controlAnswerBytes.progress`.
3. Out of scope: the `docs/` text (review); the field reading of AC-35, including that the page's `receivedBytes` equals the
   proxy's bytes (design 2.3, assumption); the `warm` route beyond the twin read it keeps.
4. Depth: the sizing is high risk (a wrong size makes the forecast unavailable or schedules phantom link work): every case of
   part 3. The route and the per-viewer size are medium: positive case, the errors that note nothing, the values ignored.
   The noise rule is low: the one case.

### 2. Types and levels

Unit and integration with fakes only, in `test/no-torrent/`, each file under the refuse-torrent preload; the integration cases
use the real manager of `helpers/manager.js` with a fake source, encoder and page report, as the existing files do. No torrent
client, worker or swarm is constructed. Per file:

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js
```

with `<name>` each of `request-demand`, `request-demand-forecast-report`, `playback-readiness-demand`, `progress-route`,
`viewer-requests-request-demand`, `progress-answer-size-input`, `stored-forecast-noise`, `progress-forecast-state`,
`progress-forecast-phase`, `progress-start-refusal`, `viewer-forecast-parity`, `no-disk-figure` (the last five use the changed
scenes). Shared-file check: also `viewer-report-request-demand`, `viewer-forecast-state`.

### 3. Cases

AC-38, `request-demand.test.js` (and through the forecast in `playback-readiness-demand.test.js`):

| case | expected |
|---|---|
| open `POST .../seek #1`, `closed` empty; likewise `net-report`, `fragment-far` (todo) | job of 0 bits, competing, no unavailable |
| the same with a completed closed twin of 900 bytes (todo) | still 0 bits |
| open seek with the page's closed list cut (`cut.closed` 26) (todo) | 0 bits, no `closedCut` |
| open `GET .../progress?generation=1`, `closed` empty, `controlAnswerBytes.progress` 37309 (todo) | 298472 bits; 100 bytes received: `(37309 - 100) * 8` |
| the same with a completed closed progress of 10 bytes (todo) | still 298472 |
| progress with `controlAnswerBytes` absent, `{}`, `{ progress: null }`, whatever is closed (todo) | `competing-demand-size-unavailable`, naming the request, kind `control` |
| open `release` with no twin | `competing-demand-size-unavailable` (as before) |
| open `release` with a twin of 11 bytes and `progress` 37309 given | 88 bits: its own route's twin |
| open `warm` with and without a twin | as `release` |
| `controlRouteOf` of the five session routes; with a query | the route name |
| `controlRouteOf` of `/transcode/<id>/warm`, `/api/link-probe?bytes=5`, `/api/client-logs`, a segment path, `/api/transcode-sessions/<id>`, `.../progress/extra`, `""` | null |
| through `predictPlaybackReadiness`: a first seek with and without a cut closed list (todo); a progress read without and with the answer's size (todo); two progress polls with `{ progress: 10 }` (todo, the existing scenario restated) | not unavailable, delays as stated; unavailable until sized |

AC-39:

| case | expected |
|---|---|
| route writes an answer holding two-byte characters (`progress-route.test.js`) (todo) | `noteProgressAnswer(consumerId, bytes)` once, `bytes` the length of the body on the wire, which exceeds its character count |
| route answers 400 (no session id), 404, 409 superseded, 409 no capacity | nothing noted |
| the route's answer is JSON with `snapshotTransport` | `application/json`, the same fields |
| a waiting viewer is answered by the route, then the forecast runs again (`progress-answer-size-input.test.js`) (todo) | the first input's `controlAnswerBytes.progress` is null, the next one's the bytes of the first answer, the third one's those of the second |
| a second viewer that was answered none (todo) | its input reads null while the first viewer's reads a number |
| `Viewer.progressAnswerBytes()` before any answer; after `noteProgressAnswer` 37309, then 37410; with -1, NaN, 1.5, Infinity, "7", null, undefined; then 0 (todo) | null; 37309; 37410 (replaced); unchanged by every bad value; 0 |
| `noteProgressAnswer` for "nobody" and "" (todo) | ignored, no error |
| an open progress poll before and after the route's first answer (todo) | `competing-demand-size-unavailable`, then not |

AC-40:

| case | expected |
|---|---|
| `forecastReportOf` with an open `seek`, `net-report`, `fragment-far` or `progress` and a completed closed twin of each (todo) | the twin is not in `closed`; the open request stays |
| all four open beside an open `release` and `warm`, twins of each (todo) | only the `release` and `warm` twins stay |
| `release`, `warm`, unowned media | twin kept as before (existing tests, restated on `release`) |
| through the real scene: a newer twin of an open net report, seek or fragment-far (todo) | the kept result is served, no line `ended` |
| `NOISE_RULES` entry `requestDemand.controlAnswerBytes`; an input differing only in `controlAnswerBytes.progress` (todo) | class `progress`; `stillTrue` is true |

Not covered, with the reason: the 404, 409 and 400 answers through the real route and manager (the fake `viewerRequests` of
`progress-route.test.js` shows that the route notes nothing; the design names no other writer of the size); a
progress answer body whose bytes differ from what Fastify writes for the same object (the AC fixes the bytes as the body written;
the field reading of AC-35 compares them with the page's `receivedBytes`). The spec says nothing of a `progress` request that is
`POST`; it is sized by the route name, as the design states (`controlRouteOf` ignores the method), and a test of the overlap of a
GET and a POST progress path states it.

### 4. Rules and exit

1. Each todo test fails now for its AC's reason: the sizing cases with `competing-demand-size-unavailable` (or a size read from
   the twin) where 0 bits or the answer's size is expected; the route case with no note recorded; the Viewer and ViewerRequests
   cases with `progressAnswerBytes`/`noteProgressAnswer` not a function; the input cases with `controlAnswerBytes` absent
   (`undefined` against `null`); the `forecastReportOf` cases with the twin still in `closed`; the noise cases with no rule. The
   tests that pass before and after (the `release` and `warm` cases, the error answers of the route, the JSON answer) guard the
   branches that must not change.
2. No timer, network or file outside the temp store of `helpers/manager.js`; the clock of the scene is moved with `advance`,
   past the stated wait of the answer read from the answer itself.
3. Exit: `npm test`; locally the files of part 2.
