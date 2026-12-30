# Test plan: A file's chapters are a store (proxy)

Issue torrent-tv/meta#574, AC 4.1. New and changed tests are marked `todo: "AC 4.1"`, save those that section 4 names.

## 1. Scope and risk

| Files in scope | Tests |
|---|---|
| `contract/asyncapi.json` | `contract-replica.test.js`, `helpers/contract-bad-facts.js` |
| `services/viewer/MaterialStores.js` | `material-stores.test.js` (scene: `support/material-scene.js`) |
| `services/viewer/ViewerStores.js` | `viewer-material.test.js`; `viewer-stores.test.js` keeps its cases with a file that has no store (`helpers/no-material.js`) |
| `services/media/ChapterOrchestrator.js` | `chapters.test.js` |
| `services/server/viewer-intents.js` | `viewer-intents.test.js` |
| `services/transport/data-channel-handler.js` | `contract-messages-data-channel.test.js`, `viewer-material.test.js` |
| `server.js` | `material-stores.test.js`: its own statements run over fakes (`support/server-joins.js`), and the last test reads it as text (the server cannot be started in a check) |

Out of scope: the frames of a long event (`framed-store-events`), which the scene only joins; the page's own handling of old and new stores
(`chapters-from-store` in the server repository); the containers' reading of chapters (unchanged, `chapters.test.js`).

Depth: which connection is attached, when, and what it is named are high risk (a page that asks too early or of the wrong store waits for ever),
with every case below. The contract is high risk (a refused record ends the replica). When a file is read is high risk (a demand nobody withdraws
downloads for nobody). The log lines are low risk: the exact line and the escaping.

## 2. Levels and commands

All in `test/no-torrent/`, with `node --require ./test/no-torrent/support/refuse-torrent.cjs --test <files>`.

| Level | What it shows |
|---|---|
| Unit | the contract's bounds and refusals; what `MaterialStores` writes, attaches and names; when `ChapterOrchestrator` reads; which report asks for a reading |
| Integration | `support/viewer-intents-scene.js`: page, data channel, `ViewerStores`, `MaterialStores`, intents, registry. Faked: data channels, encoders, the source |
| Field | AC 4.2, with the page's change |

## 3. Cases

The contract: each state with and without a reason of 256 characters; the least section, one with every field, each type, a withdrawal; each
bad section and state of `helpers/contract-bad-facts.js`, refused by the writer, and by the reader in the first synchronization and after it.

`MaterialStores`:

1. The first result: attached to all connections of the file, then named; two pages, one with two connections; a page of another file.
2. A section: absent instead of null, ends at zero, a parent, each choice of the title (blank ones first, trimmed, all blank, none).
3. The state: no reason while pending; none for an empty one; 256 of 300 characters.
4. An equal result: no message, line or name. One result is one change; then only the record that differs.
5. A shorter list, the same again, a longer one. 4 096 chapters, one title of 8 192 bytes.
6. Read while the page is away: three results, a shorter one among them. A second process 600 000 ms behind, and a change after it.
7. One of two viewers leaves; a connection attached twice; one never attached is detached; `forget` of the connection for each store.
8. A question: attached, attached to another file, attached to none, an unknown store.
9. A forgotten source: with and without a viewer, a source whose key begins alike, the next reading.
10. The line of each written result; a reason with a line break.
11. A reason cut between characters; one of two pages leaving a file without a store; nothing keeps the stores of a forgotten source.
12. The server's own joins: the report that reads a file's chapters, the store its result makes and who is told; a reading given up only when
    the file is neither selected nor on screen; a forgotten source.

`ViewerStores`: no store at the seek; a store at the seek; a store made afterwards for three connections of two viewers; a refused seek; a seek in
the same file; another file, another source with the same file number; another store of the page; a second connection and the end of the first;
every connection closed and back; a viewer let go of with an open channel; a restarted proxy; a forgotten source; a question to another file's
store, to an unknown one, and as the first event of a connection.

The reading: read once for several requests; not read again while its bytes are missing, nor when complete; goes on when bytes arrive; two files; given up
only when incomplete and not wanted, with its demand, and begun again by the next request; given up or forgotten before its first result; waits
for its room, holds the size of its result until it is forgotten; one line for the wait and one for its end, none when the bytes are here.
A file unknown at the first request; a failed reading; a reading forgotten while the containers read; one of two files given up. It is
asked for by a report with `playing: true`, on an output or without one, of a viewer who is here.

A reading that failed (review of 2026-12-30), over the server's own joins and the shipped intents, with all bytes here: reports of the same viewer
do not begin it again; it is read once more after they select the file again, also when that fails too, and after another viewer selects it. A file
that is selected and not played, one whose reading has not said anything yet or waits for bytes, and one that is read are not read again by a selection. Of two files whose
reading failed only the selected one is read again.

What the specification leaves open, as the tests take it:

1. A reason that is an empty text is left out, as `name` refuses it.
2. `records=` of the line is checked only where every record of the store is a chapter.
3. The lines of a wait are read from an option `log` of `ChapterOrchestrator` and from `utils/logger.js`: either may write them. `file=` is the
   first 8 characters of the source and the file's number, as in the line of the result.
4. The selection of a file whose reading failed reads nothing itself; the report that follows does. A selection made while a reading runs is not
   remembered (decided 2026-12-30): when that reading then fails, `error` stays until the next selection or new bytes, for the first reading and for a later one.
5. A reading that failed is one that threw (`chapter-request-failed`). Whether a file whose chapters are damaged is read again is not checked.
6. Whether a `material.sync` question that is a connection's first event is answered, when the viewer already has a file: not checked.

Deliberately not covered:

1. A title above 8 192 bytes in a result: the reader of chapters refuses it before (`CHAPTER_LIMITS.textBytes`).
2. That no timer ends a reading: the absence of one cannot be observed without a clock to advance.

Quantities of AC 4.1: 3 000 cues, 10 001 cues and a cue above 8 192 bytes are those of `cues-stores`.

## 4. Before the code

Command of section 2 over the files of section 1: exit 0, every `todo` test listed under "failing tests". Reasons: `MaterialStores.js` does not
exist; `chapters.read` is not a function; the store refuses `state` and `chapters` as foreign; `material.sync` is dropped as a type the proxy
does not take; a playing report asks for no chapters.

The test of a failed reading that a selection begins again was written after the code of this change; it fails because nothing but new bytes begins
that reading again.

Without a mark, as they pass before and after: "a file whose chapters are read or are being read is not read again when it is selected …" of
`material-stores.test.js`; the tests of `viewer-stores.test.js`, `data-channel-body-room.test.js` and
`actual-action-trace-review.test.js`, whose stores gain the port `material`.

Changed: of `chapters.test.js` the shared reading, the two files of a source, the reading forgotten before its result and the shared memory are
written for `read`; the two loops over store types of `contract-messages-data-channel.test.js` gain `material.sync`;
two checks of `advice-and-sessions-facts` in `viewer-stores.test.js`, of all the proxy says after a seek, leave out the name `material`, which that
change does not know: `viewer-material.test.js` checks it. The order of a new store's facts there has `sessions`, of that change.

Removed, each with what it tested ("What goes" of the design): `chapters.test.js`, "recreated chapter cache has a distinct revision generation" and
"route rejects missing index and does not await discovery"; `data-channel-viewer-lifecycle.test.js`, "chapter changes reach only the requested file
and stop after channel closure" and "a live chapter notification send failure is logged at warn or error".

Exit: `npm test`.
