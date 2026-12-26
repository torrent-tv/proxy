# Proposal: place pieces on the page's clock

Issue: torrent-tv/meta#263 (parent torrent-tv/meta#185).

## Why

A seek that lands exactly on a cut ended in the error "Prepared media contains a timestamp gap" though the film has no hole (Home Assistant, 2026-12-26, proxy 2.111.3, seek to 5000 s).
The proxy places pieces later than the page does, by the delay the shared init states: 42 ms for that film's picture, 21 ms for its sound.

## What changes

- A piece is placed at its own presentation time plus the offset the page states. The shared init no longer takes part.
- The `playback readiness` line says for each track where the proxy and where the page place the end of the same piece.

## Impact

- Code: `services/encode/segment-formats/mp4-boxes.js`, `fmp4.js`, `index.js`, `services/viewer/OutputForecastGeometry.js`, a new `services/viewer/track-clock.js`, `services/server/ViewerRequests.js`.
- Specification: new `media-clock`. Docs: `docs/playback-start-forecast.md`, `docs/logs.md`.
- The page and its report do not change.
