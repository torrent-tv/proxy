# Proposal: A list that grows with the film is not spread into a call

Issue: torrent-tv/meta#239 (found during the task, fixed in place, owner decision of 2026-12-22). Code anchors are
proxy `origin/main` 5799eea9.

## Why

`predictPlaybackReadiness` ends in `const delay = Math.max(0, ...constraints)`
(`services/viewer/playback-readiness.js:1053`). `constraints` (`:872`) receives one value for every piece of the tail
that a segment's source map names (`constrainAt`, `:882`, called per piece at `:1495`), so it holds as many values as the
film's unfinished tail has distinct torrent pieces: about `fileLength / pieceLength`. A spread passes every value as one
argument, and a call has a limit. A test writer on 2026-12-21 got `RangeError: Maximum call stack size exceeded` in a
scratch run with a fully mapped tail and 1000-byte pieces.

Measured here (Node v24.23.0, `engines.node` is `>=24`): `Math.max(0, ...list)` returns for a list of 124 264 values
and throws for 124 874, and `list.push(...other)` has the same limit. With the film of the field check of
2026-12-21 (812 021 394 bytes, `unmapped-tail-delay` proposal) and 1000-byte pieces the tail holds up to 812 022 pieces,
6.5 times the limit. Nothing bounds the count: the code checks only that `pieceLength` is a positive safe integer
(`playback-readiness.js:1422-1423`), and a torrent states its own piece length.

The same call shape is used at 60 `Math.max`/`Math.min` places and 10 `push(...)` places in `services/` and `utils/`. Five
more of them take a list that grows with the film or with a period of events, not with a count of tracks, viewers or
sources (design, section 3).

## What changes

1. `playback-readiness.js`: the delay is kept as a running maximum in `constrainAt`, which already keeps one for
   `holding`; the list `constraints` is removed.
2. Five other places take the largest or smallest of a growing list by a loop or `reduce`, and append a growing list by
   a loop: `playback-readiness.js:400` (segments of a track), `SegmentStore.js:405` (stored segments),
   `SegmentInputs.js:25` (byte ranges of an input), `DownloadMaps.js:651` and `processor-report.js:217`
   (samples of a reporting period).
3. The design table says, for every other place, the bound of its list, so the next reader does not re-derive it.

## Out of scope

- The cost of a readiness answer that walks 812 022 pieces (one `constrain` call, one sort entry and one interval check
  per piece): not measured here; it is its own question, and nothing in this change makes it larger.
- A lint rule against spreads: the other 62 places are bounded by a count of tracks, viewers, sources or by a named
  constant; a rule would need an exception list that goes stale.

## Can it be undone

Yes: one proxy commit, no stored data, no change to any answer the forecast gives for a list below the limit.
