# Tasks: unmapped-tail-delay (torrent-tv/meta#239, item 3)

Branch `fix/ttv-239-unmapped-tail-delay`, worktree `proxy-ttv-239`, from `origin/main` 20b82ebd. Paired server
change: `server/openspec/changes/wait-supply-line` (independent).

Second part (AC-10 and the audio lines of AC-12, the field check of 2026-12-21): branch
`fix/ttv-239-ac9-audio-open`, worktree `proxy-ttv-239`, from `origin/main` 5059182f.

## Pass/fail command

The repository's command is `npm test` (`biome lint .`, then every `test/no-torrent` test under the
refuse-torrent preload); CI runs it on the pull request. Locally only the files of this change run, under
`timeout` set from the first measured passing run of the same files (none measured yet):

```
npx biome lint . && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/forecast-tail.test.js test/no-torrent/viewer-forecast-parity.test.js \
  test/no-torrent/progress-forecast-state.test.js test/no-torrent/run-admission-forecast.test.js \
  test/no-torrent/forecast-kept-replay.test.js
```

Second part, the files of AC-10 and of the audio lines of AC-12, under the same `timeout` rule:

```
npx biome lint . && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/audio-open-from-file.test.js test/no-torrent/audio-calibration.test.js
```

No check starts a real torrent: every case runs `predictPlaybackReadiness` with plain values or `ViewerRequests`
with the existing fakes (`test/no-torrent/support/forecast-state-scene.js`). Before a run, its files are read to
confirm they construct no WebTorrent, torrent worker, DHT node or swarm.

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-1 | Unmapped tail priced and published: `variableDensityFilm({ mapTail: false })` answers a finite `delaySeconds`, reason `minimum-safe-delay` or `trajectory-safe-now`, equal to the density-priced constraint derived in the test from `docs/forecast-source-continuity.md`; the source's one `tail` entry is `addressed: false`, `estimatedAddress: "file-density"`, `missingBytes > 0`, `mappedSegments: 0`, `unmappedSegments` = the unfinished tail segments. | `test/no-torrent/forecast-tail.test.js` (replaces "unmapped tail addresses retain an explicit aggregate work estimate", `:371-381`) |
| AC-2 | Field figures: 3164 s, `fileLength` 812 021 394, 792 segments, near window mapped through 120 s, tail unmapped, position 0, page holding 0–19.92 s, source 396 856 B/s, every other service measured fast → `delaySeconds: 0`, `ready: true`. At 200 000 B/s → finite `delaySeconds > 0` equal to the independently derived constraint. | `forecast-tail.test.js` (new) |
| AC-3 | Partly mapped source: one `tail` entry, `addressed: false`, `mappedSegments + unmappedSegments` = unfinished tail segments, no `addressed: true` entry for it. Fully mapped: `addressed: true` ("mapped tail source bytes meet each intermediate piece deadline", `:351-362`, still passes). | `forecast-tail.test.js` (new) |
| AC-4 | No source identity: `variableDensityFilm({ identifySource: false, mapTail: false })` → `delaySeconds: null`, reason `source-measurement-unavailable`, `unavailableSource.phase === "tail"`, `unavailableSource.trackId === "track-0"`. | `forecast-tail.test.js` (replaces "a tail without source identities stays explicitly unavailable", `:383-388`) |
| AC-5 | A density-priced tail whose held-plus-arriving stock exceeds `sourceStorageBytes` → `cushion-exceeds-storage` with `cushionBytes` and `storageBytes`. | `forecast-tail.test.js` (new) |
| AC-6 | Live path, kept result, log edge: `waitingViewerScene` with `pieces: 40`, `missingMapAt: 34` (a tail piece; segment 4 lies inside the 120 s near window) and its captured logger → finite `playbackReadiness.delaySeconds`, no `tail` key in the answer, the `playback readiness` line's `tail` entry for `torrent:abc:0` `addressed: false`, `unmappedSegments: 1`. With a positive wait, a second unchanged ask is answered `stored` and writes no `playback readiness` line. After the map of piece 34 resolves, the next ask computes afresh and writes exactly one `playback readiness` line whose `tail` entry is `addressed: true`. The scene's encoder speed is chosen so the first wait is positive. | `test/no-torrent/progress-forecast-state.test.js` (new; replaces the use of `missingMapAt` at `:377-386` as the no-wait scene) and `test/no-torrent/viewer-forecast-parity.test.js` (`:181-186` to the new answer; `:114` drops `unavailableTailSources`) |
| AC-7 | Removed names gone: `git grep -nE 'tail-source-addresses-unavailable\|diagnosticDelaySeconds\|unavailableTail(Sources\|Tracks)' -- . ':!CHANGELOG.md' ':!openspec/changes/archive' ':!openspec/changes/unmapped-tail-delay' ':!test/no-torrent/fixtures/forecast-kept-replay.json' ':!test/no-torrent/forecast-tail.test.js' ':!test/no-torrent/viewer-forecast-parity.test.js'` prints nothing in proxy (the two test files assert that answers no longer carry the names); the same without the last four exclusions prints nothing in server; in meta, with `':!research'` (dated records) added, nothing. | the command, in the three checkouts |
| AC-8 | Server: `wait-supply-line` AC-8 (the supply line reads during the start wait). | server change |
| AC-9 | Field (Home Assistant host only, skill `ha-field-check`), after the add-on carrying this proxy and the server release are live: one session opening `c0930.com_chijyo0073.wmv` in Chrome Canary, muted. (1) Once the encode rate is measured, every `playback readiness` line carries a finite `delaySeconds` or `ready: true`, and a line with the source's `tail` entry `addressed: false` shows `mappedSegments` and `unmappedSegments`. (2) The page shows "… until playback" or starts, never "Required playback measurements are unavailable". (3) Server AC-9.3: between the session opening and the start, the proxy log has one `GET /api/sources/…/stats?fileIndex=0` per progress request of the wait. (4) Playback starts in the same session and plays to `ended=true` with 0 stalls after the start. Proxy and page logs of the window copied first, read whole (skill `live-proxy-diagnostics`), attached to the issue. | end to end on HA |
| AC-10 | The startup of the opened file's audio codec is measured ahead of the wait (design §11). All with a fake ffmpeg runner and a fake clock, no real ffmpeg, no torrent. (a) An audio-only output with codec `wmapro`, operation `aac`, packaged readings of other codecs only; its first packet-fed run is spawned on an admitted input of bytes B: exactly one measurement process runs, with `-f matroska`, `-i pipe:0`, `-benchmark`, `-c:a aac`, and its stdin receives exactly B. (b) The process prints `out_time_us=4000000` and `bench: ... rtime=0.050s` and exits 0 at 450 ms on the fake clock: the reading of (`wmapro`, `aac`) has `startupSeconds` 0.450 - 0.051 (compared as the same subtraction gives it), `openSecondsOf(output)` is that value, the output's forecast has a finite `delaySeconds` and no `run-open-unavailable`, and `audioReadingFor` for the output's own codec, transcode, channels and sampling frequency returns it with the basis `measured-reference`. (c) Before the process exits, `openSecondsOf` is null and the reason is `run-open-unavailable`. (d) Exit code 1: no reading, the reason stays `run-open-unavailable`, one warn line, and a later run of the same codec and operation spawns no second process. (e) A second output, or a second run, of the same codec and operation while the first measurement runs or after it succeeded: no second process. (f) A codec with a packaged reading (`aac`): no process. | `test/no-torrent/audio-open-from-file.test.js` (new: `wire-outputs` host with a fake runner and clock, `pollForecast` of `test/no-torrent/support/viewer-forecast.js` extended to pass them), `test/no-torrent/audio-calibration.test.js` (the stdin form of `measureAudioStartup`: arguments, result and failures) |
| AC-12 | The log lines of the audio measurement, asserted with a captured logger: the start summary lists each packaged reading's `startupSeconds`; one info line `audio calibration: wmapro->aac measured on the opened file "<name>" piece #<n>: startup 0.399s, speed 78.4x` for the case of AC-10 (b); one warn line `audio calibration: <codec>->aac could not be measured on the opened file "<name>" piece #<n>: <reason>` for AC-10 (d). | `audio-open-from-file.test.js`, `audio-calibration.test.js` |

