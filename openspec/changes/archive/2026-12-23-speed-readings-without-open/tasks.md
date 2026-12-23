# Tasks: speed-readings-without-open (torrent-tv/meta#247, item 6)

Branch `fix/ttv-247-speed-readings-without-open`. No check on this Mac starts a
real torrent: `EncodeRun` gets the fake process of
`test/no-torrent/helpers/encode-run.js` (or the local `FakeProcess` of
`encode-run.test.js`) and a clock the check moves; `EncodeRuns` gets the manager
helper and the process spawn of `open-measurement.test.js`; the forecast scene is
`pollForecast` of `test/no-torrent/support/viewer-forecast.js`.

## Pass/fail command

Only the test files of this change and of the files it touches, never the whole
`npm test`:

```
npm run lint && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/speed-readings-without-open.test.js \
  test/no-torrent/picture-output-of-first-pieces-only.test.js \
  test/no-torrent/audio-first-piece-open-taken-off.test.js \
  test/no-torrent/encode-run.test.js \
  test/no-torrent/open-measurement.test.js \
  test/no-torrent/copy-admitted-on-an-idle-machine.test.js \
  test/no-torrent/encode-cost.test.js \
  test/no-torrent/speed-readings.test.js \
  test/no-torrent/speed-reading-scope.test.js \
  test/no-torrent/encoder-projection-capture.test.js \
  test/no-torrent/viewer-requests-admission.test.js
```

CI runs `npm test` (lint plus every `no-torrent` test).

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-11 | A picture run of #0..#1 with a fake process and clock that names #0 closed at 3.750 s and #1 at 5.750 s of its own work calls `onSpeedMeasured` once, for #1, with speed 2.00; `speedReading` is null after #0; its first-piece line contains `the run's open included` and no `speed reading`. | `test/no-torrent/speed-readings-without-open.test.js`; the first-piece assertions of `encode-run.test.js` and `open-measurement.test.js` follow the new line. |
| AC-12 | In the same run `EncodeCost.latestSpeedReadingOf` returns 2.00 after #1, `learnFrom` writes no `decodes at` and no `prediction` line for #0, and `openSpeedOf` of the run returns 2.00 with source `run`. | `speed-readings-without-open.test.js`. |
| AC-13 | (a) An audio-only `mp3` copy output, a host audio reading with `startupSeconds` 0.152, a one-piece run naming #0 closed at 0.281 s for 4.000 s of film: one reading of 31.01x with `openTakenOffSeconds` 0.152, filed by `learnFrom` as the audio cost, and a start forecast with a finite `delaySeconds` that comes from that reading: the reading carries the output's running set (`scopeOutputs`), and the same forecast without the reading gives a different `delaySeconds`. (b) #0 closed at 0.152 s: no reading. (c) No audio reading for the codec: no reading and `run-open-unavailable`. (d) An encoded picture output whose runs make one piece each: a forecast with a finite `delaySeconds` from its projected speed. | (a), (b), (c): `test/no-torrent/audio-first-piece-open-taken-off.test.js`, the real manager and `EncodeRuns` over `fakeProcess`; (d): `test/no-torrent/picture-output-of-first-pieces-only.test.js`. |
| AC-14 | On the Home Assistant host: JUX142 opened cold, 10 minutes; every picture first-piece line contains `the run's open included`; every audio first-piece line names `less the run's open of <o>s`; no `prediction` and no `decodes at` line within 10 ms after a picture first-piece line. | Field only (skill `ha-field-check`), after the proxy and add-on releases. |
| AC-15 | A picture run whose #0 has no known end and whose #1 and #2 close at 5.750 s and 7.750 s gives no reading at #0 or #1; #1 is the first piece and writes the picture line; #2 gives 2.00. A run whose #0 closes with no working time since its start gives no reading and no first-piece line, and its next piece is its first. | `speed-readings-without-open.test.js`. |

## Tasks

