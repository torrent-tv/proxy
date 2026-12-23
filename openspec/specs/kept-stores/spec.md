# kept-stores Specification

## Purpose
Pieces, segments and whole files live under one store directory (`--store-dir`) and are kept over a graceful restart: the next process takes them up, trusts only whole pieces, and bounds what it took up by the spilled pieces' disk share and the keeping period (torrent-tv/meta#247, item 11, steps 3a and 3b).

## Requirements

### Requirement: One store root

The proxy SHALL keep pieces, segments and whole files under one directory, named by `--store-dir <path>` and resolved
once by the CLI; without the option it SHALL be `os.tmpdir()`. Under it: segments in `<storeDir>/torrent-tv-hls`
(`wireOutputs({ storeDir })` roots its segment store there; given none, `os.tmpdir()/torrent-tv-hls`), whole files in
`<storeDir>/torrent-tv-files` (`completedFilesRoot(storeDir)`; given none, `os.tmpdir()/torrent-tv-files`), and a
torrent's pieces in `<storeDir>/webtorrent/<infohash>/pieces/`: the torrent pool is given `storeRoot`
(`<storeDir>/webtorrent`), names no temporary directory of its own, and every `client.add` passes
`path: path.join(storeRoot, key)`; `SharedPieceStore` keeps its disk tier in `<options.path>/pieces`. The CLI hands
the directory to `startProxyServer` and, through the server, to the torrent thread; the disk the CLI's memory report
reads (`diskPath`) is the store directory. The Docker image passes `--store-dir /data/stores`.

#### Scenario: A store directory is named (AC-52)
- **GIVEN** `--store-dir <dir>`
- **WHEN** the proxy produces a segment, keeps a file whole and spills a piece of a torrent
- **THEN** they are in `<dir>/torrent-tv-hls`, `<dir>/torrent-tv-files` and `<dir>/webtorrent/<infohash>/pieces/`

#### Scenario: No store directory is named (AC-52)
- **GIVEN** no `--store-dir`
- **THEN** the root is `os.tmpdir()`: segments in `os.tmpdir()/torrent-tv-hls`, whole files in
  `os.tmpdir()/torrent-tv-files`, torrents in `os.tmpdir()/webtorrent`

#### Scenario: The Docker image (AC-52)
- **WHEN** the image starts the proxy
- **THEN** it passes `--store-dir /data/stores`, on the `/data` volume

### Requirement: No encoder is placed once shutdown starts

`EncodeRuns.close()` SHALL make every later `planEncodersNow()` return without placing a run; calling it again SHALL
change nothing. `OutputLifecycle.disposeAll` SHALL call it before it disposes any output, and the CLI's
`closeResources` SHALL call it first, through `stopEncoding` on the object `startProxyServer` returns.

#### Scenario: A plan after shutdown started (AC-51)
- **GIVEN** `disposeAll` has run
- **WHEN** a plan is asked for
- **THEN** no run is placed (the orchestrator's `reconcile` is not called)

### Requirement: Segments are kept at close and adopted with their last read

`SegmentStore.close(because)` SHALL stop watching every output, set the mtime of each output's `key.txt` to its last
read (`lastReadAt(key)`) where it has one, and keep every directory. `OutputLifecycle.disposeAll` SHALL call it
instead of `dropAll`. Adoption (`adoptWhatSurvived`) SHALL return each adopted output's last use (the mtime of its
`key.txt`, else of its newest segment), and `OutputLifecycle.adoptSegmentsLeftBehind` SHALL seed the output retention
with it (`OutputRetention.seed(key, since)`), so that `keepWithinRoom` drops an adopted output on its first pass when
its last read is `IDLE_KEEP_MS` old. A seeded output that is needed again SHALL not expire. The adoption line SHALL
read `segment-store adopted <dir>: <n> segments a previous process had finished`. `close` SHALL log
`segment-store closed (<because>): kept <n> output(s) with their last read`.

#### Scenario: A graceful restart over the same store root (AC-44)
- **GIVEN** a process that produced segment 0 of an output and then disposed every output
- **WHEN** a new process over the same root adopts what it finds
- **THEN** it adopts that output, holds segment 0 as finished with no encode run, and logs
  `segment-store adopted ...: 1 segments a previous process had finished`

#### Scenario: An adopted output last read a keeping period ago (AC-45)
- **GIVEN** an output whose `key.txt` says it was last read `IDLE_KEEP_MS` and a minute ago
- **WHEN** it is adopted and `keepWithinRoom` runs once
- **THEN** its directory is removed; one last read a minute ago stays

### Requirement: Only whole pieces are kept and taken up

`PieceDiskStore.write` SHALL write a piece to `<i>.piece.part` and rename it to `<i>.piece` only after its last byte.
`PieceDiskStore` SHALL take `lengthOf(index)`; its adoption SHALL remove every `.part` file and SHALL NOT adopt a
`.piece` file whose size is not `lengthOf(index)`. `keptPieces(directory, lengthOf)`, exported by
`piece-disk-store.js`, SHALL return the sorted indexes of the directory's `.piece` files of their exact length and
remove its `.part` files; a missing or empty directory keeps none.

