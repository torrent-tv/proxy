# Design: the page's other traffic is not in the forecast's input

## Principle

The rule of forecast-state's design, "The forecast's inputs: the read rule", stands and is applied to the one place it did not reach: a leaf of
the forecast's input is a mark only if the forecast reads it and it is a fact of the viewing; what is not a mark is not read. The first rule
took the input as given and listed noise out of it. An open request the forecast reads as a job is demand of the link and a mark, whatever
it is. What the forecast has no use for is taken out of the input before it reads it, so that the marks and the forecast see the same thing,
and a kept result is exactly what a fresh run would give: no job is silently ignored by one and counted by the other.

What stays and what goes is not chosen here. torrent-tv/meta#259 (closed as met), acceptance criterion 3, requires «Both init alternatives and
manifest/control competition have explicit dependencies and capacity accounting» and «Model init, playlist, media and control/probe work on
their actual shared path»: the open `init`, `playlist`, `media`, `control` and `probe` requests are therefore jobs and marks, and this change
does NOT supersede that criterion. The criterion names no `other` request: the page's log posts (`POST /api/client-logs`) are what goes.

## Facts the design rests on (proxy `071d916b`)

1. The page's `requestDemand.report` is validated where it enters (`requestDemandSnapshot`, `request-demand.js:101`: id is method, path and
   attempt, lengths, caps of 64 entries, `cut` stated) and stored by the viewer, with the lines that log it (`Viewer.js:744-791`,
   `sayRequestDemandEdges`).
2. `ViewerRequests` copies the stored report into `input.requestDemand.report` unchanged (`ViewerRequests.js:1371-1375`); `forecastMarks(input)`
   (`stored-forecast.js`) then compares every leaf no `NOISE_RULES` entry covers.
3. The forecast reads the report in two places: `loaderFragmentOf` (`playback-readiness.js:490`, `request-demand.js:226`) reads the open
   `media` requests and the streams; `demandJobsOf` (`playback-readiness.js:800`, `request-demand.js:333`) reads the rest.
4. The kind of a request is `demandOfPath(path, outputs)` (`request-demand.js:147`), a pure function of the path and the outputs' session
   ids and file grammar: `/api/link-probe` is `probe`; `/api/transcode-sessions/<id>/progress|seek|net-report|release|fragment-far`
   (`CONTROL_ROUTES`, `:33`) and a file `warm` are `control`; a file of an output named by the grammar is `media`, `init` or `playlist`;
   everything else is `other` (`/api/client-logs` is `other`). It is `null` only for a path that is not absolute, which the intake already
   refuses (`PATH_PATTERN`, `:31`), so the kind can always be told for a validated report; the sizing code reads `null` as `other`
   (`path?.kind ?? "other"`, `:504`).
5. What `demandJobsOf` reads of the open and closed lists:
   - `cut.open > 0` and `cut.identity` make the demand unavailable (`:347-348`); `capture.epoch !== report.epoch` too (`:349`).
   - Every id in `open` and `closed` is put in one set; a repeat is `duplicate-id` (`:350-354`).
   - Two open requests of one route are `open-route-twice` unless the kind is `control`, `probe` or `other` (`:361-373`); `summary.overlap`
     lists the routes open more than once (`:374`).
   - A stream's next fragment is claimed by its own open `media` request, the init or playlist by theirs (`:432-500`).
   - Every open request not claimed is a competing job (`:501-543`). Its size is read by kind: `media` of a known track from the playlist's
     segment (`:510-514`), `init` from the output's init bytes (`:515`), `playlist` from the playlist bytes (`:517`), `probe` from its `bytes`
     query (`:519`). Every other case reaches the final branch (`:521-527`), which reads the newest completed closed request of the same
     method, path without its query and kind, by the smallest `closedAgeMs`: the kinds that reach it are `control`, `other` (also the `null`
     kind) and `media` whose path names no track of the forecast (a session that is none of the outputs). A size it cannot get is
     `competing-demand-size-unavailable`, naming `closedCut` when `cut.closed > 0` (`:535`).
   - `summary.report` counts both lists and states `cut` (`:344`); `summary.jobs.open` is `open.length` (`:546`).
   So a closed request is read only to size an unclaimed open request that reaches the final branch, and nowhere else.
6. The field check (`proxy-window.log`, consumer `610fcefd-…`): 9 requests in 31 s; the five logged answers have `demand.report` open 7, 1,
   1, 5, 6, closed 10, 22, 32, 34, 39. `demand.overlap` (it lists only routes open more than once) names `POST /api/client-logs` (kind
   `other`, 2 open) in 3 of the five answers (lines 5751, 6160, 6321) and `POST /api/transcode-sessions/<id>/net-report` (kind `control`, 2
   open) in 1 (6321). The kinds of the other open requests are not in the log. `delaySeconds` is 2665.4, 5283.2, 43.608, 43.608, 35.636 and
   the reason is `minimum-safe-delay` in all five. In 6036 to 6160 the answer is equal to the last digit while the open count goes 1 to 5; it
   is bound by the delivery of the film's tail, so it would not show a competing job in any case: this pair shows the kept result was
   possible, not that no open request moves an answer, and the log cannot say whether this pair would have been served after the cut (the
   three other requests that opened are of unknown kind).

