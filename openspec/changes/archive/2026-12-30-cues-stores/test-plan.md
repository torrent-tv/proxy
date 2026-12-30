# Test plan: The subtitle lines of a track are a store (proxy)

Issue torrent-tv/meta#574, AC 4.1. New and changed tests are marked `todo: "AC 4.1"`, save those that section 4 names.

## 1. Scope and risk

| Files in scope | Tests |
|---|---|
| `contract/asyncapi.json` | `contract-replica.test.js`, `helpers/contract-bad-facts.js` |
| `services/media/TrackCues.js` | `track-cues.test.js` |
| `services/viewer/MaterialStores.js` | `material-cues.test.js` |
| `services/media/SubtitleCues.js` | `subtitle-cue-walk.test.js`, `subtitle-plan-waits.test.js`, `subtitle-track-numbering.test.js` |
| `services/media/SubtitleWalk.js` | `subtitle-walk.test.js` |
| `services/media/SubtitleOrchestrator.js` | `subtitle-packet-demand.test.js`, `matroska-subtitle-place.test.js`, `subtitle-local-files.test.js` |
| `services/media/container/Mp4Container.js`, `matroska-clusters.js`: the time of a line | `cue-push-carries-what-the-walk-found.test.js` |
| All of them, from the bytes of a film to the page | `cue-push-carries-what-the-walk-found.test.js` |
| `services/server/viewer-intents.js` | `viewer-intents.test.js` |
| `routes/api/subtitles/get.js`, `SubtitleController.js` | `subtitle-controller.test.js` |
| `services/transport/data-channel-handler.js` | `contract-messages-data-channel.test.js`: "no message the proxy sends has a form of its own" |
| `server.js` | `subtitle-walk.test.js`: its own statements run over fakes (`support/server-joins.js`); the last tests of it and of `material-cues.test.js` read it as text (the server cannot be started in a check) |

Out of scope: the frames of a long event and the room it waits for (`framed-store-events`); what the page shows while a store replaces another
(`cues-from-stores` in the server repository); which clusters a pass reads first (unchanged, kept in `subtitle-cue-walk.test.js`).

Depth: a line shown twice, lost or left on the screen, the bounds of a track and a pass that outlives its source are high risk, with every
case below. Which file is walked is high risk: too few leaves the viewer without lines. The log lines are low risk: the exact line once.

## 2. Levels and commands

All in `test/no-torrent/`, with `node --require ./test/no-torrent/support/refuse-torrent.cjs --test <files>`.

| Level | What it shows |
|---|---|
| Unit | the merge and the numbers; what is written, left out and said; when a file is walked; what a pass returns |
| Integration | `support/cue-readers.js`: both real readers and the owner of the lines over a Matroska file and an MP4 in memory, with the real stores and replicas; `support/viewer-intents-scene.js`: the stores over the proxy's channel handler, with seeks |
| Field | AC 4.2, with the page's change |

## 3. Cases

The contract: `track` with and without `detectedLanguage`, its texts of 256 characters; each bad track of `helpers/contract-bad-facts.js`, refused by
the writer, and by the reader in the first synchronization and after it; a store filled to its last byte with the longest `track`.

`TrackCues`:

1. A line found by both reads, in both orders, each end missing in turn; the same start to a millisecond, and one more; two texts of one
   time; one text at two times; markup that differs.
2. A line without an end: alone, before a line of the other read, before one found between. It keeps its number.
3. Taken back, another line found meanwhile, found again; taken back by the walk while the packet read holds it.
4. Nothing changed; only a cluster more. A line of markup alone.
5. Tracks, files, and sources whose keys begin alike.
6. The language from the text of both reads; none for too little; the disagreement with a default language, once.
7. Forgotten during a walk and during a packet read, with and without the source added again.
8. 200 generated sequences of reads against a plain merge. 16 times the lines below 64 times the time. The ends are found once for a pass.

`MaterialStores.cues`:

