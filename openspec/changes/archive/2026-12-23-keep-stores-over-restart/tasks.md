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

Step 3b:

```
npm run lint && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/kept-pieces.test.js \
  test/no-torrent/kept-torrents.test.js \
  test/no-torrent/kept-outputs.test.js \
  test/no-torrent/store-dir.test.js \
  test/no-torrent/piece-disk-store.test.js \
  test/no-torrent/shared-piece-store.test.js \
  test/no-torrent/piece-store-slow-disk.test.js \
  test/no-torrent/helpers-manager.test.js \
  test/no-torrent/format-keyed-outputs.test.js \
  test/no-torrent/orchestrator-wired.test.js \
  test/no-torrent/keeping-period.test.js \
  test/no-torrent/dials-against-limit.test.js \
  test/no-torrent/removed-peers-leave-queue.test.js
```

CI runs `npm test` (lint plus every `no-torrent` test).

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-44 | After `onClose` over temporary directories, a fake WebTorrent and real `SharedPieceStore`, `SegmentStore` and `CompletedFiles`, the piece files (including pieces resident in memory at close), the output directories and the whole files stay; a new pool and store over the same `--store-dir` adopt them: a re-added torrent is added with a bitfield of exactly its kept pieces and reads one with no download request; a session with the same key serves an adopted segment with no encode run; the lines `kept from before the restart: ...` (non-zero) and `segment-store adopted ...` are written. | `kept-outputs.test.js`, `kept-pieces.test.js`, `kept-torrents.test.js` (the test plan, step 3b, says what runs here and what is read in the source) |
| AC-45 | Kept material is bounded by the measured disk share and the existing keeping period, with no new number: (a) kept bytes of torrents not added count in the spilled-pieces figure of the first budget revision; (b) an allowance below held removes kept torrents oldest last access first, before any live store evicts; (c) a kept torrent not added within `IDLE_KEEP_MS` of the last access recorded at close goes on the idle pass (fake clock); (d) an adopted output whose last read, recorded at close, is `IDLE_KEEP_MS` old is dropped by `keepWithinRoom` on its first pass, not an hour after adoption. | `kept-torrents.test.js` (a, b, c), `kept-outputs.test.js` (d) |
| AC-51 | Once shutdown starts, `planEncodersNow` places no run; `SharedPieceStore.close` calls back only after every resident piece is written and every pending write settled, and logs `piece store ... closed: ...`; a piece write killed half way leaves only a `.part` file, which adoption removes; a `.piece` file of the wrong length is not adopted and not in the bitfield. | `kept-outputs.test.js`, `kept-pieces.test.js` |
| AC-52 | `--store-dir <dir>` puts segments in `<dir>/torrent-tv-hls`, whole files in `<dir>/torrent-tv-files`, a torrent's pieces in `<dir>/webtorrent/<infohash>/pieces/` (the fake WebTorrent sees `path`), and the budget's disk for them is `deviceOf(<dir>)`; without the option the root is `os.tmpdir()`; the Dockerfile passes `/data/stores`. | `test/no-torrent/store-dir.test.js` |
| AC-53 | A torrent with no `torrent.json` is added with no bitfield; with one, the bitfield's length is `ceil(pieceCount/8)` and its set bits are exactly the adopted pieces; the ready line names the count. | `kept-torrents.test.js`, `kept-pieces.test.js` |

## Tasks

1. [x] Test writer, step 3a (skill `writing-tests`): this change and the test plan below; the tests of AC-52 marked
   `{ todo: 'AC-52' }`, each shown to fail on `7c01a098` for its AC's reason.
2. [x] Implementer, step 3a: issue item 11, step 3a; one changeset; removes each `todo` the step makes pass; the
   pass/fail command exits 0. One commit; the change stays open for step 3b.
