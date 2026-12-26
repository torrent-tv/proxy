# Proposal: keep every link reading

Issue: torrent-tv/meta#263 (parent torrent-tv/meta#185).

## Why

The start forecast prices every transfer still to come at the rate of one reading of the viewer's link, the newest one.
That reading can be a 169 KB piece of sound that crossed in 29 ms, while a 14.7 MB piece of the picture finished just
before it took 13.6 s. The proxy then says the film can start, and the picture stops (`design.md`, section 1). The
page already reports every fragment it loaded and the bytes of every request still open. The proxy does not use them for
the link.

## What changes

- The proxy keeps each viewer's media transfers: when each was on the link and how many bytes it brought, from every page
  report, not only from those a forecast happens to read. A transfer still open counts with the bytes seen arriving.
- The forecast prices the next bytes by the time the same number of bytes took last: it goes back over the time the link was
  busy until it has that many. Transfers side by side share one stretch of time, so none is counted twice.
- Until the first media transfer is known, the newest link sample is used as before.
- The support of the completion takes the transfers that finished in each of its windows.
- The `playback readiness` line says what the price was made from (`linkReplay`).
- A wait is no longer counted for the link once the page holds all it asks for before playback: no byte would come
  (`design.md`, section 8). A start held for the link alone ends then at the latest.
- The open transfers of one page reporter are never joined with those of the next.

## Impact

- Code: new `services/viewer/link-transfers.js`; `services/viewer/Viewer.js`, `playback-readiness.js`, `link-schedule.js`,
  `completion-support.js`, `stored-forecast.js`, `services/server/ViewerRequests.js`.
- The page does not change: its report already has every field (`design.md`, section 5).
- Specifications: `playback-start-forecast`, `playback-readiness`.
- Docs: `docs/playback-start-forecast.md`, `docs/logs.md`, `docs/layout.md`.
