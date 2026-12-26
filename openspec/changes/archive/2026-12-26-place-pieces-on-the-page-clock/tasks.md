# Tasks: place-pieces-on-the-page-clock (torrent-tv/meta#263, parent #185)

Spec `media-clock`, `design.md`.

## Acceptance criteria

"Red" is what f1882fbc gives. The film scenes are those of the spec: pieces built with `packetRunFacts` and `demandReport`, their media passed through `fmp4Format.servedMediaRanges`, to which f1882fbc is also handed the init.

| id | criterion | check |
|---|---|---|
| AC-1 | A seek to a cut with only the piece before it held gets a wait, not a refusal. | unit: position 5000, the page loading #480, and naming none: `minimum-safe-delay`, 3.079997 (red: `media-continuity-unavailable`, #480, 5000.000003, 5000.042) |
| AC-2 | Beside the cut the wait is that of the media the page lacks. | unit, no fragment named: 4999.9: 2.979997 (red: 6.018); 5000.02: 3.08 (red: 6.138); 4995: 0 and `ready` (red: 1.118). With #480 named 4995 is 0, green before |
| AC-3 | Sound, and picture and sound in one piece. | unit: the soundtrack scene: 3.2152 (red: refused); its piece #479 at 4989.561667 to 4999.978667 (red: 4989.583 to 5000). One piece with both: 0 to 10.417 and 10.417 to 20.833 (red: 0.042 to 10.438333 and 10.459 to 20.854333) |
| AC-4 | The film's start, a later first picture, a moved clock. | unit: start, 0 to 10.417 held: `bufferedSeconds` 10.417 (red: 10.375). First picture at 1992 ticks: 1992 (red: 3992). Offset -0.5, position 4999.5: 3.079997 (red: 3.038) |
| AC-5 | A real hole is still refused. | unit: #480 from 5000.1: refused, 5000.000003 and 5000.1 (red: 5000.142). #481 from 5010.617: refused, #481, 5010.417, 5010.617 (red: #480, 5000.042) |
| AC-6 | The line shows both clocks. | unit of `track-clock.js`: the scene at 5000: `{ playerOffsetSeconds: 0, segment: 479, placedEndSeconds: 5000, pageEndSeconds: 5000 }`; offset -0.5 and a page end of 4999.5: 479, 4999.5, 4999.5; no ranges, no read piece: null; an offset of null stays null. Line: `ViewerRequests` writes `clock` in each track, the answer has none (all red: no field) |
| AC-7 | The real film. | Home Assistant host after the release, page muted: the film of the failed run, a seek to 5000 s: playback starts, no `media-continuity-unavailable`; in the `playback readiness` lines the picture's `placedEndSeconds` and `pageEndSeconds` differ by less than one frame (42 ms) and `playerOffsetSeconds` is a number |

## Tasks

1. [x] Test writer: AC-1 to AC-6 marked `todo`, each red one shown red; the changed tests below.
2. [x] Implementer:
   1. `mp4-boxes.js`, `servedPresentationRanges(coverage)`: no init, no shift; tracks are joined on their own times as now. The comment says that the browser applies the shared init's edit.
   2. `fmp4.js`, `servedMediaRanges(coverage)`: kept by coverage alone. `index.js`: its type and text ("on the presentation timeline; the page's offset places it").
   3. `OutputForecastGeometry.segmentsOf(output, inventory, positionSeconds)`.
   4. `ViewerRequests.js`: `servedInit`, `placedByPlayer` and `sessionInit` go; `clockOffsetSeconds` is the page's offset when it is a finite number, else 0; the comment states the rule.
   5. New `services/viewer/track-clock.js`, a pure `trackClockOf({ segments, clientRanges, playerOffsetSeconds })`. `ViewerRequests` calls it for the tracks of the line it writes, with the page's offset kept beside the tracks as `readingsByScope` is,
      not in the forecast's input.
   6. `services/viewer/playback-readiness.js` does not change.
3. [x] Changeset (patch): "Jumping to some moments of a film no longer ends in an error about a gap in the video."
4. [x] The change is archived in the commit that completes it; the main specification already has `media-clock`.

## Existing tests that change

Found by a scratch run of the code above, before and after, on 57 affected files (static check `check-tests-start-no-torrent.mjs` passed, run through `refuse-torrent.cjs`). FFmpeg is missing on the machine of the run: the tests that need it
fail before and after alike and were not judged, `open-gop-junction.test.js` among them.

| test | now | after |
|---|---|---|
| `fmp4-presentation-clock`: served ranges move every track by the session init's position, in ticks | 3992 for the picture | 1992, and the title and comment: served ranges stay on the piece's own times; the sound stays at 96000 |
| `viewer-playback-state`: OutputLifecycle releases forecast owners before removing a session; disposing an output drops cached geometry and its viewer samples | `segmentsOf(output, null, new Map(), 0)` | `segmentsOf(output, new Map(), 0)`, same expectations |
| `forecast-tail`: live output geometry projects every remaining segment and preserves missing source maps | the same call, twice | the same |

Calls that pass an init to `servedMediaRanges` or `servedPresentationRanges` elsewhere (`fmp4-presentation-clock`, `audio-buffer-continuity`) pass unchanged and drop the argument.

## Test plan

Scope and high risk: where the proxy places the media of a piece against what the page reports. Level: unit, and `ViewerRequests` with its store and forecast. Out of scope: how each browser reads an edit list, the page's report. Run, one file at
a time: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`, no real torrent; exit: `npm test`.
Mutations to kill: the shift put back for one track, the offset left out, a missing offset taken for a number in the line, the first instead of the nearest range, one track's offset used for the other, a clock in the answer.

`support/page-clock-scene.js` writes the pieces' boxes (`moov` with the edits, `moof`) and `fmp4Format` reads them. In `viewer-requests-page-clock` they are files in the store and the init is the one served.

| AC | red before the code (`todo`) | green before the code (unmarked) |
|---|---|---|
| 1 | `page-clock-forecast`: position 5000, #480 named and none named; `viewer-requests-page-clock`: the answer to the page (refused, #480) | the same answer when the page has stated no offset |
| 2 | `page-clock-forecast`: 4999.9 (6.018), 5000.02 (6.138), 4995 (1.118) | 4995 with #480 named |
| 3 | `page-clock-forecast`: the wait with a soundtrack (refused), its piece #479, two pieces with both tracks | |
| 4 | `page-clock-forecast`: the film's start (10.375), offset -0.5 with #480 named (3.038); `viewer-requests-page-clock`: offset -0.5, none named (6.118); `fmp4-presentation-clock`: 1992 (3992) | |
| 5 | `page-clock-forecast`: the hole before #480 (5000.142) and before #481 (#480, 5000.042) | |
| 6 | `track-clock` (no such module): the nearest ends, the offset, ends that differ either way, microseconds, an offset of null, no ranges, pieces not read or empty, a piece with a hole; `viewer-requests-page-clock`: the line of the scene, of two tracks with offsets of their own, of a page with no offset, of a page that stated nothing (no field) | the answer has no field of the clock |

The three tests of the changed `segmentsOf` fail before the code as a whole (`inventory.has is not a function`) and are marked AC-1. Not covered: which of two pieces equally near a range is named; the spec does not say.
