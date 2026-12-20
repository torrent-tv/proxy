# Proposal: the finished start forecast is kept across the page's own report and log posts

Issue: torrent-tv/meta#539 (a follow-up inside it; the merged change is `openspec/changes/archive/2026-12-20-forecast-state/`, its
synced spec `openspec/specs/playback-start-forecast/spec.md`). Code anchors are proxy `071d916b` (`origin/main`, 2026-12-20).

## Why

The owner's decision of #539 is that the proxy keeps the finished start forecast and serves it to the later requests while it is still
true («Прокси хранит готовый результат. Он отдаёт его следующим запросам, пока результат верен, и считает заново, только когда тот
устарел»). The Home Assistant field check of proxy 2.108.39 shows it does not: film `The Cat Returns.mkv`, warm start, consumer
`610fcefd-…`, 9 progress requests from 18:27:46 to 18:28:18 (Europe/Amsterdam), 9 `readiness parts` lines, none with `start forecast 0ms (kept)`,
no `forecast kept` line (`/Users/silentimp/Work/torrent-tv/logs/meta539-ha-field-20261220T1825Z/proxy-window.log`). Five of the answers
were logged with a stated wait (`minimum-safe-delay`, lines 5751, 5925, 6036, 6160, 6321), so five were keepable; the next request
computed afresh each time.

How it works now, each step read in code:

1. The page's net report carries `requestDemand.report`: its `open` requests and its recently `closed` ones
   (`services/viewer/request-demand.js:101`). Between two reports the lists change by the page's own requests: `POST /api/client-logs`
   (kind `other`) and `POST /api/transcode-sessions/<id>/net-report` (kind `control`) open and close all the time. In the five answers the
   open count is 7, 1, 1, 5, 6 and the closed count 10, 22, 32, 34, 39 (`demand.report`); `demand.overlap`, which lists only routes open more
   than once, names `client-logs` in 3 of the five answers and `net-report` in 1.
2. `ViewerRequests` puts the viewer's stored report into the forecast's input unchanged (`ViewerRequests.js:1371-1375`).
3. The marks of a kept result are the leaves of that input that no noise rule names (`forecastMarks`, `stored-forecast.js`). The noise
   table names the open request's `attempt`, `releasedAgeMs`, `receivedBytes` and the closed request's age and link, but not the entries
   themselves, so an open request that comes or goes, and a closed request that is added, is a mark that changed: the kept result ends.
4. What the forecast reads of those entries (`request-demand.js`): every open request the page's loader does not claim is a job of the
   schedule that competes for the link (`:501-543`). An open `media`, `init`, `playlist` or `probe` request is sized from the proxy's own
   facts (`:510-520`); an open `control` or `other` request, and a `media` request of a session that is none of the forecast's outputs, is
   sized from the newest completed closed request of its route and kind (`:521-527`). A closed request is read nowhere else.

So a closed request that sizes no open request is not read, and an open `other` request is read as a competing job; both change between any
two requests, and neither is a fact of the viewing the owner's decision keeps the result true of. That is the defect.

torrent-tv/meta#259 (closed as met), acceptance criterion 3, requires init, playlist, media and control/probe work to be modelled on their
shared path with capacity accounting. The open `control` and `probe` requests are therefore demand of the link and stay jobs and marks: a net
report that opens or closes still ends a kept result. This change does not supersede that criterion.

Root cause: the kept result's marks are taken from the forecast's input, and the input holds entries the forecast does not read (the closed
requests that size nothing) or reads as a job although no part of its answer for the viewing depends on a log post (`other`). In the pair 6036
to 6160 the open count went from 1 to 5 and `delaySeconds` stayed 43.60823320436975.

## What changes

- The input of the forecast no longer holds the open requests of kind `other`, and holds of the closed requests only the ones the forecast
  sizes an open request from (the newest completed request of its route and kind, for an open `control` request and for a `media` request of
  a session that is none of the outputs). They are cut out where the input is built (`ViewerRequests`) by a pure function of
  `request-demand.js`, which calls the forecast's own selection of the twin. The page's report as stored, and the `request demand` lines that
  log it, stay as they are. One principle: what the forecast reads is a mark, and what is not a mark is not read. A kept result is then
  exactly what a fresh run would give.
- Open `media`, `init`, `playlist`, `probe` and `control` requests stay in the input and stay marks. An open request whose kind cannot be
  told stays.
- The forecast stops making jobs of `other` requests; an uncut one is `request-demand-invalid` (`other-in-report`). `control` sizing and
  `competing-demand-size-unavailable` for a `control` request are unchanged, and the cut cannot make it more frequent: the twin is kept.
- `demand.report`, `demand.jobs.open` and `demand.overlap` of the answer, and the lines that carry them, count what the forecast reads.
- `requestDemand.report.cut.closed` becomes a noise leaf (not read for the kept answer), so a long wait that passes the page's list cap
  does not end the kept result at every finished request.
- A kept result that a request finds untrue is logged when it ends also when it served no request, with the path of the first differing
  mark, so the field run counts the endings by mark.
- Documents: `docs/logs.md`, `docs/playback-start-forecast.md`; a changeset.

No figure of the proxy's room leaves the proxy, no tolerance is put on the stated wait, no number is chosen, and the page's reserve rules
are unchanged. No page change and no server change.

## Honest expectation

In the warm start of the field check only 1 of the 4 consecutive logged pairs had an unchanged answer (6036 to 6160); the others changed
for facts of the viewing (the loader's fragment, the tail). The log cannot say whether that pair would be served after this change: of its
open count 1 to 5, two are `client-logs` (named by `demand.overlap`), and the kinds of the other three are not in the log (a net report would
still end the result). The 30 to 64 percent of forecast-state's replay came from long cold-start waits. So this change removes the endings
caused by `other` requests and by closed requests; it does not remove the endings by `control` and `media` demand. The share is measured on a
cold start (see `tasks.md`, task 3.2).