1. The store beside the chapters and another track; attached, then named. One change with the lines and `track`; then only what differs.
2. While the page is away: a line new, one with another end, one taken back; over a line in memory and over the proxy's channel.
3. A second process 600 000 ms behind which numbered the lines otherwise, and its next change. A forgotten source.
4. 10 000 lines, 10 001, 15 000 at once; after the cut a line taken back and one changed. 8 192 and 8 193 bytes, also in fewer characters.
   A store that would pass 4 194 304 bytes. A page that comes to a cut track.
5. 3 000 lines of 60 characters whole, for a viewer who is there and one who comes. After 10 001 lines and after a line that is too long the next
   seek is adopted on the same connection and new lines come.
6. One more line of 16 times as many below 64 times the time.
7. Lines whose content the contract refuses, first and in the middle of 500, handed over again as they are, with a new line, and with a content that is
   allowed; one of them in a track that then fills. A change of a line that is refused, for its content and for its size.
8. Fifty questions of a page for a track of 3 MB over a link that takes nothing; a page over a link that takes one message at a time while
   lines are found and taken back (`framed-store-events`).

The time of a line (review of 2026-12-30), both real readers over the bytes of a file, in both orders, the lines on the page after each read:

| File | Varied |
|---|---|
| MP4, movie of 600 ticks a second, text track of 1000 | no edit list; an empty edit; media that begins at 500 ms; both, in 32 and in 64 bits; a first line that ends where the media begins; composition offsets |
| Matroska | as it is; `TrackTimestampScale` of 2, also beside a text track without it; `CodecDelay` of 250 ms; a block time 40 ms before its cluster |
| Matroska, a `TrackTimestampScale` that is no finite number above 0 | NaN, infinite, 0, -2: each line at the times of a scale of 1, and one line of the log for the track; two such tracks: one line for each |
| Matroska, another valid scale | 0.5: the times it gives, nothing in the log |

By the walk alone, at the times of the media, as the packet index refuses the file: an MP4 text track with repeated edits; with composition offsets of version 2, for a
sample too many, for one too few, and beyond the end of their table, each beside an edit list. In `mp4-packet-index.test.js`: a sound track that begins within its media, the
times and the discarded part of each packet in seconds.

Around 0, through the owner of the lines to the page, in both orders of the reads: a line that ends before 0, at 0, a millisecond after it, one that begins at 0;
one without an end that the other read then states; 500 lines the first of which begins before 0.

When a file is walked: selected without anybody asking for lines; not selected: nothing of it is read; a pass that left clusters; the same after the
last viewer left the file; `fileSelected` for a first seek, the same file, another file, another source with the same number, a refused seek, a
second viewer, with subtitles chosen and off. Pieces that arrive and a torrent that becomes known call the same walk: their joining is read as text.

The server's own joins: pieces of a file that a viewer has selected and of one that is only on screen; a torrent that becomes known and another
outcome; a file selected by a seek; a source forgotten during a walk.

A pass returns a track with all its lines when a line was found or taken back or a cluster was read, and nothing otherwise. Lines found by a
pass that read no cluster more; a line that one read holds twice; the language read again when the lines change; a source forgotten while the
packet read opens its file and while it reads the tracks; a connection that closes before anyone is named on it.

The route: `trackIndex` with a number, with the fields of today and with a text gets 400, without a header of the walk.

What the specification leaves open, as the tests take it:

1. The bounds are handed to `createMaterialStores`; without them those of the contract hold.
2. `SubtitleWalk` gets the ports `trackCues` and `isWanted`, and its entry keeps the name `pushFreshCues`.
3. `clusters=<read>/<indexed>`: only `<read>` is checked, as neither `walked` nor `cues` is given the other number.
4. `records=` of `[material] cues` after a line was taken back: any digit.
5. `file` as `TrackCues` gets it may hold more than the source and the file number (the name, for the line of the disagreement).
6. Two reads that state different ends of one line: not checked.
7. The duration of a Matroska block is taken as the readers take it, without `TrackTimestampScale`.
8. "Ends at or before 0" is said of a line that begins before 0: one that begins at 0 and gets its end from another line at 0 stays, as the
   generated test of `track-cues.test.js` has it.
