# kept-stores — delta spec (proxy)

## ADDED Requirements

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
