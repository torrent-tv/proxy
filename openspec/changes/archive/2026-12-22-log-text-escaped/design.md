# Design: log-text-escaped

Anchors are proxy `origin/main` 5799eea9 unless a line says otherwise.

## 1. Facts

1. Every proxy log line passes `write` (`utils/logger.js:295`) or `writeAlreadyDecided` (`:183`); no `console.*` call
   with a message exists outside `utils/logger.js` (`git grep -nE "console\.(log|warn|error|info)\(" -- services utils bin`
   outside the logger: 0 lines). The file is written only by `toFile` (`:129`).
2. Neither function changes the text: `write` builds `${message}${repeat.suffix}` and prints
   `${PREFIX} [${ts()}] ${line}` (`:303-311`).
3. Multi-line messages are deliberate: `error.stack` at `services/torrent/worker/worker.js:90,1376,1380`, ffmpeg stderr
   tails; 29 of 90 919 lines in `logs/meta-504-ac3-2026-12-21/proxy.log` do not start with `[proxy-client] [`.
4. Measured (scratch, Node v24.23.0): `JSON.stringify("a\u2028b\u202ec\x1bd\x7fe")` and `util.inspect` of the same string
   leave U+2028 and U+202E (bidi) raw. `util.inspect` also picks its quote character from the content. Neither
   covers the set below. `/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu` matches C0, DEL, C1, U+2028, U+2029 and the bidi
   controls (checked on a sample string).
5. Fastify decodes a route parameter: `x%0a%1b%5b2J.m4s` arrives as `"x\n\u001b[2J.m4s"` (measured with this
   repository's Fastify, `app.inject`).
6. The torrent thread has its own copy of the module: its lines are decided there, forwarded as `(level, line)` and
   written on the main thread by `writeAlreadyDecided` with the prefix `torrent-worker: ` (`services/torrent/worker/client.js:267`).

## 2. Root cause (5 Whys)

1. A name can start a fake record or steer a terminal. Why? The logger writes the text as given.
2. Why as given? The logger was written to be a pipe for text the project writes itself; its own comment lists what it
   guards against (SIGSEGV evidence, rotation, repeats), and untrusted text was not among them.
3. Why did callers not escape? Each caller sees one value; "is it untrusted" depends on where the value came from, and
   the line's author thinks of the line, not of the value's origin (a file name is a name in the code that reads it).
4. Why was it not caught? There is no single owner of the rule: four local escapes exist, each for its own value and
   each different (design of the proposal), and the rest are plain. A rule with no owner is applied by whoever
   remembers it.
5. Why does it matter now? A torrent is chosen by a stranger and its names go into 148 interpolations in 25 files
   (the search of section 4); each new line adds another.

## 3. Options by the five answers

| option | what the log reader gets | build | maintain | undo |
|---|---|---|---|---|
| escape in the logger (chosen) | no text of a caller can start a record or send an escape sequence, for the 353+ calls present and future | one function and one marker in one file | one rule, one owner, one test file | revert one commit |
| escape at each untrusted value | the same, for the values found | one call at each of 148+ interpolations and at every one added later | each new line needs the author to know the origin of the value: four local rules show how that drifts | revert many sites |
| both | the same | the sum | two rules | revert |

Escaping at the logger costs the readable form of a line feed in a caller's text, kept by the marker (section 5), and
the characters named below. It cannot be bypassed by a new caller. It cannot know which value is trusted, and does
not need to: a trusted text has no such characters.

## 4. The values today

The search that found them (counts on 5799eea9): `git grep -nE '\$\{[^}]*(logName|label\b|\.name\b|\bname\b|fileName|torrentName)[^}]*\}' -- services utils bin`
gives 148 lines in 25 files, not all untrusted (it includes encoder names); the proposal lists the ones read at their
anchor and the classes the search cannot see (error messages, stderr, tags). The table of the proposal is the list;
the logger's rule does not depend on it being complete.

## 5. The rule

For every message `m` (before the repeat table sees it):

1. Every code point matching `\p{Cc}`, `\p{Zl}`, `\p{Zp}` or `\p{Bidi_Control}`, except U+0009 (tab) and U+000A
   (line feed), is replaced by `\xHH` (two upper-case hexadecimal digits) when it is at most U+00FF, else by
   `\u{H}` (the code point in upper-case hexadecimal, no padding). The result has none of them, so applying the rule
   again changes nothing.
2. Each physical line of the message after the first (a line feed in `m`) is written with the marker `| ` at the start of the
   physical line, with no prefix or time before it (the logger adds those to the first line only). So no physical line other than the first
   of a message can begin with `[proxy-client] [`, whatever the text; `grep '^\[proxy-client\] \['` lists records.
3. The repeat table's key is the escaped text, so a key never holds a control character.
4. `writeAlreadyDecided(level, message)` applies 1 and 2 too: the sender is not trusted to have applied them, and the
   second application of rule 1 changes nothing.

A backslash in the caller's text is not escaped: a name that contains the characters `\x1b` as text reads as an escaped
ESC. The guard is the line framing and the terminal, not the unambiguous decoding of the text; escaping the backslash
would change every Windows path in the log.

## 6. Changes, in order (one commit)

1. `utils/logger.js`: `neutralise(text)` (rule 1) and `framed(text)` (rule 2, the join with the prefix), used by `write`
   and `writeAlreadyDecided`; both documented at the top of the file next to the repeat rule.
2. Tests for the rule; the existing `logger-repeats.test.js` cases are unchanged.
3. A line in the file's header says what the logger guarantees (no caller text starts a record), as the proxy's other
   docs say what each log line shows; `git grep -n "repeat rule\|log file" -- docs` in the commit decides if a doc page
   changes.
4. The changeset.

## 7. The log line that shows whether it worked

No new line: the escaped text is the evidence. A file named with an ESC shows as `\x1b` in the `transcode ... "<name>"`
lines. The field check is one scan of the whole proxy log of a window: `grep -c` of the byte 0x1b outside the logger's
own colour codes and of every line that begins with the prefix after a first line gives 0 (AC-26).

## 8. Risk

- The 29 continuation lines of the field window gain `| ` at their start. A tool that reads the log by lines and expects
  an ffmpeg line unprefixed would see the marker; the diagnostics read the log whole (skill `live-proxy-diagnostics`).
- A caller that wanted a control character in a line loses it: `git grep -nE '\\x1b|\\u001b|\\r' -- services utils bin`
  in the commit lists them (at planning the search found only `split(/\r?\n/)` and a `replace`, none writing to the logger; the implementer repeats it).
- Cost: one regular expression test per message (`.test` first, `.replace` only when it matches).
