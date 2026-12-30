# Tasks: The subtitle lines of a track are a store (proxy)

Issue torrent-tv/meta#574, stage 4. One commit (changesets: contract `minor`, proxy `minor`), after `chapters-store`; it builds, runs and passes `bash scripts/check.sh all`. No test starts a torrent: bytes come from memory, pieces
are events the test sends. "Design" is `design.md` of this change.

- [x] 1.1 `contract/asyncapi.json`: `track` without `language`, with `detectedLanguage`; `node scripts/build-contract-validators.mjs`. AC 4.1.
- [x] 1.2 `services/media/TrackCues.js`. AC 4.1.
- [x] 1.3 `services/viewer/MaterialStores.js`: `cues`, the bounds, `track.cut`. AC 4.1.
- [x] 1.4 `services/media/SubtitleCues.js`, `SubtitleWalk.js`, `SubtitleOrchestrator.js`: both reads hand over to `TrackCues`; `isWanted`; what goes. AC 4.1.
- [x] 1.5 `services/server/viewer-intents.js`, `server.js`: the four events of "When a file is walked"; the forgetting. AC 4.1.
- [x] 1.6 `SubtitleController.js`, `routes/api/subtitles/get.js`, `Viewers.js`, `Viewer.js`, `data-channel-handler.js`, `bin/cli.js`: what goes. AC 4.1.
- [x] 1.7 `git grep -nE "subtitle-cues\"|wantsCues|wantingCues|publishSubtitleCues|channelOfViewer|cuesHeldFor|hasPacketCues|X-Subtitle-(Cursor|Delivery|Covered|Indexed)" -- . ':!CHANGELOG.md' ':!openspec/changes/archive'` finds only this change and the statement
      `"subtitle-cues"` of the reads (`SubtitleOrchestrator.js:39`, `PreparationReads.js`, `server.js:344`). AC 4.1.
- [x] 2.1 `docs/browser-proxy-contract.md`: the route (l.543-560), the store table, no kind with a form of its own; `README.md:113-116`; `docs/layout.md:197-202`; `docs/logs.md` (`subtitle push`); `biome.json` where it names files that moved. AC 4.1.
- [x] 2.2 The open changes `subtitle-language` and `track-selection` say that `GET /api/subtitles` serves embedded tracks (`specs/subtitle-language/spec.md:6`, `specs/track-selection/spec.md:29`): their text is changed to subtitle files. AC 4.1.
- [x] 2.3 This change is archived in the same commit.

## Tests that change

- Go: `viewer-subtitle-subscription.test.js`, `subtitle-cue-source.test.js` (both test only what goes).
- Rewritten for `TrackCues` and the new return of the walk: `cue-push-carries-what-the-walk-found`, `subtitle-cue-walk`, `subtitle-plan-waits`, `subtitle-packet-demand` (l.214-228), `subtitle-track-numbering`, `reads-not-yet-arrived`.
- Changed in part: `subtitle-controller`, `subtitle-local-files` (l.40), `subtitle-walk`, `matroska-subtitle-place` (l.574-673), `data-channel-viewer-lifecycle` (l.389), `viewer-left-requests`, `progress-subtitle-prerequisite`, `source-preparation`, `opening-plan-disposition`,
  `support/subtitle-prerequisite.js`, `helpers/held-file.js`, `material-stores`, `helpers/contract-bad-facts.js`.
- New: `track-cues.test.js`.

## Acceptance

| AC 4.1 | Check |
|---|---|
| A cue changed while the page is away | `material-stores.test.js`: detached, one line new, one with another end, one taken back; attached again: the replica equals the store |
| A restarted proxy whose clock is 10 minutes behind | two processes with the same file: each replica has the lines of its own store once |
| No line twice | `track-cues.test.js`: the walk and the packet read find the same line, in both orders, one of them without an end: one record, one key |
| A line taken back and found again | withdrawn, then the same record written |
| 10 001 lines | 10 000 records, `cut` true, one `[material] cut` line; a later withdrawal is still written |
| A line above 8 192 bytes | left out, `cut` true, the rest shown |
| A store above 4 194 304 bytes | the rest shown, one `left out` line |
| After a cut the next seek is adopted | `viewer-stores.test.js` with both stores on one connection |
| A file is walked while a present viewer has it selected | the four events, with subtitles off; each of them for a file nobody has selected: no walk |
| The source is forgotten during a pass | `track-cues.test.js`: forgotten between the start of the walk, or of the packet read, and its hand-over: no entry, no store, one line; the same when the source is added again before the hand-over |
| 3 000 lines and one piece after another | the work grows as in `subtitle-delivery` (16 times the input below 64 times the time) |
