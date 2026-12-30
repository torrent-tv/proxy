# Test plan: available memory on a system without /proc (AC14)

Unit tests, `node:test`, memory readings stubbed (`process.availableMemory`) and `/proc` files injected.

Run: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/machine-memory.test.js test/no-torrent/memory-budget.test.js test/no-torrent/health-metrics.test.js`

Scope: `services/storage/machine-memory.js`, `services/storage/memory-report.js`. The other readers take the number only and are not tested again. Risk: the memory budget that refuses torrents.

| Case | File | Today |
| --- | --- | --- |
| nothing readable: bytes are the process's reading, source `availableMemory` | machine-memory | fails: `os.freemem()`, `freemem` |
| `/proc/meminfo` without `MemAvailable`: the same | machine-memory | fails: `freemem` |
| the memory line for source `availableMemory` says it is the operating system's estimate | memory-budget | fails: `availableMemory decides` |
| `MemAvailable` readable: that figure and source (existing) | machine-memory | passes |
| on Linux the source is `MemAvailable` or a cgroup | health-metrics | passes |

Exit: `npm test`.
