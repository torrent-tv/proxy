# Proposal: Every folded count of a repeated log line is written out

Issue: torrent-tv/meta#239 (found during the task, fixed in place, owner decision of 2026-12-22). Code anchors are
proxy `origin/main` 5799eea9. Independent of `growing-lists-not-spread` and `log-text-escaped`.

## Why

The proxy logger folds a line that repeats verbatim: after the first print it holds the repeats back and says how many
when the same line is next printed (`[said N more time(s) in the last Ts]`, `utils/logger.js:244-282`). The count lives
only in an entry of a table keyed by the line's text (`recent`, `:220`, at most `REPEAT_KEYS` = 512 keys, `:218`).
Two things remove an entry without writing its count:

1. A new line meets a full table: the oldest entry is deleted (`:257-263`).
2. The process or the thread ends, or the line is never said again: the entry stays in memory and the count is never
   written.

Field window of 2026-12-21 (`logs/meta-504-ac3-2026-12-21/proxy.log`, 90 919 lines): 84 542 distinct line texts once
the suffix is removed, so after the first 512 almost every new line evicted an entry. The owner's check of
AC-9 (3) found 659 progress requests from the folded lines of the proxy log against 1 050 progress loads in the page
log of the same window (meta#239, "Field check of 2026-12-21"). How much of the 391 missing came from eviction and how
much from entries that were never said again is not measured: the log shows only what was printed.

Reproduced with the repository's logger (scratch, 2026-12-22): one line said 4 times (3 held back), then 600 distinct
lines, then the first line once more after its interval: 2 lines printed, none with a count; the 3 held-back repeats
are written nowhere.

## What changes

1. A count is written when its entry leaves the table, whatever the reason: eviction (table full), age (the entry's
   last print is older than the longest interval and nothing has said it since; found by the next line written, of any
   text), and shutdown (`closeRepeatCounts`, called by the proxy's shutdown and by the torrent thread's exit).
2. The line written then is the held line's text, in its own level, followed by the suffix the logger already uses for a
   count and the reason the entry was closed, so that a reader who sums every `said N more time(s)` sums every repeat.
3. The sum rule is the check: for any line, the lines printed plus the sum of its counts equals the times it was said.

## Out of scope

- The page log's own folding and the server's log lines (a different file and rule).
- A crash that ends the process without running its exit path: the counts in memory are lost, as are the lines in the
  write buffer. The age rule bounds what such a crash loses to one longest interval of one line's repeats.
- Changing what counts as a repeat (the verbatim match) or the intervals.

## Can it be undone

Yes: one proxy commit, no stored data; the lines it adds are extra log lines, none removed.