3. [x] Test writer, step 3b: the requirements of step 3b in `specs/kept-stores/spec.md` and the test plan below; the
   tests of AC-44, AC-45, AC-51 and AC-53 marked `{ todo: '<AC id>' }`, each shown to fail on `7c01a098`; the existing
   fixtures that relied on what step 3b changes state it (`piece-disk-store.test.js`: `lengthOf` of the adopting
   store; `helpers-manager.test.js`: `disposeAll` keeps the manager's own segments, so the check keeps only its
   subject, the other manager's).
4. [x] Implementer, step 3b: issue item 11, step 3b; `docs/logs.md` (the new lines), `keep.js`; one changeset;
   archives this change; removes each `todo` the step makes pass; the pass/fail command exits 0. One commit.

## Test plan, step 3a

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

## Test plan, step 3b

Written by the test writer.

### 1. Scope and risk

Files in scope and their tests:

| file | tests |
|---|---|
| `services/encode/EncodeRuns.js` (`close`, `planEncodersNow` when closed) | `kept-outputs.test.js` (AC-51) |
| `services/server/OutputLifecycle.js` (`disposeAll`: `close` of the runs and the store; `adoptSegmentsLeftBehind` seeds retention) | `kept-outputs.test.js` (AC-51, AC-44, AC-45 d); `helpers-manager.test.js` |
| `services/encode/output/OutputRetention.js` (`seed`) | `kept-outputs.test.js` (AC-45 d) |
| `services/storage/segment-store/SegmentStore.js` (`close`; `adoptWhatSurvived` last use and line) | `kept-outputs.test.js` (AC-44, AC-45 d) |
| `services/storage/piece-store/piece-disk-store.js` (`.part` then rename; `lengthOf`; `keptPieces`) | `kept-pieces.test.js` (AC-51, AC-53); `piece-disk-store.test.js` |
| `services/storage/piece-store/shared-piece-store.js` (`close` writes residents, waits, logs) | `kept-pieces.test.js` (AC-51, AC-44) |
| `services/storage/piece-store/kept-torrents.js` (new: `KeptTorrents`, `writeTorrentRecord`, `bitfieldOf`) | `kept-torrents.test.js` (AC-44, AC-45 a-c, AC-53) |
| `services/torrent/torrent-pool.js` (inventory, record, `bitfield`, ready line, `destroyAll`) | `kept-torrents.test.js`, source-level |
| `services/torrent/worker/worker.js` (`SPILL_ALLOWANCE` trims and counts kept bytes; `keepWholeFiles` expires) | `kept-torrents.test.js`, source-level |

Files out of scope: `bin/cli.js` `closeResources` and `server.js` `stopEncoding` (the CLI cannot run here; the order
is checked where it acts, in `disposeAll`); `CompletedFiles` (whole files already survive a close and are adopted at
start, `worker.js` `completedFiles.adopt`); `docs/logs.md` and `keep.js` (text).

Depth per risk area:

1. Disk and retention: high; kept material must stay within the measured share and the keeping period. Every bound
   of AC-45 at its edge (exactly at the share, exactly a keeping period old).
2. Piece integrity: high; a kept piece is trusted without a hash. Half-written, short, long and last pieces.
3. Shutdown: high; a run placed during shutdown or a store closed before its writes settle loses data. Both orders.
4. Torrent startup: the pool and the thread are read in their source only; nothing constructs them.

### 2. Types and levels

Unit, `node:test`: `PieceDiskStore`, `keptPieces`, `SharedPieceStore` over a temporary directory or a disk tier whose
writes the test releases (the shape `piece-store-slow-disk.test.js` holds); `KeptTorrents`, `bitfieldOf`,
`writeTorrentRecord` over a temporary store root laid out as a previous process leaves it (directory mtime as the last
access); `OutputRetention`.

Integration: the real manager, lifecycle and segment store over a temporary root (`managerWithOwnStore`), the
orchestrator's `reconcile` replaced by a counter, so no encoder is spawned. Two managers over one root stand for the
process before and after a restart.

Source-level, as `dials-against-limit.test.js` does: the torrent pool (`client.add` options, inventory, record, ready
line, `destroyAll`) and the torrent thread (`SPILL_ALLOWANCE`, `keepWholeFiles`), comments taken out. The acceptance
criteria's fake WebTorrent and `onClose` with a pool cannot be built here: the pool constructs its WebTorrent client
itself, the guard refuses a check that constructs `TorrentPool`, and `refuse-torrent.cjs` makes the client throw.
So AC-44 is checked in its parts: pieces kept at close (`kept-pieces`), the inventory and bitfield of the kept pieces
(`kept-torrents`), segments kept and adopted (`kept-outputs`); "reads a kept piece with no download request" and the
whole `onClose` are read on the host (AC-47 rerun).

### 3. Case coverage

| test | AC | case |
|---|---|---|
| a piece being written has no file under its final name, only a .part file | AC-51 | the write stops after half its bytes |
| PINNING: a whole piece is written under its final name and leaves no .part file | AC-51 | passes before and after |
| adoption removes a .part file a killed write left and does not count its piece | AC-51 | `.part` beside a whole piece |
| a .piece file of the wrong length is not adopted | AC-51 | one byte short, one byte over, exact |
| the last piece is adopted at its own, shorter length | AC-53 | last piece 100 bytes; a 100-byte file of piece 0 is not kept |
| the kept pieces of a directory are exactly its whole pieces, and its .part files go | AC-53 | whole, short, `.part`, a non-piece file |
| an empty or missing directory keeps no piece | AC-53 | boundary: missing, empty |
| close writes every piece resident in memory to the disk before it calls back | AC-51, AC-44 | three resident, none spilled |
| close calls back only after the writes of the resident pieces have settled | AC-51 | held writes |
| close waits for a spill to the disk that was already under way | AC-51 | a spill pending at close |
| close logs how many pieces the torrent keeps and how many it wrote from memory | AC-51 | the line |
| the inventory keeps a torrent directory with a record, with its whole pieces and its last access | AC-44 | 40-hex; a short piece left out |
| the inventory keeps a torrent named by a 64-hex infohash | AC-44 | boundary: v2 infohash |
| the inventory removes a torrent directory with no record, a directory not named by an infohash and a loose file | AC-53 | negative: no record, a name, 39 hex, a file |
| the inventory says once what it kept | AC-44 | the line, two torrents, three pieces |
| an empty or missing store root keeps nothing | AC-44 | boundary |
| a kept torrent taken for its add leaves the kept set | AC-45 a | `bytes` counts only torrents not added; taken once; unknown |
| a torrent's record is written once, when it is absent | AC-53 | written, not overwritten; read back by the inventory with the last piece at its length |
| the bitfield of 1 / 8 / 9 / 16 / 17 piece(s) is ceil(n/8) bytes | AC-53 | boundaries of a byte |
| the bitfield sets exactly the kept pieces, most significant bit first | AC-53 | first and last bit of a byte, last piece |
| every client.add of the torrent pool hands WebTorrent the kept bitfield | AC-53 | both sites, source-level |
| the torrent pool takes the inventory at start instead of sweeping its root, and records a ready torrent | AC-53 | source-level; the ready line |
| the torrent pool keeps every torrent's store when it is destroyed at close, with its last access | AC-44 | source-level |
| over the disk share, kept torrents go oldest last access first until the share holds | AC-45 b | three torrents, two go, in order, with their lines |
| within the disk share no kept torrent goes | AC-45 b | boundary: exactly at the share |
| a kept torrent not added within the keeping period of its last access goes on the idle pass | AC-45 c | exactly `IDLE_KEEP_MS`, and a minute younger; given clock |
| a kept torrent that was added is not removed by the idle pass | AC-45 c | negative |
| the torrent thread counts kept bytes against the spilled pieces' share, trims them first, and expires them on its pass | AC-45 a-c | source-level |
| PINNING: a plan before shutdown places runs | AC-51 | passes before and after |
| once shutdown starts, a plan places no run | AC-51 | after `disposeAll` |
| closing the encoding stops every later plan, and closing it twice is the same | AC-51 | idempotent |
| disposing every output at shutdown keeps their directories and segments | AC-44 | |
| closing the segment store records each output's last read on its key.txt | AC-44 | given clock |
| a new process over the same store root adopts the segments the previous one kept at shutdown | AC-44 | two managers, one root; finished with no run; the line |
| the keeping period of an output seeded with its last read runs from that read | AC-45 d | at the period and 1 ms before |
| a seeded output that is needed again is not expired | AC-45 d | negative |
| an adopted output last read a keeping period ago goes on the first pass | AC-45 d | period plus a minute |
| PINNING: an adopted output last read a minute ago stays on the first pass | AC-45 d | passes before and after |

Not covered, with the reason: AC-45 (a) "in the first budget revision": the main thread's figure
(`TorrentWorkerClient.spilledBytes`) starts at 0 and is set only by the reply to the first `SPILL_ALLOWANCE`, so the
first revision reads 0 whatever the thread holds; the tests check that the thread's reply counts kept bytes, and the
gap is reported to the coordinator. A write to the disk tier at close beyond its allowance ("within the allowance"):
the allowance is unset until the first revision and the order of what is left out is not stated. A kept torrent
re-added and its first read served with no download request: needs the pool (see section 2).

### 4. Rules and exit

1. Each test marked `todo` fails on `7c01a098` for its AC's reason. Observed: the half-written piece sits under its
   final name `5.piece`; adoption keeps the `.part` file and the short piece; `keptPieces`, `EncodeRuns.close`,
   `SegmentStore.close` and `OutputRetention.seed` are not functions and `kept-torrents.js` does not exist (the code
   of those cases is not written, so its absence is the reason); `close` calls back with the resident pieces' writes
   not started and writes no file; no `piece store ... closed` line; after `disposeAll` a plan reconciles and the
   segment directory is gone, so a second process adopts nothing; an adopted output last read over a keeping period
   ago stays; the pool passes no `bitfield`, names no inventory, destroys with `destroyStore: true`; the thread's
   `SPILL_ALLOWANCE` does not trim.
2. The three PINNING tests and the two existing files changed (`piece-disk-store.test.js`, `helpers-manager.test.js`)
   pass on `7c01a098`.
3. Mutation: after the implementer's commit, by a fresh test writer (skill `coordinator`, "Team workflow hook",
   item 6).
4. No real timers: the clock is given (`SegmentStore` `now`, `expireIdle(now)`, `OutputRetention`), last accesses are
   file times set by the test, a held write is released by the test, a wait has a 10 s backstop; no network; each test
   has its own temporary directory.
5. Exit: `npm test`.
