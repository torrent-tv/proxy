# Tasks: unmapped-tail-delay (torrent-tv/meta#239, item 3)

Branch `fix/ttv-239-unmapped-tail-delay`, worktree `proxy-ttv-239`, from `origin/main` 20b82ebd. Paired server
change: `server/openspec/changes/wait-supply-line` (independent).

Second part (AC-10 to AC-12, the field check of 2026-12-21): branch `fix/ttv-239-ac9-audio-open`, worktree
`proxy-ttv-239`, from `origin/main` 5059182f. Paired server change: `server/openspec/changes/stats-load-log` (AC-13).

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

Second part, the files of AC-10 to AC-12 and of the shared files it changes (`services/encode/EncodeRuns.js`,
`services/server/wire-outputs.js`, `services/media/container/PacketIndex.js`), under the same `timeout` rule. The test
writer names the existing test files of those three from `git grep` and lists every file here:

The files of AC-10 to AC-12:

```
npx biome lint . && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/audio-open-from-file.test.js test/no-torrent/audio-calibration.test.js \
  test/no-torrent/asf-packet-index.test.js test/no-torrent/matroska-packet-index.test.js \
  test/no-torrent/piece-completeness.test.js test/no-torrent/refused-piece-names-its-ends.test.js
```

The existing test files of the shared files, from `git grep -l` of `EncodeRuns.js`, `wire-outputs.js` (directly, or through
`test/no-torrent/helpers/manager.js` and `test/no-torrent/support/viewer-forecast.js`, which build the manager with it),
`PacketIndex.js`, `audio-calibration.js`, `asf-packets.js`, `matroska-packets.js` and `piece-completeness.js` in
`test/no-torrent/*.test.js` on 2026-12-21, 78 files:

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/admitted-command-local.test.js test/no-torrent/auto-quality-step.test.js \
  test/no-torrent/avi-soundtrack-packets-local.test.js test/no-torrent/bitstream-call-sites.test.js \
  test/no-torrent/cadenced-picture-order.test.js test/no-torrent/composition-root-states-no-facts.test.js \
  test/no-torrent/cuts-follow-published-grid.test.js test/no-torrent/decode-cost.test.js \
  test/no-torrent/encode-inputs-road.test.js test/no-torrent/failed-encoder-still-serves-what-exists.test.js \
  test/no-torrent/failed-run-production-goes-on.test.js test/no-torrent/failed-start-breaker.test.js \
  test/no-torrent/format-keyed-outputs.test.js test/no-torrent/held-request-says-why.test.js \
  test/no-torrent/held-request-width.test.js test/no-torrent/helpers-manager.test.js \
  test/no-torrent/helpers-output.test.js test/no-torrent/helpers-renditions.test.js \
  test/no-torrent/hevc-elementary-index.test.js test/no-torrent/input-unavailable.test.js \
  test/no-torrent/keyframe-index-accuracy.test.js test/no-torrent/manager-surface.test.js \
  test/no-torrent/misplaced-run-stop.test.js test/no-torrent/mov-negative-ctts-copy-run.test.js \
  test/no-torrent/mpeg-audio-reservoir.test.js test/no-torrent/native-source-map.test.js \
  test/no-torrent/one-authority.test.js test/no-torrent/one-output-one-session.test.js \
  test/no-torrent/open-gop-junction.test.js test/no-torrent/open-measurement.test.js \
  test/no-torrent/orchestrator-wired.test.js test/no-torrent/original-input-cut-shift.test.js \
  test/no-torrent/original-input-local.test.js test/no-torrent/original-input-source-start.test.js \
  test/no-torrent/original-input-stretch.test.js test/no-torrent/output-header-kept-at-publish.test.js \
  test/no-torrent/packet-index-search.test.js test/no-torrent/packet-index.test.js \
  test/no-torrent/picture-rate-from-index.test.js test/no-torrent/pinned-preset.test.js \
  test/no-torrent/played-outputs-of.test.js test/no-torrent/produced-copy-choice.test.js \
  test/no-torrent/quality-variants.test.js test/no-torrent/readiness-browser-processing.test.js \
  test/no-torrent/run-admission-forecast.test.js test/no-torrent/run-copy-split-forecast.test.js \
  test/no-torrent/run-is-told-where-its-pieces-end.test.js \
  test/no-torrent/run-position-follows-published-grid.test.js test/no-torrent/run-refusal-names-reason.test.js \
  test/no-torrent/run-starts-inside-its-input.test.js test/no-torrent/seek-frees-the-viewers-requests.test.js \
  test/no-torrent/seek-target-not-superseded.test.js test/no-torrent/segment-inputs.test.js \
  test/no-torrent/segment-judged-by-its-own-header.test.js test/no-torrent/segment-serve-wiring.test.js \
  test/no-torrent/segment-store.test.js test/no-torrent/segments-are-shared.test.js \
  test/no-torrent/serving-existing-output.test.js test/no-torrent/shared-test-helpers-guard.test.js \
  test/no-torrent/soundtrack-opens-with-session.test.js test/no-torrent/speculative-hold.test.js \
  test/no-torrent/speed-reading-scope.test.js test/no-torrent/stale-request-after-seek.test.js \
  test/no-torrent/start-playback.test.js test/no-torrent/startup-readings.test.js \
  test/no-torrent/state-dir-resolved-once.test.js test/no-torrent/subtitle-packet-demand.test.js \
  test/no-torrent/timeline.test.js test/no-torrent/tracks-begin-together.test.js \
  test/no-torrent/two-viewers-one-picture.test.js test/no-torrent/units.test.js \
  test/no-torrent/viewer-changes.test.js test/no-torrent/viewer-forecast-parity.test.js \
  test/no-torrent/viewer-outputs.test.js test/no-torrent/viewer-presence.test.js \
  test/no-torrent/viewer-requests-request-demand.test.js test/no-torrent/viewer.test.js \
  test/no-torrent/viewing-advice.test.js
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
| AC-9 | Field (Home Assistant host only, skill `ha-field-check`), after the add-on carrying this proxy and the server release are live: one session opening `c0930.com_chijyo0073.wmv` in Chrome Canary, muted. (1) Once the encode rate is measured, every `playback readiness` line carries a finite `delaySeconds` or `ready: true`, and a line with the source's `tail` entry `addressed: false` shows `mappedSegments` and `unmappedSegments`. (2) The page shows "… until playback" or starts, never "Required playback measurements are unavailable". (3) Server AC-13: in the page log (the console of the tab), between the session opening and the start, every `[dc-load] …/progress` line is followed, before the next progress line, by exactly one `[dc-load] …/stats?fileIndex=0` line; the progress line the page stops on at the start may have none. It is read from the page log, not the proxy log, which folds repeated lines into counts and loses the counts of evicted keys. (4) Playback starts in the same session and plays to `ended=true` with 0 stalls after the start, the last piece of the audio output included. (5) For this file, one proxy log line `audio calibration: wmapro->aac measured on the opened file …` is written after the first audio input is ready and before the first finite `delaySeconds`; its `startup` is compared with the spawn-to-first-piece interval of the audio runs of the session as design §16 reads it. The page is opened in a visible tab or with focus emulation (a hidden tab that never played media does not fire `sourceopen`). Proxy and page logs of the window copied first, read whole (skill `live-proxy-diagnostics`), attached to the issue. | end to end on HA |
| AC-10 | The startup of the opened file's audio codec is measured ahead of the wait (design §11). All with a fake ffmpeg runner and a fake clock, no real ffmpeg, no torrent. (a) An audio-only output with codec `wmapro`, operation `aac`, packaged readings of other codecs only; its first packet-fed run is spawned on an admitted input of bytes B: exactly one measurement process runs, with `-f matroska`, `-i pipe:0`, `-benchmark`, `-c:a aac`, and its stdin receives exactly B. (b) The process prints `out_time_us=4000000` and `bench: ... rtime=0.050s` and exits 0 at 450 ms on the fake clock: the reading of (`wmapro`, `aac`) has `startupSeconds` 0.450 - 0.051 (compared as the same subtraction gives it), `openSecondsOf(output)` is that value, the output's forecast has a finite `delaySeconds` and no `run-open-unavailable`, and `audioReadingFor` for the output's own codec, transcode, channels and sampling frequency returns it with the basis `measured-reference`. (c) Before the process exits, `openSecondsOf` is null and the reason is `run-open-unavailable`. (d) Exit code 1: no reading, the reason stays `run-open-unavailable`, one warn line, and a later run of the same codec and operation spawns no second process. (e) A second output, or a second run, of the same codec and operation while the first measurement runs or after it succeeded: no second process. (f) A codec with a packaged reading (`aac`): no process. | `test/no-torrent/audio-open-from-file.test.js` (new: `wire-outputs` host with a fake runner and clock, `pollForecast` of `test/no-torrent/support/viewer-forecast.js` extended to pass them), `test/no-torrent/audio-calibration.test.js` (the stdin form of `measureAudioStartup`: arguments, result and failures) |
| AC-11 | The last piece is held to the end its track states (design §13). (a) ASF index whose last audio record states no duration: `inputFor` of the last piece has no `sourceEndSeconds`; a record that states one: `sourceEndSeconds` is its `pts + duration`; the same two cases for a Matroska index. (b) `intervalFailure` with the field figures (interval 3164 to 3164.243, shift -1024/48000, one range 151870976 to 151879568, timescale 48000, production frame 1024, last piece): complete with no `sourceEnds`; complete with `sourceEnds.soun` 3164.179; refused `segment-end-outside-interval-soun` with 3164.243. (c) One clock: shift -2048/48000, a stated end whose position moved by the shift is the produced range's end, cut later than the stated end: complete (the same figures compared unmoved are refused two frames short); the expected numbers are derived in the test from the frame and the shift. | `test/no-torrent/asf-packet-index.test.js`, `test/no-torrent/matroska-packet-index.test.js`, `test/no-torrent/piece-completeness.test.js` |
| AC-12 | The log lines of both causes, asserted with a captured logger: the start summary lists each packaged reading's `startupSeconds`; one info line `audio calibration: wmapro->aac measured on the opened file "<name>" piece #<n>: startup 0.399s, speed 78.4x` for the case of AC-10 (b); one warn line `audio calibration: <codec>->aac could not be measured on the opened file "<name>" piece #<n>: <reason>` for AC-10 (d); the `not publishing piece` warning ends with `sourceEnds={"soun":3164.243}` for the refused case of AC-11 (b). In the field, within AC-9 (5). | `audio-open-from-file.test.js`, `audio-calibration.test.js`, and the test file that already drives `EncodeRuns` `#wholeClosedPiece` with a fake host (the test writer names it from `git grep "not publishing piece" test`) |
| AC-13 | Server: `stats-load-log` AC-13 (the page logs each `/api/sources/<key>/stats` load); it is what AC-9 (3) reads. | server change |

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
4. [x] Reviewer: one reviewer, every lens; design §3–§4 against the diff; no new dependency. (First commit
       `5059182f` is on `origin/main` and ran in the field as proxy 2.108.44, design §8.)
