# Tasks: The memory lines tell V8 heap pages, V8's own figures and live handles apart

Parent: torrent-tv/meta#477. Branch `feat/ttv-477-main-census`.

## 1. Code

- [ ] 1.1 `services/storage/memory-report.js`: `summariseMappings` counts small mappings of 262144 bytes; pure
  formatters for the V8 and handle clauses; `describeMemory` prints them; `startMemoryReport` reads the figures only
  when it writes a line.
- [ ] 1.2 A changeset for the proxy (`.changeset/`, lower-case file name).

## 2. Test plan

Written by the test writer. Test file: `test/no-torrent/memory-report-census.test.js` (new). The tests are marked
`todo: 'AC-heap-page-census'`; the commit that writes the code removes the marks.

### 2.1 Scope and risk

- In scope: `services/storage/memory-report.js` (`summariseMappings`, `describeMemory`, and the new `describeV8` and
  `describeHandles`). Level: unit, text in and text out; the inputs are literal `smaps` text and literal objects shaped
  like `v8.getHeapStatistics()` and `v8.getHeapSpaceStatistics()`.
- Out of scope: `startMemoryReport` (task 1.1 reads the figures only when it writes a line; no test starts its timers
  or the machine-memory reader); the values `process.getActiveResourcesInfo()` returns.
- Torrent safety: the file imports only `memory-report.js` (which imports `utils/units.js`, `machine-memory.js`, node
  built-ins); no WebTorrent, pool, DHT, tracker or socket; it runs under `refuse-torrent.cjs`. High risk is the
  placement of the clauses (the log is read by eye and by grep) and the 262144-byte test (it picks the fix), so exact
  strings are compared, not patterns.

### 2.2 Level and commands

- Unit, one file:
  `timeout 120 node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/memory-report-census.test.js`
- Earlier tests of the same code, which stay green unchanged:
  `timeout 120 node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/memory-budget.test.js`
- Exit: `npm test` (lint plus every `no-torrent` test).

### 2.3 Contract and cases

Contract, exactly:

- `summariseMappings(text)` also returns `pageSizedCount` and `pageSizedBytes`: among the mappings counted as small
  anonymous (the rules of `smallCount`: no file, not `[heap]`, `Rss` above 0, `Rss` under 2 MiB), those whose header
  range, end address minus start address, is 262144 bytes; `pageSizedBytes` is their `Rss` in bytes. Both are 0 for
  empty, `null` or `undefined` text.
- `describeMemory` accepts optional `v8` (`{ heap, spaces }`, shaped like `v8.getHeapStatistics()` and
  `v8.getHeapSpaceStatistics()`) and optional `handles` (an array of type strings, as
  `process.getActiveResourcesInfo()` returns).
- With `mappings` given, the process line has ` small256KiB=${pageSizedCount}/${mebibytes(pageSizedBytes)}` right
  after the closing `]` of `mappings=[…]`. The thread line never has it.
- With `v8` given, both scopes have ` ${describeV8(v8)}` right after `arrayBuffers=…`; with `handles` given,
  ` ${describeHandles(handles)}` follows it (after `arrayBuffers=…` when `v8` is absent). In the process line both
  precede ` anon=…`. `handles` given as `[]` still prints `handles=[]`. With neither input the line is as today.
- `describeV8({ heap, spaces })` returns
  `v8=[physical A, committed B, malloced C (peak D), contexts E (F detached), old G, new H, code I, large J, other K]`:
  `A` `total_physical_size`, `B` `total_heap_size`, `C` `malloced_memory`, `D` `peak_malloced_memory`, all through
  `mebibytes`; `E` `number_of_native_contexts` and `F` `number_of_detached_contexts` as integers; `G`, `H`, `I`, `J`
  the physical size of the spaces named exactly `old_space`, `new_space`, `code_space`, `large_object_space`, a space
  missing from the list counting 0; `K` the sum over every other space (`new_large_object_space` and
  `code_large_object_space` are among them). No `NaN` or `undefined` can appear.
- The property that holds a space's physical size is `physical_space_size` (measured in Node v24.23.0:
  `v8.getHeapSpaceStatistics()[0]` has `space_name, space_size, space_used_size, space_available_size,
  physical_space_size`). The spec and brief say `space_physical_size`, which does not exist; the tests use the real
  name, and the spec text should be corrected.
- `describeHandles(types)` returns `handles=[T1 n1, T2 n2, …]`, types counted, ordered by count descending and then
  by name ascending; `handles=[]` for an empty array.

Cases (21 tests):

1. `summariseMappings`: spec scenario (three small, two of 262144 bytes with 256 kB and 128 kB: 3, 2, 384 kB); a
   262144-byte file mapping, `[heap]`, a mapping with `Rss` 0, and mappings with `Rss` 2048 kB and 4096 kB are not
   counted, a 4 MiB-sized one with 512 kB resident is small but not page-sized; the size comes from the header (a
   1 MiB range with 256 kB resident is not a page, a 262144-byte range with 4 kB is); empty, `null`, `undefined`: 0.
2. Process line: `small256KiB=300/70MiB` right after `files 30MiB]`; the spec scenario line reads
   `] small256KiB=2/0MiB;`; no term when `mappings` is `null`; none in a thread line.
3. `describeV8`: every figure in place with unnamed spaces summed into `other`; absent spaces (and an empty list) give
   0 and no `NaN`; rounding through `mebibytes`, counts as integers; the real shapes of this process match the
   format. The fixture lists the two `*_large_object_space` spaces before `large_object_space`, so a match on the end
   of a name finds the wrong one.
4. `describeHandles`: spec scenario; ties by name for three input orders; `[]`.
5. Placement: thread line exact string with `v8` and `handles`, with `extra`, with `v8` alone, with `handles` alone;
   process line start exact string (`arrayBuffers`, `v8`, `handles`, `anon`, `mappings`); absent inputs leave both
   lines as before.

### 2.4 Rules and exit

- Expected failure before the code: `memoryReport.describeV8 is not a function`,
  `memoryReport.describeHandles is not a function`, `undefined !== 2` style failures on `pageSizedCount`, and string
  mismatches for the lines without the clauses. One guard passes before the code and must keep passing: the thread
  line has no `small256KiB`. Every other case fails.
- No timers, sleeps or file reads; the namespace import keeps a missing export a failing case, not a load error.
