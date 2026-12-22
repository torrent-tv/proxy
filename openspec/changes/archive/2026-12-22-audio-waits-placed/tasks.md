# Tasks: audio-waits-placed (torrent-tv/meta#239, field check of 2026-12-22, round 3)

Branch `fix/ttv-239-field-3`, worktree `proxy-ttv-239-r3`, from `origin/main` 080e1e5c. Paired server change:
`server/openspec/changes/audio-waits-reported` (AC-37; merges after the add-on release carrying this commit). Diagnosis:
meta `research/diagnosis-ttv239-ac9-round3-2026-12-22.md`. AC numbers continue torrent-tv/meta#239 (AC-36 onward are
round 3). Commit order of the proxy changes: this one first, then `control-answers-sized-by-owner`,
`identity-cut-removed`; the change for the short last sound piece follows the revised diagnosis (A1).

## Pass/fail command

The repository's command is `npm test` (`biome lint .`, then every `test/no-torrent` test under the refuse-torrent
preload); CI runs it on the pull request. Locally only the files of the change in hand run, under `timeout` set from the
first measured passing run of the same files (none measured yet):

```
npx biome lint . && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/request-demand.test.js test/no-torrent/request-demand-forecast-report.test.js
```

The test writer adds, from `git grep -l` on 2026-12-22 or later, the existing test files of every shared file the commit
changes (`services/viewer/request-demand.js`) and lists them here. No check starts a real torrent: plain values and the
fake reports of `request-demand.test.js`.

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-36 | The audio stream's waits are placed. `demandJobsOf` with the audio stream `WAITING_INIT_PTS`, `sn` equal to the required fragment, no open request for it: job delivered (released at 0, 0 bits), fact class `completed`, no unavailable. `sn` different from the required one, or null: `request-release-unavailable`, detail state `WAITING_INIT_PTS`. `WAITING_TRACK` with an open playlist request of known size: release `dependency` on it; without a known size: `playlist-release-unavailable`. `requestDemandSnapshot` keeps both names, and an unlisted name as `OTHER`. | unit, `test/no-torrent/request-demand.test.js` |
| AC-37 | Server: the page names the audio stream's waits. | server change `audio-waits-reported` |
| AC-35 | Field, with the other changes of the branch (the reading of this change is (1): 0 `request-release-unavailable` after the encode-rate line). | end to end on HA |

## Tasks

1. [x] Planner: this change, from the diagnosis of 2026-12-22 (round 3).
2. [ ] Test writer (fresh, skill `writing-tests`): the test plan below, filled; tests of AC-36 marked `{ todo: 'AC-36' }`,
       each shown failing for its AC's reason; fakes only; mutation pass on the new tests only.
3. [ ] Implementer (fresh, from the test commit): design 2 and 4 as one atomic commit
       `fix(viewer): place an audio fragment waiting for the picture's timestamps #ttv-239` with code, tests, docs,
       this change archived (`openspec archive audio-waits-placed`) and its changeset (`fix`).
4. [ ] Reviewer: one reviewer, every lens; design 2 against the diff.
5. [ ] Coordinator: merge by rebase; release; add-on update; then the server change.

## Test plan

Written by the test writer (skill `writing-tests`) from the issue and this change only.

### 1. Scope and risk

1. In scope: `services/viewer/request-demand.js` (`STATES`, the release chain of `demandJobsOf`), tested in
   `test/no-torrent/request-demand.test.js`. Its other readers, `services/viewer/playback-readiness.js` and
   `services/viewer/Viewer.js`, change nothing here; their existing files `test/no-torrent/playback-readiness-demand.test.js`
   and `test/no-torrent/viewer-report-request-demand.test.js` run beside as the shared-file check (they import no changed name).
2. Out of scope: the page's wire set (server change, AC-37); the field reading (AC-35). `KEY_LOADING` and
   `FRAG_LOADING_WAITING_RETRY` stay `OTHER` (proposal, Out of scope) and are only asserted as unlisted names.
   The docs (`docs/browser-proxy-contract.md`, `docs/playback-start-forecast.md`) are checked by review, not by a test.
3. Depth: the release chain is the one risk area (a wrong release class makes the forecast unavailable or schedules link
   work that is not there); it gets every case of part 3. The intake (`requestDemandSnapshot`) is low risk: the positive
   case and the unlisted-name negative.

### 2. Types and levels

Unit only, plain values (`test/no-torrent/support/request-demand.js` builders and `trackOf` of the test file); the lowest
level that shows AC-36. No torrent client, worker, WebTorrent or swarm is imported:

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/request-demand.test.js
```

### 3. Cases (AC-36, `test/no-torrent/request-demand.test.js`)

| case | expected |
|---|---|
| audio `WAITING_INIT_PTS`, `sn` 0, required 0, no open request (todo) | no unavailable; audio job `sizeBits` 0, `delivered`, release `{ released, at: 0 }`; fact class `completed`; `summary.jobs.completed` 1 |
| the same read through `loaderFragmentOf` (held test 0, `openIndex` null: the field's line) (todo) | the same, delivered |
| `WAITING_INIT_PTS` with `sn` 1, and with `sn` null | `request-release-unavailable`, detail `state: WAITING_INIT_PTS`, `track`, `segment` 0, `sn` (passes before the code: a guard against a branch that ignores `sn`) |
| `WAITING_INIT_PTS`, `sn` 0, open request for fragment 0 with 4 bytes received | the request's job: 48 bits, released 0.4 s ago, class `released`, not delivered (passes before the code: guards the order of the branches) |
| audio `WAITING_TRACK`, open playlist request of the track, playlist 10 bytes (todo) | playlist job 80 bits released 0.5 s ago; audio fragment release `dependency` on it, `after` it; class `dependency` |
| `WAITING_TRACK`, open playlist request, playlist size unknown (todo) | `playlist-release-unavailable`, `track` audio, state `WAITING_TRACK` |
| `WAITING_TRACK`, no open playlist request (todo) | `playlist-release-unavailable` |
| `requestDemandSnapshot` with `WAITING_TRACK` and `WAITING_INIT_PTS` (todo) | both kept by name, `sn` kept; `KEY_LOADING`, `FRAG_LOADING_WAITING_RETRY` and a lower-case name become `OTHER` |

Not covered, with the reason: a `WAITING_INIT_PTS` stream of the picture (the spec names the audio stream; the branch reads
no stream name); a playlist request that has received more than the playlist's size under `WAITING_TRACK` (the spec
states no such case; the condition is `WAITING_LEVEL`'s and is shared by the two states).

### 4. Rules and exit

1. Each todo test fails now for its AC's reason: 6 of the 8 cases fail under `{ todo: 'AC-36' }` (the delivered cases with
   `request-release-unavailable` where no unavailable is expected, the `WAITING_TRACK` cases with `request-release-unavailable`
   where `playlist-release-unavailable` or a dependency is expected, the intake with `OTHER` where the name is expected); the two
   guard cases pass before and after.
2. No timer, network or file; no test depends on another.
3. Exit: `npm test` (lint, then every `test/no-torrent` test under the refuse-torrent preload); locally the command of
   part 2 plus `playback-readiness-demand.test.js` and `viewer-report-request-demand.test.js`.
