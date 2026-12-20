# Proposal: The proxy keeps the start forecast's state: the run in progress and the finished result

Issue: torrent-tv/meta#539. Design: `design.md` beside this file. Code anchors are proxy `bdd34676`
(main, 2026-12-20; the earlier anchors of this change were read at `394ed4a8` and are unchanged in the lines named);
the page's are `torrent-tv/server` `origin/main` bf8d405. The change also has a paired server change,
`openspec/changes/proxy-advice-replaces-keepalive` in `torrent-tv/server`.

## Why

Owner decision, 2026-12-20, verbatim: «дорогого расчета в процессе быть НЕ ДОЛЖНО. лишних зарпосов в процессе быть
НЕ ДОЛЖНО.» and «Это все в скоупе текущей задачи». Beside the two decisions below, the scope is therefore: no start
forecast and no other work of a progress request while the viewer plays or has paused, and no 30 s progress request of
the page in playback or pause.

Owner decision, 2026-12-19, in chat, verbatim: «начался расчет прогноза - пока он идет говорим
серверу ждать. Не нужно начинать на каждый вопрос по новой, у нас [...] есть состояние!».

Owner decision, 2026-12-20, verbatim: «Прокси хранит готовый результат. Он отдаёт его следующим
запросам, пока результат верен, и считает заново, только когда тот устарел. — это звучит вполне
разумно, так и нужно сделать.» The state belongs to the layer that holds one viewing, which is
`ViewerPlaybackState`.

How it works now, each step read in code:

1. The page asks `GET /api/transcode-sessions/:id/progress` (route `routes/api/transcode-sessions/progress/get.js`).
   Four loops of the page send it: the start wait every 1.5 s, and at once after an answer that took
   longer (`loading.js:5549`, `lastProgressFetchAt` is set before the request is awaited); a poll every 1 s
   while the first segment is made (`loading.js:5744`); the seek hold (`loading.js:1326`, asks again after
   `nextSeekHoldAsk`, `picture-holds.js:87`); and the keepalive every 30 s, sent by `setInterval`
   without waiting for the earlier one (`torrent-session.js:16`, `:576`).
2. `ViewerRequests.getSessionProgress` (`services/server/ViewerRequests.js:806`) awaits `#playbackReadinessFor`
   (`:851`, defined `:947`) on every request. Nothing says that a run is in progress for this viewer's
   output, and nothing keeps the answer of the run that ended.
3. A run reads the viewer's last report (`viewer.linkReading()`, `:959`), takes the viewer's shared per-output
   measurements (`rateState`, `:966`) and adds the report's link sample (`:978`), awaits the torrent thread's
   file statistics per source (`:1036`), adds the source rate readings after it (`:1071`), and then reads the
   shared measurements again (`measurement.link.snapshot()`, `:1226`). A second request that overlaps the
   awaits writes the same measurements between those two reads, so a reading that arrived after the first
   run began enters it, which the issue's Goal rules out («Readings that arrive meanwhile go into the next
   computation»).
4. The forecast, `predictPlaybackReadiness` (`services/viewer/playback-readiness.js:281`), is a synchronous
   function, called without `await` (`ViewerRequests.js:1234`). While it runs the proxy's one thread serves
   nothing else. Measured in the `v2.108.19` window (`meta-259-field-20261219T145748Z-v2.108.19/proxy-window.log`):
   44 runs in 253 s, `start forecast` 51 to 7,023 ms, 192.8 s in all (76% of the window).
5. Measured in the copied logs (`/Users/silentimp/Work/torrent-tv/logs/`): of 12,142 `readiness parts` lines,
   189 (1.6%) overlap another run of the same session and consumer, and 82 of the 391 that took 1 s or more
   (21%). In the `v2.108.19` window 2 of 44 overlap; the other 42 follow one another at the page's cadence,
   so removing overlaps alone removes almost no work there.
6. torrent-tv/meta#197 records why a finished result is not reused today: «Recomputing only on an input change
   was dropped in #185 because every poll adds a download-rate reading, so the inputs differ on every
   poll». The inputs the page's wait does not depend on (a rate reading) and the inputs it does (a segment
   arriving) are told apart in `design.md`, "What a result is true of".

Root cause: the start forecast has no state. The code that answers a request holds no record that a run is
in progress and none of the result of the last one, so it starts a run for every request.

## What changes

- `ViewerPlaybackState` (`services/viewer/ViewerPlaybackState.js`) keeps, for each viewer's output, one of
  three states: idle, a run in progress, or a finished result with the marks it is true of. It is dropped
  with the viewer or the output, as the state beside it is.
- A request that finds a run in progress is told to wait (`reason: "forecast-running"`), reads no statistics
  and calls no forecast; a reading that arrives meanwhile enters the next run.
- A request that finds a finished result that is still true is answered with it: it reads the statistics and
  adds its readings as every request does, and does not call the synchronous forecast. A request that finds a
  result that is no longer true begins a run.
- "Still true" is derived, not chosen: a result is kept only if it said "not ready" with a stated wait;
  it stays true while the inputs that decide it have not changed and the wait the forecast itself stated has
  not passed. No age, no threshold (`design.md`, "What a result is true of").
- A `ready: true` result is never kept, so a kept result can never authorise playback.
- The forecast runs only in the phase the viewer states as waiting (start, seek landing, stall); a viewer that
  plays or has paused is answered the cheap fields and `reason: "viewer-not-waiting"`, and the proxy reads no
  statistics, adds no readings and calls no forecast for it (`design.md`, "When the forecast runs").
- The page's 30 s keepalive progress request is replaced by two proxy-to-page messages, `viewing-advice` (the four fields
  the page reads from it: `requestedHeight`, `requestedUrgent`, `minimumBufferSeconds`, `servingVerdict`) and
  `session-gone`, sent on change; the page-side change is in the paired server change (`design.md`, "The 30 s progress
  request of the page and its replacement"; "The two repositories and the order").
- No figure of the proxy's room leaves the proxy (owner, 2026-12-20): `storageBytes`, `cushionBytes` and the `tail` stock are removed from
  the progress answer. A wait whose start stock does not fit the room (start, seek hold, stall wait) is refused with the existing `no-capacity` (`409`, no figure, no
  storage word); the proxy keeps the viewer until the page, which moves it to another proxy by its recovery ladder, releases it. The forecast still computes with the figures (`design.md`, "No figure of the proxy's room leaves the proxy").
- Log lines at the edges of a wait and of a stored result's service; the contract, wait-model, forecast,
  layout and log documents say it.

## Out of scope

- Making a run faster, moving it off the main thread, and the 120 s horizon (torrent-tv/meta#197, first
  point). This change is meta#197's second point only.
- A page change in THIS repository: the page's part is the paired server change. The answer shape the page already
  reads carries every state of the forecast (`design.md`, "The answers").
- The net report every 1.5 s, which carries the phase; removing `OutputCatalog.touch` (no reader, `design.md`).
- The add-on watchdog (fixed in proxy#113).

## Limits, said first

- The replay of the logged answers (`design.md`, "Measurements") shows the rule never serves a not-ready
  result where the next logged answer was ready (0 of 251 served pairs). It cannot show how many runs are
  skipped in the field: the log writes a `playback readiness` line only when the reason, the unavailable
  input, the browser evidence or the demand changed, so the runs between two lines are not in it. That
  count is measured on the Home Assistant host (AC-19).
- Answers whose forecast states no wait (`delaySeconds: null`, 901 of the 2,028 logged not-ready answers)
  are never kept, and every `ready: true` answer is computed anew; those requests run as now.
