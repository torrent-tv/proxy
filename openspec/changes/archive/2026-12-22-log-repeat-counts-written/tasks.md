# Tasks: log-repeat-counts-written (torrent-tv/meta#239, found during the task)

Branch `fix/ttv-239-found-defects`, worktree `proxy-ttv-239`, from `origin/main` 5799eea9.

## Pass/fail command

The repository's command is `npm test` (`biome lint .`, then every `test/no-torrent` test under the refuse-torrent
preload); CI runs it on the pull request. Locally only the files of this change and of the shared files it changes
(`utils/logger.js`, `services/server/proxy-shutdown.js`, `services/torrent/worker/worker.js`) run, under `timeout` set
from the first measured passing run of the same files (none measured yet). The test writer names the existing
tests of the two services files from `git grep` and lists them here:

```
npx biome lint . && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/log-repeat-counts-written.test.js test/no-torrent/logger-repeats.test.js \
  test/no-torrent/proxy-worker-shutdown.test.js test/no-torrent/proxy-fatal-http-close.test.js \
  test/no-torrent/server-startup-cleanup.test.js
```

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-17 | A held line evicted at the cap writes one closing line with its count, text and level, `closed: table full`, before the line that evicted it; an evicted line with no held repeat writes nothing. | `log-repeat-counts-written.test.js` |
| AC-18 | A held line not said again, with the clock past the longest interval, is closed by the next line written (`closed: not said again`) and a later print of its text has no count. Fake `Date.now`, no timer. | `log-repeat-counts-written.test.js` |
| AC-19 | `closeRepeatCounts` writes one `closed: shutdown` line per entry with a count, oldest first, empties the table, and a second call writes nothing; `createProxyShutdown` calls it once between `closeResources` and `exit`; the torrent thread's exit handler calls it; the shutdown ends the log file (`closeLogFile`) and waits for it before `exit`. | `log-repeat-counts-written.test.js` |
| AC-20 | The sum rule (printed plus counted equals said) over a run with an eviction, an age and a shutdown, on the main thread and through `forwardLogsTo`; the closing line keeps its level and is not folded again by `writeAlreadyDecided`. | `log-repeat-counts-written.test.js` |
| AC-21 | Field (Home Assistant host only, with AC-9 of meta#239): in a window of one session, the printed `GET /api/transcode-sessions/<id>/progress?consumer=...` lines plus the sum of their `said N more time(s)` equal the count of `[dc-load] .../progress` lines of the page log of the same window. | `ha-field-check`, read from the two logs |

## Tasks

1. [x] Planner: this change.
2. [x] Test writer (fresh, skill `writing-tests`): tests for AC-17 to AC-20 marked `{ todo: '<AC id>' }`, each shown
       failing for its AC's reason; fake clock by replacing `Date.now`, captured console, no timer, no torrent;
       mutation pass on the new tests only. The existing tests of the file stay as they are.
3. [x] Implementer (fresh, from the test commit): design section 4, removing the `todo` markers; one atomic commit
       `fix(logger): write the count of a folded line when its entry ends #ttv-239` with code, tests, the spec delta
       archived (`openspec archive log-repeat-counts-written`) and its changeset.
4. [x] Reviewer: one reviewer, every lens; the sum rule checked by hand on one burst.
5. [ ] Field check AC-21 with the AC-9 run of meta#239.

## Test plan

Written by the test writer (skill `writing-tests`).

### 1. Scope and risk

Files in scope and the tests covering each. All new tests are in `log-repeat-counts-written.test.js`; its helper is
`helpers/logger-copy.js` (a copy of `utils/logger.js` loaded under its own query, so each case has a table, a
forwarder and a file of its own; the console and `Date.now` replaced for the one case).

| file | tests |
|---|---|
| `utils/logger.js` (`repeatCheck`, the closing lines, `closeRepeatCounts`, `REPEAT_KEYS`) | AC-17 (four levels, a line said once), AC-18 (four cases), AC-19 (three cases), AC-20 (the sum rule on the main thread; the forwarded line) |
| `services/server/proxy-shutdown.js` (`finish`) | AC-19 (the order of `closeResources`, the closing line, `exit`) on the shared module; the existing `proxy-worker-shutdown.test.js`, `proxy-fatal-http-close.test.js`, `server-startup-cleanup.test.js` run unchanged |
| the torrent thread's entry file in `services/torrent/worker/` (exit handler) | AC-19, read as text (see below); no existing test names it |

Files out of scope: `bin/cli.js` (it only calls `createProxyShutdown`, tested through it); the page's log folding and
the server's logger (proposal, "Out of scope"); a crash that skips the exit path (nothing can be written).

Depth per risk area:

1. Logging, the only record of a field failure: high. Every case of part 3 for the three endings and the sum rule.
2. Process shutdown (the order of `closeResources`, the counts, `exit`): high for the order, one case.
3. The torrent thread: the exit handler is read as text, because its entry file starts a torrent pool when it is
   imported. This is the one check of a source line in this plan (it states a place a call must be: before the thread's
   last line); the behaviour it stands for is the same function as the main thread's, tested above.
4. Torrent startup: none. No file imports or names the thread's entry file by path (`scripts/check-tests-start-no-torrent.mjs`
   refuses the name; the file is found in its folder by its base name and only read), none constructs a client, a
   worker or a thread.

