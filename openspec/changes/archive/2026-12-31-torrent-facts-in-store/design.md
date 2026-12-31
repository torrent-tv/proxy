# Design: the torrent thread's facts in a store

Lines are those of proxy `1f296c04`. The project design is `research/event-system-design-2026-12-24-ttv574.md` in the repository meta, "Inside the programs". The envelope between the threads is that of
`threads-in-envelopes`.

## The store

`thread.sync`, one for the life of the process. The torrent thread is its only writer (`createWriter`), the main thread its only reader (`createReader`), both of `contract/replica.js`. A `thread.sync` event has a
`subject`, the id of the store, and no `causationid`; both threads send it, as in every other store. Its values, closed, are in `thread.sync.values` of `contract/asyncapi.json`, and their checks in `validators.js`, where
`replica.js` looks for the facts of every store.

| Fact | Form | Read by |
|---|---|---|
| `wholeFiles` | an object from `<infoHash>/<fileIndex>`, the hash in lower case, to `{ path, length, name }` | `/stream`, the subtitle walk, the encoder's inputs |
| `wholeFileBytes` | a whole number | the owner of the disk |
| `spilledBytes` | a whole number, of all piece stores together | the owner of the disk |
| `memoryClaim` | `{ held, wanted }` | the owner of memory |

## `services/torrent/worker/torrent-facts.js`

`createTorrentFacts({ readings, send, log })` returns `{ changed, flush, receive, report }`.

- `readings` is `{ wholeFiles, wholeFileBytes, spilledBytes, memoryClaim }`, four functions that say what is true now. `wholeFiles` returns a `Map`, the file wanted longest ago first.
- `send({ type, subject, data })` sends to the main thread. The store is filled and attached at the start.
- `changed()`: something may have changed. At the end of the turn of the event loop the readings are taken once, and what differs from the store is written, all in one change. Nothing that is equal is sent.
- `flush()` writes at once what `changed()` left for the end of the turn. It returns `null` when each change has been given to `send`, and otherwise a promise that is fulfilled when the last one was, or failed.
- `receive(event)` gets the `thread.sync` events of the main thread.
- `report()` returns `[sync] sent type=thread.sync messages=<n> bytes=<n>`, what `send` was given since the last `report()`, and begins anew; `null` when it was given nothing. `bytes` counts `data` as JSON text.
  `worker.js` writes it with `logger.info` in the report it already makes each minute (`STORE_REPORT_INTERVAL_MS`), a line of its own: the other lines there are each of one piece store and are left out while its
  figures stay. The first line has the first synchronization too; after it a message is a change.

`createResponder` gets `facts`, `{ receive, flush }`: `thread.sync` goes to `receive`; a wrong one is dropped with its line and answered to nobody, because nobody waits for it. It calls `flush` before every
answer (`result`, `error`) and before `file-complete` and `holdings-changed`. `say` gets `subject` too.

The first change of a turn is posted in the call that writes it; the library queues the next ones until its save of the first has ended, which takes microtasks (measured by the review of 2026-12-31: a second change came
after its announcement at a distance of 0 to 7 of them). So `say` posts at once when `flush` returns `null` and nothing waits. Otherwise the message waits for that promise, and so does what is said after it: answers
and all kinds of the torrent thread but `fragment`, which carries no fact and holds a piece, and `thread.sync` itself. An answer that turns out not to be cloneable when it is posted becomes the error of its question, as one
that did not wait.

## Who says that something changed

- `CompletedFiles({ ..., onChange })`: called when what `peek` finds or what `bytes` weighs has changed: a file kept, a file taken up at the start, the beginning of a removal, its end, its failure, and a file
  that is to go once its reader has finished. `servable()` returns the files `peek` finds, the one wanted longest ago first. A file is off the list before its removal from the disk begins.
- `shared-piece-store.js`: `onStoresChanged(listener)` returns the function that ends it; the listener is called after any change of `memoryClaim()` or of `spilledBytes()`, new, the sum over all stores. That is: a store made or ended, a
  piece in memory or out of it, a piece written to the disk or forgotten there, a read window, a hold on a piece, a measured write.

