# Tasks: The soundtrack is a fact of the page's store (proxy)

Issue torrent-tv/meta#574, stage 3. It goes after the commit of `another-file-ends-preparations` (AC 3.8). One commit (changesets: contract `minor`, proxy `minor`); it builds, runs and passes `bash scripts/check.sh all`.
No test starts a torrent: data channels, local server, source and encoder are fakes. "Design" is `design.md` of this change.

## 1. The fact

- [x] 1.1 `contract/asyncapi.json`: `soundtrack`, as in Design, "The fact"; run `node scripts/build-contract-validators.mjs`. AC 3.6.
- [x] 1.2 `services/viewer/ViewerStores.js`: `soundtrack` after the seek and before the picture, under the rule of `subtitles`; the header comment. AC 3.6.
- [x] 1.3 `services/server/viewer-intents.js`: `soundtrack(viewerId, wish)`. `Viewer.js`: `soundtrackWish`, `audio` starts as null. `Viewers.js`: `selectsFile` clears both on another file. AC 3.6.
- [x] 1.4 `services/viewer/choices.js`: read the wish for an output's file, write the record without joining; both are ports of `Renditions` through `viewerRelationsFor` of the same file.
      `services/encode/Renditions.js`: `#audioChoiceOf` as in Design, "How the record is made", with its log lines; `#viewerAudioOf` reads through it. AC 3.6.

## 2. The wait of `/warm`

- [x] 2.1 `Renditions.fileNameAtPlaceOf`; `transcode-session-files.js`: the name of a warm-up is asked for at each look; both `/warm` routes hand it over. AC 3.6.
- [x] 2.2 `viewer-intents.js`: an acted-on report wakes the waits of the outputs prepared for this viewer; port `invalidateWaits` from `server.js`. AC 3.6.

## 3. Documents

- [x] 3.1 `docs/logs.md` (the two lines, the list in `fact failed`); `docs/browser-proxy-contract.md` (the `/warm` row: "the segment at the viewer's place"; the start's fields are filled from the fact).
- [x] 3.2 This change is archived in the same commit.

## Tests that change

- `audio-warm-recorded.test.js`, "an accepted soundtrack waits for its produced bytes before confirming readiness": its fake of `renditions` gains `fileNameAtPlaceOf`.
- `viewer-stores.test.js`: "one change is acted on in one order, whatever the page wrote first: seek, picture, report, subtitle, answer" and the three "the effect of the fact ... throws" gain the soundtrack.
- No test names the default of `viewer.audio`; those that need a record set it.

## Acceptance

| AC 3.6 | Check |
|---|---|
| A viewer the proxy does not know, with a `soundtrack` in the store, gets the segments of that track in the stated mode from the first request on | `test/no-torrent/`: a new process, and a viewer whose last connection closed while the session stayed; track 1 with `browserPlays` true and false; the first request is a segment, and in a second run the init |
| A known viewer on a second connection keeps their record | the same file: the record is AAC, the second connection brings the same store, the output of the next segment is the same |
| No such track, or a track that cannot be served | the same file: the seek is adopted, the output's own soundtrack is used, one line says why. With muxed sound: the same without a line |
| The link is weighed with the stated soundtrack before any sound is asked for | the same file: "The link is weighed before any sound is asked for" |
| A held `/warm` ends when its viewer or its output goes | "The viewer or the prepared output goes" |
| A wait of `/warm` ends when the viewer moves on | the two scenarios of "A preparation waits for the viewer's present place"; the segment first named is never made |
| The contract holds the fact | the tests of `contract-bad-facts.js`: a field too many, a missing `browserPlays`, a negative track |
| Field, on the Home Assistant host after the page's release | AC 3.3 again, whole: after the restart the picture goes on without a touch of the page; the log has `[viewing] soundtrack` or the start's record before the first audio segment |
