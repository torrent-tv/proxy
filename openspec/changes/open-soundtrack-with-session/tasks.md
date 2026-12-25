# Tasks: The soundtrack output opens with the session

Parent: torrent-tv/meta#500. Branch `ttv-500`.

## 1. Tests (test writer)

- [x] 1.1 Tests with fakes (no torrent, `test/no-torrent/`), marked `todo` with the AC ids of
  meta#500, for the scenarios of `specs/session-soundtrack/spec.md`. The test plan is the section
  "Test plan" below.

## 2. Code (implementer)

- [x] 2.1 `services/encode/Renditions.js`: `openSoundtrack(base, consumerId, positionSeconds)`:
  return null unless `servesAudioSeparately(base)`; `const { trackIndex } = soundtrackOf(base, consumerId)`;
  `const rendition = await #resolveAudioRenditionSession(base, trackIndex, consumerId)`;
  `#host.placeViewerOn(rendition, consumerId, positionSeconds)`; log the `opened with the session` line.
  No `noteAudioBeingWarmed`: this is the played track, not a warm-up.
- [x] 2.2 `services/server/ViewerRequests.js` `createOrGetSession`: after `chooseAudioTrack` (line 408),
  when a viewer is placed, call `renditions.openSoundtrack(output, consumerId, startPositionSeconds)`
  without awaiting it in the answer; catch and log the `not opened` line.
- [x] 2.3 `services/encode/EncodeRuns.js` `makeRunAt` (the name before round 1; now `makeRunOrRefusal`): the null returns carry their reason
  (`{ run: null, because }` or an equivalent the orchestrator reads); `EncodeOrchestrator.#start`
  (line 1266-1271) appends it; fix the comment at line 1268.
- [x] 2.4 `services/server/transcode-session-files.js` `waitForSessionFile`: the `waits:` line at the
  first `warming-up` answer and when its reason changes; `SegmentServing.getFileStream` returns the
  reason with `warming-up`.
- [x] 2.5 `services/server/wire-outputs.js`: an `onPublished` listener keeps the header of an output
  with none kept, from the published piece alone (the per-piece part of `#initFromFirstSegment` moved
  to a `SegmentServing` function), and logs the `header ... kept` line.
- [x] 2.6 `services/server/SegmentServing.js` `#initFromFirstSegment`: pieces read one at a time in
  order, stop at the first carrying the declared tracks, no `pieces` map, one promise per output.
- [x] 2.7 `docs/logs.md`: the four lines; `docs/encode-architecture.md`: the soundtrack opens with
  the session; the header is kept at the first published piece.
- [x] 2.8 A changeset for the proxy (`.changeset/`, lower-case file name).

## 2R. Review round 1 (torrent-tv/proxy#100)

- [x] 2R.1 Tests (test writer): the scenarios "Input terminal", "A consumer id with a line break",
  "The declared tracks are unknown", "A derivation fails"; and the existing tests that call
  `EncodeRuns.makeRunAt` or pin its source text (`one-authority.test.js`,
  `run-starts-inside-its-input.test.js`) call `makeRunOrRefusal` instead, so one entry point stays.
- [x] 2R.2 Code (implementer): `EncodeRuns` names a terminal input's failure (`EncodeInputs.failureOf`);
  `makeRunAt` removed; the two new log lines escape the consumer id; `SegmentServing` keeps no header
  when the declared set is empty and derives the most-tracks header one piece at a time;
  `docs/first-frame-wait-model.md` row B7 agrees with row P6.a; `docs/logs.md` lists the new reason.

## 2S. Review round 2 (torrent-tv/proxy#100)

- [x] 2S.1 Tests (test writer): scenario "A segment served while the declared tracks are unknown";
  the `opened with the session` line in "A consumer id with a line break"; the wait at
  `output-header-kept-at-publish.test.js:401` uses `until`/`settle` from `helpers/wait.js`
  (`shared-test-helpers-guard.test.js`). The existing test "a segment requested before its init is
  served with its real timeline position" (`segment-serve-wiring.test.js`) already fails on 4a19aa00 for
  this finding (CI run 49886085968) and stays unchanged.
- [x] 2S.2 Code (implementer): `SegmentServing` passes the derived header to both `judgeTracks` and
  `prepareSegmentBytes`; `Renditions` escapes the consumer id in `opened with the session`;
  `docs/first-frame-wait-model.md:1271`; `makeRunOrRefusal` named in this change and in the open change
  `encode-plan-road`; the stale comments of `SegmentServing.js`, `EncodeRuns.js`, `EncodeOrchestrator.js`
  the round 2 review names.

