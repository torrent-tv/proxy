# Tasks: readiness-reads-the-named-address (torrent-tv/meta#247, item 8)

Branch `fix/ttv-247-readiness-reads-named-address`. No check on this Mac starts
a real torrent: the forecast scene is `pollForecast` of
`test/no-torrent/support/viewer-forecast.js` (the real manager and the real
forecast; the source's stats, the encoder runs, the input and the readings are
plain values the check states), and `refuse-torrent.cjs` is loaded.

## Pass/fail command

Only the test files of this change and of the files it touches, never the whole
`npm test`:

```
npm run lint && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/readiness-reads-named-address.test.js \
  test/no-torrent/viewer-requests-request-demand.test.js \
  test/no-torrent/viewer-requests-admission.test.js \
  test/no-torrent/viewer-requests-wait-estimate.test.js \
  test/no-torrent/viewer-forecast-parity.test.js \
  test/no-torrent/viewer-forecast-phase.test.js \
  test/no-torrent/viewer-forecast-state.test.js \
  test/no-torrent/progress-forecast-state.test.js
```

CI runs `npm test` (lint plus every `no-torrent` test).

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-18 | A viewer moved by a preset step up (same height) while waiting, whose page reports under the picture's id, gets from `getSessionProgress(<picture id>, consumer)` a forecast that reads the page's report: its reason is not `request-demand-unavailable`, `inputCaptures.buffer.validity` is `valid`, `bufferedSeconds` equals the reported buffered seconds. | `test/no-torrent/readiness-reads-named-address.test.js` |
| AC-19 | The same for a limit move and a height step; the page's media request paths that name the picture's id are placed on the output's tracks (no media request on no track). | the same file, one case each |
| AC-20 | A capture whose `actionId` is another address (an earlier picture) is still refused and labelled `viewer-session-replaced`, and its report is not read. | the same file |
| AC-21 | When the address differs from the output, the `playback readiness` and `readiness parts` lines carry `address=<picture id>`; when they are equal, neither carries `address=`. | the same file, reading the logger output |
| AC-22 | On the Home Assistant host, after the proxy and add-on releases. | Field only (issue, "Acceptance criteria"). |

## Tasks

1. [x] Test writer (skill `writing-tests`): this change and the test plan below;
   the tests of AC-18, AC-19 and AC-21 (the moved case) marked
   `{ todo: '<AC id>' }`, each shown to fail on `5291790f` for its AC's reason.
2. [x] Implementer, worktree from the test commit: `ViewerRequests.#forecastFor`
   and `#playbackReadinessFor` as the issue's item 8 says; one changeset;
   archives this change; removes each `todo` its step makes pass; the pass/fail
   command exits 0. One commit.
3. [ ] Reviewer: one reviewer, every lens.
4. [ ] Release and install on the Home Assistant host (rule 10 of meta `AGENTS.md`).
5. [ ] AC-22 on the host; result and log excerpt on the issue.

## Test plan

Written by the test writer.

### 1. Scope and risk

Files in scope and their tests:

| file | tests |
|---|---|
| `services/server/ViewerRequests.js` (`getSessionProgress` passes the named output; `#forecastFor`, `#playbackReadinessFor`: `bufferCaptureValid`, the `appendSessionId` checks, the `viewer-session-replaced` label, `demandOutputs[].sessionId`, the `address=` of two lines) | `readiness-reads-named-address.test.js` (AC-18 to AC-21); the existing tests of the pass/fail command, unchanged, for a viewer on the picture itself |

Files out of scope: `services/viewer/request-demand.js` (`demandOfPath` reads a
path by the output ids it is given; unchanged, its tests stay),
`services/viewer/active-output.js` (which output is on screen; unchanged),
`services/encode/Renditions.js` and `QualityController.js` (the move; the scene
puts the viewer on the moved output the way the move's end does,
`noteStepOnScreen`, and marks the output a step of the picture,
`OutputCatalog.markStep`), the page.

Depth per risk area:

1. The waiting model (start forecast) of a moved viewer: high; the forecast
   answered `request-demand-unavailable` for as long as the viewer stayed moved
   (AC-14 run on the host). Every move kind (preset, limit, height), the capture,
   the buffered seconds and the placement of the page's request.
