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
  test/no-torrent/playback-start-regressions.test.js \
  test/no-torrent/source-service.test.js \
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
modules, among them every existing file whose fixture the change moves
(`playback-start-regressions`, `source-service`, `viewer-forecast-parity`).
CI runs the full no-torrent suite.

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-1 | 2.5x weighted rate kept; input 2 s + one 5 s opening + 1 s work = start 7 s, end 8 s. | Spec scenarios "Unequal pieces" (existing `speed-readings.test.js:13`, guard, not `todo`) and "Input at 2 s, one 5 s opening, 1 s of work" in `run-admission-forecast.test.js`. |
| AC-2 | Cached, live, paused, input-waiting runs and partial copied stretches charge only remaining work once. | Spec scenarios of "A live or prepared run charges only what remains" in `run-admission-forecast.test.js`; the remaining-opening and remaining-copy arithmetic of `ViewerRequests` and `EncodeInputs.admissionOf` in `viewer-requests-wait-estimate.test.js` and `encode-inputs-admission-of.test.js`. |
| AC-3 | Memory refusal stays pending; copy and opening overlap only as the admission executes; unknown copy service is explicit. | Spec scenarios of "Copy and opening overlap …" and "Unknown admission facts are explicit"; `EncodeInputs.admissionOf` lists a `needs-memory` request (`encode-inputs-admission-of.test.js`). |
| AC-L | Holding line and reason lines as the spec says. | `run-admission-forecast.test.js` or `viewer-requests-wait-estimate.test.js` with a recording logger. |
| AC-4 | Targeted guarded cases pass and the change is published. | Pass/fail command above exits 0; CI `Required checks` green; released by the release App (meta `AGENTS.md` Process rule 10). |
| AC-D | `docs/playback-start-forecast.md` and the comments at `playback-readiness.js:589–598` describe the run schedule; a `patch` changeset; no use of `startupRemainingSeconds`, `runSpans` or `processingStartupSecondsOf` remains in any repository. | Review; `grep -rn` across the repositories beside meta. |
| AC-5 | A piece whose registered ranges include both file edges is charged only the bytes its run copies before its answer; several ranges of one source are united with the common ranges (design §7). | Spec scenarios "A piece that registers both file edges is charged its own copy" (`run-copy-split-forecast.test.js`, a real `EncodeInputs.copySplitAt`) and "Several ranges of one source are united with the common ranges" (`encode-inputs-admission-of.test.js`). |
| AC-6 | The field-shaped scene (4 082 865 596-byte file, 3 744 190 common bytes, 615 pieces): each of 614 runs is charged `{ headerBytes: 3744190, deferredBytes: 6600000 }`; the delay equals that of the scene with the constant answer; no figure depends on the file length. | Spec scenario "Field-shaped scene, 614 runs each charged the common bytes" (`run-copy-split-forecast.test.js`); no timing threshold: the two delays are compared, and every `copySplitAt` answer is asserted. |
| AC-7 | The holding line states the run's own header copy: `header copy 0.09s` for the scene of AC-6, not the file length over the copy rate. | Spec scenario "The holding line states the run's own header copy" (`run-copy-split-forecast.test.js` through `ViewerRequests.#sayHolding`, a recording logger as AC-L); in the field, `header copy` times the copy rate against `<bytes> - <deferred>` of the `EncodeInputs.#prepare` line `opening part copied in <n>ms` of the same run (design §7.6). |
| AC-8 | A piece between two pieces of one run, made, with no work or (tail) held by a live run, is part of the run's stretch; near window and tail. | Spec scenario "A made piece between two pieces of a run lies in its stretch" (`run-copy-split-forecast.test.js`); separable from AC-5 to AC-7. |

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
   Round 2 (after review round 1 of PR #108): design §3.2.1, §3.4 and §4 as
   amended; `docs/playback-start-forecast.md` lines 59-60 ("the estimate never
   creates a byte address") are reworded in the same commit to say that the
   estimate creates no address for held bytes, arrivals or download demand, and
   that the tail derives a run's byte range from the same density only to split
   its copy into header and stretch (design §3.2.1).
   The sentence "Missing distant addresses alone do not make the forecast
   noncomputable" (`docs/playback-start-forecast.md:107`) was to be reworded to what
   `playback-readiness.js:930–932` did: unmapped tail addresses withheld the
   computed delay (design §3.6.1). Replaced 2026-12-21: `unmapped-tail-delay`
   (torrent-tv/meta#239) removed that rule and the delay is published.
4. [ ] Reviewer: one reviewer, every lens; design §3 against the diff; no new
   dependency expected (A03).
5. [ ] Merge, release (rule 10 of meta `AGENTS.md`), result on the issue.
6. [x] Planner (torrent-tv/meta#259, 2026-12-19): design §7, the requirement
   "A copy run is charged the bytes it copies before its answer and no others"
   of the spec, AC-5 to AC-8. Commit
   `docs(forecast): charge a copy run only the bytes it copies before its answer #ttv-259`.
7. [x] Test writer (skill `writing-tests`): `test/no-torrent/run-copy-split-forecast.test.js`
   (new; AC-5 to AC-8 on plain values and through the manager) and the scenario
   "Several ranges of one source ..." in `encode-inputs-admission-of.test.js`;
   new tests marked `{ todo: '<AC id>' }` and shown to fail for the AC's reason
   on `origin/main` 1fa52423 (AC-5: header copy 6 s, not 1.5 s; AC-6: 63 392.07 s
   and `headerBytes` 4 082 865 596 for every run). Existing tests that assert the
   one-entry argument of `copySplitAt` for a run of one piece stay (a piece that
   registers one range still gives one entry); a test that asserted one merged
   entry for a run of several pieces asserts the bytes asked for as a set
   (`unionInclusive` of the entries), since §7.2 sends one entry per piece. Commit
   `test(forecast): AC-5 AC-6 AC-7 AC-8 charge a copy run its own bytes #ttv-259`.
8. [x] Implementer, worktree from the test commit: design §7.2. In
   `services/viewer/playback-readiness.js`: `pieceSourceRanges` keeps every
   range of a piece per source (no hull); `splitOfRun` gathers the ranges of the
   run's pieces and of the pieces its stretch passes over (`startOfRun` reads the
   pieces it passes over from the track's own pieces, `segments`, since a piece
   the page holds is not in `jobs`;
   `tailRunsCost` takes the pieces of `state.track.tailSegments` between the run's
   first and last) and passes one entry per range. In
   `services/encode/EncodeInputs.js`: `copySplitAt` groups the entries by
   `sourceId`, unites each group with the source's common ranges, and its doc
   comment says several entries per source are allowed. No union in the forecast:
   the viewer layer imports nothing above itself (`biome.json`), `EncodeInputs`
   owns `unionInclusive`. In the same commit: `docs/playback-start-forecast.md`
   ("only to tell which of the container's common ranges the run's copy touches"
   and "the run's own byte range are joined") says the run's registered ranges are
   united with the common ranges; a `patch` changeset. One commit
   `fix(forecast): charge a copy run only the bytes it copies before its answer #ttv-259`.
9. [ ] Home Assistant host, after the release (skill `ha-field-check`): the
   `playback held` line of a copied film shows `header copy` about the
   `<bytes> - <deferred>` of that run's `opening part copied` line
   (3 744 190 bytes for The Cat Returns), not 482.17 s. Result on the issue.

Pass/fail command of task 7 and 8: the command above with
`test/no-torrent/run-copy-split-forecast.test.js` added, run under `timeout`;
never the whole suite.

## Test plan

Written by the test writer (skill `writing-tests`).

### 1. Scope and risk

1. In scope, with their tests:
   1. `services/viewer/playback-readiness.js` (near-window schedule, tail, stage
      fields, reasons): `run-admission-forecast.test.js` (plain values),
      migrated `playback-readiness.test.js`, `forecast-tail.test.js`.
   2. `services/server/ViewerRequests.js`, `services/server/wire-outputs.js`
      (track fields, unknown open, holding line, blocker event):
      `run-admission-forecast.test.js` through the manager
      (`support/viewer-forecast.js`: real manager and forecast, runs, input,
      source and readings stated by the test).
   3. `services/encode/EncodeInputs.js` (`admissionOf`) and
      `services/encode/OriginalInput.js` (`deferredStartedAt`, `copySettled`):
      `encode-inputs-admission-of.test.js`.
2. Out of scope: `OutputOpening.js`, `OutputTimes.js`, `ProcessorBudget.js`,
   `EncodeAdmission.js`, `RunClock.js` (read, not changed, design section 6);
   shared processor and disk allocation between outputs (audit 7.4). The
   reference `support/whole-film-forecast.js` is imported by no test; it prices
   the packet path only and carries no copy.
3. Depth: the forecast's run schedule is high risk (every case below); the
   `EncodeInputs` and `ViewerRequests` mappings are medium (each fact once,
   boundaries of the arithmetic); wire-outputs is low (the unknown open, one
   positive and one negative). Nothing here touches torrent startup: every
   boundary is a fake.

### 2. Types and levels

All `node:test`, under `refuse-torrent.cjs`.

1. Unit: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/encode-inputs-admission-of.test.js`
   (`EncodeInputs` over a fake file and clock) and the plain-value tests of
   `test/no-torrent/run-admission-forecast.test.js` (`predictPlaybackReadiness`).
2. Integration: the manager tests of `run-admission-forecast.test.js` (same
   command): the AC-1 double opening exists only where `ViewerRequests` turns
   runs and clocks into track fields, so it is checked here and not on plain
   values (which give 7 s and 8 s on the current code too).
3. No end-to-end level: the field line of design 3.7 is checked on the Home
   Assistant host after the release.

### 3. Case coverage

1. AC-1: the 2 s / 5 s / 1 s example through the manager (11 s now, 8 s wanted).
2. AC-2: producing, starting, starting with a longer copy, starting waiting for
   its input, prepared with copy done, prepared partly copied, prepared with a
   later input, prepared stretch of two pieces (once), the piece after a live
   run's end (boundary), run clock arithmetic (stopped time, waited time,
   producing), a starting run before its first rate reading (the capture is
   not valid; `runs` is built whatever the capture, design 3.4), a prepared
   packets input has no end (`admissionOf` `to` null) and covers every later
   piece (one run, one opening, equal to a stretch prepared over both pieces),
   `admissionOf` copy left (running, exactly done,
   past, settled, no rate), other output's stretch, `OriginalInput` getters
   (with and without a deferred range).
3. AC-3: header-then-opening, stretch copy longer, one range, whole file,
   bound of one piece, bound holding both pieces (boundary), no bound; the tail
   (4 runs, rounding up, per-run header copy, longer-of opening and copy, no
   bound, inside a live run); every reason (stopped, memory pending, copy
   service with each unknown term, open for a new, prepared and live run and
   for sound, input path, tail variants); `admissionOf` path (packets, copy,
   file), header bytes, single range (any source with several), copy rate,
   stretch bound within memory, pending memory and its leaving.
4. AC-L: the holding line with a production hold, no run text for a delivery
   hold, the blocker event once over three polls.
5. Per-start header bytes (design 3.2.1, 3.6.1), AC-3: `EncodeInputs.copySplitAt`
   through `admissionOf` (stretch in the middle of the film with the figures
   1 500 000 / 2 000 000, stretch touching the first common range with
   500 000 / 2 500 000, a stretch the common range touches is one range, two
   sources and `singleRange` false, null for: no input resolved, no common ranges,
   any source without them, a source not read, a packet input, a whole file on
   disk, and no request, reservation or log made); the forecast asks at the run's
   own stretch and charges the answer (admission 0 s, header copy 1.5 s, open 5 s,
   stretch copy 2 s, start 6.5 s, complete 7.5 s; null answer is
   `copy-service-unavailable` with term `header-bytes`, the track and the piece;
   no copy rate has no term); an unmapped tail run asks at the range its media
   times give at the file's density (40 000 000 to 43 999 999, finish 6.9 s). The
   migrated copy tests state the split through a fake `copySplitAt` (the header as
   stated, the stretch as `deferredBytes`).
   Not covered: the `?` form of a null term in the holding line (the spec does
   not say which term prints `?`).
6. Guards, kept without `todo`: a packet tail outside a live run and the
   late-bytes new run pass on the planner's commit; the starting run with a valid
   capture and the prepared packets input with no end (through the manager and on
   plain values) pass on `82f2d259`, which already maps a null `to` to an
   unbounded stretch.
7. Two figures of the spec need a fixture note. The scenario "The forecast asks
   for the split at the run's own start" gives its first required stage the
   admission 0 s only when the page holds piece 0 (`clientRanges` 0 to 1 s):
   otherwise piece 0 is a piece to make and piece 1 a second run. The scenario
   "An unmapped tail run" is observed as a published delay of 6.9 s (replaced 2026-12-21 by `unmapped-tail-delay`,
   torrent-tv/meta#239: before it, a tail with pieces that have no source inputs withheld
   its delay and the 6.9 s was read from a diagnostic field).

### 4. Rules and exit

1. Every new test marked `{ todo: '<AC id>' }` fails on the planner's commit
   `3268a493` for its reason (the amendment tests, on the code of the commit
   before them); the command above lists them under "failing tests" with their
   AC. Tests that already pass there by the old formula are
   unmarked guards.
2. No timers: the clock of `EncodeInputs` and `RunClock` is the test's own;
   `Date.now` is fixed in the manager tests.
3. Exit: the pass/fail command above.

## Test plan: a copy run is charged its own bytes (torrent-tv/meta#259, AC-5 to AC-8)

Written by the test writer (skill `writing-tests`), from the requirement "A copy
run is charged the bytes it copies before its answer and no others" and design
section 7 only.

### 1. Scope and risk

1. In scope, with their tests:
   1. `services/viewer/playback-readiness.js` (`pieceSourceRanges`, `splitOfRun`,
      `startOfRun`, `tailRunsCost`: the run's bytes as a set, the pieces a
      stretch passes over): `run-copy-split-forecast.test.js` (new, plain values),
      with the unmapped-tail test of `run-admission-forecast.test.js`, which
      asserts the bytes asked for as a set, since one entry is now asked for each
      piece.
   2. `services/encode/EncodeInputs.js` (`copySplitAt` groups the entries by
      source and unites them with the common ranges): the new scenarios of
      `encode-inputs-admission-of.test.js` (real `EncodeInputs`, fake storage and
      clock), and the real `copySplitAt` in every scene of
      `run-copy-split-forecast.test.js`.
   3. `services/encode/OriginalInput.js` (`copySplitOf`, unchanged): the cases of
      its rule in `encode-inputs-admission-of.test.js`.
   4. `services/server/ViewerRequests.js` (`#sayHolding`, unchanged): the AC-7 test
      through the real manager (`support/viewer-forecast.js`, which gains the
      options `position`, `fileLength`, `pieceLength`, `sourceInputs` and
      `storageBytes`).
2. Out of scope: `MatroskaContainer` and `AviContainer` (the container builds
   `commonRanges`, unchanged; the fixtures state them), `joinedWithinPieces`
   (recorded limit of design 7.5: the gap a join adds is not modelled), the
   holding line's other fields (AC-L). The scene helpers move, unchanged, from
   `run-admission-forecast.test.js` to `support/run-admission-scene.js` so both
   files use them.
3. Depth: the run schedule's charge is high risk (every case of part 3); the
   `copySplitAt` grouping is high risk (a wrong sum is the 63 392 s of the
   field); `copySplitOf` and the holding line are low (the positive case and a
   negative). Nothing here touches torrent startup: every boundary is a fake and
   the hook of the agents (`bots/claude-hook.mjs` in `meta`) accepts it.

### 2. Types and levels

All `node:test`, under `refuse-torrent.cjs`, each run under `timeout`.

1. Unit, plain values and real `EncodeInputs`:
   `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/run-copy-split-forecast.test.js test/no-torrent/encode-inputs-admission-of.test.js`
   (AC-5, AC-6, AC-8: the forecast's entries and the real answer).
2. Integration, the real manager and forecast: the AC-7 test of the first file
   (same command): the holding line is written where `ViewerRequests` and the
   forecast meet.
3. No end-to-end level: the field check is task 9 on the Home Assistant host.

### 3. Case coverage

1. AC-5, positive: a piece registering both file edges and its own bytes asks for
   each range (the exact three entries of the scenario) and is charged
   1 500 000 / 2 000 000 (header copy 1.5 s, start 6.5 s, not 6 s and 11 s); two
   adjacent pieces of one run are charged their one stretch; in `EncodeInputs`,
   two touching entries, entries in any order, a common range named as an entry,
   a range named twice, entries apart (2 500 000 / 1 000 000), entries that join
   the common ranges (one range, all before the answer), and several sources each
   united with their own common ranges. Negative: a source not read among several
   entries gives null; a run whose pieces have no bytes to place, and an answer
   that is not a finite number, are `copy-service-unavailable` naming the header
   bytes (no delay of NaN).
2. AC-6: the field's scene on the real `copySplitAt`: 614 answers, each
   `{ headerBytes: 3744190, deferredBytes: 6600000, singleRange: false }`, and a
   delay equal to that of the same scene answered by a constant (no timing
   threshold, no figure of the file length).
3. AC-7: the holding line holds `header copy 0.09s, open 0.67s, stretch copy
   0.17s` for a copied film of the field's figures.
4. AC-8: a piece between two pieces of a run, held by the page, made by the proxy
   and with no work left, in the near window: the entries name the common
   ranges and bytes 2 000 000 to 4 999 999 and nothing else, and the answer is
   1 500 000 / 3 000 000; boundary: a made piece before the run's first piece
   and after its last is not in its stretch (near window and tail); the tail run
   over pieces with a made piece between them (1 500 000 / 4 000 000), and over
   pieces with a piece held by a live run between them (the same entries and
   answer: the stretch passes over the live run's piece). The made
   piece's own bytes are what separate 1 500 000 / 3 000 000 from the 2 500 000 /
   1 000 000 of the scenario without it.
5. `copySplitOf`: no range, one range, several ranges (the largest deferred).
   Not covered: which of two ranges of equal size is deferred (the rule returns
   sizes only, so the choice cannot be observed); the `joinedWithinPieces` gap
   (design 7.5).
6. Two fixture notes. In the AC-7 scene the viewer is at piece 300 and the
   holding run is the last piece of the near window (#419): at the 1x rate that
   `support/viewer-forecast.js` states, each run takes longer than the media it
   makes, so the last holds; at 14.57x the delivery of piece 300 holds and no run
   is said. The line's run is a mid-film run either way, and the check is of its
   figures. The AC-5 scenario's `scene` options also need the source named as
   the container names it (`film:0`), which `registering` of the new file sets.
7. Behaviours that already hold are unmarked: the null for a source not read among
   several entries, the two unavailable cases of 1, and `copySplitOf`.

### 4. Rules and exit

1. Every new test marked `{ todo: '<AC id>' }` fails on `origin/main` 1fa52423 for
   its reason: the entries are one hull `[0, 5 999 999]`, the answer
   `{ headerBytes: 6000000, deferredBytes: 0, singleRange: true }`, the AC-6
   delay 63 392.07 s against 777.56 s and `header copy 102.07s` in the line;
   `EncodeInputs` sums the splits of its entries, so two touching entries answer
   3 000 000 / 2 000 000. A made piece left out gives the 2 500 000 / 1 000 000
   of AC-8 (checked on a throw-away implementation of design 7.2 with only that
   step left out). The command above lists them under "failing tests" with their
   AC.
2. No timers and no network: the manager tests fix `Date.now`; `EncodeInputs` has
   the test's clock and fake reads.
3. Exit: the pass/fail command above, with `run-copy-split-forecast.test.js` added.