- `adopt(lengthOf)`: the length is what `lengthOf` says, the torrent's word, and where that is `null` the `length` of the file's entry in `manifest.json`: an object with a whole number, not below 0. Without either the file
  is off the list. The bytes of a file kept before this change could be lost in a power cut and its name not; the manifest is written after the rename and holds the length that the bytes had. `keep` now flushes the bytes
  (`fsync`) before the rename: it runs on a thread of libuv's pool, and on the Mac of the implementer 2 GiB took 43 ms, in which the event loop never waited longer than 0.1 ms. `worker.js` calls `adopt` at the start with
  `() => null`, and again with the lengths of a torrent once it knows them. Only the first call reads the directory; a further one compares what is held, so a request for a stream costs no reading of the disk. A file that is
  held already is not taken up twice, and one whose torrent states another length is removed, whatever its manifest said. A file taken up by its torrent's word gets its entry in the manifest. A manifest above 256 000 bytes is
  not read (chosen, the size of the list).
- A file without a stated length is on the disk, so its bytes count in the weight of the whole files. It goes after the same idle period as a listed one, counted from the start of the proxy, and before any listed one when
  room is needed: it does not stay for ever because its torrent does not come back. When its torrent confirms the length, its idle period starts anew, as that of a file newly kept, because somebody has just opened that
  torrent.
- The lease of `acquire`: `release({ isGone })`. With `isGone` the owner looks at the file itself; only `ENOENT` or another length than the recorded one takes it off, by the way of a file that is to go after its last reader, and counts in `removed`, so that
  `holdings-changed` is said. The main thread's word alone takes nothing off: it may be about a file that was kept again since.

## The main thread

- `wholeFiles` of the client and of `WorkerTorrentPool` is `{ get(key) }` over the replica and has nothing that writes. The other three are read from the replica: 0, and `{ held: 0, wanted: 0 }`, before the first
  synchronization, as before the first reply today.
- `/stream` (`routes/stream/get.js`) asks `wholeFiles.get` and takes nothing off the list; `forgetWholeFile` goes.
- `acquireWholeFile`: when the open fails with `ENOENT`, or the file has another length than the recorded one, `release-whole-file` has `isGone: true`; the field is absent otherwise (`contract/asyncapi.json`: optional, `const` true).
- `readHeld` and `readHeldRanges`: when the file cannot be read, or does not have the bytes, the torrent thread is asked in the same call. Today they return `null` once and work the next time.
- `file-complete` becomes `{ sourceKey, fileIndex }`; it still tells the subtitle walk to read on. The file is on the list when it arrives.
- The answers of `spill-allowance`, `memory-allowance`, `whole-files-allowance` and `release-whole-file` are `true`, and the answer of `acquire-whole-file` has no `heldBytes`.

## Situations

| Situation | What happens |
|---|---|
| A file is removed while the main thread opens it | The open fails, or the torrent thread answers `acquire-whole-file` with `null`. The request goes on as a read from the torrent. No error reaches the viewer |
| A file is removed while a response reads it | It is not: the lease of `acquire-whole-file` holds it, as today |
| A file is deleted, or its length changed, by something else than the proxy | The first response that asks for it finds that out: the torrent thread looks and takes it off. A read of held bytes goes to the torrent and says nothing; without responses the file is idle and goes after its period |
| Files that an earlier life of the proxy left | At the length of their manifest they are on the list at once. Today they were only when their torrent had been opened and closed again, which compared the length |
| A file that a power cut left short, or without a manifest | Removed with a line; or off the list until its torrent says the length. The film is read from the torrent |
| More files than one message takes | See below |
| A bad fact, a defect of our own | The replica ends with one `[sync] refused` line: no file is whole and the numbers are 0. Films are read from the torrent. The thread goes on |
| The torrent thread ends | The proxy ends, as today |

## Bounds

The first answer of a store takes 258 048 bytes (`contract/replica.js`: 262 144 less 4 096), and a fact beyond it would be left out whole, so the old list would stay: the fault again. So `contract/bounds.js` gets
`MAX_WHOLE_FILES_BYTES = 256_000` (chosen: it leaves 2 048 for the three numbers), counted as the store sends the list, JSON text inside JSON text. Above it files are left out from the one wanted
longest ago on, with one line `[torrent] whole files left out files=<n> of=<n>`, not repeated while it says the same. A file left out is read through the torrent thread, which still has it.

## What it costs

A change of one number costs 54 microseconds of processor on both sides together (this Mac, 2026-12-31, 5 000 changes over a `MessageChannel`, one in each turn, less an empty message). The changes are those of
pieces, not of messages: a piece arrives, is spilled or is held for a read, and all that happens in one turn is one change. No timer and no poll is added. A period in place of the turn would be a chosen number, and
nothing measured asks for one yet; the field check counts the changes with the line of `report()`. To count the bytes of a change of one number costs 0.2 microseconds, of the longest list 0.4 ms (this Mac,
2026-12-31), and the list is sent only when its files change.
