# proxy-log-repeats Specification

## Purpose
TBD - created by archiving change log-repeat-counts-written. Update Purpose after archive.

## Requirements

### Requirement: The count of held-back repeats is written when its entry ends

When the entry of a line that has held-back repeats leaves the repeat table, the logger SHALL write the line once
more with its count, at the level of the held line, as `[said N more time(s) in the last Ts, closed: <reason>]`, where `T` is the time from the held line's last print to the
moment its entry ends, to one decimal. The
reason is `table full` (eviction), `not said again` (its last print is older than the longest repeat interval; noticed
when the next line, of any text, is written) or `shutdown` (`closeRepeatCounts`). An entry with a count of 0 SHALL write
nothing.

#### Scenario: A held line is evicted (AC-17)
- **GIVEN** a line said 4 times (3 held back) and then other distinct lines; the held line takes one slot of the
  table, so the table is full after `REPEAT_KEYS - 1` of them
- **WHEN** the `REPEAT_KEYS`-th other line is written
- **THEN** one line with the first line's text, `said 3 more time(s)` and `closed: table full` is written, at the
  level of the first line, before the new line; a line whose count is 0 evicted in the same way writes nothing

#### Scenario: A held line is not said again (AC-18)
- **GIVEN** a line said 3 times (2 held back) and a clock moved past the longest interval, with no further said line
- **WHEN** any other line is written
- **THEN** one closing line with `said 2 more time(s)` and `closed: not said again` is written, and a later print of
  the same text carries no count

#### Scenario: The process ends (AC-19)
- **GIVEN** two lines each with held-back repeats and one with none
- **WHEN** `closeRepeatCounts` runs
- **THEN** two closing lines with `closed: shutdown` are written, oldest first; a second call writes nothing; the
  proxy's shutdown calls it after `closeResources`, then ends the log file with `closeLogFile` and waits for it to
  finish before it calls `exit`, so the closing lines are in the file when the process ends; the torrent thread's exit
  handler calls `closeRepeatCounts`

### Requirement: The counts of a line add up to the times it was said

For every line text, the number of times it was printed plus the sum of the `N` of every
`said N more time(s)` line written for it SHALL equal the number of times it was said, whichever of the ending events
happened, and on a worker thread as on the main thread.

#### Scenario: Three ways to end in one run (AC-20)
- **GIVEN** a line said K times in bursts, with a flood of distinct lines that evicts it once, a clock moved past the
  longest interval once, and `closeRepeatCounts` at the end
- **WHEN** the lines written for it are counted
- **THEN** printed lines plus the sum of the counts is K, with a fake clock and a captured console, no timer

#### Scenario: On the worker thread (AC-20)
- **GIVEN** a logger whose lines are forwarded (`forwardLogsTo`) and a held line that is evicted
- **WHEN** the closing line is written
- **THEN** it reaches the forwarder with the held line's level and is written by `writeAlreadyDecided` (escaped and framed, without the repeat rule),
  not folded a second time
