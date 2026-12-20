# Tasks: forecast-state (torrent-tv/meta#539)

Parent: torrent-tv/meta#539. Branch `ttv-539` in the proxy and in the server (`torrent-tv/server`, worktree
`server-ttv-539`). Code anchors are proxy `bdd34676`; the server's are `origin/main` bf8d405. Every commit builds and
keeps the existing tests green. No check on this Mac starts a real torrent: the tests use the manager fixture of
`test/no-torrent/viewer-forecast-parity.test.js` (`managerWithOwnStore`, a session built by `outputOn`,
`manager.getSourceStats` replaced by a deferred promise, as the tests at `:262-316` do) and
`ViewerPlaybackState` alone.

## Pass/fail command

Only the test files of this change and of the files it touches, never the whole `npm test` (CI runs that), each
run under `timeout`, set by its runner from the last passing run of the same files and the build (owner's rule,
2026-12-03):

```
npm run lint && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/viewer-forecast-state.test.js \
  test/no-torrent/progress-forecast-state.test.js \
  test/no-torrent/forecast-kept-replay.test.js \
  test/no-torrent/viewer-forecast-phase.test.js \
  test/no-torrent/progress-forecast-phase.test.js \
  test/no-torrent/viewing-advice.test.js \
  test/no-torrent/no-disk-figure.test.js \
  test/no-torrent/progress-start-refusal.test.js \
  test/no-torrent/stored-forecast-noise.test.js \
  test/no-torrent/viewer-playback-state.test.js \
  test/no-torrent/viewer-forecast-parity.test.js \
  test/no-torrent/viewer-requests-wait-estimate.test.js \
  test/no-torrent/viewer-requests-request-demand.test.js \
  test/no-torrent/progress-route.test.js \
  test/no-torrent/manager-surface.test.js \
  test/no-torrent/auto-quality-step.test.js \
  test/no-torrent/soundtrack-opens-with-session.test.js \
  test/no-torrent/speculative-hold.test.js \
  test/no-torrent/readiness-browser-processing.test.js \
  test/no-torrent/source-files-route.test.js \
  test/no-torrent/source-stats-route.test.js \
  test/no-torrent/address-names-picture.test.js \
  test/no-torrent/last-viewer-departure.test.js \
  test/no-torrent/viewer-requests-admission.test.js \
  test/no-torrent/viewing-generations.test.js \
  test/no-torrent/run-admission-forecast.test.js \
  test/no-torrent/run-copy-split-forecast.test.js
```

The existing files in the list are the ones that build `ViewerRequests`, or call `getSessionProgress` or the progress
route, directly or through `support/viewer-forecast.js`
(`grep -ln "ViewerRequests(\|getSessionProgress\|ProgressGet\|viewer-forecast.js" test/no-torrent/*.js`).
They ask one request at a time, so none meets a run in progress; but a file that asks twice for the same
viewer and output with unchanged marks of a not-ready answer with a stated wait now meets a kept result. The
implementer does not edit a test: a file of these that fails for that reason is reported to the coordinator
with its name and the two requests, and the test writer decides (the kept result is the specified behaviour).

The grep also finds `segment-hold-supersede.test.js`, through a
`routeViewerRequests(` fake of the segment route, which is not run; `forecast-diagnostics.test.js` is not
run: the minute line is not changed.


## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-1 | A request that finds a run in progress for the same viewer, output and action reads no statistics, calls no forecast and changes no measurement; one that finds none begins a run; another viewer, the soundtrack and a request with no consumer are as the spec says. | The scenarios of "One run at a time for a viewer's output and action" in `progress-forecast-state.test.js`, through `manager.viewerRequests.getSessionProgress`: the calls of `getSourceStats` and of the host's `playbackReadiness.predict` are counted (1 and 1 for two overlapping requests), and `measurement.link` is compared before and after the told request. |
| AC-2 | The answer while a run runs is `200` with the cheap fields and `playbackReadiness` `{ version: 1, ready: false, delaySeconds: null, ..., reason: "forecast-running", subtitles }`, with no snapshot mark and no `inputCaptures`. | `progress-forecast-state.test.js`: deep equality for a viewer with no subtitle and with a chosen one; through `handleApiTranscodeSessionsProgressGet` the status is `200` and `snapshotTransport.snapshotAtProxyMs` is null. |
| AC-3 | A report that arrives during a run enters the next run, not that one. | "A link sample arrives during a run": `viewer.report` with sample S1, a request held at `getSourceStats`, `viewer.report` with S2, release, a second request; the `linkReadings` of the two `predict` calls hold S1 only, then S2. |
| AC-4 | A run leaves no run state however it ends; an error reaches only the request that began it. | "The forecast throws" and "The progress stops being the viewer's" in `progress-forecast-state.test.js`; `endForecast` of a run that is not the kept one, in `viewer-forecast-state.test.js`. |
| AC-5 | A finished result is kept only when `ready === false` with a positive finite `delaySeconds`; a `ready: true` result and a null-wait result are not kept, and clear what was kept. | "Only a not-ready result with a stated wait is kept" in `progress-forecast-state.test.js` (`predict` counted), and `finishForecast`/`keepable` in `viewer-forecast-state.test.js`. |
| AC-6 | A request that finds a true kept result calls no forecast, reads the statistics and adds the readings as a run does, and is answered with `ready: false`, `stored.ageMs`, the remaining `delaySeconds`, the current `subtitles`, no snapshot marks and no `inputCaptures`, and keeps `operations`; a fresh answer has no `stored`. | "A request finds a true kept result" and "Noise does not end the kept result" in `progress-forecast-state.test.js`: `predict` called once for two requests; the link sample and source rate readings of the served request are in the measurements (`rateState`); only the link sample, the source download rate, `processedSeconds` and the clock differ between the requests. |
| AC-7 (changed: the read rule) | A kept result is not served when any mark changes, when the stated wait has passed or when the action differs. A leaf is a mark only if `predict` reads it and it is a fact of the viewing; a leaf it does not read, a clock age of an identified event and a progress or rate it extrapolates are noise, each entry carrying its class; a leaf in no class is a mark; a real page report (new `captureRevision`, `snapshotAt`, aged `releasedAgeMs`, more `receivedBytes`) does not end the kept result. | "Each mark ends the kept result" (one case per mark: position, buffered seconds, a segment ready, a source piece's arrival time known or not, source completeness, subtitle track, request demand: the loader fragment's `state`, `sn`, an open request's id or path, `forwardLimitSeconds`, the cut; generation), "The stated wait passes", "A real report does not end it" and "A made piece does not end it, a lost one does" in `progress-forecast-state.test.js`; `stored-forecast` state tests: the class of every noise entry, a "not read" entry changed alone leaves `predict`'s answer deep-equal and is never read (a recording proxy over the scene's input), and a leaf in no class is a mark. |
| AC-8 | A kept result never authorises playback: only `ready: false` is kept, a served answer is `ready: false`, and the logged sequences show no served pair whose next answer is ready. | "The next fresh run would release" in `progress-forecast-state.test.js`; `test/no-torrent/forecast-kept-replay.test.js` calls `keepable`/`stillTrue` of `services/viewer/stored-forecast.js` over `test/no-torrent/fixtures/forecast-kept-replay.json` (the 1,127 not-ready pairs with a stated wait of the design's "Measurements", fields: time, `ready`, `delaySeconds`, `reason`, position, buffered seconds, per-track prepared segments and segment counts, subtitle, per-source planned and unknown pieces and `complete`; built from the named logs by the test writer's throwaway script, no torrent) and asserts 0 served pairs with a ready next answer and that the served count is the one the design states (251), with the count of the cheaper marks (386, 3 late) kept as a comment, not an assertion. |
| AC-9 | A new action replaces the run and the kept result of an older one; the state ends with its viewer or output; a late end creates no state; no state is kept for no viewer. | `viewer-forecast-state.test.js` over `ViewerPlaybackState` alone (`beginForecast`, `keptStillTrue`, `finishForecast`, `endForecast`, `forgetViewer`, `forgetViewerOutput`, `forgetOutput`, `viewerCount()`), and "A seek during a run" and "A seek after a kept result" through `getSessionProgress` (generation moved by `viewer.assignments.statedGeneration`, as `viewer-forecast-parity.test.js:279-294`). |
| AC-10 (changed) | The wait and the service of a kept result are logged at their edges, including the end of a run that is replaced by a newer action or dropped with its viewer leaving the waiting phase or departing or its output, with its cause; a run that told none and a request that served none log neither. | "Three requests during one run", "A kept result serves two requests and ends on a mark" and "No overlap, no kept result" in `progress-forecast-state.test.js` with `t.mock.method(logger, "info")`: the lines' text, `k`, the cause names, and `start forecast 0ms (kept)` in the `readiness parts` line. |
| AC-11 | The documents say what the code does. | `grep -n "forecast-running\|stored" docs/first-frame-wait-model.md docs/browser-proxy-contract.md docs/playback-start-forecast.md docs/logs.md` finds each; `grep -n "on each progress request\|on every progress poll" docs/*.md` finds no sentence that still says a run starts for every request; `docs/layout.md` and the header of `ViewerPlaybackState.js` name the run and the kept result; each sentence is read against the code (review, "Process" rule 3). |
| AC-12 (new) | A request whose viewer is not in the phase `waiting` (playing, paused) reads no statistics, adds no reading, calls no forecast, no `notePlaybackStorageDemand`, no `noteForecast`, no `noteViewerWaiting`, logs no `readiness parts`, and is answered `viewer-not-waiting` with the cheap fields and `outputMbps: null`; the forecast is called for a viewer with no report. | "A playing viewer", "A paused viewer", "A viewer that has not yet stated its phase" in `progress-forecast-phase.test.js`, through `getSessionProgress` with `viewer.report({ playing, waiting })`; counted calls of `getSourceStats`, `predict`, the three notes. |
| AC-13 (new) | The forecast is called again after a seek (generation raised, no report of the new generation yet) and after a stall (`waiting: true`), and a request after `playing: true` of the new generation is not computed. | "A seek puts the viewer back in the waiting phase" and "A stall during playback" in `progress-forecast-phase.test.js` (generation moved by `viewer.assignments.statedGeneration`); the pure rule `forecastNeeded` in `viewer-forecast-phase.test.js`, over `Viewer` alone (`report` in an earlier generation does not set the phase, `phaseGeneration`). |
| AC-14 (changed: the owner's rule 1 is final) | Leaving the waiting phase clears what the wait said and nothing more: `noteViewerWaiting(consumerId, null)` once, the kept result dropped, the storage demand unchanged while the viewer plays or has paused and released when it leaves. | "The viewer starts playing" in `progress-forecast-phase.test.js`: the orchestrator's `noteViewerWaiting` and `PlaybackStorageDemand.bytes()` observed before and after the report, during requests in playback, and after `viewerLeaves`. |
| AC-15 (new) | The proxy sends `viewing-advice` on change and on naming, never a repeat, and `session-gone` to the viewers of a disposed session. | `test/no-torrent/viewing-advice.test.js` over the data-channel handler fixture of `webrtc-control-connection`-style tests of the proxy (`grep -ln "chapters-changed" test/no-torrent/*.js` finds the one to copy) and `QualityController.noteViewerReported`: messages counted for a changing ask, an unchanged one, a dropped one, a reconnect, and an encoder failure with a viewer present (`EncodeRuns.js:1764`). |
| AC-16 (new) | The advice message carries the same four values the progress answer carries for the same viewer and session. | `viewing-advice.test.js`: for the same fixture the values of the message and of `getSessionProgress` are equal. |
| AC-17 (new) | The contract documents say the messages and the phases. | `grep -n "viewing-advice\|session-gone\|viewer-not-waiting\|no-capacity" docs/browser-proxy-contract.md docs/first-frame-wait-model.md services/transport/data-channel-handler.js` finds each; the page's repository documents them (AC-S1). |
| AC-18 (new, server) | The page has no 30 s progress request: the keepalive timer, `SESSION_KEEPALIVE_MS`, `#keepSessionsAlive`, `keepAliveTimer`, `#pingFailing` and `SESSION_EVENTS.PROGRESS` are gone; the outdated comment is gone with it. | Server task S.2: `grep -rn "SESSION_KEEPALIVE_MS\|keepAliveTimer\|#keepSessionsAlive\|SESSION_EVENTS.PROGRESS" public test` finds nothing, and the server test below. |
| AC-19 (changed) | On the Home Assistant host: fewer runs per start wait than before, no two runs of one session and consumer overlap, the start is released as before, and the share the kept result serves is measured: per start wait, the requests answered from the kept result against the requests that computed, and the endings of the kept result counted by cause and by mark name (`a mark changed: <name>`). A mark that ends the kept result in nearly every service is a finding to read in the code, not a number to tune. | Task 3.2 (proxy) and task S.3 (server pair). |
| AC-20 (changed: the owner's rule on the room) | No figure of the proxy's room leaves the proxy ("room" is `sourceStorageBytes`: the limits minus other viewers' starts): no key of any outgoing answer or message, at any depth, is `storageBytes`, `sourceStorageBytes`, `cushionBytes`, `tail`, `freeBytes` or `capacityBytes`, no distinctive number (S, S - R, R, C) appears in the serialised object, no value is the reason `cushion-exceeds-storage` or `download-slower-than-playback`, and the refusal of AC-22 has none of the words `storage`, `disk`, `room`, `stock`, `space`, `hold`, `cushion`; the forecast still computes with the figures and notes the stock reserve. | `test/no-torrent/no-disk-figure.test.js` (the tests named in the report of 2026-12-20 are changed: the case that does not fit is the refusal, not an answer with `playbackReadiness`; the comment at `:5-6` is reworded; the words of the refusal body are scanned by `progress-start-refusal.test.js`), through `getSessionProgress` with `machineBudget.storageBytes = () => S` and another viewer's reserve R; a recursive key, value and word scan; the same scan of `collectHealthMetrics`, `describeSelf`'s `metrics`, the `409` bodies and `viewing-advice`; `grep -rn "storageBytes\|cushionBytes" docs/browser-proxy-contract.md` finds none. |
| AC-22 (new) | A wait whose start stock does not fit the room is refused as `no-capacity`: a progress request answered from a forecast that finds the stock larger than the room gets `409` `{error, outcome: "no-capacity", reason, figures: null}` and no `playbackReadiness`, for a viewer the proxy holds (a request that names no viewer ends at `link-rate-unavailable` before the stock and is not refused); the viewer is NOT let go (it still watches the output, its reserve is held, the release route is not called); a viewer that is not waiting gets the stub and is never refused; a viewer that was playing and reports `waiting` is refused and its output is still served; the same finding is refused on every request and no result is kept for it; no answer has the reason `download-slower-than-playback`. | `test/no-torrent/progress-start-refusal.test.js` (new, name kept for the writers' file): through `getSessionProgress` and the route handler `handleApiTranscodeSessionsProgressGet`, the scene of `forecast-state-scene.js` with the Despicable Me 3 fixture (`forecast-tail.test.js:238`); asserts the status, the body, `PlaybackStorageDemand.bytes()` unchanged, no call of `releaseSessionConsumer`, three requests refused alike, the playing viewer answered by the stub, a viewer reported `waiting` after `playing` refused. |
| AC-21 | Published. | The pass/fail command exits 0; CI `Required checks` green; a `patch` changeset naming `@torrent-tv/proxy`; released by the release App ("Process" rule 10); the add-on release carrying that proxy installed; AC-12 recorded on the issue; this change moved to `openspec/changes/archive/<date>-forecast-state` as the earlier ones were. No server change. |

## Tests of the committed test commit that the refusal changes (2026-12-20)

`test/no-torrent/no-disk-figure.test.js` (AC-20), the case that does not fit (`DOES_NOT_FIT`) now ends in the refusal, which has no `playbackReadiness`
and is not an answer with a reason:

1. "AC-20 the forecast still reads the film's stock and the room: start stock that does not fit the disk room": `progress.playbackReadiness.reason`
   and `.ready` no longer exist for this case; the two stock assertions (`bytesExcept`, `bytes`) stay.
2. "AC-20 the start stock that does not fit the room is sent as download-slower-than-playback, not ready, with no wait, and carries no figure":
   wrong; becomes the refusal (status `409`, body `{error, outcome: "no-capacity", reason, figures: null}`, `assertNoDiskFigure` on it and a words check).
3. "AC-20 the stock that does not fit is told the same way on every request, never as a kept result": wrong; becomes "refused on every request,
   no result kept".
4. The three tests "AC-20 the progress answer has no key of the disk room", "... has none of S, S - R, R, C", "AC-20 the body the progress route sends has no key
   and no number of the disk room" with `start stock that does not fit the disk room`: scan the refusal instead of an answer (still pass, but must not
   read `playbackReadiness`); the header comment at `:5-6` and the word `download-slower-than-playback` are removed.
5. The same file's test plan rows in this file (`:230`, `:317`) say the unfit stock is `download-slower-than-playback`: reworded.

## 1. Tests (test writer)

- [x] 1.1 Skill `writing-tests`; the test plan is written below, in "Test plan", by the test writer from the
  issue and this change only. New tests are marked `{ todo: '<AC id>' }` and each fails on `origin/main` for its
  AC's reason (the second request starts a run: `getSourceStats` is called twice; a kept result is not served).
- [x] 1.2 `test/no-torrent/viewer-forecast-state.test.js`: AC-4 (`endForecast`), AC-5 (`keepable`,
  `finishForecast`), AC-9, over `ViewerPlaybackState` and `stored-forecast.js` alone.
- [x] 1.3 `test/no-torrent/progress-forecast-state.test.js`: AC-1 to AC-10, through the manager fixture and the
  route.
- [x] 1.4 `test/no-torrent/forecast-kept-replay.test.js` and its fixture: AC-8. The fixture is extracted from
  the copied logs the design names, by a throwaway script; it holds no log line, only the fields above.
- [x] 1.5a `test/no-torrent/viewer-forecast-phase.test.js` and `test/no-torrent/progress-forecast-phase.test.js`:
  AC-12 to AC-14, over `Viewer` alone (`phaseGeneration`, `forecastNeeded`) and through `getSessionProgress` with
  `viewer.report({ playing, waiting, generation })`.
- [x] 1.5b `test/no-torrent/viewing-advice.test.js`: AC-15 and AC-16, with the data-channel handler fixture of the
  proxy's chapter-notification tests and `QualityController.noteViewerReported`.
- [x] 1.5c `test/no-torrent/no-disk-figure.test.js`: AC-20 (amend the three tests named in AC-20); `test/no-torrent/progress-start-refusal.test.js`: AC-22.
- [x] 1.5 Mutation testing of these new tests by the test writer only: hand mutants of a throwaway reference
  implementation (a second run begun while one is kept; `told` not counted; the end removing the kept run
  whoever it belongs to; the viewer's record kept empty; a link sample added by a told request; a `ready: true`
  result kept; the wait not compared; one mark dropped from the comparison; a noise leaf added to the
  comparison; `delaySeconds` not reduced by the age; `stored` on a fresh answer; the first line logged for every
  told request), none committed.
- [x] 1.6 One commit, header `test(forecast-state): check the run, the kept result and when it is true #ttv-539`,
  with the unmark patch for the implementer (as `ffb6e52b` of #520).

## 2. Code and documents (implementer, one commit)

- [x] 2.1 `services/viewer/stored-forecast.js`: `keepable(predicted)`, `forecastMarks(input)` (marks of an
  `input`, comparable by value; the noise list with the reason of each entry as a comment: a rate, a clock age
  or a progress figure the forecast extrapolates), `stillTrue(kept, marks, nowMs)`
  (`{ true, remainingSeconds, ageMs }` or `{ false, cause }`), `servedFrom(kept, remainingSeconds, ageMs)`.
- [x] 2.2 `services/viewer/ViewerPlaybackState.js`: `forecasts` in the per-viewer record, `beginForecast`,
  `keptStillTrue`, `finishForecast`, `endForecast` as in the design ("The state"); the three `forget*` methods
  and `#deleteIfEmpty` handle `forecasts`; the header lists the run and the kept result.
- [x] 2.3 `services/server/forecast-stub.js`: `forecastRunning(subtitles)`, the object of the spec.
- [x] 2.4 `services/server/ViewerRequests.js`: `#forecastFor` where `getSessionProgress` calls
  `#playbackReadinessFor` (`:851`), with `requestGeneration`; the chosen-subtitle lines (`:1231-1232`) become a
  private method used by both; in `#playbackReadinessFor`, `forecastMarks(input)` and `keptStillTrue` in place of
  the bare `predict` (`:1234`), `notePlaybackStorageDemand`, `noteForecast` and the `readiness parts` text as the
  design says; the four log lines; `observeWait` with `phase: "event"` and `outcome: "forecast-running"`.
- [x] 2.4a `services/viewer/Viewer.js`: `phaseGeneration` set with `playing`/`waiting` in the non-stale branch of `report`;
  `forecastNeeded(generation)`. `services/viewer/report-intake.js` / `Viewers.js:128`: the transition out of waiting
  (compare the phase before and after the report) calls the proxy's one-time clearing (`noteViewerWaiting(id, null)`, kept
  results dropped). `ViewerRequests.getSessionProgress`: outside waiting, the cheap fields, `outputMbps: null`,
  `viewer-not-waiting`; `services/server/forecast-stub.js` holds both stubs.
- [x] 2.4b `services/transport/data-channel-handler.js`: `publishViewingAdvice` and `publishSessionGone` beside
  `publishSubtitleCues`, sent to the viewer's channel, and the advice sent when the viewer is named on a connection, from the `viewer` message's path only (`bin/cli.js:687` `onViewerPresent`
  calls `viewers.present` and then `viewerRequests.viewerNamed`); `Viewers` loses its `onPresent` callback and `wire-outputs.js:398` its wiring;
  the header lists both messages. `QualityController.noteViewerReported` (after the judgement) and the session disposal
  (`OutputLifecycle.disposeSession`, before the viewer's record is dropped) call them through the host; the last sent
  values per viewer and session live in `ViewerPlaybackState` and are dropped with them; the log line
  `viewing advice ...`.
- [x] 2.4c `ViewerRequests.getSessionProgress`: `delete forecast.cushionBytes`, `delete forecast.storageBytes`, `delete forecast.tail`; when the forecast's reason is
  `cushion-exceeds-storage`, return a refusal that the route `progress/get.js` answers with `replyNoCapacity(reply, { reason: "the film downloads
  slower than it plays", figures: null })` (AC-22); the viewer is not released; the forecast, its log line and the storage note stay as they are.
- [x] 2.5 Documents (design, "Documents"; and `docs/first-frame-wait-model.md:409`, where the reasons of a wait with no time are listed: say the answer never carries a figure of the room; `docs/browser-proxy-contract.md`: the `409` `no-capacity` answer
  of the progress route, its body (`figures: null`), which waits receive it and that the proxy keeps the viewer until the page releases it): `docs/first-frame-wait-model.md` (P14, both rows),
  `docs/browser-proxy-contract.md` (the progress row, the new section "Viewing advice and session end", the phase rule),
  `docs/playback-start-forecast.md:420`, `docs/layout.md`, `docs/logs.md` (the `viewing advice` line).
- [x] 2.6 `.changeset/fix-ttv-539-forecast-state.md`: front matter `"@torrent-tv/proxy": patch`, one plain
  paragraph (what the viewer gets: a progress request that arrives while the start forecast is being computed, while
  its last "not ready" result is still true, or while the viewer plays or has paused, no longer starts a computation
  of its own; the proxy tells the page the quality it asks for instead of being asked every 30 s).
- [x] 2.7 Header `fix(viewer): keep the start forecast's run and result per viewer's output #ttv-539`; the unmark
  patch applied in the same commit.

Only part 2.5 is documents; the OpenSpec change is the only docs-only commit (the planner's, which this file
belongs to).

## 3. Verification

- [x] 3.1 The pass/fail command above, each run under `timeout`, no torrent; `npm test` is CI's.
- [ ] 3.2 Home Assistant check (skill `ha-field-check`), after the proxy and add-on releases are installed and
  the installed proxy version read back. Open the film of the meta#259 log (`The Cat Returns.mkv`, whose start
  forecasts took 51 to 7,023 ms there) in Chrome Canary, player muted, and let the start wait run; then seek
  once, which puts the seek hold's poll beside the 30 s keepalive (`loading.js:1326`, `torrent-session.js:16`).
  Copy the proxy and page logs first (skill `live-proxy-diagnostics`). Compare with the `v2.108.19` window
  (44 `readiness parts` lines in 253 s, `start forecast` summing to 192.8 s):
  1. `readiness parts` lines: how many carry `start forecast 0ms (kept)`, the count of lines per start wait, and
     the sum of the other lines' `start forecast`; no two lines of one session and consumer overlap (before: 2
     of 44).
  2. `forecast kept` lines: each first line is followed by an end line with a named cause; the causes are
     listed (`a mark changed: <name>` by name, `its stated wait passed`); a service that lasts past the point
     where the answer a fresh run gives changed has a missing mark: say which, from the `playback readiness`
     line that follows.
  3. `forecast run` lines: each first line is followed by its end line; a first line with no end line after
     playback has stopped is a failure. If no run told a request to wait, say so; the told path is proved by
     AC-1 to AC-10 on this Mac.
  4. The page console (`page-console.log`): `prebuffer waiting` on the edge only, `prebuffer ready` and
     `cold-start total=` follow, and no `[torrent-tv][progress] no reading from the proxy` line.
  5. After the start has settled (the first `prebuffer ready` of the page): leave the film playing for ten minutes,
     then pause it for ten minutes, then resume (the page's own events: `playing`, `pause`). From the proxy log and the
     page console: the count of progress requests (`GET /api/transcode-sessions/<id>/progress` in the proxy's request
     log) during playing and during pause is 0, and the count of `readiness parts` lines in the same spans is 0. A
     seek and a stall each produce them again, and only for their wait.
  6. Height changes still reach the page: provoke an automatic quality request (the skill `ha-field-check`'s link
     throttle) and find `viewing advice <session> consumer=<id>: requested <h>p` in the proxy log followed by the page's
     `quality: ...` lines for the same height; the page console has no `no reading from the proxy` and no
     `[torrent-tv][keepalive]` line. This step needs the server change installed (task S.3).
  6a. The progress answer captured in the proxy log and the page console, in the `cushion-exceeds-storage` case if one occurs (otherwise
     in a normal answer), has no `storageBytes`, `cushionBytes` or `tail` key and no reason `cushion-exceeds-storage` (`grep -c` on the captured answer: 0). If a film that reproduces the refusal is at hand (Despicable Me 3 at about 1.4 MB/s, meta#239), the start is refused once, the viewer is opened elsewhere by the page and the reserve is 0 on the refusing proxy; if no such film is at hand the check is the unit test.
  7. `currentTime` passes 10 s; the tab is closed; the host is cleaned; logs attached to meta#539.

## Order across the repositories, and who does what

1. Proxy test writer (`proxy-ttv-539`): tasks 1.2 to 1.6, one commit; the implementer's unmark patch included.
2. Proxy implementer: tasks 2.1 to 2.6, one commit; the pass/fail command above; pull request; merged; proxy release;
   add-on release carrying it installed on the Home Assistant host (rules 3 and 10). The HA check steps 1 to 5 run here.
3. Server test writer (`server-ttv-539`, change `proxy-advice-replaces-keepalive`, tasks S.1): after 2 is installed,
   because the server merges after the add-on release carrying the proxy.
4. Server implementer: tasks S.2; pull request; merged; server release; image installed through infra. The HA check
   steps 5 and 6 run here, on the pair.

Between 2 and 4 a page that is installed reads the refusal's `409` as a superseded generation (`torrent-session.js:1553-1566`), drops it
and waits as before (the overlay as it was); nothing plays that did not. That is the price of the order; no compatibility code.

The two OpenSpec changes are written now (two docs-only commits, one per repository); tests and code of each repository
follow the order above. The server's test and code work can be prepared on its branch earlier but is not merged first.

## Test plan

Written by the test writer (skill `writing-tests`), from the issue and this change only. Proxy side: AC-1 to AC-10 and
AC-12 to AC-16 and AC-20; AC-11, AC-17, AC-21 are documents and release (grep and CI), AC-19 is measured on the host, AC-18
is the server's.

How the tests run: node:test, `node --require ./test/no-torrent/support/refuse-torrent.cjs --test <file>`; no torrent is
started (the real manager of `viewer-forecast-parity.test.js` with its forecast, or `ViewerPlaybackState` alone).
Each new test that fails today carries `{ todo: "AC-n" }`; the implementer's unmark patch removes only those markers.
Tests that already pass today (guards of what must not change) carry no marker; they are listed as "holds today".
The shared scene is `test/no-torrent/support/forecast-state-scene.js`: the parity film (10 pieces of 4 s, encoder 0.5x,
forecast `minimum-safe-delay`, wait 48.2 s), a clock the test moves (`Date.now` and `performance.now`), `getSourceStats`
held and released by the test (`scene.gate.calls`), the log lines kept (`scene.lines`), forecasts counted at
`manager.forecastDiagnostics.note` (the host's one call per forecast), reports of the viewer, and the progress route.

Files, and the failure each gives today (the messages name the missing behaviour, none is a bare import error):

| File | Tests | Fails today because |
|---|---|---|
| `viewer-forecast-state.test.js` | 25 (AC-4, 5, 6, 7, 9) | `ViewerPlaybackState does not keep the state of the start forecast: beginForecast is missing` (and the three other methods); the pure rules import `services/viewer/stored-forecast.js` dynamically, and the failure says `services/viewer/stored-forecast.js does not exist, so ...` |
| `progress-forecast-state.test.js` | 39, 34 marked (AC-1 to AC-10) | behavioural: `getSourceStats was called 2 times` for a request that finds a run; `forecast-running` not answered; a second request with unchanged marks calls the forecast again (`2 !== 1`); no `stored`; no `forecast run`/`forecast kept` line |
| `forecast-kept-replay.test.js` (+ fixture and its `.md`) | 3 (AC-8) | `services/viewer/stored-forecast.js does not exist: a kept result is not served ...`; later `ViewerPlaybackState.<name> does not exist` |
| `viewer-forecast-phase.test.js` | 6 (AC-13) | `Viewer does not say whether the start forecast is needed: forecastNeeded is missing` |
| `progress-forecast-phase.test.js` | 12, 9 marked (AC-12 to AC-14) | outside waiting `getSourceStats was called 1 more times`, no `viewer-not-waiting`; `noteViewerWaiting("viewer", null) was said 0 times at the transition` |
| `viewing-advice.test.js` | 17 (AC-15, AC-16) | `one viewing-advice message with requestedHeight 720 was sent to that viewer's channel; found 0`; `exactly one session-gone ... found 0` |
| `no-disk-figure.test.js` | 16, 9 marked (AC-20) | the answer carries `playbackReadiness.cushionBytes`, `.storageBytes`, `.tail` and the numbers C, S - R; a stock that does not fit is answered `200` with `cushion-exceeds-storage` and not refused `409` (`a stock that does not fit is refused`) |
| `progress-start-refusal.test.js` (+ `support/room-scene.js`, the scene moved out of `no-disk-figure.test.js`) | 11, 10 marked (AC-22) | behavioural: `a stock that does not fit is refused (status 200)`; the phase tests fail on `viewer-not-waiting` as AC-12 does |

Where an import of a new module is unavoidable: `services/viewer/stored-forecast.js` (`keepable`, `forecastMarks`,
`stillTrue`, `servedFrom`), in `viewer-forecast-state.test.js` and `forecast-kept-replay.test.js`, imported inside each test
so that a missing module fails that test with the message above and not the whole file. Everything else is reached through
`ViewerPlaybackState`, `Viewer`, the manager and the routes, which exist today.

Tests by AC (names are the beginnings of the test titles):

- AC-1: `progress-forecast-state`: "a request that arrives while a run waits for the statistics is answered at once, reads no
  statistics and calls no forecast" (calls stay 1, the first request still ends with the forecast's own result); "a request for
  another viewer of the output begins that viewer's own run; a second request of the first is told to wait"; "the soundtrack is
  part of its viewer's run" (the run's soundtrack reads are not repeated); "a request that is told to wait changes no
  measurement" (the viewer's link readings are those of the run); "a request that names no viewer, or a viewer the proxy does not
  hold, computes" (holds today). State level (tagged AC-9 in `viewer-forecast-state`): the first request of an action begins a
  run, the second finds it, another viewer/output/no consumer has its own run.
- AC-2: "the answer while a run runs is `forecast-running`" (deep equality to the stub of the spec: no snapshot mark, no
  `inputCaptures`, `ready: false`); a viewer with a chosen subtitle is told its term (`{ fileIndex, trackIndex, ready }`);
  through the route: 200, `snapshotTransport.snapshotAtProxyMs` and `snapshotClockEpoch` null.
- AC-3: "a link sample that arrives during a run is not in that run's readings and is in the next run's" (readings revisions
  `[1]` for the run, `[1, 2]` for the next).
- AC-4: "the forecast fails: the error reaches the request that began the run, the request told to wait is not rejected, the next
  request begins a new run" (the failure is made where the run reads the encoder's live runs, `encodeRuns.liveRunsOf`, because
  `playbackReadiness.predict` is not reachable in a composed manager); "the progress stops being the viewer's during the run"
  (output disposed: `null`, state empty); "the viewer leaves during the run" (late end creates no state). State level:
  `endForecast` of a run that is not the current one, after `forgetViewer`, `forgetViewerOutput` or `forgetOutput`, creates no
  state; a run that ends with no result leaves the kept result as it was and the next request begins a run.
- AC-5: state level: `keepable` and `finishForecast` over the table of `ready`, `delaySeconds` (positive, zero, negative, `NaN`,
  `Infinity`, null, missing); a result that is not kept clears the one that was; a new kept result replaces the old. Scene
  level: a not-ready result with a wait is served on the next request; a `ready: true` result and a null-wait result are not
  kept (hold today, they guard the mutants "ready kept" and "no wait kept").
- AC-6: scene: a request that finds a true kept result calls no forecast, reads `getSourceStats` once, is answered `ready:
  false` with `stored.ageMs` (the age since the run began), `delaySeconds` = the stated wait less the age, `reason`, `operations`
  kept, no `snapshotAtProxyMs`, `snapshotClockEpoch`, `inputCaptures`; the same through the route (snapshot marks null); noise
  does not end it (a link sample with the same capture, the source download rate, `processedSeconds`, the clock); a served
  request adds the link sample and the source rate reading exactly as a run does; the served `subtitles` is the term as it is
  now. State level: the serving arithmetic, and `servedFrom`.
- AC-7: state level: equal marks of two inputs built the same way; "every leaf of the input is a mark, except the listed
  noise" (a walk over every leaf of a hand-built input, changed one at a time; the noise list is written in the test from the
  spec: `now`, `requestDemand.receivedAtAgeMs`, source and track rate readings and summaries, source piece arrival times, the
  processed-seconds figures, browser services' sample ages, link readings); a piece gaining or losing its arrival time is a
  mark, one whose arrival time moves is not; a piece, segment or run that appears or goes is a mark; a leaf no list names is a
  mark; the wait boundary (served 1 ms before `beganAt + wait`, ended at it), measured from the begin of the run; the generation.
  Scene level, one test per mark that a real report or the gate can isolate: reported position, reported buffered seconds, a
  segment becoming ready, a piece gaining/losing an arrival time, the source's completeness, the chosen subtitle track, the
  request demand, a seek (generation), the stated wait passing. Each: served before the change, computed after, no `stored`.
  Limit: every real viewer report carries a new capture of the buffer, so position, buffered seconds and request demand cannot
  be changed one at a time through reports; they are covered one by one at state level.
- AC-8: `forecast-kept-replay`: the fixture is extracted by a throwaway script from the `logs/` copy (every `*.log` file, the
  answers of one session and consumer in one file); 1,125 keepable pairs (the design states 1,127 for a slightly different set of
  files), 251 served with full marks, none followed by a ready answer; the 386 and 3 of the cheap marks are in a comment; a ready
  or no-wait answer starts no served pair; the served wait is the stated wait less the age. Scene: "the next fresh run would
  release: no request before the one that sees the new mark is answered ready".
- AC-9: state level: a new action replaces the run of an older one and the older run's end does not remove it; a kept result of
  one action is not served to another; a viewer with no assignments has a run and a kept result of its own; the state ends with
  its viewer, output and viewer's output; `viewerCount` counts a viewer with only a run or only a kept result, once; a viewer
  whose state is empty is not held. Scene: a seek during a run (the old request answered `{ superseded: true }`, the request of
  the new action begins its own run, the old end leaves it); a seek after a kept result; `viewerLeaves` leaves nothing.
- AC-10: "three requests during one run" (one first line, one end line with `3 progress request(s)`, one `readiness parts`); "a
  kept result serves two requests and ends on a mark" (one `answered from the run of <n>ms ago (reason ..., wait ...s)`, one
  `ended after <n>ms and 2 request(s) answered from it; a mark changed: bufferedAheadSeconds`, two `start forecast 0ms (kept)`
  lines); the causes `its stated wait passed` and `the action changed`; no overlap, no kept result: neither line (holds today);
  a kept result that served nothing logs nothing (holds today).
- AC-12: `progress-forecast-phase`: a playing and a paused viewer: no statistics, no forecast, no note of storage demand, wait or
  forecast, no `readiness parts`, no stream-rate read (the stream rate is made a known figure, 12, so that `null` is a decision),
  `playbackReadiness` deep-equal to the `viewer-not-waiting` stub, `outputMbps: null`; the cheap fields equal the waiting
  answer's; through the route 200 with null snapshot marks; the chosen subtitle's term; a viewer that has not reported is
  computed (holds today).
- AC-13: `viewer-forecast-phase` over `Viewer` alone: `forecastNeeded` and `phaseGeneration` for no report, waiting, playing,
  paused, a stall, a seek, a late report of the earlier viewing; `progress-forecast-phase`: a seek (computed after the generation
  rises, not computed after `playing` of the new generation), a stall (computed again; holds today), a request before the
  stall's report is answered outside waiting.
- AC-14: reports go through the net-report route with the dependencies `server.js` gives it
  (`outputs, viewers, renditions, quality`), so the transition must be wired below the route (`report-intake.js`, as task
  2.4a says): `noteViewerWaiting("viewer", null)` is said once at the transition to playing and to paused (counted around the
  report only: a forecast may itself say null), the kept result is dropped (the viewer waits again with every mark as it was
  and the request computes), `PlaybackStorageDemand.bytes()` is unchanged while the viewer plays or has paused and requests
  note nothing, 0 after `viewerLeaves`; a report in the same phase clears nothing; entering waiting clears nothing (holds today).
- AC-15, AC-16: `viewing-advice.test.js`: the fixture of `data-channel-viewer-lifecycle.test.js` and `auto-quality-step.test.js`
  (a 1080p copy session judged down to 720 urgent): one `viewing-advice` on a changed ask, none when unchanged or repeated, any
  one of the four values alone, on naming, on a reconnect, a viewer with no channel, a closed connection, a second viewer on its
  own values, a report posted to the route; `session-gone` with the id the viewer addressed after an encoder failure and a
  disposal, to the viewers on that output only; AC-16: the four values of the message equal those of `getSessionProgress` for
  the same viewer and session (also after the ask is dropped and on naming, and 0 for manual quality).
- AC-20: `no-disk-figure.test.js`: the real forecast is asked for a film whose stock C does and does not fit the room S - R
  (S, R, C are distinctive numbers); the progress answer and the route body carry no key `storageBytes`, `sourceStorageBytes`,
  `cushionBytes`, `freeBytes`, `capacityBytes`, no `tail` key holding the stock, no value `cushion-exceeds-storage` or
  `download-slower-than-playback` at any depth, none of the numbers S, S - R, R, C; for the film that does not fit the body that is
  scanned is the refusal (`409`, `outcome: "no-capacity"`, `figures: null`), and its `error` and `reason` have none of the words
  `storage`, `disk`, `room`, `stock`, `space`, `hold`, `cushion` and no digit, on every request of the wait; `PlaybackStorageDemand.bytes()`
  still holds C (the forecast saw the stock; the forecast's own reason stays and is held by `forecast-tail.test.js`; holds today);
  the proxy-state metrics, `collectHealthMetrics`, the 409 refusals, `/health`, `/healthz` and the contract document have none
  (hold today).
- AC-22: `progress-start-refusal.test.js`, through the progress route handler (the spec does not state what `getSessionProgress`
  returns for a refusal, so only the route's status and body are read): a waiting viewer is answered `409`, body keys exactly
  `error`, `figures` (null), `outcome` (`no-capacity`), `reason` ("downloads slower than it plays"), no `playbackReadiness`, no
  `snapshotTransport`; a stock that fits is not refused (holds today); every wait that asks (the request that states its
  generation, the request after a seek and a report in the new viewing) is refused; the viewer is not let go (no call of
  `releaseSessionConsumer`, `viewerLeaves` or `disposeSession`, the viewer still watches the output, the output is not disposed,
  `PlaybackStorageDemand.bytes()` still holds R + C, the next request finds the session and is refused, not `404`); the same finding
  is refused on every request, the forecast is made each time (counted at `noteForecast`), no result is kept or served; when the
  room grows the next request is answered by a forecast (`200`, no `stored`), so the refusal is not remembered; no refusal is ready;
  a playing and a paused viewer get the `viewer-not-waiting` stub, never the refusal, and no forecast is made; a viewer that was
  playing and reports `waiting` is refused and its output is still its own, and the stub again when it plays; a request that names no
  viewer, or one the proxy does not hold, is answered `200` at `link-rate-unavailable` (`playback-readiness.js:477`), is not refused
  and lets nobody go (holds today: its forecast has no link reading of a viewer and ends before the stock).

Round 3 (review round 1 of proxy PR #130; test commit `test(forecast-state): check which leaves end a kept result, the advice path and
dropped runs`). The new and changed tests, and what each gives today (`todo` = marked, fails today; the rest hold today):

| File | Test | Today |
|---|---|---|
| `progress-forecast-state.test.js` (AC-7, AC-6) | "a real report does not end it": three reports of the page, each with a new `captureRevision`, a new `snapshotAt`, an older open request and more `receivedBytes` | todo: the request after report 1 is not served (`capture.revision` and `snapshotAt` are marks) |
| same | "noise does not end the kept result" and "the served request adds the link sample ..." now send real reports (the first one used `linkOnlyReport`, whose capture of the buffer is the old one, so the page's own clocks never reached the marks) | todo, as above |
| same | "a report that carries only a new link sample does not end it either" (the former body of the noise test) | holds today |
| same | "a made piece does not end it" (pieces 1 to 4 kept, a request that finds 5, then 6, is served) | todo: `served` is undefined, the forecast is called again |
| same | "a lost piece", "a piece with another size", "a piece that appears below the highest kept one" each end it and the line says `a mark changed: tracks` | holds today |
| same | the mark cases: the loader fragment's `state` and `sn`, an open request's id, its path, `forwardLimitSeconds`, the cut; "a segment becoming ready" is removed (it is no longer a mark) | hold today |
| `viewer-forecast-state.test.js` (AC-7) | the leaf walk over the synthetic input with the noise of the read rule (`capture.revision`, `snapshotAt`, `attempt`, `releasedAgeMs`, `closedAgeMs`, `receivedBytes`, `bufferLimitSeconds`); "the pieces ... are an append-only mark" through `forecastMarks` and `stillTrue` (the mark name is `tracks`) | todo: the listed leaves are compared |
| `stored-forecast-noise.test.js` (new, AC-7) | the table `NOISE_RULES` of `stored-forecast.js` (shape below): every entry has a class and an anchor; the entries of the design are in their class; a `not-read` leaf of the real input (the scene's, captured at the `predict` boundary by `support/predict-recorder.cjs`) changed alone gives a deep-equal answer of `predict` and is never read by a recording proxy; a leaf in a class does not end a kept result and a leaf in no class does; the leaves of the real input that nothing names are printed as a diagnostic and do not fail | todo (5): `stored-forecast.js exports no NOISE_RULES` |
| `progress-forecast-state.test.js` (AC-10) | "a run is dropped when ..." for a seek, the viewer leaving the waiting phase, the viewer's departure (`viewerHasGone`), the viewer leaving the output (`viewerLeaves`) and the output's end: one line `forecast run <id> consumer=<viewer>: dropped after <n>ms; 2 progress request(s) were told to wait while it ran; <cause>`, and the run's late end says nothing; "a run that told no request is not logged" for each of the five | the first five todo: no `dropped` line; the second five hold today |
| same | "a hung statistics call ..." (later requests get `forecast-running` at once and only the first says the line; a seek's request begins its own run) and "... that is rejected ends the run" (the request that began it is answered, one `ended ... 2 progress request(s)` line, the next request begins a run and reads) | hold today |
| `viewing-advice.test.js` (AC-15) | the fixture's naming is `viewers.present` then `viewerRequests.viewerNamed`, as `bin/cli.js` will do; "a route that presents an already named viewer sends no advice" (`present()`, `handleApiSourcesPost`, `selectsSource`, `selectsFile`, with the four values as sent and with one changed since the naming) and "the judgement tells what a route did not" | todo: `present()` re-sends (`8 !== 2`); with the changed fixture seven tests of one message on naming find two (`present` sends, then `viewerNamed`), and are marked todo for that reason |
| `progress-start-refusal.test.js` (AC-22) | "a request that names no viewer" and "... a viewer the proxy does not hold" are answered `200` at `link-rate-unavailable`, not `409`, and let nobody go; the header comment no longer says "with or without a consumer" | holds today |

The shape of the table that the tests read (the spec names none): `export const NOISE_RULES = [{ leaf, class, anchor }]`; `leaf` is the leaf's
path from the input's root as the design writes it (`requestDemand.report.open[].attempt`; `[]` for an array index, `*` for one name,
a rule covers its leaf and everything below it, and a rule that names an array covers its entries); `class` is `not-read`, `age` or
`progress`; `anchor` is a string, and for `not-read` it holds the words "not read by predict" and a `file.js:line`. The made pieces
(`tracks[].readySegmentIndices`, `tracks[].segmentSizesBytes`) are in the table as `progress` and compared append-only: the test reads
only `forecastMarks` and `stillTrue`, so the shape of the marks of the made pieces is the implementer's.

`support/predict-recorder.cjs` hooks the load of `services/viewer/playback-readiness.js` (the one export) so that a check can capture
the input of `predict` and run the real forecast on copies (`globalThis.__predictSeen`); `support/captured-input.js` registers it
and imports the scene after it. A check that uses it must not import `playback-readiness.js` by a static import first.

Mutation testing (test writer only, a throwaway reference outside the repository, none committed): 50 hand mutants of the
state, the phases and the answer (second run begun while one runs, `told` not counted, an end removing the kept run whoever it
belongs to, the viewer's record kept empty, a link sample added by a told request, a ready result kept, a null-wait result kept,
the wait not compared, each mark dropped one at a time, each noise leaf compared one at a time, `delaySeconds` not reduced by the
age, `stored` on a fresh answer, the first line for every told request, a run that ends with no result not ended, the phase
branch off, the generation ignored, the clearing missing, doubled or made on entering waiting, a stale report setting the phase,
the stream rate read outside waiting): 49 killed; one lives, "the worker forecast's `measuredAt` compared", which is equivalent
in the reference because the arrival forecast is reduced to the known/unknown of each range. The replay file: 5 of 5 killed
(sources left out of the marks, the wait not compared, a ready result kept, a null wait kept as infinite, the wait not reduced).
`viewing-advice.test.js`: 22 of 23 killed; the one that lives (the advice height read from `viewer.qualityAsk` instead of
`standingAskFor`) differs only for an ask dropped lazily, which the judgement drops before the advice is made, so it is not
reachable through a production entry point. `no-disk-figure.test.js` and `progress-start-refusal.test.js` against a reference with the refusal:
14 of 16 killed, 2 live because they are equivalent in the scene (the answer's `storageBytes` exists only for a forecast that now ends
in the refusal; an extra field passed to `replyNoCapacity` is ignored by it). The mutants: every stock refused, the viewer let go,
the output disposed, a null-wait result kept, figures in the refusal, the room named in its reason, the forecast's or the old reason as its
reason, the refusal sent as `200` or `404`, a `playbackReadiness` in its body, the refusal remembered, a stalled viewer not refused, a
playing viewer refused, `cushionBytes`, `tail` not deleted.

Round 3 mutation testing: 64 hand mutants of a throwaway reference that implements the read rule (the table, the append-only made pieces),
the dropped-run lines and the `Viewers` that sends nothing on `present()`, run over the five files above: 64 killed, none lives. The
mutants: each noise entry removed one at a time (17: capture revision, started and completed times, `snapshotAt`, the attempts, the
closed request's link and ages, `bufferLimitSeconds`, the four ages, `receivedBytes`, the arrival times, `processedSeconds`,
`linkReadings`); a read leaf listed as noise in a wrong class (12: `forwardLimitSeconds`, the request's id and path, the stream's
`state` and `sn`, the cut, position, buffered seconds, `capture.epoch`, `clientRanges`, the report's `epoch`); a wrong class, an anchor
without the words or without a file and line, an unknown class, two rules for one leaf; the made pieces (a piece added ends it, a lost
piece, a resized piece or one below the highest not seen, the pieces plain noise, plain marks, only the sizes append-only, the
arrival's known-ness not a mark, the mark's name lost); the dropped run (not said for each of the five causes, said for a run that told
none, `k` one too many, said again at the late end, a wrong cause for the seek and for the output, said after the record goes, said
twice); `Viewers.present` and `selectsSource` sending the advice; a request that names no viewer refused; the hung call (the first
told request not saying the line, every told request saying it, a rejection not caught, the run not ended, no run kept).

Round 4 (review round 2 of proxy PR #130; test commit `test(forecast-state): check browser-service leaves of a real report, AC-7`).
Review found that the browser-service leaves of a real page report still ended every kept result: the per-track `appendService` and
`fragmentService` are `{ media: { samples: [...] }, epoch, epochStartedAt, snapshotAt, receivedAt }` (one name for the kind), so the
rules `tracks[].appendService.*.*.samples[].ageMs` and `tracks[].fragmentService.*.*.samples[].ageMs` had one `*` too many and matched
only `browserAppends` (`video.media.samples`); `snapshotAt`, `receivedAt` and `epochStartedAt` change with every accepted append report
and `predict` never reads them; `bufferingAgeMs` and `eventAgesMs` are ages of the same kind. The tests missed it because the scene
carried no browser services and the `DESIGN` list of `stored-forecast-noise.test.js` repeated the wrong depth. What changes:

| File | Test | Today |
|---|---|---|
| `support/forecast-state-scene.js` | every report of the scene carries the page's services in the real shape (`browserServices`: both tracks, both kinds, one video fragment parsed and not yet buffered, so the forecast measures no page processing and the film's numbers stay); `appendEpochStartedAt` and a new `appendSnapshotAt` on every report | the four tests below that send a real or a link-only report now fail (todo) |
| `progress-forecast-state.test.js` (AC-7) | "the report-time leaves of the browser services do not end it": three reports in which only the report's `snapshotAt`, its `receivedAt` (the clock) and the ages of a measured sample (`ageMs`, `bufferingAgeMs`, every `eventAgesMs`) grow | todo: the request after report 1 is not served (`a mark changed: tracks`) |
| same | "the size of a sample that the forecast reads ends the kept result" (names the mark `tracks`) | holds today |
| same | "a real report does not end it", "noise does not end the kept result", "the served request adds ..." and "a report that carries only a new link sample does not end it either" are marked again: with the services in every report they fail on the browser-service leaves | todo |
| `viewer-forecast-state.test.js` (AC-7) | the synthetic input carries the services in the real shape (`appendService.media.samples`, the report's times, `browserAppends.video.media.samples`) and the leaf walk lists the report-time leaves and the ages as noise | todo (the walk was marked in round 3, the unmark of `4d2f8182` removed it) |
| `stored-forecast-noise.test.js` (AC-7) | the `DESIGN` list is at the right depth; `sources[].downloadRateSummaries`, `sources[].capture`, `sources[].downloadForecast.measuredAt` and `.capture`, `tracks[].capture` are `not-read` (the recording-proxy test now checks them); the report-time leaves of the two services are `not-read`; the ages of a sample (`ageMs`, `bufferingAgeMs`, `eventAgesMs`) are `age`; what `predict` reads of a sample is a mark with no rule; a rule that matches no leaf of the real input (or of the input with one encoder range, the one leaf the scene cannot give) fails the check "the table holds the entries of the design", naming the rule; the diagnostic lists every browser-service leaf that nothing names (the totals, `executeMs`, `epoch`, ...) | todo: the table has the wrong depth (dead rules), the wrong class for five entries and no rule for the report-time leaves |

`epoch` and the totals (`media.bytes`, `.elapsedMs`, `.operations`) of a service are named by no entry: they are marks by the default and
are printed by the diagnostic. The `epochStartedAt` of a service changes only with a new `epoch` (`Viewer.report` takes a same-epoch report
only with the same `appendEpochStartedAt`), so no report test moves it alone; the table check changes it alone against `predict`.

Round 4 mutation testing: 39 hand mutants of a throwaway reference with the corrected table, run over the five files that use the scene or
the table: 39 killed, none lives. The mutants: each of the 16 new or reclassified rules removed one at a time; seven `not-read` entries
given another class; the two wrong-depth rules back in the table, a dead rule, a dead `not-read` rule; eleven read leaves listed as
noise (a sample's `bytes`, `fragmentId`, `fragmentSequence`, `partIndex`, `parseElapsedMs`, `elapsedMs`, whole services, `browserAppends`);
an anchor without its words.

What the specification leaves open, and what the tests do about it (each is a question for the owner of the change, not a guess
in the tests):

1. Task 2.1 writes the return of `stillTrue` as `{ true, remainingSeconds, ageMs }` / `{ false, cause }`; the tests do not call
   it and read the state's own return (`keptStillTrue` in the design) instead.
2. The name of the noise list exported by `stored-forecast.js` is not stated; the leaf walk is black-box with the noise list of
   the spec written in the test. Capture clocks, `measuredAt` and the `resources` leaves are marked "noise/mixed" in the design
   and absent from the spec's list; they are not asserted.
3. The log line when the state ends with a viewer or an output that has a served kept result is not tested (no logger in
   `ViewerPlaybackState`). `forecastNeeded` for a report that states no generation is not tested. The value shape of
   `{ running }` is not asserted (only that a second request finds a run). `wait <s>s` of the "answered from" line is checked
   for its structure only (stated or remaining wait is not said).
4. The spec's key list for AC-20 names `tail` at any depth; the answer today also has `playbackReadiness.demand.tail` (seconds)
   and `inputCaptures.source[].capture.rateReadings.tail` (a capture), which are no figure of a disk and stay. The test flags a
   `tail` key only when it holds the stock (a list, or bytes fields). If the owner means every key named `tail`, those two
   would have to be renamed.
5. AC-15: the callbacks by which the manager hands the data-channel handler what to send are not named; the test assumes
   `onViewingAdvice` and `onSessionGone` (one constant, `HOST_CALLBACKS`, at the top of `viewing-advice.test.js`) and
   `handler.publishViewingAdvice` / `publishSessionGone` as task 2.4b names them; the advice on naming was assumed to be triggered through
   `manager.viewers.present(consumerId)`: that is the wiring review found wrong (a route's `present()` re-sent it), so the naming test
   drives the handler's `viewer` message (`onViewerPresent`) and `present()` alone is asserted to send nothing. Whether a second `viewer` message on one connection sends
   again, and "per viewer and session" for a viewer on two live sessions, are not tested.
6. AC-14: the transition's wiring is the implementer's; the tests drive it through the route with the route's present
   dependencies, so it must live in `recordViewerReport` (or below).
7. AC-7 (round 3): the name and shape of the table in `stored-forecast.js` are not stated by the spec or the design; the tests read
   `NOISE_RULES` as `{ leaf, class, anchor }` (see "The shape of the table that the tests read" above). A different shape needs
   `stored-forecast-noise.test.js` changed, which is the test writer's to do.
8. AC-7 (round 3): the line `forecast kept ... ended ...; a mark changed: <name>` names the top-level mark of the input (`tracks` for a
   lost or resized piece, `bufferedAheadSeconds` for the buffer, as the committed tests already read it). A finer name (the leaf's path)
   would fail "a lost piece ends the kept result" and the one of the buffer; the design does not say which.
9. AC-15 (round 3): the naming fixture of `viewing-advice.test.js` calls `viewers.present` and then `viewerRequests.viewerNamed`, as
   the design says `bin/cli.js:687` will. Today `present()` also sends, so the seven tests that count the messages of a naming find two
   and are marked with `AC-15`; the implementer's removal of `Viewers`' `onPresent` makes them hold.
10. The hung statistics call and the dropped run of a viewer that departs while its run waits are driven through
    `lifecycle.viewerHasGone` and `lifecycle.viewerLeaves`; which of these two the production departure calls first is not
    asserted, only that either says `the viewer left`. For the end of the output the test drives `lifecycle.disposeSession` and
    expects `the output ended`, so a disposal that first lets the viewers go (and so says `the viewer left`) would fail it.

## Review round 1 of proxy PR #130 (2026-12-20): what changes

Spec delta of this commit: the read rule for marks (design "The forecast's inputs"), the viewing advice sent from the naming path only, the
log of a dropped run, the refusal of a request that names no viewer, the hung statistics call, the R2 text of `docs/first-frame-wait-model.md`.

Tests the test writer changes or adds (each a failing test first):

1. `test/no-torrent/progress-forecast-state.test.js` (AC-7, AC-6): `linkOnlyReport` reuses the buffer capture, so the suite never met a
   page that raises `captureRevision` on every report. Add the case "A real report does not end it": two consecutive reports of one
   waiting viewer with the same position, buffer and loader fragment, the second with a new `capture.revision`, a new `snapshotAt`, a larger
   `releasedAgeMs` and `receivedBytes` of the same open request: the second request is answered from the kept result (`predict` called once).
   Add "A made piece does not end it, a lost one does" (AC-7). Keep "Each mark ends the kept result", and add the loader fragment's `state`
   and `sn`, an open request's `id`, `forwardLimitSeconds`, and `cut.open` as marks.
2. `test/no-torrent/viewer-forecast-state.test.js` or a new `stored-forecast.test.js` (AC-7): the noise table: every entry has a class
   (`not-read`, `age`, `progress`); for each `not-read` entry the scene's real `input` changed at that leaf alone gives a deep-equal `predict`
   result, and a recording proxy over the input shows the leaf is not read; a leaf named by no rule is a mark; the test prints the leaves of
   the real input that no rule names. The old test that expected `requestDemand.capture.revision` to end the kept result, if one exists,
   is inverted.
3. `test/no-torrent/progress-forecast-state.test.js` (AC-10): "A run replaced by a seek" (a request told to wait, then a request of a
   newer generation: one `dropped ... the action changed` line with `k`), "A run dropped when the viewer leaves waiting", "A run
   dropped with its viewer" and "with its output"; a run that told none logs no such line; the dropped run's late end logs nothing.
4. `test/no-torrent/viewing-advice.test.js` (AC-15): the naming test drives the `viewer` message through the handler; add "A route
   that presents the viewer sends no advice" (`viewers.present(consumerId)` and the sources and playback-plan routes of an
   already-named viewer: no message, also when a value changed since the naming).
5. `test/no-torrent/progress-start-refusal.test.js` (AC-22): add "A request that names no viewer is not refused": it is answered with
   `link-rate-unavailable`, status `200`, not `409`.
6. A statistics call that never settles (design "A statistics call that does not return"): `progress-forecast-state.test.js`, "A hung
   statistics call": the first request does not settle, later requests are answered `forecast-running` at once, and after the call is
   rejected (as `channel.close` does) the run ends and the next request computes.

Code changes for the implementer (the tests above fail first):

1. `services/viewer/stored-forecast.js`: the noise table with a class and an anchor per entry; add `requestDemand.capture.*` except `epoch` and
   `generation` (class `not-read`), `requestDemand.report.snapshotAt`, `report.open[].attempt` and `closed[].attempt`, `closed[].link`,
   `closed[].releasedAgeMs`, `bufferLimitSeconds` (`not-read`); `releasedAgeMs` and `closedAgeMs` (`age`); `open[].receivedBytes` and the
   pieces made, as `progress` (an append-only comparison for `readySegmentIndices` and `segmentSizesBytes`: a piece that disappears, changes its
   size, or appears below the highest kept index ends the result). The default stays: a leaf in no class is a mark.
2. `services/viewer/ViewerPlaybackState.js` and `services/server/ViewerRequests.js`: `beginForecast` returns the run it replaced; `runsEnding`
   beside `servicesEnding`, called from `viewerLeftWaiting`, `viewerDeparted`, `outputViewerDeparted`, `outputDisposed`; the log line of a
   dropped run (`#sayRunDropped`).
3. `services/viewer/Viewers.js`, `services/server/wire-outputs.js:398`, `bin/cli.js:687`: no `onPresent`; the naming path calls `viewerNamed`.
4. `docs/first-frame-wait-model.md` R2 (done in this commit), `docs/logs.md` (the dropped line).
