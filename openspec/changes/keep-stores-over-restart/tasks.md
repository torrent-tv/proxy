# Tasks: keep-stores-over-restart (torrent-tv/meta#247, item 11, steps 3a and 3b)

Branch `fix/ttv-247-keep-stores-over-restart`, commits 2 (step 3a) and 3 (step 3b). No check on this Mac starts a
real torrent: the stores are real, in temporary directories; the CLI, the torrent pool and the torrent thread are read
in their source, because each constructs a WebTorrent client (`refuse-torrent.cjs` makes it throw,
`scripts/check-tests-start-no-torrent.mjs` refuses a check that constructs `TorrentPool` or names the CLI or the
thread). `refuse-torrent.cjs` is loaded.

## Pass/fail command

Step 3a, only the test files of this step and of the files it touches, never the whole `npm test`:

```
npm run lint && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/store-dir.test.js \
  test/no-torrent/state-dir-resolved-once.test.js \
  test/no-torrent/install-native-image.test.js \
  test/no-torrent/shared-piece-store.test.js \
  test/no-torrent/piece-store-slow-disk.test.js \
  test/no-torrent/dials-against-limit.test.js \
  test/no-torrent/removed-peers-leave-queue.test.js \
  test/no-torrent/memory-report-policy.test.js
```

CI runs `npm test` (lint plus every `no-torrent` test).

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-52 | `--store-dir <dir>` puts segments in `<dir>/torrent-tv-hls`, whole files in `<dir>/torrent-tv-files`, a torrent's pieces in `<dir>/webtorrent/<infohash>/pieces/` (the fake WebTorrent sees `path`), and the budget's disk for them is `deviceOf(<dir>)`; without the option the root is `os.tmpdir()`; the Dockerfile passes `/data/stores`. | `test/no-torrent/store-dir.test.js` |

## Tasks

1. [x] Test writer, step 3a (skill `writing-tests`): this change and the test plan below; the tests of AC-52 marked
   `{ todo: 'AC-52' }`, each shown to fail on `7c01a098` for its AC's reason.
2. [ ] Implementer, step 3a: issue item 11, step 3a; one changeset; removes each `todo` the step makes pass; the
   pass/fail command exits 0. One commit; the change stays open for step 3b.

## Test plan

Written by the test writer.

### 1. Scope and risk

Files in scope and their tests, step 3a:

| file | tests |
|---|---|
| `bin/cli.js` (`--store-dir`, resolved once, default `os.tmpdir()`, handed to `startProxyServer`; `diskPath`) | `store-dir.test.js`, source-level |
| `server.js` (`completedFilesRoot(storeDir)`, `storeDir` to `WorkerTorrentPool` and `wireOutputs`) | `store-dir.test.js`, source-level |
| `services/server/wire-outputs.js` (segment store root `<storeDir>/torrent-tv-hls`) | `store-dir.test.js` |
| `services/storage/files/CompletedFiles.js` (`completedFilesRoot(storeDir)`) | `store-dir.test.js` |
| `services/torrent/torrent-pool.js` (`storeRoot`, `path` at both `client.add` sites, no `os.tmpdir()`) | `store-dir.test.js`, source-level |
| `services/torrent/worker/worker.js` (whole files and torrents under the store directory) | `store-dir.test.js`, source-level |
| `services/storage/piece-store/shared-piece-store.js` (disk tier in `<path>/pieces`) | `store-dir.test.js` |
| `Dockerfile` (`--store-dir /data/stores`) | `store-dir.test.js` |

Files out of scope: `services/storage/free.js` and `services/storage/wire.js` (comments only; the budget's disk of the
segments and the spill is already `deviceOf(segmentStore.root)`), README (text).

Depth per risk area:

1. Where the stores live: high; a store outside the named directory is lost on the host's restart. Each of the three
   stores, with the directory named and without it.
2. Torrent startup: the pool and the thread are read in their source only; nothing here constructs them.

### 2. Types and levels

Unit, `node:test`: `completedFilesRoot`; `wireOutputs` with and without `storeDir` (its segment store's `root`);
`SharedPieceStore` given the options WebTorrent gives a store (`path`, `name: "<name> - <hash8>"`, `torrent`,
`length`) and a memory of two pieces, so that pieces spill to its disk tier in a temporary directory.

Source-level, as `dials-against-limit.test.js` and `state-dir-resolved-once.test.js` do: the CLI, `server.js`, the
pool and the thread, comments taken out (`codeOf`). The acceptance criterion's "fake WebTorrent sees `path`" is
checked on the options object of each `client.add` in the pool's source, because the pool cannot be constructed here
(see the head of this file).

The Docker image: its `ENTRYPOINT` read as JSON.

### 3. Case coverage

| test | AC | case |
|---|---|---|
| whole files are kept in torrent-tv-files under the store directory | AC-52 | `completedFilesRoot(dir)` |
| PINNING: with no store directory whole files are kept in the system temporary directory | AC-52 | default, passes before and after |
| segments are kept in torrent-tv-hls under the store directory | AC-52 | `wireOutputs({ storeDir })` |
| PINNING: with no store directory segments are kept in the system temporary directory | AC-52 | default, passes before and after |
| a torrent's spilled pieces are kept in pieces/ under the path the torrent is given | AC-52 | the torrent's directory holds only `pieces/`, with a `.piece` file |
| every client.add of the torrent pool gives the torrent its path under the store root, named by its infohash | AC-52 | both sites |
| the torrent pool names no temporary directory of its own: its root is the one it is given | AC-52 | no `os.tmpdir()`; constructor takes `storeRoot` |
| the CLI offers --store-dir and resolves it once, to the system temporary directory by default | AC-52 | option; one read; default |
| the disk the CLI reports and measures for the stores is the store directory's | AC-52 | `diskPath: storeDir` |
| the CLI hands the store directory to the server | AC-52 | `startProxyServer({ ..., storeDir })` |
| the server keeps whole files and segments under the store directory and hands it to the torrent thread | AC-52 | `completedFilesRoot(storeDir)`; `wireOutputs({ ..., storeDir })`; `WorkerTorrentPool({ ..., storeDir })` |
| the torrent thread keeps whole files and torrents under the store directory | AC-52 | `completedFilesRoot(...storeDir...)`; `path.join(...storeDir..., "webtorrent")` |
| the Docker image keeps its stores in /data/stores | AC-52 | `ENTRYPOINT` |

Not covered, with the reason: "the budget's disk is `deviceOf(<dir>)`": the budget reads `deviceOf(segmentStore.root)`
today, and on this Mac the temporary directory and a directory made under it are one device, so no check here can
tell the two apart; it follows from the segment store's root (checked) and is read on the host (AC-47 rerun). A store
directory that cannot be made (the CLI logs and goes on, as for `--state-dir`).

### 4. Rules and exit

1. Each test marked `todo` fails on `7c01a098` for its AC's reason. Observed: whole files and segments are in
   `os.tmpdir()`; the torrent's directory holds `film - 0123abcd.pieces`; neither `client.add` passes `path`; the pool
   names `os.tmpdir()`; the CLI has no `--store-dir` and passes `diskPath: os.tmpdir()`; `startProxyServer`,
   `completedFilesRoot` and `WorkerTorrentPool` are given no `storeDir`; the image passes no `--store-dir`.
2. The two PINNING tests pass on `7c01a098` and after.
3. Mutation: after the implementer's commit, by a fresh test writer (skill `coordinator`, "Team workflow hook",
   item 6).
4. No real timers: the spill is waited for with `until` (a file appears), behind its 10 s backstop; no network; each
   test has its own temporary directory.
5. Exit: `npm test`.
