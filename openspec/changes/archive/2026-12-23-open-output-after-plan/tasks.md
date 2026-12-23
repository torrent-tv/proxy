# Tasks: open-output-after-plan (torrent-tv/meta#247, item 11, step 5)

Branch `fix/ttv-247-open-output-after-plan`, one commit (the stores steps of item 11 were dropped by the owner on 2026-12-23). No check on this Mac starts a real torrent: the scenes
are the real manager (`managerWithOwnStore`, `planless`) with the playback planner and the source's byte events as
fakes; `refuse-torrent.cjs` is loaded.

## Pass/fail command

Only the test files of this change and of the files it touches, never the whole `npm test`:

```
npm run lint && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/output-identity-after-plan.test.js \
  test/no-torrent/one-output-one-session.test.js \
  test/no-torrent/output-header-kept-at-publish.test.js \
  test/no-torrent/serving-existing-output.test.js \
  test/no-torrent/session-start-generation.test.js \
  test/no-torrent/soundtrack-opens-with-session.test.js \
  test/no-torrent/two-viewers-one-picture.test.js \
  test/no-torrent/cold-start-measurements.test.js \
  test/no-torrent/output-allocation-wait.test.js
```

CI runs `npm test` (lint plus every `no-torrent` test).

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-50 | With no plan cached and the plan's bytes arriving only after the request (fake planner pending until a fake source event), a session request gets the same key and id as the same request made with the plan cached, in three cases: `audioRenditions: true` (`video-only`), a browser-playable soundtrack with a stated rate (copied), and a soundtrack shipped as its own file (that file and track); none of `resolveAudioSource`, `chooseSoundtrackMode`, `audioTravelsSeparately` runs before the plan is cached. The `cold-start` line carries `sound=separate`. | `test/no-torrent/output-identity-after-plan.test.js` |

## Tasks

1. [x] Test writer (skill `writing-tests`): this change and the test plan below; the tests of AC-50 marked
   `{ todo: 'AC-50' }`, each shown to fail on `7c01a098` for its AC's reason; the tests that hand the opening
   `getCachedMediaInfo` get a `readSourceMedia` fake returning the same media.
2. [x] Implementer, worktree from the test commit: `OutputOpening.open` reads the media first (issue item 11, step 5);
   the comments, `docs/logs.md` and `docs/first-frame-wait-model.md` row B1; one changeset; archives this change;
   removes each `todo` its step makes pass; the pass/fail command exits 0. One commit.

## Test plan

Written by the test writer.

### 1. Scope and risk

Files in scope and their tests:

