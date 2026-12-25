# Proposal: The first required fragments get a completion support from service measured together

Issue: torrent-tv/meta#263 (this change), parent torrent-tv/meta#185.
Audit: meta `research/forecast-atomic-audit-2026-10-24-ttv185.md`, sections 5-7.

## Why

`completionPointUnderRelativeLoss` (`services/viewer/playback-readiness.js:66`)
chooses a point from a completion-time distribution. It has no caller: nothing
supplies a distribution. The forecast reads every service at one rate and gives
one time, so nothing says how far that time moves when the measured services
move. A distribution made up for the purpose (a chosen family, services drawn
independently of each other, a fit to completed waits) is forbidden by the
audit, section 6.

The proxy already measures the services piece by piece. What it does not keep
is which measurements of different services belong to the same stretch of time:
the encoder and the download are timed on the proxy's clock, the link and the
page's processing on the page's, and the two clocks are never compared.

## What changes

1. The proxy keeps, for each viewer and output, when each page report it read
   was made (page clock) and received (proxy clock). A report is one event
   that both clocks saw, so it cuts both histories at the same place. The
   stretch between two reports is a joint window.
2. The forecast names the services the completion of the first required
   fragments rests on: delivery, page processing, encoding, download,
   and those no owner keeps observations of (the price of an encoder outside
   its measured running set, a run's opening, an input copy, a planned piece
   arrival).
3. For each joint window in which every one of those services finished a
   measured piece of work, the same forecast function runs again with the
   rates of that window. It stops after the first required fragments: every
   schedule is made whole, and what only the rest of the film needs is not
   computed. Each window is one scenario of equal probability;
   the completions are the support, and the existing point rule reads it.
4. When a service has no such observation, the answer is that service and its
   resource by name, with the reason, and no number.
5. The `completion support` log line says the support, the point, its
   uncertainty or the unsupported services. The request does not wait for its
   scenarios and no answer to the page carries it; when no scenario runs, the
   line can be written before the answer leaves.
6. The scenarios run on the event loop that delivers the media, so their number
   is bounded: an action's next support runs only with at least twice the
   windows of its last one.
7. The forecast looks for the next fragment a stream lacks without placing the
   whole tail in exact time, so every run of it is shorter, with the same
   answer.

## Impact

- Capability `playback-readiness`: requirements added.
- Code: `services/viewer/completion-support.js` (new), `playback-readiness.js`,
  `resource-schedule.js`, `link-schedule.js`, `ViewerPlaybackState.js`, `Viewer.js`,
  `services/server/ViewerRequests.js`, `services/server/wire-outputs.js`.
- Docs: `docs/first-frame-wait-model.md` section 7, `docs/playback-start-forecast.md`,
  `docs/layout.md`.
- No change of the contract with the page, of the server, the add-on or infra.
- `delaySeconds`, `ready` and `reason` are computed as before.
