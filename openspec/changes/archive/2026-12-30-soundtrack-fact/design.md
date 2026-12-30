# Design: The soundtrack is a fact of the page's store (proxy)

Lines are those of `10498862`. "Record" is `viewer.audio`: the soundtrack the proxy sends this viewer. "Wish" is the page's fact.

## Two facts, two owners

`openspec/changes/archive/2026-12-29-viewer-intents/design.md` left `soundtrack` out because nothing read it: "The fact comes when something
reads it". Now a proxy without a record reads it.

- The wish has one writer, the page. It says what the viewer listens to and what their browser can do.
- The record has one writer, the proxy. The wish cannot replace it: a track without a stated rate is sent as AAC to a browser that
  would play it (`chooseSoundtrackMode`, `services/encode/quality/link-budget.js:204`).

## The fact

`contract/asyncapi.json`, `viewer.sync.values`:

```json
"soundtrack": {
  "type": "object",
  "additionalProperties": false,
  "required": ["trackIndex", "browserPlays"],
  "properties": { "trackIndex": { "$ref": "#/components/schemas/index" }, "browserPlays": { "type": "boolean" } }
}
```

`trackIndex` is the number of the proxy's inventory, the one in `/transcode/<id>/a/<track>/`. The fact is absent until the page has chosen a track.
A reader refuses a fact it does not know and closes the connection, so the proxy goes first; the page pins the new contract after that.

## When the proxy reads it

`ViewerStores.changed` (`services/viewer/ViewerStores.js`) acts on a change in one order. The wish comes directly after the seek:
**seek, soundtrack, picture, report, subtitles, `seekAnswer`**. It is acted on under the rule of `subtitles`: when it changes, and when a
seek is adopted in another file. The place in the order is needed because a report that names a session joins the viewer to its output
(`services/viewer/report-intake.js`), and from then on their soundtrack is read.

`intents.soundtrack(viewerId, wish)` (`services/server/viewer-intents.js`) keeps the wish on the viewer, `viewer.soundtrackWish`. It writes no record, opens
no output and plans nothing.

| Viewer | What the first change of the connection does |
|---|---|
| Unknown: a new process | Every fact is in the change. The wish is kept; the record is made from it, or by the session start that follows |
| Unknown: their last connection closed | The same: `viewerHasGone` ended store and viewer (`ViewerStores.js:168`, `Viewers.js:406`) |
| Known, a second connection beside the first | The replica is the same, nothing has changed, the record stays |

**No audio segment is resolved before it.** The page's loader sends no media request before `seekAnswer` has the present seek's id (server `webrtc-hls-loader.js`), and
that is written last in the change that brought the wish. When only the control channel closes, the viewer stays with the
connection (`forgetChannel`, `data-channel-handler.js`), and so do wish and record.

## How the record is made

- `Viewer.audio` starts as `null` (now `{ trackIndex: 0, transcode: false }`, `Viewer.js:281`). The default stated "track 0, copied" for a viewer nobody had
  asked: the fault of 2026-09-28.
- `Viewers.selectsFile` clears wish and record when the file changes, where it clears the subtitle (`Viewers.js:106`).
- What was prepared for the viewer in the file before, a soundtrack among it, ends by the change `another-file-ends-preparations` (AC 3.8), which goes first. This change relies on it: `#audioModeFor` (`:253`) reads a prepared soundtrack before record and wish.
- `Renditions.#audioChoiceOf` (`:2180`) reads, in this order: the record; the wish; the output's own parameters. From the wish it decides
  by `chooseSoundtrackMode` with the inventory's entry, writes the result as the record at once, and logs it. Written once, so a rate
  measured later does not change the mode in the middle of the film.
- **The load of the link is a first read too.** `#viewerAudioOf` (`:185`), which `viewerAudioLoadOf` (`:164`) weighs, reads the record alone and then falls back to the output's own track and mode. It now reads through `#audioChoiceOf`.
  A viewer who comes back holds a buffer, so reports, and requests for the picture, can come before their first request for sound, and three things decide by that load: the step up at a report (`#linkAdmitsHeight`, `services/encode/quality/QualityController.js:381`),
  the output that answers a step (`#suitsViewer`, `:131`) and another limit of the same height (`prepareSameHeightSwitch`, `:552`). So the record is made at whichever comes first, the load or a file of a soundtrack.
- An empty inventory says nothing: `getCachedAudioTracks` gives an empty list also when no plan is held (`services/media/playback-planner.js:560`). Then no record is made and no line is written, and the next read tries again.
- The wish is looked up by the viewer's id and the output's file, not by membership of the output: the request that joins them asks first.
- A viewer who has a record keeps it. A later wish does not change it; `/warm` with the first segment (`#noteAudioTrackActive`, `:2113`) and a session start do, as today.

