# Design: add a large torrent without blocking the torrent thread

Issue torrent-tv/meta#588. Code references are to commit `d1efc1c6`; library references
are to WebTorrent 2.8.5.

## Cause

WebTorrent verifies a new torrent by asking the store for every piece, held or not
(`lib/torrent.js:805`, `_verifyPiecesUsingHash(this.pieces)`). For a piece held nowhere:

1. `SharedPieceStore.get` (`shared-piece-store.js:1832`) finds it in neither tier and asks
   for it in files held whole.
2. `pieceFromWholeFiles` (`piece-from-whole-file.js:44`) takes `Buffer.allocUnsafe` of the
   whole piece before it knows whether any file is held, then walks the files from the
   first one to the piece's own. It answers null and the buffer is garbage. For 33 278
   pieces of 4 MiB that is 130 GiB of buffers.
3. `_markUnverified` (`lib/torrent.js:884`) walks all files of the torrent.

Step 2's buffer costs time per piece. The walks of steps 2 and 3 cost pieces times files.
No step waits for a disk or a timer, so every answer comes in a microtask and the whole
check is one block of the thread.

## Measurements

Home Assistant host, 4 processors, Node 24.24.0, the installed proxy 2.114.1, a process of
its own at `nice` 19 with a WebTorrent client without DHT, trackers, LSD, uTP and peers;
generated torrents of 4 MiB pieces; 2026-12-30. The host did other work (load average 5 to 8),
so times vary between runs and are longer than those of the running proxy. "Block" is the
longest gap between two `setImmediate` turns. "Processor" is user and system time of the
process, garbage collection threads included. "After" is the prototype of this design. One run each.

| Pieces | Files | Add before | Block before | Processor before | Add after | Block after | Processor after |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 33 278 | 333 | 94.0 s | 94.1 s | 131.3 s | 1.3 s | 1.3 s | 1.2 s |
| 16 639 | 333 | 63.2 s | 63.2 s | 74.2 s | 0.9 s | 0.9 s | 1.0 s |
| 998 | 10 786 | 23.4 s | 23.4 s | 24.0 s | - | - | - |

- Growth before with pieces: processor time 1.8 times for twice the pieces, about 4 ms a piece.
- Profile, 16 639 pieces and 333 files, 73.4 s: taking the buffer 31.2 s, garbage
  collection 17.2 s, `pieceFromWholeFiles` 6.1 s, `get` 5.6 s, `_markUnverified` 1.9 s.
- Profile, 998 pieces and 10 786 files, 29.8 s: `pieceFromWholeFiles` 9.4 s, garbage
  collection 9.3 s, `_markUnverified` 4.0 s, taking the buffer 1.4 s. With 5 393 files:
  4.5, 5.8, 2.8 and 2.2 s.
- Prototype with only section 1 (the lookup), profiled: 6.5 s for 33 278 pieces and 10.7 s
  for 998 pieces and 10 786 files, of which `_markUnverified` 2.6 s. So section 2 is needed too.
- Listing the held pieces when none is held: 0.28 and 0.34 s for 33 278 pieces, 0.05 s for 998.
- 200 pieces of which 20 are on disk and right and one is on disk and wrong: before and
  after, the same 20 are trusted and the wrong one is not.

## 1. Look for a piece only in its own files

`services/storage/files/piece-from-whole-file.js`. A new inner function finds the parts of
a piece: the first file that ends after the piece's start by halving the list (files lie
end to end, in order), then its neighbours while they start before the piece's end; files
of zero length are passed over. It answers null at the first file not held whole, or when
the parts do not cover the piece.

- `pieceIsInWholeFiles` answers whether there are such parts.
- `pieceFromWholeFiles` takes the buffer only when there are, then reads as today.

`locationOf` uses the same function, so the download and demand passes that ask it piece by
piece gain too.

## 2. Check only what is held

- `SharedPieceStore.heldPieces()`: the indexes, in order, whose `locationOf` is not
  `missing`: memory, being written, disk, files held whole. The store is the owner of that
  fact; nothing is kept beside it.
- `verifyHeldPieces(torrent, onVerified)` in `services/torrent/worker/WebTorrentTailRepeatAdapter.js`,
  the one file that may use library internals: wraps `_verifyPieces` and calls
  `_verifyPiecesUsingHash(heldPieces, callback)`. A torrent with a startup bitfield, or whose
  store cannot say what it holds, goes to the original. When it ends without an error it
  tells `onVerified` the pieces, the held, the good and the milliseconds, the listing included.
- `TorrentPool.#startAdd` calls it beside `wrapOnMetadata`, before `#attachSwarmDiagnostics`,
  so the traces of startup verification stay around it.

A piece that is not listed needs no call of `_markUnverified`: `_onMetadata` has just made
its `Piece`, its bit is 0, no file is done, and the torrent is added with `deselect: true`, so
nothing would be selected.

A listed piece takes the library's own path: read, SHA-1, `_markVerified` or
`_markUnverified`. A piece that leaves the store between the listing and its read is
answered with an error and is not trusted, as today.

## Alternatives

- **WebTorrent's startup bitfield.** `_verifyPiecesUsingBitfield` hashes at most one piece of
  each file and trusts the others. Held bytes would be trusted without a check: rejected.
- **Only section 1.** Leaves 10.7 s for 10 786 files (above): the library's walk stays.
- **Giving the thread back between pieces.** The block would be shorter and the work the
  same 24 to 131 s of processor time: rejected as the fix, and not needed after it, because
  reading and hashing a held piece already gives the thread back (longest block 0.2 s with
  21 held pieces).

## The log line

`torrent-pool: [<infohash8>] added: files=<n> private=<yes|no> trackers=<n>` goes on with
` pieces=<n> held=<n> good=<n> checkMs=<n> addMs=<n>`. `addMs` runs from the add to ready;
for a link it includes the wait for the description. `held` above `good` says that the
others disagreed with their hash or could not be read. When the check was skipped or done by the library's own path,
`held`, `good` and `checkMs` are `n/a`.

## Tests

None starts a torrent client; all are under `test/no-torrent/`. Costs are counted, not timed.

1. `piece-from-whole-file.test.js`: a piece of 2^53 - 1 stated bytes in a file that is not held is
   answered null (today the buffer is refused and the call throws); a piece in one file,
   over two and over many, files of zero length between them, the short last piece, a part
   missing in the middle: the same bytes and answers as before.
2. Same file: with pieces and files both 16 times as many, the elements of the file list
   read for all pieces grow less than 64 times (16 is linear, 256 quadratic). For both functions.
3. The store's tests: `heldPieces` lists a piece in memory, one being written, one on disk
   and one in whole files, in order, without the missing ones; a closed store lists none.
4. `webtorrent-internals-behavior.test.js`, with a torrent made of plain functions: only held
   pieces are given to the hash check; none held ends without a read; a startup bitfield and
   a store without `heldPieces` go to the original; an error reaches the callback; the
   counts told are those of the pieces found good.
5. A held piece with wrong bytes is not marked verified.
6. The traces of startup verification: the batch counts the held pieces, and a batch of none
   ends as `no-change`.
7. The `added:` line with its new fields, after a check and after a skipped one.

## Docs

`docs/logs.md`: the `added:` line, and that a verification batch counts held pieces only.
`docs/storage-architecture.md`: what is checked when a torrent is added.
