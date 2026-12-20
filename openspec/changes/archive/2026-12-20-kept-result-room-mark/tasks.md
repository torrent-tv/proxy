# Tasks: kept-result-room-mark (torrent-tv/meta#539, third follow-up)

Parent: torrent-tv/meta#539. Branch `fix/ttv-539-kept-room-mark` on proxy `origin/main` e5d8ee43 (it holds the two merged #539 changes). Every
commit builds and keeps the existing tests green, except the tests of "Tests the change turns" below, which the test writer rewrites. No check
on this Mac starts a real torrent: the tests use the scene of `test/no-torrent/support/forecast-state-scene.js` and the captured input of
`support/captured-input.js` (read how `stored-forecast-noise.test.js` uses them), the manager fixture of `support/viewer-forecast.js`, which
sets the room with `manager.machineBudget.storageBytes = () => <bytes>` (as `progress-start-refusal.test.js:104` does), and
`ViewerPlaybackState` alone.

## Pass/fail command

Only the test files of this change and of the files it touches, never the whole `npm test` (CI runs that), each run under `timeout`, set by
its runner from the last passing run of the same files and the build (owner's rule, 2026-12-03):

```
npm run lint && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/stored-forecast-noise.test.js \
  test/no-torrent/viewer-forecast-state.test.js \
  test/no-torrent/progress-forecast-state.test.js \
  test/no-torrent/progress-start-refusal.test.js \
  test/no-torrent/no-disk-figure.test.js \
  test/no-torrent/forecast-tail.test.js \
  test/no-torrent/forecast-kept-replay.test.js \
  test/no-torrent/viewer-forecast-parity.test.js \
  test/no-torrent/request-demand-forecast-report.test.js
```

`stored-forecast.js`, `ViewerPlaybackState.js`, `playback-readiness.js` (the comparison) and `ViewerRequests.js` are the files the change touches;
the tests above build them or read the room and the stock (`grep -ln "cushion-exceeds-storage\|sourceStorageBytes\|cushionBytes\|keptStillTrue\|stillTrue"
test/no-torrent/*.js`). A test that fails for another reason is reported to the coordinator with its name.

## Acceptance criteria

The ids are this change's own.

| id | criterion | check |
|---|---|---|
| AC-1 | `playback-readiness.js` exports `stockFitsRoom(stockBytes, sourceStorageBytes)`: false exactly when `stockBytes` is a finite number, `Number(sourceStorageBytes)` is a finite number not below 0, and `stockBytes > Number(sourceStorageBytes)`; `predict` calls it where it decides `cushion-exceeds-storage`, and its answers are unchanged. | `forecast-tail.test.js` (the existing Despicable Me 3 cases pass unchanged: refusal with a room below the stock, none at or above it, none with no room given); a unit test of `stockFitsRoom`: stock equal to the room fits, one byte more does not, stock null fits every room, room null reads as 0, room `undefined` or NaN fits, room negative fits (as `:1083`). |
| AC-2 | The raw `sourceStorageBytes` is not a mark: a `NOISE_RULES` entry of class `bound` with an anchor naming `playback-readiness.js:1076-1087` and the kept check; for a `bound` entry the leaf changed to a value that leaves `stockFitsRoom` as it was leaves the answer deep-equal, and changed to a value that flips it makes the kept result untrue. | `stored-forecast-noise.test.js`: the table's `sourceStorageBytes` row turns from "mark" to "bound"; the class set gains `bound`; the guard of the class as written. |
| AC-3 | A room that rises, or falls but still holds the stored stock, serves: the kept result answers, the forecast is not called. | `progress-forecast-state.test.js` through the scene with `machineBudget.storageBytes` set to a room above the stock, then lower but not below it, then higher: `predict` counted once for three requests. |
| AC-4 | A room below the stored stock ends the kept result: the next request calls the forecast, and a stock the fresh forecast finds larger than the room is answered `409` `no-capacity` exactly as without the kept result; a room exactly equal to the stored stock serves. | `progress-forecast-state.test.js` and `progress-start-refusal.test.js`: a not-ready result kept under a room that holds its stock, the room then set below it: second `predict` call, the body of the route is the refusal (`figures: null`, no `playbackReadiness`), the viewer not released; the room set equal: served. |
| AC-5 | A result kept with no stock (`cushionBytes` absent: no tail part) has no room condition: any room, null included, serves. | `viewer-forecast-state.test.js` over `ViewerPlaybackState` alone (`finishForecast` with `stockBytes: null`, `keptStillTrue` with rooms 0, 1, null, `undefined`); the scene with a film whose forecast gives no stock. |
| AC-6 | `stillTrue` and the ended line order: the marks are compared first, then the room, then the stated wait; the cause for the room alone is `a mark changed: sourceStorageBytes`, for a mark and the room together the mark's name; the line carries no number. | `viewer-forecast-state.test.js` (the verdicts and the names); `progress-forecast-state.test.js` (the line with `scene.linesMatching`, a regexp that has no digit after the name). |
| AC-7 | No figure of the room or the stock leaves the proxy: the stored stock is in the kept record only; a served answer, every answer of a request that finds a kept result, and every message has no key `storageBytes`, `sourceStorageBytes`, `cushionBytes`, `tail` (the stock) and none of the distinctive numbers of the room or the stock; no `forecast kept` or `forecast run` line carries them. | `no-disk-figure.test.js` (a kept result served and ended by the room, with distinctive numbers S and C: the answers, the route body and the lines of the logger); `viewer-forecast-state.test.js` (`servedFrom` of a record with a stock has no stock). |
| AC-8 | The documents say what the code does and the change ships: `docs/playback-start-forecast.md`, `docs/logs.md`, the changeset; the pass/fail command exits 0; CI `Required checks` green; released by the release App. | Grep of the documents for the removed claim (the room as a mark; "a mark changed: <name>" without the room); the command; CI; the release. |
| AC-9 | On the Home Assistant host after release, on a COLD start with a swarm that delivers (only the test films): per start wait, the requests answered from the kept result against the requests that computed, and the endings of the kept result by cause and by mark name, counted from the proxy log; the share of endings named `sourceStorageBytes` falls to the pairs where the room fell below the stock. | Task 3.2 (open until the release is installed). |

## 1. Tests (test writer)

- [x] 1.1 Skill `writing-tests`; the test plan is "Test plan" below. New tests are marked `{ todo: '<AC id>' }` and each fails on `origin/main`
  for its AC's reason (the second request computes: `predict` called twice; `stockFitsRoom` is not exported).
- [x] 1.2 `test/no-torrent/stored-forecast-noise.test.js`: AC-2 (the row, the class, the guard), over the real input of the scene
  (`support/captured-input.js`).
- [x] 1.3 `test/no-torrent/viewer-forecast-state.test.js`: AC-1 (`stockFitsRoom`), AC-5, AC-6 and the `servedFrom` part of AC-7, over
  `ViewerPlaybackState` and `stored-forecast.js`; and `test/no-torrent/forecast-kept-replay.test.js` still passes (it calls `keptStillTrue`
  without a room: no room condition).
- [x] 1.4 `test/no-torrent/progress-forecast-state.test.js`: AC-3, AC-4, AC-6 through the scene; `test/no-torrent/progress-start-refusal.test.js`:
  AC-4 (the refusal after a kept result); `test/no-torrent/no-disk-figure.test.js`: AC-7.
- [x] 1.5 Tests the change turns: only the `sourceStorageBytes` row of the table in `stored-forecast-noise.test.js` ("mark" to "bound") and the class
  set of its rule check (`CLASSES` gains `bound`, and its "not-read" guard keeps applying to `not-read` entries only); any other test the
  pass/fail command shows failing for the same reason is reported to the coordinator with its name.
- [x] 1.6 Mutation testing of these new and changed tests by the test writer only: hand mutants (the room kept as a mark; the stock not stored;
  the stock stored in `predicted` and served; `>=` for `>`; a tolerance; the room compared before the marks; the room never compared; the room
  compared against the stock of the request's input and not the stored one; `null` room not read as 0; a null stock given a room condition; the
  ended line with the number; `sourceStorageBytes` named when a mark differs too), none committed.
- [x] 1.7 One commit, header `test(kept-result-room-mark): check that a kept result holds while the room holds its stock #ttv-539`, with the
  unmark patch for the implementer.

## 2. Code and documents (implementer, one commit)

- [x] 2.1 `services/viewer/playback-readiness.js`: export `stockFitsRoom(stockBytes, sourceStorageBytes)` as in AC-1 and call it at `:1083-1087`
  in place of the inline condition; nothing else of the forecast changes.
- [x] 2.2 `services/viewer/stored-forecast.js`: the `NOISE_RULES` entry `{ leaf: "sourceStorageBytes", class: "bound", anchor: … }` (the
  anchor names `playback-readiness.js` where the room is read and `stillTrue` where the kept result compares it); `stillTrue(kept, marks, nowMs,
  room)`: marks, then the room through `stockFitsRoom` (imported, or passed in; the module stays pure), then the wait; the room's cause is
  `{ cause: "marks", mark: "sourceStorageBytes" }`; the header comment lists the fourth class.
- [x] 2.3 `services/viewer/ViewerPlaybackState.js`: `finishForecast(viewer, output, run, { marks, predicted, stockBytes })` stores
  `kept.stockBytes` (null when not a finite number); `keptStillTrue(viewer, output, run, marks, nowMs, room)` passes the room; `servedFrom`
  is unchanged and carries no stock.
- [x] 2.4 `services/server/ViewerRequests.js`: where `finishForecast` is called (`:1428`) pass `stockBytes: predicted.cushionBytes` read before the
  three disk figures are removed (`:1427`); where `keptStillTrue` is called (`:1407`) pass `input.sourceStorageBytes`. The deletions at `:1427`
  and `:1573-1575` stay.
- [x] 2.5 Documents: `docs/playback-start-forecast.md` (the read-rule paragraph: the room is a bound, not a mark, with the stock stored beside
  the result; the sentence on the room at `:499-503` says a kept result ends when the room falls below its stock); `docs/logs.md` ("Forecast run
  lines": `a mark changed: sourceStorageBytes` means the room no longer holds the stored stock, with no figure); the header comment of
  `stored-forecast.js`.
- [x] 2.6 `.changeset/fix-ttv-539-kept-room-mark.md`: front matter `"@torrent-tv/proxy": patch`, one plain paragraph (what the viewer gets: a start
  forecast that has said "not ready" for a time is no longer recomputed for every progress request because the proxy's free room for the film
  moved a little; it is computed again when the room no longer holds what the start has to keep, and then the start is refused as before).
- [x] 2.7 Header `fix(viewer): keep the finished start forecast while the room still holds its stock #ttv-539` (91 characters: within the 100 of
  `.githooks/commit-msg`); the unmark patch applied in the same commit.

## 3. Verification

- [x] 3.1 The pass/fail command above, each run under `timeout`, no torrent; `npm test` is CI's.
- [ ] 3.2 Home Assistant check (skill `ha-field-check`), after the proxy release is installed and the installed version read back; a COLD start
  (a torrent not prepared on the proxy) with a swarm that delivers, only the test films the check allows. Copy the proxy and page logs first
  (skill `live-proxy-diagnostics`). Per start wait, from the proxy log:
  1. the `readiness parts` lines carrying `start forecast 0ms (kept)` against the others (served against computed), and the sum of the other
     lines' `start forecast`;
  2. the `forecast kept` lines: the endings counted by cause and by mark name; a `sourceStorageBytes` ending is a room below the stored stock,
     and is followed by a computed answer (a refusal if the fresh stock is larger than the room); a mark that ends the result at nearly every
     request is a finding to read in the code (not a number to tune);
  3. the page console has no `no reading from the proxy` line; `currentTime` passes 10 s; the tab is closed; logs attached to meta#539.

## Test plan

1. `stockFitsRoom` (AC-1): the boundary at equal, one byte over, a null stock, a null room (read as 0), `undefined`, NaN, a negative room.
2. The noise table (AC-2): the row and the class; the room changed on the captured input of the scene to a value on the same side of the stock:
   `predict` answer deep-equal; to the other side: `stillTrue` false, cause `marks`, mark `sourceStorageBytes`.
3. The scene, with the room from `machineBudget.storageBytes` (AC-3, AC-4): a waiting viewer whose forecast is `minimum-safe-delay` with a stock;
   request 1 computes and keeps; request 2 with a larger room and request 3 with a smaller room not below the stock: served, `predict` once; request
   4 with the room below the stock: `predict` twice, the answer is `409` `no-capacity` with `figures: null`, no `playbackReadiness`; the viewer
   still on the output; the room equal to the stock: served.
4. No stock (AC-5): `finishForecast` with `stockBytes` null, then rooms 0, 1, null: served; the scene with a film whose forecast has no tail
   part.
5. Order and line (AC-6): room and `bufferedAheadSeconds` differing together: the line names `bufferedAheadSeconds`; the room alone: `a mark
   changed: sourceStorageBytes`, the line matches `/changed: sourceStorageBytes$/` (no figure).
6. No figure (AC-7): with distinctive numbers for the room and the stock, a kept result served, ended by the room and refused: no answer, route
   body, message or `forecast` log line holds the keys or the numbers; `servedFrom` of a record with a stock has no `stockBytes`.
