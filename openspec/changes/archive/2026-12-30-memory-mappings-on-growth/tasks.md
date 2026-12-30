# Tasks: memory-mappings-on-growth (torrent-tv/meta#591)

Commit 3 of 3 on `perf/ttv-591-fragments-in-process`. Commit header `perf(storage): walk the memory mappings only for a new height #ttv-591`.

## Acceptance criteria

Check: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/memory-report-readings.test.js
test/no-torrent/memory-report-policy.test.js test/no-torrent/memory-report-census.test.js test/no-torrent/memory-budget.test.js`; exit: `npm test` in CI.

| id | criterion | check |
|---|---|---|
| AC-1 | **Red before the fix**: `mappingsAreDue` over the specification's scenarios, the limits themselves included, and with a figure that is not finite. | test, plain values |
| AC-2 | **Red before the fix**: while a reading waits, passing intervals begin none; after it, the next interval does; a reading that throws does not stop the series. | test: mocked timers, a held read of `/proc` |
| AC-3 | On the host, the `memory: rss` lines with `mappings=[` in the run are those of a new height or a quiet interval. | the host run: the lines are counted against their `anon=` |

## Test plan

### Scope and risk

| file | covered by |
|---|---|
| `services/storage/memory-report.js` | `memory-report-readings.test.js`; unchanged behaviour: `memory-report-policy`, `memory-report-census`, `memory-budget` |

Out of scope: `bin/cli.js` and the torrent worker (not changed; `memory-report-policy.test.js` holds them to the one
policy), the heap snapshots (not changed), torrent startup (nothing here starts a client).

Depth: diagnostics only. The rule of the walk is high for what it can lose (the line before a kill has the mappings): every
condition and both limits. Readings that overlap: the held reading and the one that throws.

### Levels and commands

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/memory-report-readings.test.js`; together, the command above; exit: `npm test`.

| AC | level |
|---|---|
| AC-1 | unit, `mappingsAreDue` with plain values; and `startMemoryReport` with a mocked clock and fake `/proc` files, for what it keeps between readings |
| AC-2 | `startMemoryReport` with the same fakes and a read of the rollup that waits |
| AC-3 | end to end, the host run |

### Cases, and every input varied

| input of `mappingsAreDue` | varied by |
|---|---|
| `anonymousBytes` | a fall, the same height, one step above the most, one byte less, `null`, `undefined`, `NaN` |
| `mostBrokenDownBytes` | a height above and equal to the memory, `null`, `undefined`, `NaN`, `-Infinity` |
| `sinceWalkMs` | one interval, the quiet interval, one millisecond less |
| `changeBytes`, `quietMs` | the report's own 25 MiB and 60 000 ms, at their limits |

| report | cases |
|---|---|
| AC-1 | the first reading walks; swings below 600 MiB do not; 624 no, 625 yes; after the quiet interval at 500, 600 does not walk and 625 does; after a first reading that does not state the figure, 10 MiB walks and the same figure again does not |
| AC-2 | three intervals pass during a held reading and begin none; the next interval after it begins one; a reading whose line throws does not end the series |

The signature of `mappingsAreDue` has no input that says "no walk yet". The pure tests take it as a figure that is not
finite; the report test checks that the first reading walks.

No existing test is changed. Unmarked, because it holds before the change and must hold after it: after a first reading that does
not state the figure, 10 MiB walks and the same figure again does not.

### Red before the code

At the test commit every `todo` test fails: `mappingsAreDue is not a function`; the report walks on a fall (`[true, true, true,
true]` in place of no walk) and begins a reading during a waiting one (4 in place of 1).

## Tasks

1. [x] Test writer: AC-1 and AC-2 as `todo`; the test plan is added here.
2. [x] Implementer: `design.md`; the changeset; archive.
3. [ ] Reviewer.
