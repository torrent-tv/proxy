# Proposal: the inputs of the start forecast are known when the proxy has measured them

Issues: torrent-tv/meta#239, item 3 (a slow source keeps one session open, reports progress and starts when playable),
field check of 2026-12-22 (AC-9, round 2); torrent-tv/meta#537 ("Host-load readings over 100% of the machine make the
encoders' share unknown") is fixed by the first commit of this change. Paired server changes:
`server/openspec/changes/stopped-for-seek-reported` (commit 4 reads its field) and
`server/openspec/changes/playlist-wait-supply-line` (independent). Diagnosis: meta
`research/diagnosis-ttv239-ac9-round2-2026-12-22.md` (facts F0 to F5, analysis A1 to A8). Code anchors are proxy
`origin/main` 5799eea9 (proxy 2.108.46) unless a line says otherwise.

## Why

Field check of 2026-12-22 (08:43 to 08:54 UTC, proxy 2.108.46, film `c0930.com_chijyo0073.wmv`): after the encode-rate
line (`prediction cdf8eff3 480p ... measured 0.84x`, 08:44:30.555) 12 of the 38 `playback readiness` lines carry
`delaySeconds: null`, each for an input the proxy had measured or could state:

1. 8 lines `processor-allocation-unavailable`, term `capacity` (08:49:10.578 to 08:49:19.287, and 08:49:27.226,
   08:49:29.351). The share of the machine the encoders get is `ProcessorBudget.leftKnown()`, null unless `HostLoad`'s
   latest reading has `known: true` (`ProcessorBudget.js:77-80`). The tick after the seek switched `HostLoad` from the
   running path to the idle path; each path keeps its own previous sample, so the first reading after a switch has
   nothing to compare with and sets `known: false` (`HostLoad.js:587-591`). The `host-load:` lines show it: every 5 s
   to 08:49:05.091, then none until 08:49:20.788. The reading at 08:49:25.233 was dropped as `system=107%`
   (`host-load: ignored a reading over 4.5s ...`) because the denominator is wall time taken after awaiting per-process
   reads, not the time `/proc/stat` was read (`HostLoad.js:848`, `host-load.js:153-185`). The machine's load did not
   become unknown: the sampler threw away its baseline, or divided by the wrong clock.
2. 3 lines `encoder-memory-release-unknown` (08:44:33.766, 08:44:58.130, 08:49:10.839). Each follows a budget line with
   `admitted encode inputs 0MiB of 0MiB` (08:44:32.793, 08:44:57.421, 08:49:10.775), and none of the other 35 lines
   does. `MachineBudget` gives each claimant exactly its want when the wants fit (`allowance.js:107-109`), so between
   inputs `EncodeInputs` wants nothing and is allowed 0; `memoryOf` states that division as the room
   (`EncodeInputs.js:296-302`), and the schedule treats it as a limit. The real `EncodeInputs` asks the budget and gets
   more: 67 ms after the 0 line, `held 76468 of 76468 allowed` with 3826 MiB free.
3. 1 line `request-release-unavailable` (08:49:09.068): the stream was `STOPPED` while the page waited for the `/seek`
   answer (page `seek intent` 08:49:08.275, answer at the page 08:49:08.899). `STOPPED` has no release rule
   (`request-demand.js:513`), and it also means an error or reconnect freeze, so the proxy cannot tell the two apart.

The page showed "Required playback measurements are unavailable" in 31 samples and "Playback readiness has not been
confirmed" in 36 (page samples); the null reasons above have no text in the page's map and take the default.

The gates are right: an unknown share is named, not taken as 1 (torrent-tv/meta#257, round 3). The inputs are wrong:
a measured quantity reported unknown, and a division's current state reported as a limit.

## What changes

Four proxy commits, each with its changeset, tests, docs and its part of this change; the change is archived in the
last one.

1. `fix(encode): read machine shares over the /proc/stat interval #ttv-239` (also fixes #537). `shareOfMachine`
   divides the system, iowait and process shares by the machine seconds the two `/proc/stat` readings themselves
   state, not by `Δwall × cores`.
2. `fix(encode): keep one machine sample across idle and running #ttv-239`. `HostLoad` keeps one previous sample of the
   machine for both its paths, and writes one line at each edge of `hostAvailability.known`.
3. `fix(viewer): state the memory room the budget would grant #ttv-239`. `MachineBudget.grantableFor(name)` states what
   the budget gives a claimant on its next ask; `EncodeInputs.memoryOf` states it as `allowedBytes`.
4. `fix(viewer): place a seek-stopped stream's release at the seek answer #ttv-239`. A `STOPPED` stream the page marks
   `stoppedFor: "seek-restatement"` is released at the proxy's answer of that generation's `/seek`; any other `STOPPED`
   stays `request-release-unavailable`. Archives this change.

New capability `host-load-availability` (commits 1 and 2); deltas to `playback-start-forecast` (commits 3 and 4).

## Out of scope

- `init-size-unavailable` (08:44:30.492): an init cut from the first piece has no size until that piece is made, and
  the same piece gives the first encode-rate reading 63 ms later; AC-9 (1) counts from that reading. No change.
- The forecast's delay swing (10674, 7781, 9954, 567, 344, 488 s, then `ready`; after the seek 7.2, 4.4, 3.1, 94.4,
  123.5, 0.7 s) and `cushionBytes` going from 812021394 to 260464230 to 2023667: owners torrent-tv/meta#266 (forecast
  model) and #185 (accuracy). Next measurement for them: replay the inputs logged at 08:44:49.059 and 08:44:50.849.
- Showing a number on the page (hidden since `d60c5c7`, `waiting-model.js:28`): torrent-tv/meta#185.
- The `NotAllowedError` of `player.play` at 08:44:59.948: no trusted input had reached the page; a magnet handed over
  by another application is torrent-tv/meta#262.
- Unifying the treatment of an incomplete encoder reading between the running and idle paths (design 2.2).

## Can it be undone

Yes: four proxy commits, each revertible alone (each builds and passes on its own); no stored data and no contract
another proxy depends on. Commit 4 and the server change `stopped-for-seek-reported` are one contract: the proxy
accepts reports without `stoppedFor`, so the proxy may release first.