**An output without that track.** The wish then has no effect: the output's own parameters are used, no record is written, and one line says so. A request for a file of a missing track stays `404` (`:2041`). It is no error of the seek, which stays adopted.

**An output with its sound muxed in.** Its wish is not read: `#audioChoiceOf` gives the record or the output's own parameters, which are what the picture carries, and writes nothing. No request for a file of a soundtrack gets as far as the
choice there (`servesAudioSeparately`, `:2032`, `:1595`, `:1963`, `:1994`), so there is no line of its own. The session start already says `the picture carries its own audio` (`#openSoundtrackWith`, `ViewerRequests.js`).

Log lines, for `docs/logs.md`:

- `[viewing] soundtrack track=<n> sent=<aac|copy> from=wish viewer=<consumer>`: the record was made from the wish.
- `[viewing] soundtrack track=<n> not served reason=<no-track|unplayable> viewer=<consumer>`: once for each wish. `unplayable`: the browser does not play it and re-encoding is off.
- `soundtrack` joins the facts of `[viewing] fact failed`.

## What the session start still says

`audioTrackIndex` and `transcodeAudio` of `POST /api/transcode-sessions` stay, as parameters of the output that is asked for. The start cannot do without them:

1. With the sound muxed in, track and mode are part of the output's identity (`OutputSpec.audio`, `services/encode/OutputOpening.js:617`), and the load the link is judged by
   counts the soundtrack always (`:606`).
2. A start can overtake the fact. When the control channel is built again, the seek stays answered on the page, so the start may leave on the new channel before the stores have
   synchronized there. The start has to carry what it is about, or it would have to wait for an event that does not exist.

There is still one source: the page fills both fields from the fact. The start writes the record, as today (`ViewerRequests.js:702`).

## The wait of `/warm`

`/warm` names one segment and holds until that file exists (`waitForRequestedFile`, `transcode-session-files.js:191`; `holdUntilAnswered`, `:259`). Of a watched film no segment is in nobody's zone
(`SegmentServing.js:764`), so a segment behind the viewer is held, not refused, and the plan may never make it. This can happen:

- **to a step of quality**, because the picture plays on while it is prepared, and each report moves the viewer;
- **to a change of soundtrack**, when the viewer seeks during it. The picture is held, so the playhead does not run, but a seek does not end the preparation.

So the wait is for the viewer's **present** place:

- `prepareAudioTrack` and `prepareVariant` return what they return today. `Renditions.fileNameAtPlaceOf(outputId, consumerId)` (new) gives the segment of that output at the viewer's place.
  `placeOn` has already put them at the place the request named, so without a move it is the same segment.
- `waitForRequestedFile` also takes a function for the name; `holdUntilAnswered` calls it at each look. A request of the player still names one file.
- It looks again when a segment of the output is published, as today, and at each acted-on report of a viewer for whom something is prepared: `intents.report` calls
  `serving.invalidateWaits` for `warmingVariantId` and `warmingAudioId`. Without the second, a segment that already exists at the new place would be found only at the next publication.
- A seek still wakes nothing itself; the report that names it does.

`204` then says that the segment at the viewer's place is ready, which is where the page switches.

**Every held `/warm` ends.** When there is no place to read, because the viewer is not on that output or the output is gone, `fileNameAtPlaceOf` gives null and the name of the look before stays. The ends are those of today:

| What went | What ends the request |
|---|---|
| The viewer: their last connection closed | The channel ends every request it carries (`endRequests`, `data-channel-handler.js:1149`), and the wait ends `cancelled`, with no answer: there is nobody to answer |
| The viewer left the prepared output, by another choice or by releasing the session | The page aborts its request itself (server `loading.js`, `#audioPreparation` and `#qualityPreparation`; `TorrentSession.clear`). If it does not, the next row |
| The file: the viewer opened another one | The page aborts its request itself, as it begins the new playback (server `loading.js`, `#runPlaybackTask`). If it does not, the next row; reports in the new file do not wake it, for nothing is recorded as prepared any more (`another-file-ends-preparations`) |
| The prepared output: nobody watches it and its time has passed (`OutputLifecycle.js:138`), or it is disposed of otherwise | `disposeSession` (`:70`) wakes the waits and removes the output; the next look finds none (`SegmentServing.getFileStream`, `not-found`), and the route answers `404` |
| Its production, by an error | `500`, as today |

## Alternatives

- **End `/warm` after a time.** A chosen number, and the page would still not know whether the choice was kept.
- **The wish replaces the record.** Then the load is counted for a copy while AAC is sent.
- **The proxy acknowledges the fact, and the start loses its fields.** One more fact and one more wait for the viewer, and muxed sound still needs the track in the start.

## Limit

After a restart the mode is decided again. If the inventory then has a rate it lacked before, a browser that plays the track gets a copy under the address that carried AAC. The page's request had the same effect until
now. Whether a rate can appear between two processes is not measured: an assumption; the log line `sent=` before and after a restart settles it.