### 2. Types and levels

All `node:test`, unit level (the shutdown case wires `createProxyShutdown` to the real logger and fake resources), under
`test/no-torrent/`, with
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/log-repeat-counts-written.test.js`.

| AC | level | file |
|---|---|---|
| AC-17 | unit | `log-repeat-counts-written.test.js` |
| AC-18 | unit (fake `Date.now`) | `log-repeat-counts-written.test.js` |
| AC-19 | unit; wiring of `createProxyShutdown`; source text of the thread's exit handler | `log-repeat-counts-written.test.js` |
| AC-20 | unit (main thread; a thread copy with `forwardLogsTo` and a main copy with `writeAlreadyDecided`) | `log-repeat-counts-written.test.js` |
| AC-21 | field | `ha-field-check` |

The cap of the table is read from the export `REPEAT_KEYS` (design section 4 item 6); the longest interval is not
exported, so a case moves the clock by a day, which is past it whatever it is.

### 3. Case coverage

1. Positive: a line said four times and evicted writes `said 3 more time(s) ... closed: table full` once, at each of the
   four levels, before the line that evicted it (AC-17); a line said three times and not said again is closed by the
   next line written after a day, and said later it has no count (AC-18); three lines (one at `error`, one at `warn`,
   one said once) closed by `closeRepeatCounts` oldest print first, each at its level (AC-19); the shutdown order
   (AC-19); one line said nine times over an eviction, an age and a shutdown: printed 3 plus counted 6 (AC-20); a
   thread's closing line reaches the forwarder at `warn` before the line that evicted it, and the main thread writes it
   as it is (AC-20).
2. Negative: a line said once is evicted and writes nothing (AC-17); a line said once is old and writes nothing
   (AC-18); a line with held repeats is not closed by another line five seconds on (AC-18); `closeRepeatCounts` with no
   held repeat writes nothing; a second call writes nothing (AC-19); the same closing line written twice by the main
   thread is two lines (AC-20).
3. Boundary: nothing is closed while the table has room (`REPEAT_KEYS - 1` fillers), and the line is closed by the
   filler that meets a full table (the `REPEAT_KEYS`-th, the table holding the held line and `REPEAT_KEYS - 1`
   fillers); an entry printed again after its interval and held again moves behind the others, so the oldest print
   is not the first entry made (AC-19); the table is empty after `closeRepeatCounts` (the same text is a first print).

Not covered, with the reason:

1. The exact age at which an entry is old (the longest interval, 60 000 ms in the code): the constant is not exported
   and a number in a test would be a second copy; the cases check a day (closed) and five seconds (not closed).
2. The text `in the last <T>s` of a closing line: the specification defines `T` as the time from the held line's last
   print to the moment its entry ends; the cases pin it to 0.3 s for `table full` and `shutdown` and match any number
   for `not said again`.
3. The thread's exit handler by behaviour: importing its entry file starts a torrent pool.

### 4. Rules and exit

1. Every new test fails before the code exists, for the reason of its AC. Command: the file command above (each marked
   `{ todo: 'AC-nn' }`). Run 2026-12-22 on `5799eea9`: the five AC-17 cases fail first at the missing export `REPEAT_KEYS`
   (`typeof` is `undefined`); with the cap supplied by hand they fail at no closing line written (`[]` against
   `[{ count: 3, reason: 'table full' }]`); the two AC-18 cases fail at no closing line, and at the later print carrying
   `[said 2 more time(s) in the last 86401.0s]`; the AC-19 logger cases fail at `closeRepeatCounts is not a function`;
   the shutdown case at no closing line (`0 !== 1`); the exit-handler case at the absent import and call; the AC-20 sum
   case at `1 !== 4` after the eviction (with the cap by hand), and the thread case at no closing line forwarded. The
   cases that pass before and after the change (a line said once and old; a line inside the longest interval) are not
   marked.
2. No timers, no files, no network: the clock is `Date.now` moved by the case, the console is replaced for the case.
3. Run time of the file before the change: 0.09 s (`duration_ms`).
4. Exit: `npm test`.
