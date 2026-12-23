# Proposal: Pieces, segments and whole files are kept over a restart

Issue: torrent-tv/meta#247 ("How it is solved", item 11, steps 3a and 3b), plan: issue comment 8000260410.

## Why

A graceful shutdown removes what the proxy downloaded and produced: `onClose` disposes every output and drops the
segment store (`OutputLifecycle.disposeAll`, `segmentStore.dropAll`), then destroys every torrent with its store
(`torrentPool.destroyAll`, `destroyStore: true`); the pool's constructor also removes `os.tmpdir()/webtorrent`. Pieces
resident in memory at close are never written (`SharedPieceStore.close` clears them). On the Home Assistant host
`/tmp` of the add-on container is lost on restart and update while `/data` survives both. A viewer who comes back
after a restart waits for the film to be downloaded and encoded again.

The stores have three hard-coded roots under `os.tmpdir()` and WebTorrent's own `/tmp/webtorrent`, which is the pool's
sweep directory only while `TMPDIR` is unset.

## What changes

Step 3a (commit 2), one store root:

- `bin/cli.js`: `--store-dir <path>` ("Where pieces, segments and whole files are kept; default the system temporary
  directory"), resolved once beside `stateDir`, made with `mkdirSync` (recursive), passed to `startProxyServer` and to
  the torrent thread's start data; the memory report's `diskPath` is the store directory.
- Segments in `<storeDir>/torrent-tv-hls` (`wireOutputs({ storeDir })`), whole files in `<storeDir>/torrent-tv-files`
  (`completedFilesRoot(storeDir)`), a torrent's pieces in `<storeDir>/webtorrent/<infohash>/pieces/`: the pool takes
  `storeRoot` (`<storeDir>/webtorrent`) and both `client.add` calls pass `path: path.join(storeRoot, key)`;
  `SharedPieceStore` keeps its disk tier in `<options.path>/pieces`.
- `Dockerfile`: `--store-dir /data/stores`. README option list; comments of `free.js` and `wire.js`.

Step 3b (commit 3), keep and adopt; this commit completes and archives the change:

- Close order: `EncodeRuns.close()`; once closed `planEncodersNow()` places no run. The CLI's `closeResources` calls
  it first (`stopEncoding` on the object `startProxyServer` returns), and `OutputLifecycle.disposeAll` calls it first.
- Segments: `SegmentStore.close(because)` unwatches every key, records each key's last read as the mtime of its
  `key.txt` and keeps the directories; `disposeAll` calls it instead of `dropAll`. Adoption reads each key's last use
  and seeds `OutputRetention` with it (`seed(key, since)`), so the keeping period runs from the last read, not from
  the adoption. Adoption line: `segment-store adopted <dir>: <n> segments a previous process had finished`.
- Pieces: `PieceDiskStore.write` writes `<i>.piece.part` and renames it to `<i>.piece` after the last byte; its
  constructor takes `lengthOf(index)`, and adoption removes `.part` files and skips a `.piece` file whose size is not
  `lengthOf(index)`. `keptPieces(directory, lengthOf)` (exported by `piece-disk-store.js`) is that listing, for the
  store and the pool. `SharedPieceStore.close` writes every resident piece to the disk tier, awaits every write under
  way, then closes, and logs `piece store <hash8> closed: kept <n> piece(s), <m> written from memory in <ms> ms`.
- Torrents: `services/storage/piece-store/kept-torrents.js`: `KeptTorrents.inventory({ root })` replaces the pool's
  start-up sweep; `writeTorrentRecord(directory, record)` writes `torrent.json` when a torrent is ready, if absent;
  `bitfieldOf(pieceCount, pieces)` is the startup bitfield `client.add` is given for a kept torrent (none without a
  record). The ready callback logs `torrent-pool: [<hash8>] <k> kept piece(s) taken as verified, ready <ms> ms after
  add`. `destroyAll` records each torrent's last access as its directory's mtime and destroys with
  `destroyStore: false`.
- Bounds, with no new number: kept bytes of torrents not added count in the spilled pieces' figure; over the share,
  `trimTo` removes kept torrents oldest last access first, before `reviseSpillBudgets`; `expireIdle` on the whole-file
  pass removes a kept torrent not added within `IDLE_KEEP_MS` of its last access.

## Out of scope

- The add-on's `--store-dir /data/stores` and its backup exclusion (ha-addon change `keep-stores-in-data`).
- The playback planner's cache (made again from the kept pieces).
