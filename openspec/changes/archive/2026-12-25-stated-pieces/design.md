# Design: a torrent's piece count is the hashes it holds

Issue torrent-tv/meta#588, rows 3, 4 and 11. Code references are to commit
`43f04f07`; paths without a directory are under `services/torrent/`.

## Measurements

Node 24.23.0, this Mac, 2026-12-25. No torrent was started: files were parsed as
data, and the metadata door was run on a plain object.

- 559 real `.torrent` files: 559 accepted, none refused. All have a last piece
  shorter than the rest; 316 hold one file, 243 several; piece lengths are
  131 072 to 16 777 216; the most pieces is 33 278. None has a padding file, a
  file of zero bytes or version 2 fields, so those were built.
- Built and accepted: a short, an exact and an only last piece, padding files, a
  file of zero bytes among others, a torrent of zero bytes with one and with two
  files, a hybrid of versions 1 and 2, a piece length of 2^32.
- Built and refused: one hash too few and too many, hashes that are not whole or
  not bytes, a piece length of -1 and of 2^32 + 1, a file of negative length.
- The rule on 499 000 hashes, about the most a peer's metadata can hold (10^7
  bytes, `ut_metadata/index.js:10`): 0.006 ms.
- The block list of one piece (`torrent-piece`): 1024 entries for a piece of
  16 MiB, 262 144 entries and 2.1 MB for one of 2^32 bytes.
- `SharedArrayBuffer` of 2^32 bytes with 100 bytes written: resident memory grew
  by less than 0.1 MB.
- The store of a 100-byte torrent with pieces of 2^32 bytes asks the memory
  budget for 8 589 934 592 bytes today, 200 in the prototype.

## Where the facts go

Entries, both before anything is built from them:

1. `.torrent` bytes: `deriveSourceKey` (`utils/torrent-source-key.js`) already
   parses them, for `POST /api/sources` (`store/source-registry.js`), the pool and
   its adapter (`torrent-pool.js:2173`, `worker/pool-adapter.js:61`).
2. The metadata of a magnet, from peers or from its `xs` address:
   WebTorrent's `Torrent._onMetadata` (`webtorrent/lib/torrent.js:555`), which
   then makes the files, the store and one object per piece.

Uses that follow `length`, `pieceLength` and their quotient: `torrent-pool.js:1000`
and `:1034`, `held-bytes.js:73,127,152,203`, `demand-progress.js`,
`demand/pieces.js`, `download/SwarmSelection.js:344`,
`download/SelectionLimit.js:151`, `download/TailRepeat.js:96`,
`download/FutureDownload.js`, `services/viewer/playback-readiness.js:1505,2980`,
the store (`services/storage/piece-store/shared-piece-store.js:486`),
WebTorrent's files and `torrent-piece`. None gets a check of its own.

## 1. The rule

One pure function, `utils/stated-pieces.js`, on a parsed torrent; it counts the
pieces with `pieceCount` of `services/torrent/demand/pieces.js`:

1. the piece length is a whole number from 1 to 2^32;
2. each file's length is a whole number from 0 to 2^53 - 1, and so is their sum.
   Each file, because a negative one could make a sum agree;
3. `pieces` is a byte string of 20 bytes times `ceil(length / piece length)`.

Sources. 3: BEP 3, `pieces` is a string whose length is a multiple of 20, one
SHA-1 per piece, and all pieces but the last have the piece length. Padding files
(BEP 47) are entries of `files` and count in the length. 1: BEP 3, a request
names its block by a 32-bit `begin` (`bittorrent-protocol/index.js:487`), so
no byte past 2^32 of a piece can be asked for. 2: the integers a double holds
exactly.

After it the number of pieces is a number of hashes held, 20 bytes each, and
every walk over pieces grows with the size of the torrent's own metadata. As
supporting evidence, libtorrent refuses the same disagreement
(`torrent_info.cpp`, `torrent_invalid_hashes`).

Version 2 (BEP 52): a torrent of version 2 only has no `pieces`, and
`parse-torrent` 11.0.24 refuses it today. A hybrid has the fields of version 1,
for which the rule holds; `file tree` is not read.

A torrent of zero bytes with no hash agrees with itself and stays accepted. A
source that is only an infohash states no pieces; the rule is asked when its
metadata arrives (section 3).

The function returns null or the disagreement with the stated and the real
number: "states N bytes in pieces of P, which is E pieces, and holds H piece
hashes".

Test: the built torrents of "Measurements", through `deriveSourceKey`; the work
of the refusal is the parse, with no list of pieces made.

## 2. The `.torrent` door

`deriveSourceKey` throws the disagreement after the parse, for `.torrent` bytes.
The answer is the one of a file that cannot be parsed: `POST /api/sources`
fails with the message, and nothing is registered or added. The route logs
`source refused: <message>` and throws on, for every refusal of `upsert`; today
it logs none.

Test: the answer, the log line, and that the registry is empty after it.

## 3. The metadata door

`worker/WebTorrentTailRepeatAdapter.js` owns WebTorrent's private methods. A new
`wrapOnMetadata` beside `wrapOnStore` is put on the torrent `client.add`
returned, in the same turn as the other wrappers, before its metadata can arrive:

1. metadata already here or torrent destroyed: nothing, as the original;
2. a parsed torrent is taken as it is, bytes are parsed; bytes that do not parse
   go to the original, which destroys the torrent with that error;
3. a disagreement destroys the torrent with it; otherwise the original gets the
   parsed torrent, so nothing is parsed twice.

`getTorrent` waits for `ready` or for an error of the client. The pool's own
listener for the torrent's errors (`torrent-pool.js:2088`) makes WebTorrent emit
them on the torrent and not on the client (`webtorrent/lib/torrent.js:1015`), so
an add that dies before `ready` is not answered. `getTorrent` listens on the
added torrent until it is ready: an error takes the entry out of `#pending` and
rejects. An error "duplicate torrent" is left out: WebTorrent destroys the second
add with it and then answers with the first (`webtorrent/index.js:266`).
`GET /api/sources/:key/files` then answers 502 `Could not load torrent metadata:
<message>`, and the pool logs `torrent-pool: [<hash>] died: <message>`.

The next request for the same magnet adds it again and gets the same answer.

Test, on a plain object in the place of a torrent: refused metadata builds
nothing and rejects; good metadata is passed on parsed; bytes that do not parse
reach the original; a duplicate resolves; `#pending` is empty after a refusal.

## 4. The store's block

`SharedPieceStore` takes blocks of the piece length. A piece is never longer than
the torrent, so the block is the smaller of the two; for a torrent of unknown or
zero length it is the piece length, as now. Only a torrent of one piece changes.

Test: what a store of a 100-byte torrent asks the budget for, and a put and get
of its one piece.

## What still grows

- Lists and walks over pieces, with the hashes held.
- A torrent whose pieces really are of up to 2^32 bytes asks the memory budget
  for at least two of them (`MIN_RESIDENT_PIECES`); the budget divides what it
  has, and memory is taken as bytes arrive.

## Not changed

The uses listed above, the selection of pieces, the disk store, and any torrent
that agrees with itself.

## Files

New `utils/stated-pieces.js`; `utils/torrent-source-key.js`,
`routes/api/sources/post.js`, `worker/WebTorrentTailRepeatAdapter.js`,
`torrent-pool.js`, `services/storage/piece-store/shared-piece-store.js`.
