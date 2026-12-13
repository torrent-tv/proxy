## ADDED Requirements

### Requirement: The process line counts the small mappings of V8's page size
The process `memory:` line SHALL follow its `mappings=[…]` clause with `small256KiB=P/Y`, where `P`
is how many of the mappings counted in `anon <2MiB` have a size (end address minus start address,
from the mapping's header in `/proc/self/smaps`) of exactly 262144 bytes, and `Y` is their resident
memory in MiB, formatted as the other MiB figures of the line. Where the mappings are not read, the
term is left out with them.

#### Scenario: Mixed small mappings
- **WHEN** `smaps` lists three anonymous mappings with resident memory under 2 MiB, two of size
  262144 bytes (resident 256 kB and 128 kB) and one of size 65536 bytes
- **THEN** the summary counts 3 small mappings, of which 2 are 256 KiB with 384 kB resident, and
  the line reads `small256KiB=2/0MiB` after the mappings clause

#### Scenario: A large or file mapping of that size is not counted
- **WHEN** a file-backed mapping or `[heap]` has a size of 262144 bytes
- **THEN** it is not in `small256KiB`

### Requirement: Each memory line carries V8's figures for its isolate
Both the process line and a thread's line SHALL carry, after `arrayBuffers=…`, the clause
`v8=[physical A, committed B, malloced C (peak D), contexts E (F detached), old G, new H, code I, large J, other K]`
read from `v8.getHeapStatistics()` and `v8.getHeapSpaceStatistics()` of the isolate that writes the
line: `A` total_physical_size, `B` total_heap_size, `C` malloced_memory, `D` peak_malloced_memory,
`E` number_of_native_contexts, `F` number_of_detached_contexts; `G`, `H`, `I`, `J` the
physical_space_size of `old_space`, `new_space`, `code_space` and `large_object_space`, and `K` the
sum of the physical_space_size of every other space. Sizes are MiB as elsewhere on the line.

#### Scenario: Figures given
- **WHEN** the statistics are given
- **THEN** each figure lands in its place, and a space missing from the list counts as 0

### Requirement: Each memory line carries its isolate's live handles by type
Both lines SHALL carry, after the `v8=[…]` clause, `handles=[T1 n1, T2 n2, …]` counting the entries
of `process.getActiveResourcesInfo()` of the writing isolate by type, ordered by count descending
and then by name; `handles=[]` when there are none.

#### Scenario: Handles of several types
- **WHEN** the resources are `Timeout`, `TCPSocketWrap`, `Timeout`, `FSReqCallback`
- **THEN** the clause reads `handles=[Timeout 2, FSReqCallback 1, TCPSocketWrap 1]`
