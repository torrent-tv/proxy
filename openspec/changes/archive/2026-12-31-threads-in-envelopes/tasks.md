# Tasks: The messages between the proxy's threads are events of the contract

Issue torrent-tv/meta#574, stage 7. One commit (changesets: contract `minor`, proxy); it builds, runs and passes the repository's full command. `torrent-facts-in-store` stands on it.
No test starts a torrent: `worker.js` is read as text, and the worker is an emitter or a `MessageChannel`.

## 1. The contract

- [x] 1.1 `contract/asyncapi.json`: the channels `torrentThread`, `cacheWorker` and `page`, their messages and schemas, `thread.result.answers`, `threads` in `envelope.source` (`design.md`, "The kinds", "The server's cache worker", "The page's events"). AC 7.
- [x] 1.2 `scripts/build-contract-validators.mjs`: the second file; run it. AC 7.
- [x] 1.3 `contract/inside.js`; `createStore` in `contract/replica.js`; `exports` and `files` of both packages. AC 2.1, 2.2, 7.

## 2. The threads

- [x] 2.1 `protocol.js`, `channel.js`, `responder.js`. AC 2.1, 2.2.
- [x] 2.2 `worker.js`, `client.js`. AC 2.1, 2.2.
- [x] 2.3 `git grep -nE "LIST_FILES|CHUNK|PIECES_ARRIVED|STREAM_HIGH_WATER|list-files|chunk-ack|pieces-arrived" -- services` finds nothing. AC 7.

## 3. Documents

- [x] 3.1 `docs/layout.md`, "`services/torrent/worker/`" and "`contract/`": the new files. `AGENTS.md:35`: two generated files. `README.md:387`: the document also describes the messages inside the programs.
- [x] 3.2 `docs/logs.md`: `[contract] dropped` with `from=main-thread` and `from=torrent-thread`.
- [x] 3.3 Archive this change in the same commit.

## Tests that change

`contract-document.test.js`, `install-native-package.test.js` (the two new files of the package), `the-channel-has-both-ends.test.js`, `torrent-worker-exit.test.js`, `words-of-the-proxy.test.js`, `worker-channel.test.js`, `helpers/fake-torrent-worker.js`, all in `test/no-torrent/`.

## Acceptance

| AC | Check |
|---|---|
| 7, each kind | the kinds of the document, of `protocol.js` and those that are sent are the same |
| 7, each page event | the 50 events and no other; a wrong field is refused at that field |
| 7 and 2.2, the cache worker | its four messages, and no `slot.*`; a wrong field, attribute or sender is refused at that place |
| 2.1 | every message of the main thread is read back as an event; an answer reaches its question by `causationid` |
| 2.2, a wrong question | one line, nothing is run, the caller gets an error |
| 2.2, a wrong answer, fragment or end of a read | one line, the caller or the read ends with an error, the piece is let go |
| Bytes | the memory of an answer that owns it is gone from the sender; a fragment is seen through the same memory |
