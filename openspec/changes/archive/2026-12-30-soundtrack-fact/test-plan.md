# Test plan: The soundtrack is a fact of the page's store (proxy)

Issue torrent-tv/meta#574, AC 3.6, the proxy's half. New and changed tests are marked `todo: "AC 3.6"`, save those that section 4 names.

## 1. Scope and risk

| Files in scope | Tests |
|---|---|
| `contract/asyncapi.json` | `contract-replica.test.js`, `helpers/contract-bad-facts.js` |
| `services/viewer/ViewerStores.js` | `viewer-stores.test.js` |
| `services/server/viewer-intents.js` | `viewer-intents.test.js`, `warm-follows-viewer.test.js` |
| `Viewer.js`, `Viewers.js`, `services/viewer/choices.js`, `services/encode/Renditions.js` | `soundtrack-from-wish.test.js` |
| `services/server/transcode-session-files.js`, both `/warm` routes, `server.js` | `warm-follows-viewer.test.js`, `audio-warm-recorded.test.js`, `held-request-says-why.test.js` |

Out of scope: `POST /api/transcode-sessions` and its write of the record (unchanged; `soundtrack-opens-with-session.test.js`); the encoders and
their plan (no change of what is planned from); the two documents of section 3.

Depth: the choice of soundtrack and the held warm-up are high risk (a viewer loses their sound, or waits for ever), with every case below. The
contract and the order of the facts are high risk (a refused fact closes the connection). The log lines are low risk: the exact line, the count and
the escaping.

## 2. Levels and commands

All in `test/no-torrent/`, with `node --require ./test/no-torrent/support/refuse-torrent.cjs --test <files>`.

| Level | What it shows |
|---|---|
| Unit | the contract's bounds and refusals; the order of one change; `intents.soundtrack`; the waits one report wakes; another file clears wish and record |
| Integration | `support/viewer-intents-scene.js`: page, data channel, stores, intents, registry, `Renditions`, routes. Faked: data channels, inventory, the port that makes a soundtrack output, the choice of a step's output, admission, the encoder |
| Field | AC 3.3 on the Home Assistant host after the page's release, as `tasks.md`, "Acceptance", last row |

## 3. Cases

The facts of a viewer:

1. Accepted: track 0 and 7, both answers. Refused by writer and reader: missing `trackIndex` or `browserPlays`, `-1`, a fraction, a text, `null`, a third field.
2. Read after the seek and before the picture; again when it changes, at a seek adopted in another file or source, in another store, and after the
   viewer was let go of. Not read with another fact, a seek in the same file, a refused seek or another connection.
3. An effect that throws: one line `fact=soundtrack`, the other facts act, the seek is answered.
4. `intents.soundtrack` keeps the wish only; a record stays; nobody is made.

The record made from the wish:

1. Every combination of: a process that never held the viewer, or a viewer let go of; `browserPlays` true or false; the segment or the init asked first.
2. No stated rate; a rate stated afterwards; a second connection; a changed wish; the first segment of another track.
3. Another file in the same store; another file in a new store without a soundtrack; an output of a file the viewer is not in; an output of
   another source with the same file number.
4. No such track (and `404` for its file, and a later wish that can be served); a track that cannot be played where nothing is re-encoded.
5. Muxed sound: the output's own soundtrack, no record, no line.
6. The file's soundtracks not known yet: no record and no line; the read after they are known makes the record.
7. Reports judged before any file of a soundtrack is asked for: the load counts the stated track in AAC, the step up the link carries only with
   the output's own soundtrack is not asked for, and the record says AAC. A second viewer of the same output without the fact is asked for that step.
8. A viewer's name with a line break, in both lines.
9. A soundtrack prepared in the file before, on the track of the same number: in the next file, whose track the browser does not play, the
   segments and the record are AAC, with the record made from the wish.

The wait of `/warm`:

1. A step while the picture plays on, with the player's own held request for the old segment.
2. A step whose segment at the new place already stands; a soundtrack and a seek, likewise.
3. Another viewer's report on the same output.
4. A report wakes the step's and the soundtrack's waits, also when the plan stays; a prepared output that has gone is left alone.
5. `server.js` hands the intents `invalidateWaits` (read as text: it cannot run in a check).
6. A held preparation of a step whose viewer's last connection closes is done with and holds nothing; one whose prepared output is disposed of is
   answered `404`.
7. A preparation whose viewer has left the prepared output keeps the segment of its last look, at every look until the viewer is on it again (a
   look for a segment puts them on it).
8. After a move, a line of the held preparation names the segment of the new place, also when the reason stays; one line for each segment waited
   for, none repeated while neither the segment nor the reason changes. A later change of the reason names the new segment too.
9. A held answer that gives no reason writes no waits line (`SegmentServing` gives none today; its return type allows it), and a held request
    that names no viewer is logged as an unnamed viewer's.

Deliberately not covered:

1. No deadline of a warm-up: the absence of a timer is not observable without advancing the clock under a running server.
2. That a seek alone wakes nothing: either answer serves the viewer.
3. A warm-up its page cancels: unchanged (`output-file-wait.test.js`).
4. A session start over a record made from the wish: unchanged write (`soundtrack-opens-with-session.test.js`).
5. The default of `viewer.audio` by itself: every case of an unknown viewer fails while there is a default.

## 4. Before the code

Command of section 2 over the files of section 1: exit 0, every `todo` test listed under "failing tests". Reasons: the store refuses
`soundtrack` as a foreign fact; `intents.soundtrack` is not a function; no report wakes a warm-up, which waits for the segment first named; the file
change keeps the record.

With the fact added to the contract alone, the failures are: a track sent as a copy where AAC is stated, no line `[viewing] soundtrack`, a record
of `{ trackIndex: 0, transcode: false }` where none is due, no `soundtrack` among the facts acted on, a step up asked for with a heavier soundtrack
stated.

The two runs of section 3, "The wait of `/warm`", item 6, carry no mark: the code before the change ends both waits.

The six cases of a hostile soundtrack in `viewer-stores.test.js`, generated from `BAD_FACTS`, carry no mark: they pass before the code too, as an
unknown fact closes the connection; the reason `schema` is checked in `contract-replica.test.js`.

The two cases of section 3, "The wait of `/warm`", item 9, carry no mark: they pass before the code too.

Exit: `npm test`.
