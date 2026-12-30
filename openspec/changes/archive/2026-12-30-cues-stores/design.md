# Design: The subtitle lines of a track are a store (proxy)

Lines are those of `ec161784`.

## The facts

`track` of `material.sync` becomes `{ "clusters": index, "cut": boolean, "detectedLanguage"?: { "code": name, "name": name } }`, the first two required. `cues/<n>` stays `{ "cue": cue | withdrawn }`.

1. `language` goes. The page takes a track's language from the plan and reads of the push only `detectedLanguage` (server repository, `SubtitlePlayback.js`, `onCues`), and a file without a language would give an empty text, which `name` refuses.
2. `n` is a number given when a line is first seen in this store, from 1. It names the line and orders nothing.
3. `clusters` is how many clusters of the track the walk has read. The page uses it to know when a restarted proxy has read as much as the one before.

## Who writes and who reads

| Fact | Whose knowledge | Written by | When | Read by |
|---|---|---|---|---|
| `cues/<n>` | the file, read by the walk and by the packet read; merged by `TrackCues` | `MaterialStores.cues` | after each read that changed the lines | the pages of the file's viewers |
| `track` | `TrackCues` (clusters, language), `MaterialStores` (cut) | `MaterialStores.cues` | in the same `together` | the same |
| `material.tracks` | `MaterialStores` | `ViewerStores` | when a track's store is made | the same |

## `services/media/TrackCues.js`

The one owner of a track's lines. `createTrackCues({ onChanged, logger })`, by file and `declaredIndex` (the number the browser knows).

- `walked(reading, file, track, rawCues, clusters, indexed)`: all lines the walk holds of that track (`state.cues`), after a pass that found, took back or covered something; `indexed` is the number of clusters the file's index has, said in the log line.
- `packets(reading, file, track, rawCues)`: all lines the packet read holds.
- `readingOf(sourceKey)`: the present reading of the source, an object. A pass takes it before its first read and hands it over with its lines, as the first argument of `walked` and `packets`.
- `forget(sourceKey)`: drops the entries and the reading; the next `readingOf` makes another.

**A source forgotten during a pass.** Forgetting does not stop a pass that is running (`SubtitleCues.js:584-600` waits for it), and its hand-over would make a store anew for a source that is gone. A hand-over whose reading is not the present one is therefore dropped, also when the source
has been added again meanwhile, with the line `[material] dropped file= track= from= reason=source-forgotten`. The packet read takes what it holds of the file (`SubtitleOrchestrator`, `#packetCues`) before its first read as well: what a read that is still
running puts there goes with the forgetting, and the next read reads those packets anew.

Each call replaces what that reader had said before and then:

1. **Merge.** A line's identity is its start in whole milliseconds and its raw text. The same identity from both readers is one line; an end that is stated wins over one that is null. Both readers state one start because each container has one statement of a sample's time: in MP4 `sampleTimes` with `classicTrackClock`
   (edit list and composition offsets; a track that the packet index refuses has the walk alone, at the times of its media), in Matroska `blockSeconds` (`TrackTimestampScale`, `CodecDelay`).
2. **Key.** An identity keeps its `n` for the life of the entry, also while it is withdrawn, so a line that returns gets its record back.
3. **Finish.** `TextSubtitleTrack.finalizeCues` (l.177) once over the merged lines in order of time: ends that were null, markup, empty lines dropped. A line whose end changes keeps its `n`; the record is written over. A line that begins before 0 is then shown from 0, and left out when it ends at or before it.
4. **Hand over.** `onChanged(file, trackIndex, { cues: Map<n, { start, end, text }>, clusters, detectedLanguage, from })`, the map in order of `n`. Language detection and `noteDisagreement` (`SubtitleCues.js:515`) move here;
   they run when the lines changed.

A pass that changed neither lines nor clusters calls nothing. The work is that of sorting the held lines, once for each pass that found something, as today.

## `MaterialStores.cues(file, trackIndex, { cues, clusters, detectedLanguage, from })`

It makes the track's writer at the first call (attach, then `onNamed`), and then writes lines and `track` in one `together`, through `writeRecords` of `chapters-store`, with the bounds:

| Bound | Value and source | What happens |
|---|---|---|
| Lines of a track | `MAX_RECORDS` 10 000, chosen; the most seen is 368 (design of #574), and 10 000 lines were 1 786 706 bytes, measured | a new `n` is not written once the table has so many rows |
| Bytes of a line | `MAX_TEXT_BYTES` 8 192 | that line is left out |
| Bytes of a store | `MAX_FRAMED_EVENT_BYTES` 4 194 304, chosen | the first `setRecord` that returns false ends the new lines of this track; lines already there are still written over |

The first two are looked at before `setRecord`, so 5 000 lines too many give no 5 000 `left out` lines. A line that the contract refuses for what it holds and not for its size (`writer.refusalOf`) is left out alone, with the writer's `left out` line once for each line, and sets neither `cut` nor the end of new lines. Any line left out for size sets `track.cut` for the life of the store, with one line
`[material] cut file= track= records= bytes= left=<n>`, where `bytes` is the size of the store's lines as JSON. Lines are written in the order found, so those found first are shown. `server.js` hands the first two bounds in from the contract; a writer states them too (`maxRecords`,
`maxTextBytes`), and `MaterialStores` takes those when it is handed none.