5. [x] Coordinator: merge by rebase; release App publishes; add-on release carrying it. (Same anchor.)
6. [x] Field check AC-9, first run of 2026-12-21: not met; two more causes found (design §8 to §13). The next field
       check is task 12.

Second part (AC-9 field check of 2026-12-21; design §8 to §17), planned on 2026-12-21:

7. [x] Planner: proposal, design §8 to §17, the spec deltas `specs/encode-open-measurement` and
       `specs/piece-completeness`, this file, and the server change `stats-load-log`.
8. [x] Test writer (fresh, skill `writing-tests`): test plan for AC-10 to AC-12 added to the "Test plan" below; the
       tests marked `{ todo: '<AC id>' }`, each shown failing for its AC's reason; fakes only (fake ffmpeg runner, fake
       clock, no real ffmpeg, no torrent); mutation pass on the new and changed tests only.
9. [x] Implementer (fresh, from the test commit): design §11 (commit 1) and §13 (commit 2), removing the `todo`
       markers each makes pass; two atomic commits, each with code, tests, docs and its changeset
       (`fix(forecast): measure the audio startup of the opened file's codec #ttv-239` and
       `fix(media): judge the last piece against an end its packets state #ttv-239`). The second, the last commit of this
       pull request, archives this change (`openspec archive unmapped-tail-delay`, "Process" rule 3), together with
       the open-change edits it needs. Before the first push: `git rebase --fork-point origin/main`, the full
       pass/fail command, folded commits.
