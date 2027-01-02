# Design

## Facts

Logs: `logs/meta634-rehearsal-20270102T1826Z/r1/K2-on-184533-*`; code: `origin/main` 2610e49a.

1. 18:46:50.305: the seek is adopted at 54.04 s. The reads carry the identity `54.03999999999999`.
2. 18:46:52.025 `subtitle cues read 0:0: packets=2`; 18:46:52.637 `subtitle prerequisite ... met after 2038ms`.
3. 18:46:55.845 `a mark changed: positionSeconds`; the position is now 54.039999. 18:46:55.875 `subtitle prerequisite ...
   step=not-started`, and every answer after it has the reason `subtitles-pending`, with up to 25.96 s in the buffer.
   `K2-on-184533-run.json`: `seek replaced in its hold: no answer in 120000 ms`.
4. The page reports the place it asked for until the picture is there, and `video.currentTime` after that
   (`ReportedPlace.read`, server `public/domain/net-report.js`). The reported value has six decimals.
5. `subtitleReadyFor` and `demandFor` (`services/viewer/SourcePreparation.js`) compare `work.positions` with
   `#subtitlePlaceOf(...)`, a JSON text of the viewer's id and position, for equality.
6. A report on an output plans again only when `movedForThePlan` says so (`services/server/viewer-intents.js`). The plan
   starts the preparation only when a new map is published (`server.js`, `setPriorityMap`), and a map is a function of the
   whole second (`mapInputsOf`, `services/viewer/PriorityOrchestrator.js`).

## Five whys

1. The picture stood still: the page waited for `ready`, and the proxy said `subtitles-pending`.
2. The subtitle was not ready: no read had the identity of the present position.
3. None had it: the identity is the exact number, and the number changed by 0.000001 s.
4. No read was made for the new number: a report inside the same piece and the same second starts no preparation.
5. Readiness was asked of a position, while a read is made for a window and renewed for a piece. The two rules did not
   agree on when a read is out of date.

## Which films

Any film with a chosen embedded text subtitle; nothing of the file matters. The seek has to land on a number that changes
when it is given with six decimals, as 54.04 does and a whole second does not, and the wait has to last until the first
picture is decoded. A report further on in the same piece has the same effect. Assumption, not measured: most seeks on the
bar give such a number, since the bar is not limited to whole seconds. The wait ends by itself only when something else publishes another map.

## Decision

`services/viewer/SourcePreparation.js`:

1. `#subtitlePlaceOf` also answers `window`, `preparationInterval("subtitle-embedded", seconds, segmentSeconds, end)`, with
   `end` as `pieceEndFor` gave it. It is kept on the work.
2. `#windowHoldsViewer(work)`: the viewer of the work is here and in its file, and
   - `seconds >= window.from - PLAYER_SEEK_TOLERANCE_SECONDS`, and
   - `window.to >= (pieceEndFor(...) ?? seconds) + segmentSeconds`.

   The tolerance is the one the readiness of pieces has for the same difference (`playback-readiness.js`). The end is what
   `preparationInterval` gives a window for its own piece, so a window holds in the piece it was made for and is renewed in
   the next one unless it already reaches far enough there.
3. `demandFor` and `subtitleReadyFor` ask `#windowHoldsViewer` in place of the two equalities.
4. `#request` takes the place of a held read of the same statement, viewer and track when there is one, so that a pass asks
   for nothing twice. `positions` stays the key of the read and its text in the log is unchanged.
5. The window has one owner, the work of the packet read, which calculates it once, when it is made. The cue read is asked
   for with the `positions`, `pieceEnd` and `window` of the packet read it follows, and not with a place of its own.

`services/server/PreparationReads.js`, `inspect`: a read of a chosen embedded subtitle covers `work.window`, both ends moved
by the film's start on the file's clock. It does not ask the viewer where they stand. The other roles are as before.

Why 5: `inspect` calculated the window again from `viewer.positionSeconds()`, which runs on while the picture plays, and the
work kept the one from the last report. Measured with the real viewers, preparation and reads, pieces of 4 s:

| case | now | with the rule |
|---|---|---|
| reported at 56.1 s, playing, prepared 1.4 s later | read 57.5 to 65.5 s; a seek back to 56.2 s counts as read | read 56.1 to 64.1 s; the same seek counts, and its lines are there |
| the same, with a report of 57.6 s between the packet read and the cue read | packets 56.1 to 64.1 s, cues 57.6 to 65.6 s, past the packets that were read | both 56.1 to 64.1 s |

The window then starts up to one report interval earlier than the picture stands and ends as much earlier. It still reaches
a segment past the viewer's piece, which is what `#windowHoldsViewer` asks.

`server.js`, the `planSoon` port of `createViewerIntents`: it also calls `sourcePreparation.refresh()`. Without it a viewer
who waits and is put over a cut inside one second (10.2 s to 10.4 s with a cut at 10.385 s) gets no new window. This case is
derived from facts 5 and 6; it has not been seen.

A trial of point 1 to 4 passed every present test of `subtitle-window-pieces`, `source-preparation`,
`progress-subtitle-prerequisite` and `source-playback-handoff`.

## Alternatives

| alternative | why not |
|---|---|
| Round the position in the identity | two numbers 0.000001 s apart can lie on two sides of any rounding step; a report further on in the piece still fails |
| Start the preparation at every report | a new window every 1.5 s, and the subtitle not ready during each |
| The page reports the place it asked for | the page's later reports are true; the proxy must accept them |
| The work keeps the window that was read | the window is known only after the file's start has been read; until then nothing says whether a read under way holds the viewer, and the packet and cue reads still have two windows |
| The read starts at the work's start and ends where it does now | the cue read can still pass the end of the packet read |
| No wait for subtitles | the product rule of `subtitle-readiness.js` changes |

## Risk for films that play today

A window that reached far enough is no longer replaced when the viewer enters a short piece. Lines that end within 0.25 s
before the window can be missing; they end before the place the viewer asked for. The number of reads does not grow.

## What shows it in the log

The line `subtitle prerequisite ... met`, with no later `step=not-started` of the same action.
