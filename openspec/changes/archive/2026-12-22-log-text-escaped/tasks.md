# Tasks: log-text-escaped (torrent-tv/meta#239, found during the task)

Branch `fix/ttv-239-found-defects`, worktree `proxy-ttv-239`, from `origin/main` 5799eea9. Touches the same file as
`log-repeat-counts-written` (`utils/logger.js`); the two are independent in behaviour, and whichever merges second
rebases onto the first.

## Pass/fail command

The repository's command is `npm test` (`biome lint .`, then every `test/no-torrent` test under the refuse-torrent
preload); CI runs it on the pull request. Locally only the files of this change and of the shared file it changes
(`utils/logger.js`) run, under `timeout` set from the first measured passing run of the same files (none measured
yet). The test writer names the existing tests of `EncodeRuns.js` and `AudioReadings.js` from `git grep` and lists
them here:

```
npx biome lint . && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/log-text-escaped.test.js test/no-torrent/log-text-escaped-file-name.test.js \
  test/no-torrent/logger-repeats.test.js test/no-torrent/audio-open-from-file.test.js \
  test/no-torrent/failed-start-breaker.test.js test/no-torrent/held-request-says-why.test.js
```

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-22 | A message with ESC, CR, DEL, U+0085, U+2028, U+202E and a tab is written, at each level, to the console and the file with `\x1B`, `\x0D`, `\x7F`, `\x85`, `\u{2028}`, `\u{202E}` and the tab kept; none of the raw characters appears. | `log-text-escaped.test.js` |
| AC-23 | A line feed in a message gives physical lines after the first that start with `\| ` at the start of the physical line; a message holding `\n[proxy-client] [12:00:00.000] forged` yields exactly one physical line beginning with `[proxy-client] [`, in the console and the file; a three-line message gives three lines with their text unchanged. | `log-text-escaped.test.js` |
| AC-24 | `writeAlreadyDecided` applies the same rule; applying the rule to its own output changes nothing; the repeat table's key is the escaped text (no key holds a control character). | `log-text-escaped.test.js` |
| AC-25 | The `encode-run complete "<name>"` line of `EncodeRuns` and the `audio calibration: ... measured on the opened file "<name>"` line of `AudioReadings`, with a file named `a\n[proxy-client] [00:00:00.000] forged\x1b[2J`, the real logger and a captured console: one record each, the name escaped, no ESC of the name in the output. | `log-text-escaped-file-name.test.js` |
| AC-26 | Field (Home Assistant host only, with AC-9 of meta#239): in the whole proxy log of a window, every line that begins with `[proxy-client] [` is a record (none is a continuation of the line before it, i.e. no line begins with the prefix inside a multi-line message), and the file holds no 0x1b byte. | `ha-field-check`, one scan of the log read whole |

## Tasks

1. [x] Planner: this change.
2. [x] Test writer (fresh, skill `writing-tests`): tests for AC-22 to AC-25 marked `{ todo: '<AC id>' }`, each shown
       failing for its AC's reason; the real logger with a captured console and a captured file stream (no real
       file, no network, no torrent); mutation pass on the new tests only.
3. [x] Implementer (fresh, from the test commit): design section 6, removing the `todo` markers; one atomic commit
       `fix(logger): escape control characters and mark continuation lines #ttv-239` with code, tests, the spec delta
       archived (`openspec archive log-text-escaped`) and its changeset. The implementer repeats the searches of
       design section 6 item 3 and section 8 and reports each result in the pull request.
4. [x] Reviewer: one reviewer, every lens; the security lens checks the rule against `AGENTS.md` "Security" item 5 and
       the proposal's table of values against the code.
5. [ ] Field check AC-26 with the AC-9 run of meta#239.

## Test plan

Written by the test writer (skill `writing-tests`).

### 1. Scope and risk

Files in scope and the tests covering each. The helper of the logger cases is `helpers/logger-copy.js` (a copy of
`utils/logger.js` loaded under its own query, so each case has a table, a forwarder and a file of its own; the console
replaced for the case, with the colour of chalk taken out and every other sequence kept).

| file | tests |
|---|---|
| `utils/logger.js` (`write`, `writeAlreadyDecided`, the repeat key) | `log-text-escaped.test.js`: AC-22 (four levels with the file; the C0 range and DEL; the C1 range; the line and paragraph separators and the bidirectional controls; the characters that stay), AC-23 (a stack, an empty line and a carriage return, a forged record, a repeat count on a message of two lines), AC-24 (a forwarded line, the second application, the key, the single marker) |
| `services/encode/EncodeRuns.js` (`encode-run complete "<name>"`) | `log-text-escaped-file-name.test.js` (AC-25); the existing `failed-start-breaker.test.js` runs unchanged |
| `services/encode/AudioReadings.js` (`measured on the opened file "<name>"`) | `log-text-escaped-file-name.test.js` (AC-25); the existing `audio-open-from-file.test.js` runs unchanged |
| `services/server/transcode-session-files.js:299` (the local escape the implementer may drop) | the existing `held-request-says-why.test.js` runs unchanged |

