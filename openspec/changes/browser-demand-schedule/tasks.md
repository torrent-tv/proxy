# Tasks: browser-demand-schedule (torrent-tv/meta#259, parent #185)

Branch `feat/ttv-259-browser-demand`, worktree `proxy-ttv-259`; paired server
change `request-demand-report` (branch `feat/ttv-259-browser-demand`, worktree
`server-ttv-259`). Start of the test and implementation stages: after #255
(proxy PR #24) and #256 (`feat/ttv-256-encoder-forecast`) are on `main`; see
`design.md` §10.

No check on this Mac starts a real torrent. Every new test passes plain values
to `predictPlaybackReadiness`, `scheduleLink`, `demandJobsOf` and
`requestDemandSnapshot`; `Viewer` and `ViewerRequests` get fake hosts as in
`test/no-torrent/viewer-requests-wait-estimate.test.js`. Static check before any
run: none of the new files imports WebTorrent, `TorrentPool`, the torrent worker
or the proxy entry point.

## Pass/fail command

Only the test files of this change and of the files it touches, never the whole
`npm test` (it runs in CI):

```
npm run lint && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/link-schedule.test.js test/no-torrent/request-demand.test.js \
  test/no-torrent/viewer-report-request-demand.test.js \
  test/no-torrent/playback-readiness-demand.test.js \
  test/no-torrent/viewer-requests-request-demand.test.js \
  test/no-torrent/playback-readiness.test.js test/no-torrent/forecast-tail.test.js \
  test/no-torrent/playback-start-regressions.test.js test/no-torrent/source-service.test.js \
  test/no-torrent/viewer-forecast-parity.test.js test/no-torrent/audio-buffer-continuity.test.js \
  test/no-torrent/browser-processing.test.js test/no-torrent/composition-root-states-no-facts.test.js
```

The first five files are new; the rest are the existing tests of the touched
modules. Each run is under `timeout` set to the last passing run of the same
files plus the build, never in a loop.

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-1 | Audio ready at 1 s, video ready at 10 s, each transfer 1 s on the shared link: both complete at 11 s; release after production moves only the released job. | Spec scenarios "Audio ready at 1 s, video at 10 s", "Release after production delays the transfer", "The link never idles…" in `link-schedule.test.js` and `playback-readiness-demand.test.js`; existing test "a ready audio fragment uses the shared link…" stays |
| AC-2 | Production-ready but unreleased work cannot reserve the link; repeated requests and cancellation keep one demand per fragment. | Spec scenarios of the requirements "…does not reserve the link" and "A repeated or cancelled request…" in `link-schedule.test.js`, `request-demand.test.js`, `viewer-report-request-demand.test.js` |
| AC-3 | Both init alternatives, playlists and probe/control competition have explicit dependencies and one capacity. | Spec scenarios of "Init and playlists are jobs…" and "Probe and control traffic take the same capacity once" in `link-schedule.test.js`, `request-demand.test.js`, `viewer-requests-request-demand.test.js` |
| AC-4 | Cross-window cases preserve order and unknown future release; targeted contracts pass and the paired changes publish. | Spec scenarios of "Near and tail are one schedule…" and "An unknown release or size is named…" in `link-schedule.test.js`, `playback-readiness-demand.test.js`; pass/fail command exits 0; CI `Required checks` green; released by the release App (root `AGENTS.md` Process 10) |
| AC-L | The readiness line carries `demand`; `Viewer` logs each request's first appearance and outcome once. | Spec requirement "The forecast says what demand it used": `viewer-requests-request-demand.test.js`, `viewer-report-request-demand.test.js` with a recording logger |
| AC-5 | A cut of the page's `closed` list does not make the forecast unavailable; a cut of `open` or of the identity map does, with its numbers; `cut` replaces `truncated`. | Spec scenarios of "A cut of the page's history is not an invalidity" in `request-demand.test.js`, `viewer-report-request-demand.test.js`, `playback-readiness-demand.test.js` |
| AC-6 | The stream's next fragment is the one the page's loader names; the held test names it only when the page names none; a fragment below the loader's is not pending; two page facts that disagree are named. | Spec scenarios of "The page's loader names the fragment a stream loads" in `request-demand.test.js`, `playback-readiness-demand.test.js` |
| AC-7 | Identical open control, probe or other requests are two competing jobs and are named; identical open media, init or playlist requests stay invalid. | Spec scenarios of "Identical control requests in flight together are two requests" in `request-demand.test.js`, `playback-readiness-demand.test.js` |
| AC-8 | The readiness line says the lists' sizes and cut, the fragment taken per stream with who named it and the held test's reading, and the overlap; `Viewer` logs the first used report's closed records once per epoch, each with `closedAgeMs`. | Spec requirement "The first report's closed records are logged" and "The forecast says what demand it used" in `viewer-report-request-demand.test.js`, `viewer-requests-request-demand.test.js` |
| AC-9 | Adding a range to a source's arrivals gives the list `indexedArrivals` of every range added gives, entry by entry, and the same `latestArrival` finish and `plan.finish`; the forecast's verdict, times and log fields are unchanged. | Spec scenarios "Equal to the whole rebuild on generated additions", "A range of finish 0 is left out" and "A forecast with planned arrivals above the tail is unchanged" in `source-arrivals.test.js` (new) and `forecast-tail.test.js`; generated inputs from a fixed seed, no timing |
| AC-10 | The number of whole-list sorts of arrival-shaped arrays in one forecast does not depend on the number of unique tail pieces. | Spec scenario "Whole-list sorts do not grow with the tail" in `source-arrivals.test.js`: `Array.prototype.sort` counted for 0, N and 2N unique tail pieces, the three counts equal; no threshold |
| AC-11 | The cost of a forecast is in the field lines `readiness parts … start forecast <n>ms` (`services/server/ViewerRequests.js`, the `readiness parts` line) and `start forecasts in …, longest <n>ms` (`ForecastDiagnostics.note`). | Spec scenario "Cost is in the field line" in `viewer-requests-request-demand.test.js` with a recording logger, and `ForecastDiagnostics` with a fake clock |
| AC-D | `docs/browser-proxy-contract.md` (field `requestDemand`, with `cut`), `docs/logs.md` (the `closed` line and the fields of `demand`), `docs/playback-start-forecast.md`, `docs/first-frame-wait-model.md` (R5 rows, section 8.6 crosswalk, the sentence that the single link queue is an assumption), `docs/layout.md` (two new modules) describe the schedule; a `patch` changeset with a plain description, simple and as short as possible; no sentence says the tail waits for the latest near delivery. | review against the code at the merge; `check.sh changeset-format` |

## Tasks

1. [ ] Test writer (fresh, after #255 and #256 are on `main`): the test plan of
   `design.md` §9; new files `link-schedule.test.js`,
   `request-demand.test.js`, `viewer-report-request-demand.test.js`,
   `playback-readiness-demand.test.js`,
   `viewer-requests-request-demand.test.js`, helper
   `test/no-torrent/support/request-demand.js` (builds an all-released demand
   for existing fixtures); the existing fixtures migrated to pass it; tests of
   AC-1…AC-4 and AC-L marked `todo`, each failing for its AC's reason;
   mutation test on the new and changed tests. Commit
   `test(readiness): check browser demand scheduling AC-1 to AC-4 #ttv-259`.
2. [ ] Implementer (fresh, `git worktree add ../proxy-ttv-259-impl <test-sha>`):
   1. Commit A, a pure move: `scheduleTransfers` → `services/viewer/link-schedule.js`
      `scheduleLink`, same behaviour; existing tests pass.
   2. Commit B: `services/viewer/request-demand.js` (`requestDemandSnapshot`,
      `demandOfPath`, `demandJobsOf`); `Viewer.js` intake and edge logs;
      `net-report/post.js`; `ViewerRequests` `initFactsOf`/`playlistBytesOf`
      readers and the `input.requestDemand` and fingerprint.
   3. Commit C: `scheduleLink` release/dependency/`completeAfter`;
      `playback-readiness.js` job assembly, the new reasons, the tail merge,
      the `demand` result.
   4. Commit D: docs (AC-D) and the changeset.
   Each commit builds and passes the pass/fail command; no attribution lines.
3. [ ] Reviewer (single reviewer, all lenses; the diff reads a browser-reported
   value, an untrusted input: caps, types, identity, log escaping).
4. [ ] Join: rebase onto the tip, PR approved by the reviewer, CI green,
   merged by rebase; the release App publishes the proxy; the add-on carries it;
   then the server change merges (paired).

## Open items (not blockers)

1. Assumptions A1–A7 of `design.md` §11 are marked; A2 (control and media on one
   capacity) and A3 (release age basis) need Home Assistant measurements and are
   not part of the acceptance.
2. A measured size for an init that does not exist yet would lift
   `init-size-unavailable`; no source exists today (A5).

## Field amendment, 2026-12-19 (design §14; AC-5 to AC-8)

The change was released (proxy 2.108.15, server 0.67.8 and 0.67.9). The field check of
2026-12-19 found three causes of a 46-61 s unavailable forecast and four log gaps;
design §14 holds the facts and the rules. Order: the server amendment
(`request-demand-report`, design §7) merges and is released first; this one after.

1. [ ] Test writer (fresh, from the tip of `main` after the server amendment's tests):
   the AC-5 to AC-8 rows of `design.md` §9; migrate the helper
   `test/no-torrent/support/request-demand.js` (`cut` instead of `truncated`) and
   the literal reports in `support/viewer-forecast.js` and
   `viewer-forecast-parity.test.js`; migrate the tests at `request-demand.test.js`
   L110 (open twice, narrowed to media) and L118 (`truncated: true`); mark the new
   tests `todo`; mutation test the new and changed tests; commit
   `test(readiness): check the field amendment of browser demand AC-5 to AC-8 #ttv-259`.
2. [ ] Implementer (fresh, from the test commit): `services/viewer/request-demand.js`
   (`requestDemandSnapshot` `cut`, `loaderFragmentOf`, `demandJobsOf` rules of §5,
   `summary.report`/`overlap`), `services/viewer/playback-readiness.js`
   (the loop's skip below the page's fragment, the fragment taken from the page's loader (`loader`, `heldTestPieceOf`),
   `heldTestIndex`, `heldShortBySeconds`, `demand.required`/`report`/`overlap`),
   `services/viewer/Viewer.js` (edge memory, first report's closed records,
   `closedAgeMs`), `services/server/ViewerRequests.js` (the demand fingerprint),
   the docs of AC-D, a `patch` changeset.
3. [ ] Reviewer (single reviewer, all lenses; the report is untrusted input).
4. [ ] Join as above; then a field check on the Home Assistant host reads
   `demand.required` for A8 and `demand.report` for D1 (`ha-field-check`).

## Perf amendment, 2026-12-19 (design §15; AC-9 to AC-11)

A forecast took 4-7 s on the Home Assistant host and the watchdog restarted the add-on;
the cause is the whole rebuild of a source's arrivals for each tail piece that sorts
before an arrival already indexed (design §15). Branch `fix/ttv-259-arrival-index`,
worktree `proxy-ttv-259-perf`; independent of the amendment above.

1. [ ] Test writer (fresh, from the spec commit): `test/no-torrent/source-arrivals.test.js`
   (AC-9 generated additions against `indexedArrivals` with a fixed seed, AC-10 the sort
   counter) and the AC-9 forecast case and AC-11 line check in the files the table names;
   expected values for the forecast case recorded from `fcac96b1`; tests marked `todo`;
   mutation test the new tests; commit `test(forecast): check the arrival index AC-9 to AC-11 #ttv-259`.
2. [ ] Implementer (fresh, from the test commit): `services/viewer/playback-readiness.js`
   only: `withArrival(arrivals, range)` puts the range at its sorted place by binary search
   and repairs `maximumEnd`; both callers (near window, tail) lose the third argument;
   `withArrival`, `indexedArrivals`, `latestArrival` exported; a `patch` changeset. One commit,
   pass/fail command of this file for the test files named above.
3. [ ] Reviewer (single reviewer, all lenses).
4. [ ] Join as above; a field check on the Home Assistant host reads `start forecast <n>ms`
   of a film with a tail (`ha-field-check`).
