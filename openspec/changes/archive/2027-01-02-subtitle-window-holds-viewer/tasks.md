# Tasks

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-F2.1 | ready after the report of 54.039999 s; no second read | `subtitle-window-pieces.test.js`, its real viewers, preparation and reads |
| AC-F2.2 | a read under way is accepted after that report | the same, with the cue read held open |
| AC-F2.3 | ready further on in the piece | the same |
| AC-F2.4 | the next piece gets a window of its own | the same |
| AC-F2.5 | a seek back gets a window of its own | the same |
| AC-F2.6 | a report over a cut starts the preparation | `viewer-intents.test.js` for the call of `planSoon`; the port in `server.js` from its source text, as the last test of `subtitle-window-pieces.test.js` does |
| AC-F2.7 | every present test of `subtitle-window-pieces` and `source-preparation` passes unchanged, except the two named under "Work" | the two files |
| AC-F2.9 | the packets and the lines are read in exactly the window that was calculated for the last reported place, however long the picture has played since | `subtitle-window-pieces.test.js`, its clock moved by hand |
| AC-F2.10 | a report between the packet read and the cue read does not move the cue read's window | the same, the report made while the packet read runs |
| AC-F2.8 | a seek outside the buffer to a fraction of a second with the subtitle chosen ends `confirmed-sound` | Home Assistant, F03 and F06 with the seek not rounded, after the release |

AC-F2.1 to AC-F2.3 and the port of AC-F2.6 fail on `origin/main`. AC-F2.4 and AC-F2.5 guard the correction.

## Work

- [x] Tests (test writer). `subtitle-window-pieces.test.js` and `viewer-intents.test.js` are named in
  `test-double-registry.json`: a change of either needs the registry's disposition on touch.
- [x] Tests (test writer) for the one window. A trial of the rule fails these present tests, which state the old one or give
  a read no window:
  - `subtitle-window-pieces.test.js`, "a window is not logged when the picture has played 1000 ms on ..." and "2000 ms": the
    window is 5 to 14 s in both, and its line is logged once, since the piece made it longer than two segments;
  - `progress-subtitle-prerequisite.test.js`, "preparation passes the accepted subtitle selection ...": its stand-in for
    `preparationInterval` gives 4 s, the real window is 8 s, so the number of lines changes; it takes the real function;
  - `mp4-cue-work.test.js` (5) and `preparation-reads.test.js` (4): the works they build by hand get a `window`.
- [x] `services/viewer/SourcePreparation.js`: points 1 to 5 of the design.
- [x] `services/server/PreparationReads.js`: the window of the work.
- [x] `server.js`: the `planSoon` port of `createViewerIntents`.
- [x] `docs/container-architecture.md`, "Subtitles": when a window counts and when it is renewed; the comment of
  `#subtitlePlaceOf`.
- [x] One changeset (patch), archive of this change, one commit.

The branch of the producers' trace changes other lines of `SourcePreparation.js` and `server.js`; whichever joins second is
rebased.

## Test plan

### Scope and risk

- In scope: `SourcePreparation` (high: readiness, acceptance of a read, which reads are made); the `planSoon` port in
  `server.js` (high: without it no window is read after a cut inside one second).
- Out of scope: sidecar subtitle files, the cue parsers and the page.
- Nothing here starts a torrent: the torrent-bound ports of the preparation are answered by the fixture, and `server.js`
  is read as text.

### Levels and command

Integration of the real viewers, report intake, preparation and reads (`subtitle-window-pieces.test.js`); unit of the
real viewer intents (`viewer-intents.test.js`); the port of `server.js` from its source text.

    node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
      test/no-torrent/subtitle-window-pieces.test.js test/no-torrent/viewer-intents.test.js

### Cases

- AC-F2.1: a report 1 µs below the seek's number; the pass after it; another viewer 1 µs away.
- AC-F2.2: the cue read held open across that report.
- AC-F2.3: further on in the piece; a window ending exactly a segment past it; a film whose clock starts at 5 s; no piece
  known.
- AC-F2.4: the next piece, at its first second and just after; no piece known, 0.1 s short.
- AC-F2.5: a seek back; a report exactly the seek tolerance before the window, and 0.01 s further.
- AC-F2.6: the call of `planSoon` over a cut inside one second; the port in `server.js`.
- AC-F2.7: the present tests of the two files, and `source-preparation.test.js` unchanged.
- AC-F2.9: a report at 56.1 s, the picture plays 1.4 s, then the preparation: both reads are 56.1 to 64.1 s; a seek back to
  56.2 s counts as read. The same with a film whose clock starts at 5 s.
- AC-F2.10: a report at 57.6 s while the packet read of 56.1 s runs: the cue read is 56.1 to 64.1 s.
- Not covered: a pass of the server's priority map (`setPriorityMap`), which needs a torrent.

### Expected failures before the code

AC-F2.9, AC-F2.10, AC-F2.1 (the two tests of one viewer), AC-F2.2, AC-F2.3, the tolerance case of AC-F2.5 and the port of AC-F2.6. Every
other test passes.
