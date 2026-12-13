# Tasks: The memory lines tell V8 heap pages, V8's own figures and live handles apart

Parent: torrent-tv/meta#477. Branch `feat/ttv-477-main-census`.

## 1. Code

- [ ] 1.1 `services/storage/memory-report.js`: `summariseMappings` counts small mappings of 262144 bytes; pure
  formatters for the V8 and handle clauses; `describeMemory` prints them; `startMemoryReport` reads the figures only
  when it writes a line.
- [ ] 1.2 A changeset for the proxy (`.changeset/`, lower-case file name).

## 2. Test plan

Written by the test writer.
