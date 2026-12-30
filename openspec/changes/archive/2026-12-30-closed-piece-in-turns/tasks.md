# Tasks: a closed piece is read in turns with the rest of the thread

Issue torrent-tv/meta#588, after `copied-picture-evidence`. Tests: `design.md`, "Tests". None starts a torrent.

- [x] 1. `utils/take-turns.js`: `inTurns`, `atOnce`; the import in `biome.json` (section 1).
- [x] 2. `mp4-boxes.js`: `boxesOf` and the steps over it; `SampleTimes.js` (section 2).
- [x] 3. `closed-samples.js`; `presentation-segment.js` over it; `fmp4.js` and the port in `segment-formats/index.js` (section 2).
- [x] 4. `copied-picture-evidence.js`, `copy-boundary-record.js`, `copy-boundary-proof.js` (section 3).
- [x] 5. `SegmentStore.publish` and `mediaRangeSteps`; `wire-outputs.js` (sections 4 and 6).
- [x] 6. `EncodeRun`: the queue, the stop's place, the end (section 5).
- [x] 7. `EncodeRuns`: `onClosed`, `onTail`, the neighbours before the last stop, the log line (section 6).
- [x] 8. `git grep -nE "readCopySamples|readMediaRanges|proveCopyBoundary|readPresentationRanges" -- services docs` finds nothing.
- [x] 9. The answers compared with those of the code before this change over generated pieces, right and wrong; the measurements of `design.md` repeated.
- [x] 10. `docs/encode-architecture.md`, `docs/layout.md`, `docs/first-frame-wait-model.md`, `docs/playback-start-forecast.md`, a patch changeset, this change archived.
