# Proposal: date a piece by its own run

Issue: torrent-tv/meta#263 (parent torrent-tv/meta#185).

## Why

Proxy 2.111.3 held today's film for 146.5 s after the file was set. By the times in the log it could start without a stop after 39.7 s. The proxy
stated waits of 337 to 2,069 s. An encoder opens its input again for every few pieces, and the forecast counted all the openings of the whole film, 612 to
2,592 s of them, before the first piece after the first two minutes. Proxy 2.111.2 added them up too, but compared only the end of the work with the end of the film.

## What changes

- A piece still to make waits for the openings of the encoder runs up to its own. A later run's opening delays only what that run and the runs after it make.
- The first and the last piece of every run are judged, not only the ends of a stretch.
- After a late source a copied run is opened again.
- The readiness line says how many openings the rest of the film was charged and their seconds.

## Impact

- Code: `services/viewer/playback-readiness.js` (`tailRunsOf`, `trackChain`, `tailWorkOf`, `madeOfTail`, `holdingTail`); line numbers in `stored-forecast.js`.
- Specification: `playback-start-forecast`. Docs: `docs/playback-start-forecast.md`.
- The page and its report do not change.
