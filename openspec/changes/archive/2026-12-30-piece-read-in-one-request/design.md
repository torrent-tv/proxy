# Design: piece-read-in-one-request

Runs 1 and 2 as in `fragment-answer-in-process/design.md`; all 54 video fragments. Code anchors are proxy `origin/main`
ec161784.

## 1. What `fetchMs` of a made fragment consists of

From the `[fragment-file]` line and the times of the `sent` line; ms; the second sends of run 2:

| fragment | requests | `fetchMs` | before the file | look | read of the file | its turns | answer to headers |
|---|---|---|---|---|---|---|---|
| 00001 | 32 | 3304 | 309 | 28 | 2954 | 69 | 13 |
| 00002 | 26 | 4985 | 108 | 11 | 4770 | 26 | 97 |
| 00003 | 16 | 3085 | 336 | 17 | 2432 | 16 | 300 |
| 00004 | 16 | 2444 | 228 | 13 | 2133 | 18 | 70 |
| 00005 | 16 | 627 | 35 | 21 | 534 | 23 | 37 |
| 00006 | 18 | 998 | 103 | 16 | 858 | 20 | 20 |

"Requests" is 3 (`open`, `fstat`, `close`) + `bytes` / 524 288 rounded up. The turns are at least the requests, and equal to them where
the thread is busiest. "Before the file" has the relayed request, the route and the rewrite of the bytes.

Whys: the wait is the file read; the read takes one turn a request; the requests are many because `readFile` splits a file
of known length into 512 KiB. The same root as the send, one level lower: material that exists is moved in small
parts, each costing a turn. It is **independent** of the send: neither change shortens the other's wait.

Not covered: a fragment that is not made (`fetchMs` of 7 to 8 s after a seek forward is a hold), the 11 to 748 ms before and after the read.

## 2. Alternatives

| way | requests | effect | cost |
|---|---|---|---|
| **one read of the whole length** | 4 | 3.85 s to 0.48 s (probe, 14.72 MB) | one function |
| `readFileSync` | 1 turn | blocks the main thread for the read of the disk | not acceptable |
| keep made pieces in memory | 0 | a new holder of bytes in the storage budget | a cache; not needed for this gain |
| read in the torrent thread | 2 messages | that thread is as busy (0.42 core, waiting 0.52) | moves an owner |

Memory: the same one buffer of the file's length. One pool thread holds one longer request instead of many short ones; the pool
has 64 (`bin/thread-pool.js`). The making of fragments and the download are not touched.

## 3. Predicted for the host

Four turns in place of 16 to 69. By the length of a turn in the same reads (43 to 183 ms in run 2's second sends) that is 0.2 to 0.8 s.
**Assumption**: the disk or page cache gives the whole piece within a few turns, as `idleMs` of 0 to 20 ms suggests. The host run
settles it: if the disk needs longer, `idleMs` or `turns` of the `[fragment-file]` line grows.

## 4. The change, in order (one commit)

One owner reads a made piece whole: `SegmentStore.readSegmentBytes` (`services/storage/segment-store/SegmentStore.js:936`,
`readFile` at `:940`). `SegmentServing.js` asks it at the four places that need a whole piece: the rewrite before an answer
(`:378`), `#storedPieceOf` (`:622`), `#deriveInitFromPieces` (`:975`) and `#keepHeaderFrom` (`:1056`). So the change is in
the store, and those four stay as they are.

1. `utils/read-whole.js`, new, imports `node:fs/promises` only: `readWhole(filePath)` opens the file, takes its length from
   `handle.stat()`, allocates `Buffer.allocUnsafeSlow(size)` (what `readFile` does), reads at the position reached until the
   length is reached or a read gives 0 bytes, and closes the handle in `finally`. It returns the bytes read, a `Buffer`
   (`subarray` when the file became shorter). Errors pass through with their `code`.
2. `SegmentStore.readSegmentBytes`: `readFile(full)` becomes `readWhole(full)`; the import of `readFile` goes. The checks
   around the read (the same path and physical identity before and after, the copy proof's envelope) stay. The store's
   synchronous reads (`readFileSync`) wait for no turn and stay. The two `readFile` of an init file in `SegmentServing.js`
   stay: an init is smaller than one request.
3. `docs/logs.md`: at the `[fragment-file]` line, that a piece takes four requests, so `turns` near 4 on a busy thread is
   the least. `docs/layout.md`: `utils/read-whole.js` in the list of `utils/` files.
4. `test/no-torrent/copy-piece-boundary-proof.test.js`, "a whole read spanning a same-path ordinary replacement never returns
   stale original bytes", holds the read by replacing `fs.promises.readFile`. After step 2 that is never called and the check
   waits until its timeout. The test writer moves the hold to the read this change makes.
5. Changeset for `@torrent-tv/proxy`, e.g. "Parts of a film that are already made start to load sooner when the proxy's computer is busy."

## 5. Failure paths

| case | result |
|---|---|
| no such file | `ENOENT` from `open`, handled by the callers as today (held again) |
| removed or replaced during the read | the handle reads the old file whole; the store sees another path or identity and returns null, as today |
| shorter than `stat` said | the bytes there are; the store's identity check and the track check judge them, as today |
| empty | an empty buffer |
| a read fails | the handle is closed, the error passes |