## 2T. Field failure of AC-7 check 1 (AC-9)

Branch `fix/ttv-500-soundtrack-open-wiring`. Cause: proposal, "Field failure of AC-7 check 1".

- [x] 2T.1 Tests (test writer), in `test/no-torrent/soundtrack-opens-with-session.test.js`, marked
  `todo: 'AC-9'`: scenario "The page selected the file before opening the session". Before the open
  the test calls the real `handleApiPlaybackPlanPost` (`routes/api/playback-plan/post.js`) with
  `{ sourceKey, fileIndex: 0, consumerId, positionSeconds: 0, wantsToPlay: true }`, the manager's own
  `viewers` (`manager.viewers`, the object `server.js:755` passes) and a fake `playbackPlanner` whose
  `getPlan` answers at once (as `viewer-source-selection.test.js` does); then the session open, with
  the real `claim`, `placeViewerOn`, `Viewers`, `Renditions.servesAudioSeparately`, `soundtrackOf` and
  `openSoundtrack`. Asserts: one soundtrack output made, the viewer on it, no audio-file request, one
  `opened with the session` line. Scenario "The picture carries its own audio": one
  `not opened with the session for <consumer>: the picture carries its own audio` line. Fails on
  `31c46bb1` with `0 !== 1` (no soundtrack output made) and no such line.
- [ ] 2T.2 Code (implementer): `services/server/ViewerRequests.js` `createOrGetSession`: record in
  `claim` that the viewer was admitted on the output (`answer.admitted`) and call
  `#openSoundtrackWith` when that holds, instead of `placedHere || alreadyOn`; `placedHere` stays only
  for `viewer.report`'s `positionSeconds`. `#openSoundtrackWith`: when `renditions` is absent or
  `servesAudioSeparately(output)` is false, log the `not opened ... : the picture carries its own audio`
  line (consumer id escaped as in the other two lines) before returning.
- [ ] 2T.3 `docs/logs.md` (the new reason), `docs/first-frame-wait-model.md:1272-1275` (it says a request opens P6.a only where the open failed or another track was chosen; on 2.108.1 every page open left it to the request),
  a changeset.

## 3. Host check

- [ ] 3.1 The Home Assistant host AC of meta#500 after the release, logs attached to the issue.

## Test plan

Parent: torrent-tv/meta#500, AC-1 to AC-6 and AC-8 (AC-7 is the host check, task 3.1).

### 1. Scope and risk

Files in scope and the tests that cover them (all in `test/no-torrent/`):

| Code | AC | Test file |
| --- | --- | --- |
| `Renditions.openSoundtrack`, `ViewerRequests.createOrGetSession` (soundtrack opened with the session, placed, logged, failure) | AC-1, AC-2, AC-3, AC-4 | `soundtrack-opens-with-session.test.js` |
| `EncodeRuns.makeRunOrRefusal`, `EncodeOrchestrator.#start` (reason on a refused run) | AC-5 | `run-refusal-names-reason.test.js` |
| `SegmentServing.getFileStream`, `waitForSessionFile` (`waits:` line) | AC-5 | `held-request-says-why.test.js` |
| `wire-outputs.js` publish listener, `SegmentServing.#initFromFirstSegment` (header kept at publish, reads bounded) | AC-6 | `output-header-kept-at-publish.test.js` |

Review round 1 (AC-8), same files:

| Code | AC | Test file |
| --- | --- | --- |
| `EncodeRuns.makeRunOrRefusal` (a terminal input named by its failure) | AC-8 | `run-refusal-names-reason.test.js` |
| `waitForSessionFile` `waits:` line (consumer id escaped) | AC-8 | `held-request-says-why.test.js` |
| `ViewerRequests` `not opened` line (consumer id escaped) | AC-8 | `soundtrack-opens-with-session.test.js` |
| `wire-outputs.js` publish listener and `SegmentServing` derivation with no declared tracks; a failed derivation | AC-8 | `output-header-kept-at-publish.test.js` |
| the single entry point `makeRunOrRefusal` (`makeRunAt` removed) | AC-8 | `one-authority.test.js`, `run-starts-inside-its-input.test.js` |

