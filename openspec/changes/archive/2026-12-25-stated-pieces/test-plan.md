# Test plan: a torrent's piece count is the hashes it holds

Issue torrent-tv/meta#588, rows 3, 4 and 11. Unit and integration level; no torrent, client or worker is started.

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/stated-pieces.test.js \
  test/no-torrent/source-refusal.test.js test/no-torrent/metadata-refusal.test.js \
  test/no-torrent/shared-piece-store.test.js test/no-torrent/webtorrent-internals-boundary.test.js
```

Exit: `npm test`.

## Scope and risk

- In scope: the files of `design.md`, "Files". The `.torrent` bytes are built by `test/no-torrent/helpers/torrent-file.js`
  and parsed as data.
- Out of scope: the uses of the piece count listed in `design.md`; they are not changed.
- High risk: the metadata of a magnet and the answer of an add that ends early. `getTorrent` runs on a plain object with
  a client and a torrent stand-in; the pool's source is loaded with its private names made ordinary, as in
  `tracker-announce-log.test.js`. Its import of `webtorrent` is replaced by the class of `refuse-torrent.cjs`, which
  cannot be constructed.

No test measures time. A test that waits, waits for an event of the stand-in; its `timeout` is a backstop.

## AC1 and AC3: `todo`, each failing on `5f226b13`

| Test file | Cases | Fails today because |
| --- | --- | --- |
| `stated-pieces` | another number of hashes than pieces: one fewer, one more, none, one and no content, the first file's only, the longest content | the torrent is accepted |
| `stated-pieces` | hashes not whole or not bytes; a piece length of -1, 2^32 + 1 and a text; a file of negative length in a sum that agrees; a file and a sum past 2^53 - 1 | the torrent is accepted |
| `source-refusal` | the answer is that of an unreadable file and says both numbers; nothing is registered; one log line, also for an unreadable file and a magnet without an infohash | the source is registered; no line is logged |
| `metadata-refusal` | refused metadata, as bytes and parsed: nothing is built, the torrent ends, the request and `GET /api/sources/:key/files` (502) say both numbers, the log names the torrent; the next request adds it again | the metadata is built from |
| `metadata-refusal` | bytes that do not parse reach the library; a torrent that ends with an error before its metadata; both are answered | the request is not answered |
| `metadata-refusal` | metadata as bytes is passed on parsed; a `.torrent` that disagrees is not added | bytes are passed on; it is added |
| `shared-piece-store` | a 100-byte torrent asks for 200 bytes, and holds its piece in a block of 100 | blocks have the piece length |

## AC2: not `todo`, pass on `5f226b13`

- `stated-pieces`: the accepted torrents of `design.md`, "Measurements", each named by the infohash the test computes;
  a source that is the 20 bytes of an infohash, and a magnet, which state no pieces.
- `metadata-refusal`: metadata that agrees; a torrent added from its file, which is its own metadata; metadata after the
  torrent is ready or has ended; a second add answered with the first.
- `shared-piece-store`: put and get of the one piece; a torrent of one whole piece, of one byte more, of zero and of
  unknown length keep blocks of the piece length.
- Refused already: a piece length of zero, a list in the place of the hashes, version 2 only.
- `webtorrent-internals-boundary`: `_onMetadata` is named only in the adapter.

## Added after the code

- `metadata-refusal`: an add that ends before it is ready leaves no demand and no watch of its wires; metadata that is a
  bare infohash builds nothing; a disagreeing copy does not end a torrent that took another copy while it was parsed; a
  request answered with its torrent listens to it no more.
- `stated-pieces`: a refusal of a length or of hashes that are not allowed says which one is wrong.
- `shared-piece-store`: a torrent shorter than its piece opens with the memory it is given, counted in blocks of the
  torrent's length.

## Not covered

- The largest accepted length, 2^53 - 1: with the longest piece it needs 2^21 hashes, a list that grows with the stated
  number.
- The replacement add of `getTorrent` (`decision === "replace"`): a `.torrent` that meets a torrent without metadata
  takes the branch before it, so no input reaches it.
- The 559 real files of "Measurements": they are not in the repository.
