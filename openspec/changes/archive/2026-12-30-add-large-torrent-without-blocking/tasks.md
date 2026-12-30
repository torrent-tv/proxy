# Tasks: add a large torrent without blocking the torrent thread

Issue torrent-tv/meta#588.

- [x] 1. `piece-from-whole-file.js`: the parts of a piece by halving the file list, the buffer
      only when all parts are held; tests 1 and 2 (section 1).
- [x] 2. `SharedPieceStore.heldPieces`; test 3 (section 2).
- [x] 3. `verifyHeldPieces` in `WebTorrentTailRepeatAdapter.js`, called by
      `TorrentPool.#startAdd`; tests 4 to 6 (section 2).
- [x] 4. The fields of the `added:` line; test 7 ("The log line").
- [x] 5. `docs/logs.md` and `docs/storage-architecture.md` ("Docs").
- [x] 6. A patch changeset, this change archived.