Files out of scope: the other interpolations of names (148 lines in 25 files, design section 4: the rule is in the logger and does not
depend on that list); `utils/client-log-file.js` and the server's logger (proposal, "Out of scope").

Depth per risk area:

1. Logging, the record read by agents and the owner: high. Every case of part 3.
2. A legitimate line altered: high, as the risk of the fix. Tab, backslash, non-ASCII letters, a stack, an empty
   message and the characters next to the escaped ranges are written as they were.
3. Torrent startup: none. The two named lines are reached through the manager of `helpers/manager.js` with
   `fakeEncodeInputs` and the fake process runner of `support/measurement-processes.js` (no program is started); the
   file is a temporary file the case makes and removes. `scripts/check-tests-start-no-torrent.mjs` passes.

### 2. Types and levels

All `node:test`, under `test/no-torrent/`, with
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js` for each of the two files.

| AC | level | file |
|---|---|---|
| AC-22 | unit | `log-text-escaped.test.js` |
| AC-23 | unit | `log-text-escaped.test.js` |
| AC-24 | unit (a thread copy with `forwardLogsTo` and a main copy with `writeAlreadyDecided`) | `log-text-escaped.test.js` |
| AC-25 | integration (the real manager, the real logger, a fake runner) | `log-text-escaped-file-name.test.js` |
| AC-26 | field | `ha-field-check` |

### 3. Case coverage

1. Positive: the message of AC-22 at each of the four levels, to the console method of its level and to the file;
   every code point of C0 (except tab and line feed), DEL and C1 written `\xHH`, upper-case, two digits; U+2028, U+2029
   and the twelve bidirectional controls (U+061C, U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069) written `\u{H}`;
   a three-line stack with the marker on lines two and three; the forged record of AC-23; the two named lines of AC-25.
2. Negative: tab, backslashes (a Windows path and the text `\x1b`), letters of any script, U+00FF and U+0100, U+0020,
   U+007E, U+00A0, U+00A1 and a joiner inside an emoji sequence are written as they are; an empty message is the prefix and
   the time alone.
3. Boundary: an empty line inside a message is `| `; a carriage return before a line feed is `\x0D` on the first line
   and the marker on the next; the first line never has the marker; the second application of the rule to a written
   text changes nothing; the raw text and the text written for it are one key of the repeat table.

Readings of the specification that the cases fix (a wrong reading is a wrong test, reported to the coordinator):

1. A continuation line begins with `| ` at the start of the physical line, not after the prefix: the design says that
   no physical line other than the first of a message begins with `[proxy-client] [`.
2. A line feed at the end of a part gives a physical line that is the marker alone, `| `: rule 2 marks each physical
   line after the first.
3. A line forwarded from the torrent thread is the escaped text without the marker, so that the main thread's
   `writeAlreadyDecided` writes one marker on each continuation line (design section 5 item 4: the second application of
   rule 1 changes nothing; item 2 is applied once, on the main thread).
4. The position of a repeat count on a message of several lines is not fixed: the cases check that it is written once
   and that every physical line is a record or a continuation.

Not covered, with the reason:

1. Code points of `\p{Cc}` above U+009F: there are none. Format characters that are not bidirectional controls (a joiner
   U+200D) stay, as the rule's four classes say; one case checks that.
2. The file of the main thread is read in the cases that name the file; the other cases read the console only, which
   takes the same text (`write` builds one line for both).
3. A count of the 148 interpolations of names: the rule is in the logger and does not depend on them.

### 4. Rules and exit

1. Every new test fails before the code exists, for the reason of its AC. Command: the two file commands above (each
   marked `{ todo: 'AC-nn' }`). Run 2026-12-22 on `5799eea9`: AC-22 at the raw character written (a raw NUL where the text `\x00` is expected, a raw U+2028 where `\u{2028}` is expected, and the four-level message with its raw ESC, CR, DEL, U+0085, U+2028 and U+202E); AC-23 at the continuation line written without the marker
   (`'    at one (a.js:1:1)'` against `'|     at one (a.js:1:1)'`) and the forged text on a line of its own
   (`'[proxy-client] [12:00:00.000] forged"'` against the same with `| `); AC-24 at the forwarded line written with its raw ESC
   and at two lines (`2 !== 1`) for a raw and an escaped text; AC-25 at two physical lines that begin a record
   (`2 !== 1`) in each of the two named lines. The two cases that pass before and after the change (characters that stay;
   the empty message) are not marked.
2. No timers, no network: the clock is `Date.now` moved by the case, the console is replaced for the case, the file is
   in a temporary directory the case removes and is waited for by its content (`helpers/wait.js`, `until`).
3. Run time before the change: `log-text-escaped.test.js` 0.06 s, `log-text-escaped-file-name.test.js` 0.13 s (`duration_ms`).
4. Exit: `npm test`.
