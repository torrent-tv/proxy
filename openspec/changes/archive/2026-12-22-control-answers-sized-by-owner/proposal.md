# Proposal: the proxy sizes the control answers it writes, and no longer asks the page for them

Issue: torrent-tv/meta#239, field check of 2026-12-22 (AC-9, round 3). Diagnosis: meta
`research/diagnosis-ttv239-ac9-round3-2026-12-22.md` (fact F2.2, analysis A2.2). Code anchors are proxy `origin/main`
080e1e5c. No paired server change.

## Why

Field check of 2026-12-22 (proxy 2.108.54): three `playback readiness` lines after the encode-rate line say
`delaySeconds: null`, reason `competing-demand-size-unavailable`: 11:33:55.457 (`POST .../seek #1`, kind `control`),
11:33:55.764 (`GET .../progress?generation=1 #1`, kind `control`) and 11:44:07.660 (`POST .../seek #1`). The page showed
"Required playback measurements are unavailable" meanwhile.

The size of an open control request is today read from the page's `closed` list: the newest completed request of the same
method, path and kind (`newestCompletedTwin`, `services/viewer/request-demand.js:200-205`, used at `:588-596`). The page
keeps closed requests 30 s (server `public/domain/fragment-service.js:5`). The `closed` list held no twin, in two ways:

1. A first `/seek` of a session has no earlier `/seek` (both seeks of the window are `#1`).
2. The progress route was not read for 68 s of playback before the seek (client log 1: last read 11:32:47.425, seek
   11:33:55.068; client log 2: 11:42:59.448 and 11:44:07.363), so no completed progress request was in the 30 s.

The proxy writes those answers. `seek`, `net-report` and `fragment-far` answer 204, with no body
(`routes/api/transcode-sessions/seek/post.js:61`, `net-report/post.js:182`, `fragment-far/post.js:59`); the progress
answer is a JSON body the proxy builds (`progress/get.js:46`). The proxy asks the page for a fact the proxy owns, and the
page's copy is missing when it is needed. One owner: the proxy.

## What changes

- `services/viewer/request-demand.js`: in the competing-demand sizing (`demandJobsOf`), an open control request of the
  route `seek`, `net-report` or `fragment-far` is 0 bytes; of the route `progress`, the bytes of the proxy's latest
  progress answer to this consumer, taken from a new input `controlAnswerBytes`; with none, the reason stays
  `competing-demand-size-unavailable`. Control routes the proxy does not size (`release`, `warm`) keep the twin read.
- `forecastReportOf` keeps a closed twin only for the requests that are still sized from it.
- `services/viewer/Viewer.js` keeps the size of the latest progress answer; `routes/api/transcode-sessions/progress/get.js`
  writes it when it answers, through `ViewerRequests`; `ViewerRequests` passes it as
  `requestDemand.controlAnswerBytes`.
- `services/viewer/stored-forecast.js`: the new leaf is listed as noise of class `progress`.
- Documentation, and a changeset (`fix`).

## Out of scope

- `release`: the route answers `{ ok: true }` (`release/post.js:40`), not 204 (the diagnosis lists it with the 204
  routes; the code says otherwise, and the comment at `request-demand.js:591` says the same wrong thing: corrected here).
  It is sent when a session is released, not during playback, and appears in no null line of the field window; it keeps
  the twin read.
- Why the page keeps closed requests 30 s and polls no progress while playing: unchanged.