## The rule: what is cut out, and where

`request-demand.js` gains a pure function, `forecastReportOf(report, outputs)`: values in, a new report out, nothing read from a clock or a
viewer, the stored report not changed. It returns the report as the forecast reads it:

1. A report that is not `available: true` is returned as it is.
2. `open` keeps every request whose kind (`demandOfPath(request.path, outputs)`) is not `other`: `media`, `init`, `playlist`, `probe` and
   `control`. An `other` request is removed. A request whose kind cannot be told (`null`) stays, so it stays a mark; the forecast reads it as
   `other` (fact 4) and answers `request-demand-invalid`, never kept.
3. `closed` keeps, for each retained open request that reaches the final sizing branch (kind `control`, or `media` with no track of the
   forecast), the one completed request of the same method, path without its query and kind that the sizing picks (the smallest
   `closedAgeMs`), and no other. The selection is one function, called by `forecastReportOf` and by `demandJobsOf`, so the two cannot differ:
   the unavailable outcome of an open `control` request is the same with and without the cut, and the cut cannot make
   `competing-demand-size-unavailable` more frequent, because the twin the sizing would have taken is kept. In a real report `closed` holds
   one entry per open `control` request's route, and none when none is open.
4. `epoch`, `forwardLimitSeconds`, `streams` and `cut` are unchanged; `snapshotAt` is unchanged and stays a noise leaf.

`ViewerRequests` calls it where it builds `input.requestDemand`, with the same `outputs` it puts there. Nothing else calls it. The forecast
(`loaderFragmentOf`, `demandJobsOf`) is not told what was cut: they read what the input holds.

`demandJobsOf` keeps the sizing of `control` and of `media` of an unknown track. It loses the sizing of `other`: an open `other` request
(or a `null` kind) that reaches it is answered `request-demand-invalid` with detail `other-in-report` and its `id`, so a request is not read
as a job by one path and cut by another, and an uncut report says so and is not sized. `open-route-twice` allows two open requests of one
route for `control` and `probe` only.

### How the marks stay pure and append-only

`forecastMarks` does not learn kinds. The cut is already made when it reads the input, so the leaf table stays the table of leaves; the new
function is the only code that knows kinds, and it needs the outputs only for the same `demandOfPath` the forecast uses. The marks of a kept
result are the leaves of an input that was cut the same way, so two requests are compared on equal terms.

The leaves of the entries that stay keep the rules of forecast-state (`open[].attempt` not read, `releasedAgeMs` age, `receivedBytes`
progress, `closed[].closedAgeMs` age, `closed[].attempt`, `.link`, `.releasedAgeMs` not read). `open[]` as a list is a mark: a retained open
request that comes or goes ends the result, which is what the forecast computes (a fragment's own request is its release fact; a probe or a
control request is a job). So the page's net report, which is `control`, still ends a kept result when it appears or leaves, by #259's
criterion 3. A closed twin that is replaced by a newer one is a changed mark, `closed[].id` included, even when the bytes are equal: the
leaves the forecast reads of it are its route, outcome and `receivedBytes`, and the id is read by the repeat check (`:350-354`), so it stays a
mark by the rule that a leaf in no class is a mark. The field run counts these endings by name (`requestDemand.report.closed[]`).

### The one leaf of the list cap

The page's lists are capped at 64 entries (`MAX_ENTRIES`, `request-demand.js:16`) and `cut.closed` counts what it left out. In the field
check `closed` was at 39 after 31 s. Once the cap is reached `cut.closed` rises with every finished request. It is read once, to word the
detail `closedCut` of `competing-demand-size-unavailable` (`request-demand.js:535`), which is an unavailable answer with no stated wait and
never kept, and it is echoed in the answer's evidence `demand.report.cut`. It decides no `ready`, `delaySeconds` or `reason` of a kept answer,
so by the read rule it is noise: a `not-read` entry `requestDemand.report.cut.closed`. `cut.open` and `cut.identity` stay marks: they make
the demand unavailable.

## What the answer and the logs show now