Review round 3 (AC-8), same files:

| Code | AC | Test file |
| --- | --- | --- |
| `SegmentServing.getFileStream` segment path with an empty declared set and no kept header (`prepareSegmentBytes` and `judgeTracks` read the derived header) | AC-8 | `output-header-kept-at-publish.test.js` |
| `Renditions.openSoundtrack` `opened with the session` line (consumer id escaped) | AC-8 | `soundtrack-opens-with-session.test.js` |

Files out of scope: `docs/` (task 2.7, no behaviour); the `mpegts` segment format, which has no
`extractInit` and so no header to keep; the browser and the Home Assistant host (AC-7, task 3.1),
because a real torrent never starts here.

Depth per risk area. Viewer-facing delivery of the soundtrack (opening, placement, readiness) and
the bounded header read are high risk: every case of part 3. The two log-only changes (refusal
reason, `waits:` line) are low risk beyond their own text, but each line is a field signal, so each
has its positive case, its "not repeated" case and its absence case. Nothing here touches torrent
startup; no test constructs a torrent client, the torrent thread or the proxy entry point
(the hook of the agents (`bots/claude-hook.mjs` in `meta`) accepts it).

### 2. Types and levels

All tests are integration level in the sense of the plan: the real modules are wired as production
wires them (`managerWithOwnStore({ planless: true })`, the real `Renditions`, `ViewerRequests`,
`SegmentServing`, `SegmentStore`, `EncodeRuns`, `EncodeOrchestrator`, `waitForSessionFile`); fakes only
at the process edge: no encoder process (a run is a value), the output creation `createOrGetSession`
for soundtrack outputs in the AC-1 to AC-4 file, and the encode inputs (`take`, `roadFrom`,
`withdrawUnplaced`) in the AC-5 file. Each file is run on its own:

- `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/soundtrack-opens-with-session.test.js`
- `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/run-refusal-names-reason.test.js`
- `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/held-request-says-why.test.js`
- `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/output-header-kept-at-publish.test.js`

AC-7 is the end-to-end check on the Home Assistant host (task 3.1).

### 3. Case coverage

AC-1 (6 tests marked `todo`):
- positive: a session opened at 0 s makes the `audio-only` output of the viewer's track, re-encoded
  to AAC, and places the viewer on it at 0 s with no audio-file request; the viewer's other track
  copied when it is copied; opened at 600 s the viewer is placed at 600 s (boundary: first and a late
  position); the opened-line carries track, mode, viewer, position and output key (and `(copy)`).
- negative: the session's answer does not wait while the output is still being created.

AC-2 (2 `todo`, 1 guard): `openSoundtrack` returns null and makes nothing when the picture carries
its audio; a second viewer given the same soundtrack joins the first output (one creation, placed at
its own 300 s). The guard (no soundtrack output for a session whose picture carries audio) passes
before and after the change and is not marked `todo`.

AC-3 (2 `todo`): the player's later `init.mp4` and `segment-00000.mp4` are answered by the output
opened with the session (the output exists before the ask, one creation in all); when creating the
output throws, the session's answer is unchanged, one `not opened ... : <error>` line is logged and
no `opened` line, and the audio-file path then opens the output.

AC-4 (1 `todo`): right after the open, before any audio request, `playbackAudioOutputFor` finds the
soundtrack and the readiness reason is not `separate-audio-not-observed`.

AC-5 (3 + 3 `todo`): a start whose input is being prepared ends `: its input is being prepared`; a
position that failed to start 3 times ends `: its input failed here 3 time(s)`; an address no session
serves ends `: no session serves it`. A held request logs one `[hold] ... waits: <reason>` line when
its wait begins; a wake with the same state adds none; a change of state (an encoder adopts a run that
covers the segment) adds one line with a different reason and no more after it.

AC-6 (7 `todo`, 2 guards): the first published piece gives the kept header before any file is asked
(equal to `prepareSharedInit(extractInit(piece))`, one log line, nobody asked); later pieces are not
read and the line is not repeated; a piece lacking a declared track keeps nothing and the first piece
that carries all tracks is the one kept (`kept from #1`); `init.mp4` and `segment-00000.mp4` of an
output with 470 proven pieces read no piece beyond #0; with #0 to #2 carrying only audio, pieces up to
#3 are read, one at a time; `init.mp4` asked twice and `segment-00000.mp4` at the same moment read the
pieces for the header once in all. Guards (hold before and after): an output with no proven piece
answers `warming-up` and reads nothing; when no piece declares every track the richest header is
served and `no piece declared <n> tracks; serving an init with <m>` is logged.