| file | tests |
|---|---|
| `services/encode/OutputOpening.js` (`open`: media read first, through the planner; the cold-start line) | `output-identity-after-plan.test.js` (AC-50); `cold-start-measurements.test.js` (the line's other fields) |
| `services/encode/Renditions.js` (`audioTravelsSeparately`, `resolveAudioSource`: comments only) | `output-identity-after-plan.test.js` (when they are asked) |
| `routes/api/transcode-sessions/post.js` (unchanged; the plan wait the test drives) | `output-identity-after-plan.test.js`; `output-allocation-wait.test.js` |

The tests whose opening is handed `getCachedMediaInfo` and no `readSourceMedia` are given a `readSourceMedia` fake
returning the same media, so that an opening that always reads through the planner finds the plan they state:
`one-output-one-session`, `output-header-kept-at-publish`, `serving-existing-output`, `session-start-generation`,
`soundtrack-opens-with-session`, `two-viewers-one-picture`. Each passes on `7c01a098` with it.

Files out of scope: `services/media/playback-planner.js` (its `getPlan` and cache are unchanged; the fake stands for
it as `server.js:413-421` wires it), `playback-declarations.test.js` (it checks the planner itself and hands no
opening anything), `chooseSoundtrackMode` (unchanged; its own tests stay).

Depth per risk area:

1. Output identity on a request that reaches a proxy with no plan: high; the viewer was handed a second output of the
   same film after a restart. Every case the plan names: sound beside the picture, a copied soundtrack, a soundtrack
   in its own file.
2. The waiting model: medium; the route already waits on `MEDIA_BYTES_UNAVAILABLE`. The scene drives the real route
   and its plan wait over a real `MediaReadRequests`.
3. The cold-start line: medium; the AC-47 rerun on the host reads it. Both `sound=` values, the `planned` source and the soundtrack's own line.
4. Torrent startup: none reached. The planner, the source events and the keyframe table are plain values.

### 2. Types and levels

Integration, `node:test`: `handleApiTranscodeSessionsPost` with `subscribeSource` over a real `MediaReadRequests`, on
the real manager, `ViewerRequests`, `OutputOpening` and `Renditions`. The planner is a fake: `readSourceMedia` awaits a
plan that is made when the test completes it; with the plan cached it answers at once. The test completes the plan
once the opening first asks for it and then raises the source's byte event, as a piece arriving does. Each case runs
twice, on two managers: plan cached, and plan made after the request; their output keys and session ids are compared.
`resolveAudioSource` and `audioTravelsSeparately` are wrapped on the manager's `Renditions` to record whether the
plan was cached when each was asked. `chooseSoundtrackMode` is an imported function of `OutputOpening`; it is checked
by its outcome: the soundtrack mode in the key, and its `it is sent as AAC` line, which it writes only for a track
with no stated rate.

One scene's planner throws `MEDIA_BYTES_UNAVAILABLE` at once while the plan is not made, as `server.js:413-421` wires
`readSourceMedia`, instead of staying pending: the route's wait then opens again on the source event. A soundtrack
beside the picture is opened through `ViewerRequests.createOrGetSession` with `audioOnly`, as `Renditions` opens it;
the route does not carry that field.

Unit tests are not added: the fault is the order of reads across the opening, the planner and the route.

AC-47 (the session id kept over a restart): end to end on the Home Assistant host only.

### 3. Case coverage

| test | AC | case |
|---|---|---|
| a browser taking its sound beside the picture (audioRenditions): a request made before the plan is cached gets the key and id of the same request made with it cached | AC-50 | positive: `video-only`, not `muxed:...:a=0/0/aac` |
| a browser-playable soundtrack whose rate the file states: a request made before ... | AC-50 | positive: `a=0/0/copy`, not `a=0/0/aac` |
| a soundtrack shipped as its own file: a request made before ... | AC-50 | positive: `a=1/0/copy` (file 1, track 0), not `a=0/1/aac` |
| `<each case>`: no decision of the output's identity is asked before the plan is cached | AC-50 | `resolveAudioSource` and `audioTravelsSeparately` asked at least once, never with no plan |
| a soundtrack whose rate the file states is not re-encoded for want of a figure when the plan arrives after the request | AC-50 | `chooseSoundtrackMode` not asked without the plan: no `it is sent as AAC` line |
| the cold-start line of an output whose sound travels beside the picture says sound=separate and what the plan held | AC-50 | `sound=separate (plan: 1 audio track(s), height 1080)` |
| the cold-start line of an opening that waited for the plan names its media read planned | AC-50 | `media-info=<n>ms (planned)` |
| the cold-start line of an output carrying its own sound says sound=muxed | AC-50 | negative of `separate`, plan cached: `sound=muxed (plan: 1 audio track(s), height 1080)` |
| the cold-start line of a soundtrack opened beside the picture names its track and its media read cached / planned | AC-50 | `audioOnly` open of track 1 (a file of its own), the exact line `cold-start soundtrack 1 of "film.mkv": media-info=<n>ms (cached\|planned) create-total=<n>ms` for each source |
| a plan whose bytes are not stored yet is read again when they arrive and the second open gets the output of the cached plan | AC-50 | the fake `readSourceMedia` throws `MEDIA_BYTES_UNAVAILABLE` while the plan is not made (reads: `unavailable`, then `read`); the route opens again on the source event; key and id equal those of the cached-plan request; no identity decision asked before the plan |

Boundary values: one soundtrack (the least that makes sound travel beside a picture with a ladder), the plan made on
the first source event after the first ask (the opening's first call is the one that waits), the plan cached before
the request (the opening answers on its first call).

Not covered, with the reason: a plan that never arrives (the route's wait and its cancellation are unchanged and
covered by `output-allocation-wait.test.js`); a planner that throws another error than `MEDIA_BYTES_UNAVAILABLE`
(unchanged route branch, answered 500); `SOURCE_MEDIA_READER_UNAVAILABLE` (the branch stays as it is); a file with no
soundtrack (no decision depends on the order there).

### 4. Rules and exit

1. Each test marked `todo` fails on `7c01a098` for its AC's reason. Observed: the keys differ exactly as on the host
   (`video-only` against `muxed:v=0/copy:a=0/0/aac`; `a=0/0/copy` against `a=0/0/aac`; `a=1/0/copy` against
   `a=0/1/aac`); `resolveAudioSource` and `audioTravelsSeparately` are asked with no plan; the `it is sent as AAC`
   line is written; the cold-start line has no `sound=` and says `(probed)`.
2. The six existing files with the new `readSourceMedia` fake pass on `7c01a098`.
3. Mutation: after the implementer's commit, by a fresh test writer (skill `coordinator`, "Team workflow hook",
   item 6).
4. No real timers: the test waits for the opening's first ask and for the route's answer, each behind a 10 s backstop
   (`within`); no network; each scene builds its own manager and store.
5. Exit: `npm test`.
