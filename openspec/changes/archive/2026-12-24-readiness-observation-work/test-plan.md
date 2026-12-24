# Test plan

## Scope and risk

1. In scope, with the files that check them (all under `test/no-torrent/`):
   - `services/viewer/subtitle-readiness.js`, `arrivalOfRanges`, `SubtitleOrchestrator.cueWorkOf` and its sample:
     `subtitle-readiness.test.js`. High risk: an unknown fact stated as a number.
   - `services/server/ViewerRequests.js`, the ports in `wire-outputs.js`, the progress route:
     `progress-subtitle-prerequisite.test.js` (new), `progress-forecast-state.test.js`. High risk: a stale choice or
     position in an answer, a kept result ended or served wrongly.
   - `services/viewer/SourcePreparation.js`: `source-preparation.test.js`. High risk: a read of another choice, position
     or viewer.
   - `services/server/PreparationReads.js`: `preparation-reads.test.js`. The line of a completed cue read:
     `subtitle-packet-demand.test.js`. Low risk.
2. Out of scope: the scheduler (`startup-work.js`), the continuity forecast and the worker's arrival forecast, which do
   not change and keep their tests; `server.js`, whose two port lines need the proxy's entry point and are seen in the
   field check; the page.
3. Nothing here starts a torrent: the source statistics, the clock and the packet bytes are plain values.

Fixtures: `support/subtitle-prerequisite.js` (a real `PacketIndex` and `SubtitleOrchestrator`, a clock moved by the read)
and `support/forecast-state-scene.js` (the real manager and forecast).

## Levels and runners

Unit and integration, one command:

```sh
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/subtitle-readiness.test.js test/no-torrent/progress-subtitle-prerequisite.test.js test/no-torrent/progress-forecast-state.test.js test/no-torrent/source-preparation.test.js test/no-torrent/preparation-reads.test.js test/no-torrent/subtitle-packet-demand.test.js
```

End to end, on Home Assistant only: assumptions 1 and 2 of `design.md`, from the lines `subtitle cues read` and
`subtitle prerequisite`. Exit: `npm test`, in CI.

## Scenarios

| Scenario | File | Asserts |
|---|---|---|
| The bytes come and a prior read is measured (AC1) | `subtitle-readiness`, `progress-subtitle-prerequisite` | `finishSeconds: 3.5`, `unknown: null`; in the answer too |
| No read of the track was measured (AC1) | `subtitle-readiness` | `subtitle-cue-service-unmeasured`; the same after a read stopped by missing bytes or with no elapsed time |
| The packet index is still being read (AC1) | `subtitle-readiness`, `source-preparation`, `progress-subtitle-prerequisite` | `subtitle-packets-pending`; the step and its operation; the other steps likewise |
| A missing piece has no forecast arrival (AC1) | `subtitle-readiness` | `subtitle-source-arrival-unknown` for null, past, now and an unnamed piece |
| No cue in the interval (AC1) | `subtitle-readiness`, `preparation-reads` | `finishSeconds: 0`, `ready: false`; an empty list of packets is kept |
| Nothing is required (AC1) | `subtitle-readiness`, `source-preparation`, `progress-subtitle-prerequisite` | none, off, a file beside the video, read, refused: the media's own answer |
| The cues are later than the media (AC1) | `subtitle-readiness` | delay 5, `subtitles-pending` |
| The stated start follows the later cues (AC1) | `subtitle-readiness`, `progress-subtitle-prerequisite` | the moment the answer counts from plus `finishSeconds`, fresh and kept; the media's own when the cues are not later, none is chosen or it is read; `playback held` says the media's 2.00 s beside cues at 5 s |
| The stated start is not known (AC1) | `subtitle-readiness` | null with the media ready and with the media at a finite delay |
| The media is later than the cues (AC1) | `subtitle-readiness`, `progress-subtitle-prerequisite` | delay and reason of the media; equal times likewise |
| The cues are unknown and the media is not ready (AC1) | `subtitle-readiness` | delay 2, the media's reason, the named fact |
| A kept result and a pending subtitle (AC1); A pending subtitle later than the kept wait (MODIFIED) | `progress-subtitle-prerequisite` | delay 6, `stored`, one forecast; a new step does not end the kept result |
| The statistics are slow (AC2) | `progress-subtitle-prerequisite` | the moment is 300 ms or more before the snapshot; the arrival counts from it |
| A kept answer (AC2) | `progress-subtitle-prerequisite` | the moment is after the statistics and not after the answer's preparation; null without a forecast |
| The viewer chooses another track (AC4) | `source-preparation`, `progress-subtitle-prerequisite` | track 2, not started, then its own step; no finish of track 1 |
| The viewer turns subtitles off (AC4) | `source-preparation`, `progress-subtitle-prerequisite` | ready, `subtitles: null` |
| The viewer seeks (AC4) | `source-preparation`, `progress-subtitle-prerequisite` | the packets of the new position, priced by the earlier read |
| The source is forgotten (AC4) | `source-preparation`, `subtitle-readiness`, `progress-subtitle-prerequisite` | no read; `subtitle-cue-service-unmeasured` |
| Polls of an unchanged wait (AC1) | `progress-subtitle-prerequisite`, `subtitle-packet-demand` | one line for three requests, one for a new step, one for the end; one line per completed cue read |

## Further cases

1. Boundaries: the last held byte of a packet, and one byte in the next piece; packets already decoded; the latest
   measurement replaces the one before it.
2. Negative: statistics that fail, no peer that delivers, several missing facts at once (the first is named), another
   track, file and viewer.
3. Answers without a forecast: `subtitle-arrival-not-read` at the cue step; an earlier missing fact is named first, by
   the order of the table in `design.md`.
4. Not covered: a sample of another clock epoch, since one process has one epoch.

## Red

Before the code, the `todo` tests fail on assertions: the term has no `finishSeconds` and `unknown`,
`subtitleReadOf` and `cueWorkOf` are absent (asserted inside each test), `cuePackets` is not kept, the transport has no
`delayStatedAtProxyMs`, and the lines are not written. For the stated start, `predictedStartAt` is the media's own and the line
`playback held` says the later cues' 5.00 s.