## Tasks

1. [x] Planner: this change (proposal, design, spec delta, tasks), from the plan of 2026-11-12 re-checked on
       2026-12-21.
2. [x] Test writer (fresh, skill `writing-tests`): test plan below; AC-1 to AC-6 tests marked
       `{ todo: '<AC id>' }`, each shown failing for its AC's reason; the existing tests that assert the removed
       rule changed to the new rule with their intent kept: `run-admission-forecast.test.js:209-219` (the unmapped
       tail run's 6.9 s is now read where the answer publishes it, not from `diagnosticDelaySeconds`),
       `progress-forecast-state.test.js:377-386` (the "no stated wait is not kept" case needs a scene whose wait
       is null for another reason, e.g. no source identity), the comment of
       `test/no-torrent/support/forecast-state-scene.js:56`; mutation pass on the new and changed tests only.
3. [x] Implementer (fresh, from the test commit): design §4 items 1–6, removing the `todo` markers it makes pass;
       AC-7; folds into one atomic commit `fix(forecast): price the unmapped rest of a film by density and publish
       its delay #ttv-239` with code, docs, the open-change edits and the changeset.
4. [ ] Reviewer: one reviewer, every lens; design §3–§4 against the diff; no new dependency.
5. [ ] Coordinator: merge by rebase; release App publishes; add-on release carrying it.
6. [ ] Field check AC-9 (last); then archive this change.

## Test plan

Written by the test writer (skill `writing-tests`).

### 1. Scope and risk

Files in scope and the tests covering each:

| file | tests |
|---|---|
| `services/viewer/playback-readiness.js` (`scheduleTailSourceRanges`, `scheduleTail`, `predictPlaybackReadiness`) | `forecast-tail.test.js` (AC-1 to AC-5), `run-admission-forecast.test.js` (AC-1), `progress-forecast-state.test.js` and `viewer-forecast-parity.test.js` (AC-6) |
| `services/server/ViewerRequests.js` (readiness line condition) | `progress-forecast-state.test.js` (AC-6) |
| `docs/*.md`, the open changes, the changeset | AC-7 command (no test: the three checkouts are not all in this repository) |

Files out of scope: `services/viewer/stored-forecast.js` (its mark `tracks[].tailSegments` is unchanged and is
exercised by AC-6 through the live path; its own tests `stored-forecast-noise.test.js` and
`forecast-kept-replay.test.js` run unchanged as a regression check), `services/viewer/OutputForecastGeometry.js`
(unchanged), `services/torrent/PlaybackResolution.js` (unchanged).

Depth per risk area:

1. The waiting model (forecast delay, ready, kept result): high. AC-1 to AC-6 give every case of part 3.
2. Disk and retention (the storage check of a density-priced tail): high for the changed path, AC-5.
3. Logging (the readiness line edge): medium, AC-6 (positive: written on the switch; negative: not written by a kept
   answer).
4. Torrent startup: none. Every case runs `predictPlaybackReadiness` with plain values or `ViewerRequests` with the
   fakes of `support/forecast-state-scene.js`; the files construct no WebTorrent, worker, DHT node or swarm
   (`scripts/check-tests-start-no-torrent.mjs` passes).

### 2. Types and levels

All `node:test`, under `test/no-torrent/`, each file with
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`.

| AC | level | file |
|---|---|---|
| AC-1 | unit | `forecast-tail.test.js`, `run-admission-forecast.test.js` |
| AC-2 | unit | `forecast-tail.test.js` |
| AC-3 | unit | `forecast-tail.test.js` |
| AC-4 | unit | `forecast-tail.test.js` |
| AC-5 | unit | `forecast-tail.test.js` |
| AC-6 | integration (the real manager and `ViewerRequests`, fake source statistics and clock) | `progress-forecast-state.test.js`, `viewer-forecast-parity.test.js` |
| AC-7 | command | `git grep` of AC-7, in proxy, server and meta |
| AC-8 | server change | `wait-supply-line` |
| AC-9 | end to end on the Home Assistant host | `ha-field-check` |
| AC-10 | unit (fake ffmpeg runner, fake clock, `wire-outputs` host, `ViewerRequests` forecast) | `audio-open-from-file.test.js`, `audio-calibration.test.js` |
| AC-12 | unit (captured logger) | `audio-open-from-file.test.js`, `audio-calibration.test.js` |

### 3. Case coverage

1. Positive: an unmapped tail is priced by density and published (AC-1, with the derived value); the field film
   with a fast and a slow source (AC-2); a partly mapped source is one entry with its counts (AC-3); the exact
   schedule after the map resolves (AC-6).
2. Negative: no source identity gives `source-measurement-unavailable` with the tail track named (AC-4); a stock above
   the room gives `cushion-exceeds-storage` (AC-5); a request on the kept result writes no readiness line (AC-6); no
   answer carries the removed reason or fields (AC-1).
3. Boundary: a room equal to the stock fits and one byte below refuses (AC-5); a profile that lists fewer tail
   pieces than remain counts the unlisted ones as unmapped (AC-3); two tracks reading one source count their pieces
   each (AC-3); a source rate above the density gives `delaySeconds` 0 and `ready` (AC-2).

Not covered, with the reason: the line `forecast kept ... ended` (`#sayKeptEnded`) for a resolved tail map: its
mechanism is tested by the existing cases of `progress-forecast-state.test.js` (AC-8 block); AC-6 checks the
consequence (a fresh answer and one readiness line).

### 4. Rules and exit

1. Every new test fails before the code exists, for the reason of its AC. Command: the per-file command above; the
   failing tests carry `# AC-<n>` and fail on the removed reason `tail-source-addresses-unavailable` or on the `null` delay it gives (AC-1, AC-2,
   AC-5, AC-6), on the absent `mappedSegments` and `unmappedSegments` (AC-3), on the reason of the removed rule in
   place of `source-measurement-unavailable` (AC-4).
2. No timers, no network: `predictPlaybackReadiness` takes plain values; the scene's clock is the test's.
3. The scene's film is a parameter of `waitingViewerScene` (`pieces`): the output's geometry reads a 120 s near
   window, so a tail exists only for a film of more than 30 pieces of 4 s.
4. Exit: `npm test`.

### Second part (AC-10 and the audio lines of AC-12)

#### 1. Scope and risk

Files in scope and the tests covering each:

| file | tests |
|---|---|
| `services/encode/audio-calibration.js` (`measureAudioStartup`, the start summary of `benchmarkAudio`) | `audio-calibration.test.js` (AC-10, AC-12) |
| `services/server/wire-outputs.js` (the owner of the host's audio readings, `runStartSecondsOf`) | `audio-open-from-file.test.js` (AC-10, AC-12) |
| `services/encode/EncodeRuns.js` (the packet-fed branch asks for the measurement) | `audio-open-from-file.test.js` (AC-10) |

Test support added or changed: `test/no-torrent/support/measurement-processes.js` (a runner with the signature of
`child_process.spawn` that records each process, and the clock a measurement reads), `pollForecast` of
`test/no-torrent/support/viewer-forecast.js` (`wiring`: options of the manager over its own; `beforePolls`: steps
after the outputs are built and before the first poll).

Interfaces the tests read, named in design 11 item 2 since 2026-12-21: the manager option `audioMeasurement: { spawn, now }`,
passed to `measureAudioStartup`; the owner of the readings on the manager as `manager.audioReadings`, with
`readingsOf()`.

Files out of scope: `services/encode/AdmittedInput.js` (unchanged; the order of `release` against the two writers
has no AC, design 11 item 3), `services/encode/quality/EncodeCost.js` (reads the readings through its host object
unchanged), `services/viewer/playback-readiness.js` (unchanged: `run-open-unavailable` is answered as before).

Depth per risk area:

1. The waiting model (the open of an audio run): high. AC-10 gives every case of part 3.
2. Encoder processes (one measurement per codec and operation, its failures): high, AC-10.
4. Logging: medium, AC-12 (each line positive; a second line not written after a failure).
5. Torrent startup: none. The manager is the one of `helpers/manager.js` with `fakeEncodeInputs`, the encoder path
   names no program (`/nonexistent/ttv-239/no-encoder`), the measurement runs on the fake runner;
   `scripts/check-tests-start-no-torrent.mjs` passes.

#### 2. Types and levels

| AC | level | file |
|---|---|---|
| AC-10 | unit: `measureAudioStartup` on the fake runner and clock | `audio-calibration.test.js` |
| AC-10 | integration: the real manager builds a packet-fed run of an audio-only output; `ViewerRequests` forecasts | `audio-open-from-file.test.js` |
| AC-12 | unit (captured logger): `benchmarkAudio` | `audio-calibration.test.js` |
| AC-12 | integration (captured logger): the manager's measurement | `audio-open-from-file.test.js` |

Each file: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`.

#### 3. Case coverage

1. Positive: one process with `-f matroska`, `-i pipe:0`, `-benchmark`, `-c:a aac`, a piped stdin receiving exactly
   the run's input; `-c:a copy` without `-b:a` for a copy; the result of 4 s, `rtime=0.050s`, exit 0 at 450 ms; the
   reading of (`wmapro`, `aac`) and `audioReadingFor` with basis `measured-reference`; a finite forecast equal to the
   forecast with a packaged reading of the same startup (the open the forecast reads is the measured one); the info
   line, the summary line.
2. Negative: exit code 1, no `out_time_us`, no `rtime`, a program that cannot start, a cancelled signal and a failed
   `write` are no reading; exit code 1 in the manager leaves no reading, `run-open-unavailable`, one warn line and no
   second process; while the measurement runs, `run-open-unavailable`; a codec with a packaged reading spawns no
   process.
3. Boundary: a second output, and a second run after success, spawn no second process.

Not covered, with the reason: the timeout of a measurement (`ENCODE_BENCHMARK_TIMEOUT_MS`, an `AbortSignal.timeout`
the fake clock does not move; the cancelled signal takes the same path); the shape in which a failure carries its
reason inside the code (design 11 item 1: no reading, the reason in the warn line of AC-12, which the tests read); an audio-only output on an original input (design 11, "Not covered").

#### 4. Rules and exit

1. Every new test fails before the code exists, for the reason of its AC. Command: the files of AC-10 and AC-12
   above. Failures seen on `dd4a3412`: `audio-open-from-file.test.js`, "no measurement process was spawned for the
   run" (AC-10, AC-12); `audio-calibration.test.js`, "audio-calibration.js exports no measureAudioStartup" (AC-10)
   and the summary line without the startups (AC-12). The test of the packaged codec of AC-10 (f) passes before the
   code and keeps what holds today.
2. No timers, no network: the measurement's clock is the test's; a test waits for the stdin of the fake process to
   finish, not for a time.
3. Each test that builds a run has a bound of 10 s (`timeout`), only as a backstop.
4. Exit: `npm test`.
