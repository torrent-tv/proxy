# Proposal: Schedule each encoder run's admission, copy and one opening in the start forecast

Issue: torrent-tv/meta#256 (parent torrent-tv/meta#185, audit
`meta/research/forecast-atomic-audit-2026-10-24-ttv185.md` §2.2, §5 row 3,
§6, §7.3). Design: `design.md` beside this file. Code read at proxy
`origin/main` 7a92ec44.

## Why

The start forecast (`services/viewer/playback-readiness.js`) charges a run's
opening from two facts that describe the same run:

1. `ViewerRequests` sends `startupRemainingSeconds` = the output's open less the
   wall time since the live run's spawn, and with no live run it takes the spawn
   as now, so a run that does not exist yet owns a full opening from time zero
   (`services/server/ViewerRequests.js:1049`, `:1054–1055`).
2. The forecast also admits a run when a segment's source bytes arrive after
   time zero and charges the open again (`playback-readiness.js:588`, `:603`,
   `:680–688`).

With input arriving at 2 s, an open of 5 s and 1 s of work at 1x, the forecast
starts production at max(5, 2) + 5 = 10 s and ends at 11 s; the run's real
order (admit at 2 s, open 5 s, work 1 s) gives 7 s and 8 s (audit §5 row 3,
the same figures). Besides:

1. An unknown open is sent as 0 (`services/server/wire-outputs.js:1203–1215`,
   `?? 0`; `playback-readiness.js:1882–1885`).
2. Opening progress of a live run is wall time, so a stopped run's stop and an
   input's copy waits count as opening done, although the open is measured
   without them (`run-open.js:1–10`, `:37–43`).
3. An input refused for memory (`needs-memory`, `EncodeInputs.js:714`, `:743`)
   is invisible to the forecast, which admits the run at source arrival.
4. The copy of a run's input is not scheduled (`playback-readiness.js:597–598`):
   the admission copies every range but the largest before it answers and
   copies the largest while the run opens (`OriginalInput.js:45–50`,
   `EncodeInputs.js:760–761`); a single-range input is copied whole before the
   answer.
5. A run's stretch is bounded by `EncodeInputs.targetInputBytes` (copy rate ×
   open, within memory capacity, `EncodeInputs.js:449–454`); the forecast bounds
   it only by bytes held at admission.
6. The tail charges one opening for all its runs (`playback-readiness.js:1254–1257`).

## What changes

1. The forecast's per-track input states each live run (span, state, remaining
   opening, remaining copy), the output's input path, copy service, stretch
   bound, prepared stretches and stretches waiting for memory.
   `startupRemainingSeconds`, `runSpans` and `processingStartupSecondsOf` are
   removed.
2. Each actual run is scheduled once as admission → copy before the answer →
   opening and deferred copy at once → first piece; the opening is charged once
   per run in the near window and once per run in the tail.
3. Remaining opening of a live run is the open less its elapsed time without
   stops and without copy waits, as `run-open.js` measures the open.
4. A required segment whose run waits for memory, whose run is stopped, or whose
   open, input path or copy service is unknown makes the forecast explicitly
   unavailable with a reason naming that fact; no unknown becomes 0.
5. The forecast log names each run's terms and each new reason.

Already met and kept unchanged: the work-weighted processing rate
(1 media second at 1x plus 9 at 3x = 2.5x, `playback-readiness.js:1809–1831`,
`:1839`; `test/no-torrent/speed-readings.test.js:13–32`) and subtraction of a
live run's processed media from remaining work (`playback-readiness.js:456`,
`:491`, `:1247`).

## Impact

- `services/viewer/playback-readiness.js`, `services/server/ViewerRequests.js`,
  `services/server/wire-outputs.js`, `services/encode/EncodeInputs.js`,
  `services/encode/OriginalInput.js`, `docs/playback-start-forecast.md`, a
  `patch` changeset.
- No contract with the server or the browser changes: new reasons travel in the
  existing unavailable-forecast `reason` field.
- Out of scope: shared processor, read-queue and disk allocation between outputs
  (audit §7.4); browser append and the first-frame sink; when PauseRule resumes
  a stopped run.
