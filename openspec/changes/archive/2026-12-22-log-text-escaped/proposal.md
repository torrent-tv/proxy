# Proposal: A log line cannot be forged or steer a terminal by the text it carries

Issue: torrent-tv/meta#239 (found during the task, fixed in place, owner decision of 2026-12-22). Code anchors are
proxy `origin/main` 5799eea9. Rule: `AGENTS.md`, "Security" item 5 (output is escaped for the context it is written
into: "a log line" is one of them) and item 1 (external input is untrusted). Independent of `growing-lists-not-spread`
and `log-repeat-counts-written`.

## Why

`write` in `utils/logger.js:295-312` puts the caller's text into the console and the log file as it is. Control
characters are neither refused nor escaped, and a text can hold:

- a line feed followed by `[proxy-client] [hh:mm:ss.mmm] ...`: a second record, indistinguishable from a real one;
- ESC (`\x1b`) sequences: they steer the terminal that shows the console and any viewer that renders the file;
- a carriage return, which overwrites the start of a line on a terminal, U+2028/U+2029, and the bidirectional
  controls, which reorder how a line reads.

Values that carry such text into log lines today (found by search; the source of each is read at its anchor):

1. File and torrent names from `.torrent` metadata: `const logName = file.name` (`services/encode/OutputOpening.js:385`,
   11 interpolating lines in that file), `session.file.name` (`services/encode/EncodeRuns.js:1730`, 8 lines),
   `output.file.name` in `where` (`services/encode/AudioReadings.js:77`, used in the line at `:88`),
   `torrent-pool.js` (21 lines, `"${name}"`), `services/torrent/worker/worker.js` (10 lines), `client.js:430`. The
   repository states the premise itself: "a torrent name is arbitrary bytes chosen by a stranger"
   (`utils/client-log-file.js:52`).
2. Text of a viewer's request: the `:fileName` of `/transcode/:sessionId/v/:height/:fileName`, written in
   `[hold] ${fileName} ...` (`services/server/transcode-session-files.js:54,119,123,299`,
   `services/server/SegmentServing.js:511,606`). The router decodes it: measured with this repository's Fastify, the
   path `/transcode/s/v/720/x%0a%1b%5b2J.m4s` gives the parameter `"x\n\u001b[2J.m4s"`. Whether an earlier check refuses
   such a name before these lines is not traced.
3. Tracker URLs and tracker answers (`torrent-pool.js:2148`), and the labels of media files used in
   `ContainerOrchestrator.js:301,420-426`, `playback-planner.js:349,367`, `KeyframeTables.js:117-132`,
   `SubtitleCues.js` (6 lines, `source.name`); the container tags of a file (`WorkTagsReport.js:27`).
4. Text of other processes: ffmpeg and ffprobe stderr, which quotes names and tags of the file. The field log
   `logs/meta-504-ac3-2026-12-21/proxy.log` has 29 lines of 90 919 that are continuations of such multi-line messages.
5. `error.message` and `error.stack` in the 353 `logger.*`/`log.*` calls, which carry paths and names.
6. The page's own log lines, written to the console by `createClientLogConsole` (`utils/client-log-file.js:35-41`).

The repository already escapes in four different places, each its own way: `logged()` in
`services/encode/HostCalibrationStore.js:83` (JSON text; leaves DEL, the C1 range and U+2028/U+2029 as they are),
`JSON.stringify(consumerId).slice(1, -1)` in `transcode-session-files.js:299`, `safeName` for file names in
`utils/client-log-file.js:59`, and nothing at all in the other lines above.

## What changes

1. The logger, which writes every line to the console and the file and is the only place that knows both contexts
   (line framing and a terminal), neutralises the text of every message before it decides on it: it writes
   control characters, U+2028/U+2029 and bidirectional controls as visible escapes, except tab and line feed.
2. A line feed in a message is kept, because messages are multi-line on purpose (stack traces, ffmpeg stderr). Every
   physical line after the first starts with a continuation marker, so no text of a caller starts a record.
3. The same rule applies to a line that arrives already decided from the torrent thread (`writeAlreadyDecided`).

## Out of scope

- Truncating a long value: a limit would be a chosen number; none is measured.
- The page's own log file (`client-log-file.js:245` writes its text per session file) and the server's logger.
- The four local escapes above: they present structure (quoted JSON), not line safety; the logger is their backstop.
  The local escape in `transcode-session-files.js:299` becomes redundant and may be dropped by the implementer if
  its test allows.

## Can it be undone

Yes: one proxy commit. The only change to existing output is a line that carried a control character, a carriage
return or a line feed in a caller's text: 29 of 90 919 lines in the field window.