2. The refusal of a stale capture: high; a fix that reads every capture would
   take an earlier picture's buffer. The negative case, AC-20.
3. The log lines: medium; the field check of AC-22 reads them. Both lines, both
   cases.
4. Torrent startup: none reached. The manager's `getSourceStats` is a stub. The
   one process the manager tries is the input cache's own `ffmpeg` probe
   (`services/encode/input-cache.js`), which reads no torrent; on this Mac it
   fails with `spawn ffmpeg ENOENT`, as in every `pollForecast` scene
   (`picture-output-of-first-pieces-only.test.js` prints the same line).

### 2. Types and levels

Integration, `node:test`, one file, one command:
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/readiness-reads-named-address.test.js`.

The real manager (`managerWithOwnStore`, `planless`), the real `ViewerRequests`,
`Viewers`, `Viewer.report` and forecast (`pollForecast`). The moved output is a
second output on the same manager (`outputOn`) with the picture's file and
timeline and the encode of the move's target; its init is retained. The page's
report is a second, newer report (capture revision of a new epoch) with buffered
seconds 0.5 and one open request for fragment 0 under the picture's id. AC-21
reads the lines the scene's logger receives.

AC-22: end to end on the Home Assistant host only.

### 3. Case coverage

| test | AC | case |
|---|---|---|
| a viewer moved by a preset step up has the page's report read under the picture's address | AC-18 | positive: 1920x1080 copy picture, moved to 1920x1080 `medium`; reason not `request-demand-unavailable`, buffer capture `valid` with no `unknownReason`, `bufferedSeconds` 0.5 |
| a viewer moved by a limit move has the page's report read under the picture's address | AC-19 | positive: moved to 1920x1080 `faster` at maxrate 8000k |
| after a limit move the page's request that names the picture is placed on the output's track | AC-19 | the demand is read; reason not `competing-demand-size-unavailable`, no `unavailableDemand`; `demand.required[0]` names the moved output's track, source `page`, index 0 |
| a viewer moved by a height step has the page's report read under the picture's address | AC-19 | positive: moved to 1280x720, the request path `v/720/` under the picture |
| after a height step the page's request that names the picture is placed on the output's track | AC-19 | as the limit move, with the `v/720/` path |
| a capture under an earlier picture's address is refused as a replaced session and its report is not read | AC-20 | negative: moved viewer, capture and request under another id; buffer `invalid`, `viewer-session-replaced`, reason `request-demand-unavailable`, `bufferedSeconds` not 0.5 |
| the readiness lines of a moved viewer name the address the page asked by | AC-21 | both lines of the moved output carry `address=<picture id>` |
| the readiness lines of a viewer on the picture itself name no address | AC-21 | negative: no move; neither line carries `address=` |

Boundary values: position 0 and fragment 0 (the first request of a wait);
buffered 0.5 s, below the 1 s piece, so the page still asks for fragment 0.

Not covered, with the reason: a separately served soundtrack of a moved viewer
(its paths are `a/<track>/` under the picture and go through the same
`demandOutputs[].sessionId`; the scene's soundtrack would add no other branch);
the page's append and fragment samples (`appendSessionId` is checked by the same
comparison as the capture; the scene's page reports none); a stale generation
(`seek-generation-replaced`, unchanged and covered by the existing tests).

### 4. Rules and exit

1. Each test marked `todo` fails on `5291790f` for its AC's reason. Expected:
   AC-18 and the AC-19 report cases: reason `request-demand-unavailable` (the
   capture labelled `viewer-session-replaced` against the moved output's id);
   AC-19 placement cases: no `demand` in the forecast (the report not read);
   AC-21 moved case: the lines carry no `address=`.
2. Tests that pass before and after, so that they are not marked: AC-20 (the
   refusal of another address holds today, against the moved output's id) and
   the AC-21 case of a viewer on the picture itself (no line carries `address=`
   today). They guard that the fix keeps them true.
3. Before the tests were committed they were run against a draft of item 8 in
   `ViewerRequests.js` (not committed): all eight passed; with
   `demandOutputs[].sessionId` left on the moved output's id, the two placement
   cases failed with `competing-demand-size-unavailable`.
4. No real timers: `Date.now` is stood by the scene; no network; no order
   dependence (each test builds its own manager and store).
5. Exit: `npm test`.
