# Design: log-repeat-counts-written

Anchors are proxy `origin/main` 5799eea9 unless a line says otherwise.

## 1. Facts

1. `repeatCheck(message)` (`utils/logger.js:244`) keeps `recent: Map<message, { suppressed, printedAt, interval }>`
   (`:220`). A repeat inside the interval adds 1 to `suppressed` and prints nothing (`:268-271`). The count is written
   only by `heldBackSuffix` (`:232`) on the next print of the same text: from the stale branch (`:249-266`, an entry
   not printed for longer than `REPEAT_MAX_MS` = 60 000, `:213`) or the interval branch (`:272-283`).
2. Eviction (`:257-263`): when `recent.size >= REPEAT_KEYS` (512), the first key, the one printed longest ago (`Map`
   keeps insertion order and every print re-inserts), is deleted. Its `suppressed` is not written.
3. Nothing writes the entries still in the table when the process ends: `git grep -n "recent" -- utils/logger.js`
   shows the table is read only by `repeatCheck`.
4. The suffix of a count is the only place the number reaches a log (`heldBackSuffix`). The worker thread has its own
   copy of the module and its own table (`:67`, `:79`), and forwards a line it has decided to the main thread, which writes
   it without the rule (`writeAlreadyDecided`, `:183`).
5. Measured, logger loop of this repository (scratch, 2026-12-22): the line said 4 times, then 600 distinct lines, then
   once more after 1.1 s: 2 printed lines, counts `0,0`; the 3 held-back repeats are lost.
6. Field window `logs/meta-504-ac3-2026-12-21/proxy.log`: 90 919 lines, 84 542 distinct texts with the suffix removed
   (`sed` on the prefix and suffix, `sort -u`); 1 029 lines carry a count. The table has 512 keys.

## 2. Root cause (5 Whys)

1. Counts are missing from the log. Why? A count is written only when the same line is printed again.
2. Why only then? The count was designed as a note on the next print ("said N more times in the last Ts"), so the
   entry's life ends with a print, and the table was made bounded as a separate step.
3. Why does the table drop entries? A bounded table must drop something, and the oldest was chosen (`:257`).
4. Why is the count dropped with it? Dropping an entry was written as a memory rule only; the entry's count is a fact
   that was never written, and nothing says so at the place that deletes it.
5. Why was this not seen? Nothing compares the lines said with the lines printed plus counted; the first check of it
   is the owner's AC-9 (3) of 2026-12-21.

The fault is one pattern: a fact (the count) has exactly one writer, and that writer runs only on a future event that
need not happen (the same line again). The fix gives it a writer at every event that ends the entry.

## 3. The rule

An entry's count is written at the event that ends the entry. The events are: eviction at the cap, age past the longest
interval (noticed at the next write of any line, an event that exists in a process that logs), and shutdown. No timer:
the logger is called thousands of times a minute in the field window; a process that logs nothing has nothing to fold.

## 4. Changes, in order (one commit)

1. `utils/logger.js`: the entry keeps its `level`.
2. `repeatCheck(level, message)` returns the lines it closed, oldest first, with the line it decides on. On eviction the
   evicted entry is closed (a count of 0 closes nothing). After the current message is handled and re-inserted, the
   entries at the front of the table whose `printedAt` is older than `REPEAT_MAX_MS` are removed, and closed when their
   count is above 0. (The front entry is the oldest print; the check ends at the first entry that is not old.)
3. One function `closedLine(message, entry, now, reason)` returns one closing line or `null` (no spread of a list into
   `push`, `growing-lists-not-spread`) and builds
   `<message> [said N more time(s) in the last Ts, closed: table full|not said again|shutdown]`. `heldBackSuffix` and it
   share the count wording, so the two cannot drift apart.
4. `write` and the thread forwarder emit each closed line through the same path as an ordinary line without judging it
   again, at the level of the held line, before the line that closed it. A worker's closed lines are forwarded as any
   line of the worker is.
5. `export function closeRepeatCounts()`: closes every entry with a count above 0 with the reason `shutdown`, oldest
   first, and empties the table; a second call writes nothing. `createProxyShutdown.finish` calls it once, after
   `closeResources()` and before `exit()`; the torrent thread calls it in its `process.on("exit")` handler before its
   last line.
   `export function closeLogFile()` ends the logger's file stream and returns a promise that resolves when the stream
   has closed (at once when there is no file or the stream failed); `finish` awaits it after `closeRepeatCounts()` and
   before `exit()`, because the file is an asynchronous stream and `exit` (`process.exit` in `bin/cli.js`) would end
   the process with the closing lines unwritten.
6. `REPEAT_KEYS` is exported (a test needs it; a number in the test would be a second copy).
7. The changeset; `docs/` if a doc describes the repeat rule (`git grep -n "more time" -- docs` in the commit).

## 5. The log line that shows whether it worked

`<line text> [said N more time(s) in the last Ts, closed: table full]` (and the other two reasons). In the field the check
is the sum rule on any folded line: printed lines plus every `N`. AC-9 (3) of meta#239: the printed progress lines plus
the sum of their counts equals the count of progress loads in the page log of the same window.

## 6. Alternatives, by numbers

| option | what the viewer of the log gets | build | maintain | undo |
|---|---|---|---|---|
| write the count at each end event (chosen) | every repeat counted, at no extra memory | one function, three call sites | the sum rule is tested | revert |
| a larger table | fewer losses, still some (84 542 distinct lines in 91 min against 512) | one constant, a chosen number | the loss returns with the next flood | revert |
| write a line for each repeat | the log of 2026-09-12 (55 lines a second) returns | none | the flood the rule removes | revert |
| a timer that flushes every interval | counts within one interval | a timer in every thread | a timer where an event exists | revert |

## 7. Risk

- The closing lines add lines to the log. At most one per evicted entry with held repeats; the repeats they carry are
  not printed, so a log never gains more lines than it saves (a count above 0 means at least one line was held back).
- Time of a write: the age check looks at the first entries only and stops at the first not old; the eviction check is
  O(1) as before.
- A closed line is itself not folded: it is emitted outside the table. The same text said again later starts a new
  entry, as an evicted one does today.