`SharedPieceStore.close` SHALL write every piece resident in memory to its disk tier, wait for every write under way
(those and earlier spills) to settle, then close the disk tier and call back, and SHALL log through the proxy's
logger (`utils/logger.js`) `piece store <hash8> closed: kept <n> piece(s), <m> written from memory in <ms> ms`,
`<hash8>` the first eight characters of the torrent's infohash, `<n>` the pieces on its disk tier, `<m>` those
written from memory at close.

#### Scenario: A write killed half way (AC-51)
- **WHEN** a piece's write has written half its bytes and goes no further
- **THEN** the directory holds only `<i>.piece.part`; a store made over the directory removes it and does not hold
  piece `<i>`

#### Scenario: A piece file of the wrong length (AC-51)
- **GIVEN** `.piece` files one byte short of and one byte over the piece length, and one of exactly that length
- **THEN** only the last is adopted; the last piece of a torrent is adopted at its own, shorter length (AC-53)

#### Scenario: Resident pieces at close (AC-51, AC-44)
- **GIVEN** three pieces resident in memory and none on the disk
- **WHEN** the store closes
- **THEN** it calls back only after the three are written, and the torrent's `pieces/` holds `0.piece`, `1.piece`
  and `2.piece`; the log says `piece store <hash8> closed: kept 3 piece(s), 3 written from memory in <ms> ms`

### Requirement: Kept torrents are inventoried, trusted by their kept pieces and bounded

`services/storage/piece-store/kept-torrents.js` SHALL export `KeptTorrents`, `writeTorrentRecord` and `bitfieldOf`:

- `KeptTorrents.inventory({ root })` reads the pool's store root once: a directory named by a 40- or 64-hex infohash
  holding a `torrent.json` record (`{ infoHash, pieceLength, pieceCount, length }`) is kept, with its kept pieces
  (`keptPieces` of its `pieces/`, the last piece at `length - (pieceCount - 1) * pieceLength`), their bytes and its
  last access (the directory's mtime); every other entry of the root is removed. It logs once
  `kept from before the restart: <p> piece file(s), <MB> MB of <t> torrent(s)`.
- `bytes` is the bytes of the kept torrents not taken. `take(infoHash)` returns the kept record
  (`{ infoHash, pieceLength, pieceCount, length, pieces, bytes, lastAccessAt }`) and moves it out of the kept set, or
  null for a torrent not kept.
- `trimTo(allowanceBytes, liveBytes)` removes kept torrents, oldest last access first, while
  `liveBytes + bytes > allowanceBytes`, each with `kept torrent <hash8> removed: <MB> MB, over the disk share of <MB> MB`.
- `expireIdle(now)` removes every kept torrent whose last access is `IDLE_KEEP_MS` or more before `now`, with
  `kept torrent <hash8> removed: unused for the keeping period`; a taken torrent is not affected.
- `writeTorrentRecord(directory, record)` writes `torrent.json` (atomically) when absent and answers whether it wrote.
- `bitfieldOf(pieceCount, pieces)` is a `Uint8Array(ceil(pieceCount / 8))` with bit `128 >> (i % 8)` of byte `i >> 3`
  set for each kept piece `i` and no other.

The torrent pool SHALL take the inventory at start instead of its sweep, write the record when a torrent is ready,
hand every `client.add` of a kept torrent `bitfield: bitfieldOf(...)` (no bitfield without a record), log
`torrent-pool: [<hash8>] <k> kept piece(s) taken as verified, ready <ms> ms after add`, and at `destroyAll` set each
torrent directory's mtime to its last access and destroy with `destroyStore: false`. The torrent thread SHALL, on
`SPILL_ALLOWANCE`, trim the kept torrents to the share before `reviseSpillBudgets` and count their bytes in the
figure its reply carries, and SHALL call `expireIdle` on its whole-file pass (`keepWholeFiles`).

#### Scenario: A torrent with no record (AC-53)
- **GIVEN** a torrent directory with pieces and no `torrent.json`
- **THEN** the inventory removes it and the torrent is added with no bitfield

#### Scenario: The startup bitfield (AC-53)
- **GIVEN** 17 pieces of which 0, 7, 8 and 16 are kept
- **THEN** the bitfield is three bytes, `0b10000001`, `0b10000000`, `0b10000000`

#### Scenario: Over the disk share (AC-45)
- **GIVEN** three kept torrents of three pieces each, last accessed three, two and one hour ago, and a share of the
  live spill plus four and a half pieces
- **THEN** the two oldest are removed, oldest first, each with its line, and the newest stays

#### Scenario: Not added within the keeping period (AC-45)
- **GIVEN** a kept torrent last accessed `IDLE_KEEP_MS` before the pass and one a minute younger
- **THEN** the pass removes the first with its line and keeps the second
