# Design: available memory on a system without /proc

## Cause

`hostAvailable` (`services/storage/machine-memory.js`) answers `os.freemem()` when
`/proc/meminfo` cannot be read, and the file says that figure is not misleading there.
On macOS it is: libuv's `uv_get_free_memory` counts `free_count` only.

`process.availableMemory()` is libuv's `uv_get_available_memory` (`deps/uv` of Node):

| System | Node | Answer |
| --- | --- | --- |
| macOS | 24.16.0 and later 24.x, 26.0.0 | free + inactive + purgeable pages (libuv 1.52.1) |
| macOS | 24.0.0 to 24.15.0, 25.0.0, 25.9.0 | free pages, as `os.freemem()` |
| Windows | 24.0.0, 24.23.0 | `ullAvailPhys`, as `os.freemem()` |

## Rule

`hostAvailable` answers `MemAvailable`; without it, `process.availableMemory()` with
source `"availableMemory"`. The source name `"freemem"` is removed. The reading of
the process is an option of `availableMemory()` beside `readFile`, for the tests.
`describeAvailable` writes `estimated by the operating system —
/proc/meminfo could not be read`.

Every reader takes the number through `availableMemory` or `availableMemoryBytes`
(`wire.js`, `shared-piece-store.js`, `bin/cli.js` for `BodyRoom` and the health
report, `memory-report.js`), so none changes. Only `describeAvailable` reads the
source name.

`engines` stays `>=24`: on a macOS Node without the newer libuv the answer is what
it is today. Raising the floor would also change `scripts/install-native.sh`, which
reads a major number only.

## Files

- `services/storage/machine-memory.js`: `hostAvailable`, the option, the type of
  `source`, the file and function comments that call `freemem` right without `/proc`.
- `services/storage/memory-report.js`: `describeAvailable`.

## Tests

- `test/no-torrent/machine-memory.test.js`, "nothing readable": with an injected
  process reading of 123456 the bytes are 123456 and the source `availableMemory`.
  Today: the bytes are `os.freemem()` and the source `freemem`.
- `test/no-torrent/memory-budget.test.js`, the memory line: source `availableMemory`
  is written as "estimated by the operating system". Today: it writes
  `availableMemory decides`.
- `test/no-torrent/health-metrics.test.js`: on Linux the source is not
  `availableMemory` (today's `freemem` assertion would no longer guard anything).
