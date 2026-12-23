# Tasks: state-generation-at-session-start (torrent-tv/meta#247, item 10)

Branch `fix/ttv-247-state-generation-at-session-start`. No check on this Mac
starts a real torrent: the scenes are the real manager (`managerWithOwnStore`,
`planless`) with the opening port and the admission stubbed, and
`support/room-scene.js` (the source's stats and the encoder's readings are plain
values); `refuse-torrent.cjs` is loaded.

## Pass/fail command

Only the test files of this change and of the files it touches, never the whole
`npm test`:

```
npm run lint && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/session-start-generation.test.js \
  test/no-torrent/progress-superseded-log.test.js \
  test/no-torrent/viewer-assignments.test.js \
  test/no-torrent/output-allocation-wait.test.js \
  test/no-torrent/progress-route.test.js \
  test/no-torrent/progress-start-refusal.test.js \
  test/no-torrent/viewing-generations.test.js \
  test/no-torrent/soundtrack-opens-with-session.test.js \
  test/no-torrent/viewer-requests-admission.test.js
```

CI runs `npm test` (lint plus every `no-torrent` test).

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-27 | A start with `generation: 3` for a consumer the proxy does not hold leaves that viewer at generation 3, and a following progress request with `generation=3` is not answered 409. A start for a viewer already on that output also adopts a higher stated generation; a lower one never lowers it (amended after review round 1 of proxy#147). | `test/no-torrent/session-start-generation.test.js` |
| AC-28 | A start whose `generation` is missing, negative, fractional or a string is answered 400 with `generation must be a whole number of 0 or more.` and places no viewer (amended after review round 1 of proxy#147). | the same file, one case each |
| AC-29 | A start with a generation below the held one leaves the held one (monotonic), and `seekAnsweredAt` stays null after a start with no seek. | `test/no-torrent/viewer-assignments.test.js` |
| AC-30 | A superseded progress logs `progress refused ... stated generation=<s> held=<h\|none>` once for three requests with the same pair, and again when the pair changes. The memory of said pairs is bounded: a held viewer's last pair is kept on its record and goes with it; for unheld consumers at most one last (consumer, pair) per output (amended after review round 1 of proxy#147). | `test/no-torrent/progress-superseded-log.test.js` |
| AC-31 | A start that places the viewer or raises its generation logs `viewer <consumer> placed on <output> in generation <n> (held <m>)`, `<n>` the generation the page stated; `docs/logs.md` says so (amended after review round 1 of proxy#147). | `test/no-torrent/session-start-generation.test.js` |

## Tasks

1. [x] Test writer (skill `writing-tests`): this change and the test plan below;
   the tests of AC-27 to AC-31 marked `{ todo: '<AC id>' }`, each shown to fail
   on `8f664351` for its AC's reason; the older start test that posts no
   generation (`output-allocation-wait.test.js`) states one.
2. [x] Implementer, worktree from the test commit: `post.js`,
   `ViewerRequests.createOrGetSession` and `getSessionProgress`,
   `Assignments.joinedIn`, as the issue's item 10 says; one changeset; archives
   this change; removes each `todo` its step makes pass; the pass/fail command
   exits 0. One commit.
3. [ ] Reviewer: one reviewer, every lens.
4. [ ] After the server release that sends `generation`: release and install on
   the Home Assistant host (rule 10 of meta `AGENTS.md`).
5. [ ] AC-36 on the host; result and log excerpt on the issue.

## Test plan

Written by the test writer.

### 1. Scope and risk

Files in scope and their tests:

| file | tests |
|---|---|
| `routes/api/transcode-sessions/post.js` (reads and checks `generation`, passes it on) | `session-start-generation.test.js` (AC-27 route case, AC-28); `output-allocation-wait.test.js` (states generation 0) |
| `services/server/ViewerRequests.js` (`createOrGetSession` takes the generation at placement and logs it; `getSessionProgress` logs a superseded refusal per pair) | `session-start-generation.test.js` (AC-27, AC-31); `progress-superseded-log.test.js` (AC-30) |
| `services/viewer/Assignments.js` (`joinedIn`) | `viewer-assignments.test.js` (AC-29) |

Files out of scope: the seek route and `statedGeneration` (unchanged; their
tests stay), `services/encode/OutputOpening.js` (stubbed at its port, as in
`soundtrack-opens-with-session.test.js`), the page (server change of the same
name).

Depth per risk area:

1. A viewer placed after a seek the proxy never heard: high; every progress
   request was refused for 600 s on the host. The route through to the progress
   answer, on the real manager.
2. The contract of the start: high; a start without a valid generation must not
   place a viewer in generation 0 again. Every invalid kind of AC-28.
3. Monotonic adoption and the seek answer: medium; a start must not take a
   viewer back or fake a seek answer the forecast reads (`seekAnsweredAgeMs`).
4. The log lines: medium; AC-36 on the host reads both.
5. Torrent startup: none reached. The opening port returns an output made by
   `outputOn`; `getSourceStats` of the room scene is a stub.

### 2. Types and levels

Unit: `Assignments` (AC-29), plain values and a given clock.

Integration, `node:test`: the start route and the progress route on the real
manager, `ViewerRequests`, `Viewers` and `Assignments`; the opening port answers
with one picture and calls `claim` as the real one does (AC-27, AC-28, AC-31);
the room scene's waiting viewer and progress route (AC-30). The log is read
from the captured `logger`. One route case with a fake `createOrGetSession`
checks that the start passes the generation on.

AC-36: end to end on the Home Assistant host only.

### 3. Case coverage

| test | AC | case |
|---|---|---|
| a start with generation 3 for a viewer the proxy does not hold places it in generation 3, and its progress in generation 3 is not refused as superseded | AC-27 | positive: new consumer; held generation 3; progress `generation=3` not 409 |
| the start route hands the stated generation to the opening of the session | AC-27 | route: `createOrGetSession` gets `generation: 3` |
| a start whose generation is missing / negative / fractional / a string is answered 400 and places no viewer | AC-28 | negative, one each: absent, -1, 1.5, `"3"`; 400, no open, no viewer held, none on the picture |
| a start raises the held generation to the one it states, and the generation left keeps its window | AC-29 | `joinedIn(3)` from 0; generation 0 accepted to the window's end and not 1 ms after |
| a start whose generation is below the held one leaves the held one | AC-29 | boundary: below (3 under 5) and equal (5); the seek's answer stays |
| a start answers no seek: after a start with no seek there is no seek answer | AC-29 | `seekAnsweredAt` null after starts in 3 and 4 |
| three superseded requests with the same pair log one line, and a changed pair logs again | AC-30 | three with (2, 0): one line; (3, 0) twice: one line; seek to 1, (3, 1): one line |
| a superseded request of a consumer the proxy does not hold logs held=none | AC-30 | consumer not held: `held=none`, once for three |
| a request in the held generation is not refused and logs no refusal | AC-30 | negative: generation 0 held, 200, no line |
| a start logs the viewer, the output, the generation it is placed in and the one held before | AC-31 | a viewer held in 1, not on the picture, started in 4: exactly `viewer viewer-one placed on <picture id> in generation 4 (held 1)` |

Boundary values: generation 0 (the older start test states it and still opens),
-1, 1.5, the string `"3"`; an equal and a lower generation at a start; the
acceptance window's last millisecond and the one after.

Not covered, with the reason: a start that does not place the viewer because it
is already on the output (the plan takes the generation "at placement"; what an
already-placed viewer's start does with it is not stated by the issue);
`generation` above `Number.MAX_SAFE_INTEGER` (the same `Number.isSafeInteger`
branch as the fraction).

### 4. Rules and exit

1. Each test marked `todo` fails on `8f664351` for its AC's reason. Observed:
   AC-27 scene: the viewer is held in generation 0, not 3; AC-27 route:
   `createOrGetSession` gets no `generation`; AC-28: each start is answered
   200; AC-29: `joinedIn` does not exist; AC-30: no refusal line is written
   (each request is answered 409 already); AC-31: no placement line.
2. Tests that pass before and after, so that they are not marked: the AC-30
   negative case (a request in the held generation is answered 200 with no
   line). It guards that the new line is written only on a refusal.
3. Before the tests were committed they were run against a draft of item 10
   (not committed): all passed. Twelve mutations of the draft were each killed
   by at least one test: no monotonic check, `joinedIn` recording a seek
   answer, no left-generation mark, the negative, string and fraction checks
   each removed, the generation not passed on, a line per request, a pair of
   the stated generation only, the held generation read after the join, no
   join, and `none` written as 0.
4. No real timers in the unit tests (`now` is given); the room scene stands
   `Date.now`; no network; each test builds its own manager and store.
5. Exit: `npm test`.
