# Proposal: count an ended run once

Issue: torrent-tv/meta#263 (parent torrent-tv/meta#185).

## Why

On 2026-12-26 at 10:04:25 UTC, after a seek, the proxy took the processor time of an encoder's whole life, 21.82 s, for 4.4 s of work. That was 120% of the machine, so the reading was refused, and the refused figure was then used as 0.
In the saved logs a reading that could not be told is followed by one that counts the ended run twice: 6 were refused and 74 of 146 others say more is left for encoders than there can have been.

## What changes

- An encoder told to stop, or suspended, is read until its process ends.
- A reading in which an ended encoder is not booked yet is not what the next one is compared with.
- A refused share of the encoders leaves the last availability; the log says so. Without a known one the availability is unknown.

## Impact

- Code: `services/encode/quality/encoder-cpu.js`, `services/encode/quality/HostLoad.js`, the port in `services/server/wire-outputs.js`.
- Specification: `host-load-availability`. Docs: `docs/logs.md`; limits in `docs/playback-start-forecast.md` and the archived design of `date-a-piece-by-its-own-run`.
- The share after that seek becomes about 0.12, not 0.31. The long wait stated there is not removed by this change (`design.md`, "What stays").