1. [x] Test writer (skill `writing-tests`): this change and the test plan below;
   the tests of AC-11, AC-12, AC-13 and AC-15 marked `{ todo: '<AC id>' }`, each shown
   to fail for its AC's reason on `c0f73b98`; the existing assertions the change makes
   wrong changed in the same commit. Round 2 amended AC-11 to AC-13 and added AC-15
   after the planner's answer (issue comment 7972327963).
2. [x] Implementer, worktree from the test commit: `EncodeRun.#measureSpeed` and
   `EncodeRuns` and `wire-outputs.js` as the issue's item 6 steps 2 to 4 say; docs of step 5 in the same
   commit; one changeset; archives this change; removes each `todo` its step makes
   pass; the pass/fail command exits 0. One commit:
   `fix(encode): leave the run's open out of its speed readings #ttv-247`.
3. [ ] Reviewer: one reviewer, every lens.
4. [ ] Release and install on the Home Assistant host (rule 10 of meta `AGENTS.md`).
5. [ ] AC-14 on the host; result and log excerpt on the issue.

## Test plan

Written by the test writer.

### 1. Scope and risk

Files in scope and their tests:

| file | tests |
|---|---|
| `services/encode/EncodeRun.js` (`#measureSpeed`: the first piece decided by its baseline, the picture and audio lines, the open taken off, no `onSpeedMeasured` for a first piece with no reading) | `speed-readings-without-open.test.js` (AC-11, AC-15); `audio-first-piece-open-taken-off.test.js` (AC-13 a, b, c); `encode-run.test.js` (nine tests that read a first piece as a reading, changed); `open-measurement.test.js` (`fromClosedPiece` of every reading of a picture run) |
| `services/encode/EncodeRuns.js` (open callback to the host; running set marked at a first piece that gives no reading) | `audio-first-piece-open-taken-off.test.js`; `open-measurement.test.js`, "the reading of a run's second piece states the set of outputs that ran since its first piece closed" |
| `services/server/wire-outputs.js` (the audio open, one function for the forecast and the run) | `audio-first-piece-open-taken-off.test.js` (the real manager); `audio-open-from-file.test.js` (unchanged, the forecast's open) |
| `services/encode/quality/EncodeCost.js` (`latestSpeedReadingOf`, `learnFrom`) | `speed-readings-without-open.test.js` (AC-12); `audio-first-piece-open-taken-off.test.js` (the audio cost); `copy-admitted-on-an-idle-machine.test.js` (the field run now makes two pieces) |
| `services/encode/run-open.js` (`openSpeedOf`) | `speed-readings-without-open.test.js` (AC-12, run source); `open-measurement.test.js` (unchanged choice tests: a reading with `fromClosedPiece: false` is not used) |
| `services/server/ViewerRequests.js` (`trackRateReadings`) | `picture-output-of-first-pieces-only.test.js` (AC-13 d) |

Files out of scope: `services/encode/SpeedReadings.js` (unchanged; it keeps
the listed fields of a reading, `openTakenOffSeconds` is not one of them and no
test reads it from the window), `services/encode/piece-close-time.js` and
`wire-outputs.js` `secondsUntilClosed` (readers, change nothing; their tests
stay), `docs/` and the other open OpenSpec changes (docs, no behaviour).

Depth per risk area:

1. The waiting model (forecast of the start): high. Every case of part 3 for the
   reading, the readers and the scope; the rate of an output with no reading; the
   audio output with and without its open.
2. Learned costs (`EncodeCost`): high. A picture's first piece teaches nothing; its
   second still does (a non-vacuous check of the negative); an audio first piece
   teaches the audio cost with the open taken off.
3. The run's own accounting (`EncodeRun`): high; the baseline of the next reading,
   the two first-piece lines, the first piece decided by its baseline.
4. The output's open (`openSpeedOf`, `EncodeRuns.#noteOpen`): low. The choice is
   unchanged; the main positive case and the scope.
5. Torrent startup: none reached. Every run is a real `EncodeRun` over
   `fakeProcess`; `scripts/check-tests-start-no-torrent.mjs` passes and the guard
   `refuse-torrent.cjs` is loaded.

### 2. Types and levels

All unit or integration, `node:test`, one command:
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`.

1. AC-11, AC-12, AC-15: unit, real `EncodeRun`, real `EncodeCost` and `openSpeedOf`,
   fake process and clock (`speed-readings-without-open.test.js`).
2. AC-13 (a), (b), (c): integration, the real manager (`wireOutputs`) with the real
   `EncodeRuns`, `EncodeCost` and `EncodeOrchestrator`; `child_process.spawn` is
   replaced by `fakeProcess`, `Date` is stood and moved by the check, the audio
   calibration is stated, the run's input is a stub and its registration with the
   output (what the plan does) is done by the check. The forecast of (a) and (c) is
   `pollForecast` with the same calibration.
3. AC-13 (d): unit for `trackRateReadings` with the readings the real runs leave in a
   real `SpeedReadings` window; integration for the start forecast, `pollForecast`
   (`picture-output-of-first-pieces-only.test.js`).
4. The scope of the second reading: integration, the real `EncodeRuns`
   (`open-measurement.test.js`).
5. AC-14: end to end on the Home Assistant host only.

### 3. Case coverage

1. Positive: the second piece of a picture run gives 4 s over 2.000 s = 2.00; the
   readings of a run of three pieces are those of the second and third;
   `latestSpeedReadingOf` is 2.00; `learnFrom` writes one `prediction` and one
   `decodes at` line, for 2.00x; the audio first piece closed at 0.281 s gives
   4.000 / 0.129 = 31.01x with the open 0.152 s taken off, files the audio cost
   (0.129 / 4 s of work per second of film) and states the open it took off; the
   rate of a no-reading picture output is its predicted speed, else its projected
   speed.
2. Negative: a picture's first piece gives no reading, calls nobody, teaches no
   cost, writes no `prediction` and no `decodes at` line, and its line does not say
   `speed reading`; an audio first piece with no audio reading for its codec gives
   none, with the picture's line, and the forecast stays `run-open-unavailable`; a
   one-piece run is published all the same; a piece named closed over no working
   time gives none and the next is measured from where the last reading ended; a
   piece published when the next is named is dated by its close.
3. Boundary: one piece; two pieces; three pieces (one first-piece line, two
   readings); the audio first piece closed exactly when the open ends (`w = o`,
   0.152 s: none); a first piece with no known end (the next is the first piece);
   a first piece with no working time (the next is the first piece); a piece
   published late (the baseline is the close of the piece before, not its
   publication).
4. Not covered, with the reason: the exact numbers of the picture line beyond one
   example (kept to the line the spec states); the audio reading's `workingSeconds`
   (the spec fixes the speed and the open taken off, not how the run states the time
   behind it); that the window keeps `openTakenOffSeconds` (not stated by the spec);
   an audio output whose codec has a reading only after the opened file's
   measurement (covered by `audio-open-from-file.test.js`, unchanged).

### 4. Rules and exit

1. Each new test fails on `c0f73b98` for its AC's reason. Command:
   `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/speed-readings-without-open.test.js test/no-torrent/picture-output-of-first-pieces-only.test.js test/no-torrent/audio-first-piece-open-taken-off.test.js test/no-torrent/encode-run.test.js test/no-torrent/open-measurement.test.js`.
   Expected: the 27 tests marked `todo` fail (AC-11: 13, AC-12: 3, AC-13: 8, AC-15: 3)
   and the rest pass.
2. Tests that pass before and after, so that they are not marked: the field run of
   `copy-admitted-on-an-idle-machine.test.js` with two pieces; `openSpeedOf` of the
   run with source `run`; the scope of the second reading; a first piece with no
   known end or no working time gives no reading and no line; the forecasts of
   AC-13 (a), (c) and (d), which the stated inputs already answer.
3. No real timers: the clock of each check is a value the check moves or `Date`
   stood by `t.mock.timers`; no network; no order dependence.
4. Exit: `npm test`.