9. Whether a line left out for ending before 0 has a line in the log: not checked.
10. The line of the log for a `TrackTimestampScale` taken as 1 is one of the proxy's logger (`utils/logger.js`), at any level, that names
    `TrackTimestampScale` and `track <track number>`; the rest of its text is not checked.

Deliberately not covered:

1. A file of the walk for a viewer who chose a subtitle file: `isWanted` is not given the choice.
2. That no timer starts a walk: the absence of one cannot be observed without a clock to advance.

## 4. Before the code

Command of section 2 over the files of section 1: exit 0, every `todo` test listed under "failing tests". Reasons: `TrackCues.js` and
`MaterialStores.js` do not exist; the contract requires `language` of a track; a pass returns nothing for a file nobody asked about; nothing says that
a file was selected; `trackIndex` is served.

The tests of the time of a line, of refused lines, of lines around 0 and of repeated questions were written after the code of this change. Reasons: the walk takes the
time of a line from `stts` alone, and in Matroska without the track's scale and delay; the first refusal of any kind ends the track; each question has an answer of its own.

The marked tests of a `TrackTimestampScale` that is no finite number above 0 fail because the time of a line is counted with that value: with NaN
or an infinite one no line reaches the page, with 0 or -2 the lines have other times.

Without a mark, as they pass before and after: the two readers over an MP4 without an edit list, over a Matroska file as it is and over one with a `TrackTimestampScale` of 0.5; the
declaration of a track whose edit list is refused; the page over a link that takes one message at a time; the refusals of a track that lacks what today's contract requires too; in
`subtitle-controller.test.js` "a subtitle file of a source that is not running is not added by the request for it"; the changed tests of
`data-channel-viewer-lifecycle.test.js`, `subtitle-walk.test.js` (its ports, and the line of a failed walk by its content) and those that use
`support/subtitle-prerequisite.js`.

Changed: the tests of the files of section 1 that asked for lines by `cuesHeldFor`, `subtitleTracksOf` or `publish` take them from the pass or from the
owner; `contract-replica.test.js` writes `track` without `language`.

Removed, each with what it tested ("What goes" of the design):

| Test | What went |
|---|---|
| `viewer-subtitle-subscription.test.js`, all but its first test, which is now in `viewer-intents.test.js` | `wantsCues`, `wantingCues` |
| `subtitle-cue-source.test.js` | `getCues`, `cuesHeldFor`, `held` |
| `subtitle-cursor.test.js`, which called no code of the proxy | `?since`, `?after` |
| `cue-push-carries-what-the-walk-found.test.js`, its three tests of the text of the source | `publishSubtitleCues`, `publish` |
| `subtitle-cue-walk.test.js`: "the cursor is the order cues were FOUND", "a viewer's clusters are numbered first", "the warm pass walks nothing for a file nobody has asked about" | `seq`, `pushed`, the asking |
| `subtitle-plan-waits.test.js`: "cues read from a position the container withdraws", "the numbers taken back are listed", "numbers taken back by walks no push has read", "a file forgotten while a viewer's ask reads its plan" | `withdrawn`, `cuesHeldFor` |
| `subtitle-packet-demand.test.js`: "missing subtitle seed bytes", "the time of a cue read is that of its packets, without the look-up", "generated reads withdraw and renumber" (its place takes the generated test of `track-cues.test.js`) | `seed`, `cursor`, the renumbering |
| `subtitle-controller.test.js`: "subtitle serving ... rejects absent or unsupported declared tracks" | the embedded part of the route |
| `data-channel-viewer-lifecycle.test.js`: "a viewer whose newest channel closed is reached on the older connection", "a viewer whose naming channel closed is reached on the channel of the same connection their next event comes on" | `channelOfViewer`, `forgetChannel` |

Exit: `npm test`.