## When a file is walked

Today: once anybody has asked for its lines (`byFile.has`, `SubtitleCues.js:443`), and the page asks for every offered track when the file opens, whatever is chosen (`SubtitlePlayback.js:949-986`, `:1034` of the server repository). That is what names a track whose file states no
language, and what shows lines at once when a track is turned on. It stays so: `SubtitleWalk` gets the port `isWanted(sourceKey, fileIndex)`: a present viewer has that file selected (`viewers.forSource(sourceKey)`, `source.selectedFileIndex`). All its text tracks are walked.
The choice of a track, a subtitle file or none changes nothing here; it still starts the packet read.

| Event | What happens | Where |
|---|---|---|
| The file becomes the selected one of a viewer | the file is walked | `viewer-intents.js`, `adoptSeek`, when the viewer's file before was another: new port `fileSelected(sourceKey, fileIndex)` |
| Pieces arrive | wanted files of the event are walked | `server.js`, `onPiecesArrived` |
| The torrent becomes known after the seek (a restarted proxy with its bytes on disk; the first opening) | wanted files of the source are walked | `server.js`, `onObserved` with the outcome `ready`, which comes after the torrent is recorded (`services/torrent/worker/pool-adapter.js:163-170`) |
| A pass left clusters | the next pass | `askAgain`, as today |

No timer. Between two passes the viewer waits for pieces: the event that ends it is the second row, and the line is that of the walk, at most once a minute (`reportWalk`).

The packet read is started by the preparation of a start or seek as today (`PreparationReads.js`). Its work record (`cueWorkOf`, `#noteCueRead`) stays.

## Situations

| Situation | What happens |
|---|---|
| Connection lost | the stores go on; the library compares. The question of 10 000 lines is 176 226 bytes (measured) and goes as one text |
| Every viewer gone | nothing is wanted, so nothing is walked; the stores stay with the source, and the returning viewer gets them at once |
| Proxy restart | new stores, new ids; `material` is first `{ "tracks": {} }`; the walk begins at the adopted seek or when the torrent is known; the page keeps the old lines until a new store of the track has caught up |
| Another file | `material` names the other file's stores |
| Another track of the same file | nothing changes here |
| Two viewers of one file | one walk, one store; the second gets what is there at its first seek |
| Subtitles off, or a subtitle file chosen | the file is walked all the same: the menu names its tracks, and a track turned on shows its lines at once |
| Source forgotten | `TrackCues.forget`, `MaterialStores.forget`; what a pass still running hands over is dropped |

## Log lines

`[material] cues file=<source, 8>:<index> track=<n> new=<n> changed=<n> withdrawn=<n> records=<n> clusters=<read>/<indexed> from=walk|packets` replaces `subtitle push …`. `[material] cut …` as above.

## What goes

1. `SubtitleCues.js`: `seq`, `pushed`, `withdrawn`, `disagreementSaid`, `nextSeq`, `cuesHeldFor`, `subtitleTracksOf`, `declaredSubtitleTracksOf`. `warmSubtitleCues` returns for each track `{ track, rawCues, clusters, indexed }` where something changed.
2. `SubtitleOrchestrator.js`: `cursor`, `ready`, `seed` and the renumbering (l.83-122), `hasPacketCues`, `hasTrackDeclaration`, `getTracks`, `getDeclaredTracks`, `getCues`, `warm`, `cuesAsVtt`. `declaredTracksOf` of `server.js:719` is another function and stays.
3. `SubtitleWalk.js`: the ports `held`, `tracksOf`, `declaredTracksOf` it hands on.
4. `SubtitleController.js` and `routes/api/subtitles/get.js`: everything with `trackIndex`, `since`, `after`, `consumerId`, `X-Subtitle-Delivery`, `-Cursor`, `-Covered-Clusters`, `-Indexed-Clusters`. A request with `trackIndex` gets 400.
5. `Viewers.wantsCues`, `wantingCues`, `Viewer.wantsCuesFor`; in `data-channel-handler.js` `publishSubtitleCues`, `viewersWantingCues`, `channelOfViewer`; `forgetChannel` whole; `viewersOnConnection` becomes one viewer id for each connection (its readers: `connectionsCarrying`, `connectionGone`, `noteViewer`,
   the trace at l.1296). `server.js` and `bin/cli.js`: `onSubtitleCues`, `viewersWantingCues` (l.422-428, 683-684).

After this change no message has a form of its own on the data channel, except the requests' frames.

## Alternatives

| Alternative | Why not |
|---|---|
| Two stores for a track, one for each reader | the page would have to know that two lines are one |
| The key from the content | a record's key is a safe integer (`replica.js`, `isRecordKey`) |
| Walk only the chosen track, or only while an embedded one is chosen | every change of track would wait for a walk of what is already here, and a track without a stated language would stay "Unknown" in the menu |