- `demand.report` is `{ open, closed, cut }` with `open` the retained open requests (media, init, playlist, probe, control), `closed` the
  retained twins (one per open `control` request's route, and for an unknown-track `media`), and `demand.jobs.open` is the same `open`;
  `demand.overlap` still lists `control` and `probe` routes open more than once and no longer `other`.
- The `playback readiness` line is written again when its fingerprint changes (`requestDemandFingerprint`, `ViewerRequests.js:81`, over
  `input.requestDemand.report`): after the cut a change of the page's `other` requests alone no longer rewrites it; a `control` request
  coming or going still does.
- The `request demand … opened/closed` lines (`Viewer.js`) still log every request of the stored report, `other` included: they are the
  record of what the page asked, not of what the forecast read.
- `competing-demand-size-unavailable` is said, as before, for an unclaimed open `control`, `media`, `init`, `playlist` or `probe` request whose
  size cannot be had. For `other` there is no reason that replaces it: it is not read, so no size is missing; an uncut one is
  `other-in-report`. No test or document outside "Tests the change turns" (`tasks.md`) depends on the reason for `other`.
- A served answer carries `demand` of the run that made it, as it carries every field of it; the counts are evidence and the kept result
  is true of `ready`, `delaySeconds` and `reason`.

## Validation: before the cut, or after

The shape of every raw entry is validated at the intake, before the viewer stores it (`requestDemandSnapshot`: id grammar, caps, `cut`), and
that stays: it runs on the raw report, the cut after it. What `demandJobsOf` checks across entries is read on what it is given: the repeat
of an id and `open-route-twice` look at the retained entries only, and `cut.open`, `cut.identity` and the epoch are leaves that stay. A repeat
confined to an `other` entry or to a closed request nothing is sized from no longer makes the demand invalid, because no result depends on
those entries; the page's own admission of a repeat, `cut.identity`, stays a mark. This departs from the reading that all checks stay on the
raw report; it follows from the principle (an unread entry cannot change an answer) and is one line to reverse (the repeat check in
`forecastReportOf`) if the owner wants a contradiction in unread entries to make the demand invalid.

## The ended line of a kept result

Today `keptStillTrue` says nothing for a kept result that served none (`ViewerRequests.js:1402`, `kept?.served > 0`), and names only the
top-level field of the marks (`changedMark`, `stored-forecast.js:206`: `requestDemand`, `tracks`, `sources`). A field run that counts
endings by mark needs the leaf and needs the endings of the results that served nothing, which are the field's case.

- When a request finds a kept result untrue (marks, wait or action), the line `forecast kept <session> consumer=<id>: ended after <n>ms and
  <k> request(s) answered from it; <cause>` is written once for that kept result, `k` being 0 when it served none. The result carries a
  flag that it was said, because a request that then computes may fail and leave the result in place to be compared again
  (`endForecast`); a second request must not repeat the line. A finished run replaces or clears the result, as now.
- A result that ends with its viewer or output (`servicesEnding`) is still said only if it served a request: no request depended on one
  that served none, so there is nothing to count.
- `<name>` of `a mark changed: <name>` is the path of the first leaf of the marks that differs, in the notation of the noise table and of
  `leavesOf` in the tests (`[]` for an array entry): `bufferedAheadSeconds`, `positionSeconds`, `requestDemand.report.open[]` for a list that
  gained or lost an entry, `requestDemand.report.streams.video.state`, `tracks[].made.ready`, or `subtitles`. Where a list changed length the
  list is named, not an entry, so a count by name is a count by kind of change.
- This is an edge log of a state change (forecast-state, "Logging"); the lines are at most one per kept result, and a result is made by a run
  that already writes its `readiness parts` line. `docs/logs.md` "Forecast run lines" says that a `forecast kept` line with `0 request(s)`
  is a result no request used.

## What it costs, and the way back

- The forecast no longer sees the page's log posts (`other`) as competing jobs. Their size is the response bytes of a small request (a 204
  is 0 bytes: the forecast already counted it as a known size) against fragments of millions of bytes, so the effect is small; this is an
  assumption, not a measurement: the logged answers do not show it (item 6 above) and the logs carry no job sizes. This is a change of how
  the forecast treats `other` only; #259's criterion 3 is kept as it is. The way back is to remove the call in `ViewerRequests` and the guard
  in `demandJobsOf`; the state is memory only.
- A start that was `competing-demand-size-unavailable` only because an `other` request had no completed twin is now forecast. That is the
  removed failure, not a loosened one: the size of a log post is no fact about the viewing.
- The kept result still ends when a net report (`control`) opens or closes, or its twin is replaced; how often this happens in a cold start is
  the field run's measurement (AC-11), not an assumption.

## Rejected

1. Listing the `other` requests as noise: a noise leaf must not change the answer, and a competing job does; the kept result would not be
   what a fresh run gives.
2. Cutting `control` too: it models the manifest and control competition #259's criterion 3 requires; a net report that opens or closes is a
   change of the demand the forecast reads.
3. A tolerance on the stated wait, or an age after which the kept result is dropped: a chosen number (owner's rule: no magic number).
4. Cutting inside `demandJobsOf`: the marks are taken from the input, so they would still see what is cut.
5. Keeping every closed request: they are read only as twins of an open request that reaches the final sizing branch; the rest would end the
   result for nothing.

## Assumptions to confirm in the field run

1. The `other` jobs do not move an answer by more than the forecast's own steady difference between two runs. Confirmed or not by the cold
   start of task 3.2: its `readiness parts` lines and the endings by mark.
2. A cold start has an answer that stays still for more than one poll, and its `control` requests do not end it at every request. The warm
   start of the field check does not show either (1 of 4 pairs unchanged; the kinds of its other open requests are not in the log).
3. The page's `client-logs` post is kind `other` on every page version (`demandOfPath`, `:147`): read from the grammar, and tested by path.
