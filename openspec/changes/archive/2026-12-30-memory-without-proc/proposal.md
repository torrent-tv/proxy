# Proposal: available memory on a system without /proc

Issue: torrent-tv/meta#588.

## Why

Where `/proc/meminfo` is unreadable the proxy takes `os.freemem()` as the memory it
could obtain. On macOS that is only the pages free at that instant: on one Mac
503545856 bytes while `process.availableMemory()` answered 4427710464 (Node
24.23.0, 2026-12-30). Since 2.111.28 a torrent is refused by this figure, so a proxy
on a Mac refuses torrents it could hold.

## What changes

- Without `MemAvailable` the answer is `process.availableMemory()`, named
  `availableMemory` as its source, and the memory line says so.
- Linux with a readable `/proc` answers as before.

## Impact

`services/storage/machine-memory.js`, `services/storage/memory-report.js`.
