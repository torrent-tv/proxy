# Proposal: judge a stretch at its end

Issue: torrent-tv/meta#263 (parent torrent-tv/meta#185).

## Why

At the very start of a film the proxy can say that it can start while one piece just after the first two minutes is still being made. Playback then stops
at that piece. The forecast judges such a piece only by the end of the film. With piece 30 made in 200 s it states a wait of 0 and the film stops for 80.4 s.

## What changes

- A piece still to make that the page asks for before playback advances is due when playback reaches it, not at the film's end.
- A piece the page already holds, one beyond the page's forward limit and the film's last piece are counted as before.

## Impact

- Code: `services/viewer/playback-readiness.js` (`tailWorkOf`, `scheduleTail`).
- Specification: `playback-start-forecast`. Docs: `docs/playback-start-forecast.md`.
- The page, its report and the log lines do not change.
