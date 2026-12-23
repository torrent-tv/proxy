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

Step 3b (commit 3), keep and adopt: written in this change by the test writer of step 3b.

## Out of scope

- The add-on's `--store-dir /data/stores` and its backup exclusion (ha-addon change `keep-stores-in-data`).
- The playback planner's cache (made again from the kept pieces).
