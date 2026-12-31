# Tasks: What the torrent thread holds is in a store that it alone writes

Issue torrent-tv/meta#574, stage 7. One commit (changesets: contract `minor`, proxy); it builds, runs and passes the repository's full command. It stands on `threads-in-envelopes`.
No test starts a torrent: `worker.js` is read as text; the threads are two ends of a `MessageChannel`.

## 1. The contract

- [x] 1.1 `contract/asyncapi.json`: `thread.sync` in the channel `torrentThread`, `thread.sync.values`, the shorter answers and `file-complete`; run `node scripts/build-contract-validators.mjs`. AC 7.
- [x] 1.2 `contract/bounds.js`: `MAX_WHOLE_FILES_BYTES`. AC 7.

## 2. The torrent thread

- [x] 2.1 `CompletedFiles`: `onChange`, `servable()`. `shared-piece-store.js`, `piece-disk-store.js`: `onStoresChanged`, `spilledBytes()`. AC 7.
- [x] 2.2 `torrent-facts.js`; `responder.js`: `facts`; `worker.js` joins them. AC 7.
- [x] 2.3 `torrent-facts.js`: `report`; `worker.js` writes it with its report of each minute. AC 7.
- [x] 2.4 `CompletedFiles.adopt`: the length of the manifest; a file without one waits for its torrent; `worker.js` calls it again when a torrent says its lengths. AC 7.
- [x] 2.5 `torrent-facts.js`, `contract/replica.js`, `responder.js`: what is said waits for the facts written before it. AC 7.
- [x] 2.6 `release-whole-file` with `isGone`: `contract/asyncapi.json`, `completed-input-file.js`, `client.js`, `worker.js`, `CompletedFiles`. AC 7.

## 3. The main thread

- [x] 3.1 `client.js`, `pool-adapter.js`: the reader in place of the four copies; the reads of a file that is gone. AC 7.
- [x] 3.2 `routes/stream/get.js`: `get` alone; `forgetWholeFile` goes. AC 7.
- [x] 3.3 `git grep -nE "forgetWholeFile|heldBytes" -- routes services/torrent` finds nothing. AC 7.

## 4. Documents

- [x] 4.1 `docs/component-architecture.md`: the owner of the four facts. `docs/layout.md`: `torrent-facts.js`.
- [x] 4.2 `docs/logs.md`: `[torrent] whole files left out`, and the `[sync]` lines of `thread.sync`, `[sync] sent` among them.
- [x] 4.3 `docs/logs.md`: the line of a file of a wrong length.
- [x] 4.4 Archive this change in the same commit.

## Tests that change

`helpers/inside-events.js` (the shorter answers, `file-complete` and `isGone`), `helpers/joined-threads.js` (the facts), `inside-contract.test.js` (three tests read those tables), `thread-responder.test.js` (the option `facts`),
`stream-route.test.js`, all in `test/no-torrent/`.

## Acceptance

| AC | Check |
|---|---|
| 7, a file that goes | idle, a smaller allowance, a newer file, its torrent forgotten, its last reader: off the main thread's list with no question asked, and before it leaves the disk |
| 7, a file gone while it is opened | GET, HEAD, `readHeld`, `readHeldRanges` and `acquireWholeFile` end as a read from the torrent |
| 7, the numbers | fresh when they change, and never older than an answer that came after them |
| 7, a file of an earlier life | empty, short, longer: removed with a line; without a length: off the list until its torrent says it |
| 7, a file that something else deleted | off the list with the first response that asks for it; not after `EMFILE` |
| 7, one writer | the main thread has nothing that writes, and what it sends changes nothing |
| Field | a film watched to a whole file on the Home Assistant host: no `[sync] refused` and no `[contract] dropped` line; the number of `thread.sync` changes in a minute, from `[sync] sent type=thread.sync` |