10. [ ] Reviewer: one reviewer, every lens; design §11 to §14 against the diff; no new dependency.
11. [ ] Coordinator: merge by rebase; release App publishes; add-on release carrying it; server `stats-load-log`
        released first or with it (AC-9 (3) reads the page log it adds).
12. [ ] Field check AC-9 on the Home Assistant host after both releases, with the page in a visible tab or with
        focus emulation; logs copied first and read whole (skill `live-proxy-diagnostics`); the result is recorded on
        torrent-tv/meta#239. The change is archived by task 9, not after this check.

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
| AC-11 | unit | `asf-packet-index.test.js`, `matroska-packet-index.test.js`, `piece-completeness.test.js` |
| AC-12 | unit (captured logger) | `audio-open-from-file.test.js`, `audio-calibration.test.js`, the `EncodeRuns` warning test |
| AC-13 | server change | `stats-load-log` |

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

### Second part (AC-10 to AC-12)

#### 1. Scope and risk

Files in scope and the tests covering each:

| file | tests |
|---|---|
| `services/encode/audio-calibration.js` (`measureAudioStartup`, the start summary of `benchmarkAudio`) | `audio-calibration.test.js` (AC-10, AC-12) |
| `services/server/wire-outputs.js` (the owner of the host's audio readings, `runStartSecondsOf`) | `audio-open-from-file.test.js` (AC-10, AC-12) |
| `services/encode/EncodeRuns.js` (the packet-fed branch asks for the measurement; the `not publishing piece` warning) | `audio-open-from-file.test.js` (AC-10), `refused-piece-names-its-ends.test.js` (AC-12) |
| `services/media/container/asf-packets.js`, `matroska-packets.js`, `PacketIndex.js` (a track's stated end) | `asf-packet-index.test.js`, `matroska-packet-index.test.js` (AC-11) |
| `services/encode/piece-completeness.js` (`intervalFailure` on one clock) | `piece-completeness.test.js` (AC-11) |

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
3. HLS delivery (the last piece of a film): high, AC-11.
4. Logging: medium, AC-12 (each line positive; a second line not written after a failure).
5. Torrent startup: none. The manager is the one of `helpers/manager.js` with `fakeEncodeInputs`, the encoder path
   names no program (`/nonexistent/ttv-239/no-encoder`), the measurement runs on the fake runner; the index tests
   parse bytes built in the test; `scripts/check-tests-start-no-torrent.mjs` passes.

#### 2. Types and levels

| AC | level | file |
|---|---|---|
| AC-10 | unit: `measureAudioStartup` on the fake runner and clock | `audio-calibration.test.js` |
| AC-10 | integration: the real manager builds a packet-fed run of an audio-only output; `ViewerRequests` forecasts | `audio-open-from-file.test.js` |
| AC-11 | unit | `asf-packet-index.test.js`, `matroska-packet-index.test.js`, `piece-completeness.test.js` |
| AC-12 | unit (captured logger): `benchmarkAudio` | `audio-calibration.test.js` |
| AC-12 | integration (captured logger): the manager's measurement; a run of the manager closing a refused piece | `audio-open-from-file.test.js`, `refused-piece-names-its-ends.test.js` |

Each file: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`.

#### 3. Case coverage

1. Positive: one process with `-f matroska`, `-i pipe:0`, `-benchmark`, `-c:a aac`, a piped stdin receiving exactly
   the run's input; `-c:a copy` without `-b:a` for a copy; the result of 4 s, `rtime=0.050s`, exit 0 at 450 ms; the
   reading of (`wmapro`, `aac`) and `audioReadingFor` with basis `measured-reference`; a finite forecast equal to the
   forecast with a packaged reading of the same startup (the open the forecast reads is the measured one); a stated
   ASF duration, an ASF default duration and a Matroska `BlockDuration` end the last piece at the record's end; a
   last piece ending where the stated end moved by the shift is complete; the info line, the summary line.
2. Negative: exit code 1, no `out_time_us`, no `rtime`, a program that cannot start, a cancelled signal and a failed
   `write` are no reading; exit code 1 in the manager leaves no reading, `run-open-unavailable`, one warn line and no
   second process; while the measurement runs, `run-open-unavailable`; a codec with a packaged reading spawns no
   process; the field's last piece held to 3164.243 s is refused and its warning ends with
   `sourceEnds={"soun":3164.243}`; a refused piece that is not the last ends with `sourceEnds={}`.
3. Boundary: a second output, and a second run after success, spawn no second process; the field's last piece with
   no stated end, and with 3164.179 s, the produced end on the source clock (compared unmoved, exactly one frame of
   1024 past the produced end, the edge of the tolerance), is complete; an ASF and a Matroska track whose last record states no duration give no `sourceEndSeconds`.

Not covered, with the reason: the timeout of a measurement (`ENCODE_BENCHMARK_TIMEOUT_MS`, an `AbortSignal.timeout`
the fake clock does not move; the cancelled signal takes the same path); the shape in which a failure carries its
reason inside the code (design 11 item 1: no reading, the reason in the warn line of AC-12, which the tests read); an audio-only output on an original input (design 11, "Not covered").

#### 4. Rules and exit

1. Every new test fails before the code exists, for the reason of its AC. Command: the files of AC-10 to AC-12
   above. Failures seen on `dd4a3412`: `audio-open-from-file.test.js`, "no measurement process was spawned for the
   run" (AC-10, AC-12); `audio-calibration.test.js`, "audio-calibration.js exports no measureAudioStartup" (AC-10)
   and the summary line without the startups (AC-12); the ASF and Matroska tests, `sourceEndSeconds` 1, the
   container's declared duration (AC-11); `piece-completeness.test.js`, the stated end not moved by the shift
   (AC-11); `refused-piece-names-its-ends.test.js`, the warning without `sourceEnds=` (AC-12). The tests of the field
   figures of AC-11 (b), the stated ASF and Matroska durations and the packaged codec of AC-10 (f) pass before the
   code and keep what holds today.
2. No timers, no network: the measurement's clock is the test's; a test waits for the stdin of the fake process to
   finish, not for a time.
3. Each test that builds a run has a bound of 10 s (`timeout`), only as a backstop.
4. Exit: `npm test`.
