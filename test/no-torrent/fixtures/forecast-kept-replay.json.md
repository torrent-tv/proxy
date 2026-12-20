# forecast-kept-replay.json

The logged `playback readiness <session> consumer=<id> {json}` answers that torrent-tv/meta#539 replays against the
rule "a kept result is served while it is true" (design, "Measurements", Replay). Read by
`test/no-torrent/forecast-kept-replay.test.js`. It holds no log line, session id or consumer id: an array of sequences,
a sequence an array of answers in log order, an answer the fields the marks and the rule read.

- Source: every `*.log` file under `/Users/silentimp/Work/torrent-tv/logs/` (the directories `meta-259-*`, `meta-362`,
  `meta-502-*`, `meta-520-field-*`, `session-logs-2026-11-10-ttv336`, `session-logs-2026-11-16-investigation`,
  `session-logs-2026-12-*`, `ttv-541-ac15-*`, `session-logs-20261008-ttv164`, and the top-level `ttv-260-ac12-*-proxy.log`),
  state of 2026-12-20; the `.gz` and `.txt` copies were not read.
- Rules: 3,591 lines match; 1 is truncated by the logger and dropped; a line identical to an earlier one (same time of
  day, session, consumer and body: a window copied to two files) is counted once, leaving 3,391 answers; a sequence is
  the answers of one session and consumer in one file; sequences of one answer have no pair and are left out (296
  sequences, 3,144 answers, 2,848 consecutive pairs).
- Fields: `at` is the time of the log line in ms from midnight (a drop of more than 12 hours inside a sequence adds a
  day), `ready`, `delaySeconds`, `reason`, `positionSeconds`, `bufferedSeconds`, `tracks` (`[prepared, segments]` per
  track), `subtitles`, `sources` (`[plannedPieces, unknownPieces, complete]` per source).
- Counts: 1,125 pairs have a first answer that is not ready with a finite positive wait; of them 251 are served with
  the full marks (0 followed by a ready answer) and 386 with the marks without the source pieces (3 followed by a ready
  answer). The design states 3,175 answers, 299 sequences, 2,876 pairs and 1,127 such pairs: the served counts equal
  the design's; the others differ by 31 answers, 3 sequences, 28 pairs and 2 not-ready pairs, from a different set of
  copied files at the time of that measurement (not found).
- Never regenerated to make a test pass.
