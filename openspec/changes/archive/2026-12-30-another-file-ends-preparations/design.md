# Design: Another file ends what was prepared in the file before (proxy)

Lines are those of `10498862`. "The viewer's file" is `viewer.source`: `sourceKey` and `selectedFileIndex`.

## What stands today

| Prepared | Record | What it does in the next file |
|---|---|---|
| A soundtrack | `warmingAudioId` | `#audioModeFor` (`Renditions.js:253`) takes the mode of that output before it reads what the viewer is recorded as sent, and compares the track's number alone. A copy prepared as track 1 decides track 1 of the next film |
| A step | `warmingVariantId`, `warmingSince` | It holds a place on the machine for as long as it is named (`Viewers.outputsBeingPrepared`, `Viewers.js:339`) |
| A move to another bitrate limit or speed setting | `sameHeightSwitch` | It holds a place, the viewer is on its output, and no other such move begins (`QualityController.js:351`, `:526`; `Renditions.js:533`, `:613`, `:712`) |

The move has no end of its own in time. Each report judges it again, by the place in the new film (`#reconsiderSameHeightSwitch`), and its output does not expire while the viewer is on it. It ends for certain only at the first report on an output after its
output is disposed, which is at the page's release when nobody else needs the film, and otherwise after 30 minutes without use (`DEFAULT_SESSION_TTL_MS`).

## What another file ends

- **Soundtrack and step.** `Viewers.selectsFile` sets `warmingAudioId`, `warmingVariantId` and `warmingSince` to null when the file changes, where it clears the subtitle (`Viewers.js:112`). The place is free at once.
- **The move.** `ViewerRequests.adoptSeek`, when the viewer has a `sameHeightSwitch` and the seek names another file than theirs, calls `renditions.cancelSameHeightSwitch(viewerId, "the viewer opened another file")` before `selectsFile`.
  Clearing the field alone is not enough. The viewer would stay on the prepared output, which keeps its encoder planned and the output from expiring; the marks of the lines already said (`#moveWaitsSaid`, `#presetSpeedWaitSaid`) would silence the same line of
  a later move; and `preparing ... move` in the log would have no end. `#cancelSameHeightSwitch` (`Renditions.js:1207`) does all of it. When the prepared output is already gone, `cancelSameHeightSwitch` (`:800`) only clears the field; it now drops the two marks as well.
- A held `/warm` of the file before is not ended by this. The page aborts it as it begins the new playback (server `loading.js`, `#runPlaybackTask`); one that is not aborted ends with its output, by `404`.

## A preparation still being opened

All three wait for an output to be opened and record the preparation after that wait. The file can change meanwhile, when there is no record to end yet. So each compares, after the wait and in the same synchronous stretch as the record, **the file it was asked in**, which is
`base.file` (`sourceKey`, `fileIndex`) of the picture it was asked on, **with the viewer's file now**. One new relation in `choices.js` answers it for all three, handed to `Renditions` through `viewerRelationsFor`. A viewer who has named no file is in no other file, and nothing is refused.

| Preparation | Where it compares | When the file is another |
|---|---|---|
| `prepareAudioTrack` | after `#resolveAudioRenditionSession` (`:1601`), before the track prepared earlier is let go | returns null: the route answers `404` |
| `prepareVariant` | after `resolveVariantSession` (`:1669`), before the step prepared earlier is let go | returns null: the route answers `404` |
| `#beginMove` | first after the opening, before every other refusal, that of an output that does not suit the viewer included; and first after an output refused a place is let go (`#letGoIfNobodyIsOn`) | refuses with `isInAnotherFile: true`. No request waits for it. `QualityController`, which asked (`:300`, `:314`, `:535`, `:544`), ends that judgement: another move or a lower height would again be about the film before |

`404` is what a preparation that is no longer wanted is answered already. The page has aborted the request by then, so nobody reads it.
The viewer is not put on the opened output. With nobody on it the plan gives it no encoder, and it goes by the idle expiry, as after the refusal at `:711`.

Coming back to the first file before the output is open is no other file: the preparation is recorded, for the file the viewer is in.

## A judgement of the file before

A judgement of the quality budget waits in three places: for the stream it reads (`#checkSupply`, `observedStreamMbps`, `:519`), and, inside a move it asked for, for the output to be opened and for an output refused a place to be let go. The file can change in each. Whatever else is true after the wait, the file is asked first, and a judgement of the file before ends there: it asks no height and no move of the viewer.
The first wait is the controller's own, so it asks the same relation itself, a port of its own (`isInAnotherFile`, `wire-outputs.js`); the other two are answered by the move, with `isInAnotherFile`. An opening that fails with an error other than an unsuitable output is thrown as before and ends the judgement with it.

## Log lines, for `docs/logs.md`

- `transcode <id> <viewer>'s move to <output> cancelled: the viewer opened another file`: an existing line with a new reason.
- `transcode <id> soundtrack <n> for <viewer> not prepared: the viewer opened another file` and `transcode <id> warming <height>p for <viewer> not prepared: the viewer opened another file`: the output was opened after the file had changed. The viewer's name is escaped, as at `Renditions.js:2005`.

## Alternative

**End the opening itself.** An output is opened for whoever asks for it and may already be another viewer's; only the record belongs to this one.