Round 3 (AC-8, 2 `todo`): a segment of an output with no declared tracks and no kept header, whose piece
begins at 900000 ticks, is served equal to `prepareSegmentBytes` against the derived header (rebased),
and both `judgeTracks` and `prepareSegmentBytes` receive that same non-empty header, which is not kept;
the `opened with the session` line writes a consumer id holding `\n` and `\u0007` escaped, one line.
The wait in "an output with no declared tracks keeps no header at publish" is `settle` from
`helpers/wait.js` instead of a 50 ms sleep (no `todo`, passes on this head).

Deliberately not covered:
- the exact wording of the reasons of AC-5's `waits:` line: the spec gives examples only; the tests
  require a non-empty reason and two different reasons for two different states;
- the log level of the new lines: the tests accept info, warn and error;
- a viewer who opens the same session again while already placed (the spec does not say whether the
  soundtrack open runs again; the open joins the existing output either way);
- the audio encoder delay applied to the kept header (`prepareSharedInit` is unchanged and covered
  by its own tests);
- the `its input failed here <n> time(s)` line from the per-input failure path, only the
  start-failure-count path: the spec leaves `<n>`'s source open;
- `mpegts` outputs (no `extractInit`), a source with no soundtrack.

AC-8 (5 `todo`, 1 guard, 2 moved): scenario "Input terminal": a start whose input is terminal ends
`: its input failed: <reason>` and never `being prepared`. Scenario "A consumer id with a line break":
a consumer id holding a line break and a control character is written JSON-escaped in the `waits:` line
and in the `not opened` line, one line each. Scenario "The declared tracks are unknown" (no cached
probe): no header is kept at publish and nothing is said; a request reads every proven piece one at a
time, serves the header with the most tracks, keeps none, and a later request with a known declared set
derives again and keeps it. Scenario "A derivation fails": the guard (passes on this head, a settled
rejection is already dropped) asserts the next request starts a new derivation after one rejected. The
two tests that called `makeRunAt` (`run-starts-inside-its-input.test.js`) and the one that pinned its
source text (`one-authority.test.js`) use `makeRunOrRefusal`; they pass before and after `makeRunAt` is
removed and carry no `todo`.

Field failure round (AC-9), same file:

| Code | AC | Test file |
| --- | --- | --- |
| `ViewerRequests.createOrGetSession` gate after the page's `/api/playback-plan` selection (real route handler, real `Viewers`, real `claim`); `#openSoundtrackWith` line where the picture carries its audio | AC-9 | `soundtrack-opens-with-session.test.js` |

Why the earlier tests missed it: every open in that file started from a viewer record with no stated
position, so `placeInitially` returned true and `placedHere` held. The page always states a position
through `/api/playback-plan` first; the AC-9 test reproduces that order through the real route.

### 4. Rules and exit

- Every new test fails before the code exists, for the reason of its AC. Command: the four above;
  run on the unmodified code (head `c7eb72dc`) they print `tests 27, pass 3, fail 0, todo 24`: the
  24 `todo` tests are listed under "failing tests" and the 3 guards pass. Failure reasons:
  `0 !== 1` (no soundtrack output made, AC-1 to AC-3), `manager.renditions.openSoundtrack is not a
  function` (AC-2), the readiness reason `separate-audio-not-observed` and a null
  `playbackAudioOutputFor` (AC-4), a refusal line that does not end in `: <reason>` (AC-5), no
  `[hold] ... waits:` line (AC-5), no header kept and `469 !== 0` pieces beyond #0 read (AC-6).
- Deterministic: no timer or sleep is waited for; each test waits for the event it is about (a
  promise, a store change, a log line, a settled request). `timeout` on each test is a backstop only.
  The 470 proven pieces are real files in the check's own temp directory; the store proves them from
  its own directory events, and a check waits for that.
- Mutation: hand-made mutants of a throwaway reference implementation kept out of the repository (the code each
  test checks changed one condition at a time); a mutant that survives is a defect in the tests or an
  equivalent mutant, and is named in the test writer's report.
- Exit command: `npm test` (lint plus every `no-torrent` test), run by CI and by the implementer once
  the code is written; the test writer ran only its own four files.
