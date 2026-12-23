# Proposal: A speed reading holds no run's open

Issue: torrent-tv/meta#247 ("How it is solved", item 6). Diagnosis: meta issue
comment 7971934163 and `research/` file of torrent-tv/meta#572; the answer on
one-piece runs and on first pieces with no working time: issue comment
7972327963.

## Why

The first piece an encoder run closes is made over the run's own work from its
start, so the time to it contains the run's open. `EncodeRun.#measureSpeed`
files that piece as the run's first speed reading (`fromClosedPiece: false`).
Three readers then count the open twice:

1. the forecast adds the open as its own term and reads the readings of the
   output as the encoder's rate (`trackRateReadings`, `secondsUntilClosed`);
2. `EncodeCost.learnFrom` files the reading into the learned costs of the
   output (`decodes at`, `prediction` lines);
3. `latestSpeedReadingOf` states the reading as the output's processing speed.

Measured on 2026-12-22 on the Home Assistant host (JUX142, research file of
meta#572): the encoder ran 1.53 to 3.41x on its later pieces (median 2.02x),
and the `first speed reading` values were 0.77 to 1.17x. Of the 82 first-piece
lines of that run, 24 were followed within 10 ms by a `prediction` line, and both
`decodes at` lines (2 of 2) were (acceptance criterion AC-14 of the issue). All
107 audio runs made one piece; their first pieces took 0.177 to 1.007 s of own
work (median 0.281 s) for 4 s of film, and the host's `mp3->copy` reading was
0.152 s.

## What changes

1. A picture output's first piece gives no reading. Its open is derived from
   that piece (`EncodeRuns.#noteOpen`, `runOpenOf`), so taking the open off gives
   only the speed it was derived with. `EncodeRun` advances where the last reading
   ended to that piece, keeps no `speedReading` and does not call
   `onSpeedMeasured`; it logs the piece as holding the run's open.
2. An audio-only output's first piece gives a reading with the run's open taken
   off. That open is measured apart from the run: the host's audio reading of the
   codec and operation (`startupSeconds`), the open the forecast adds. The reading
   is `film / (w - o)` for working time `w` and open `o`, states
   `openTakenOffSeconds: o` and `fromClosedPiece: false`, and has its own line. With
   no audio reading, or with `w <= o`, it gives none and the picture line is logged.
3. Whether a piece is the run's first is decided by its baseline being the run's
   start, not by the run having no reading: a first piece with an unknown end or
   with no film or working time since the start gives no reading and leaves the
   baseline at the start, so the next piece is the first.
4. `EncodeRuns` still marks the set of running outputs at a first piece's close
   that gives no reading, so the next reading's scope is compared from the close it
   is measured from.
5. The readers change nothing: they receive only these readings. `openSpeedOf`
   keeps reading only `fromClosedPiece: true`, so an audio first-piece reading does
   not enter a picture open. A picture output with no reading is forecast from its
   predicted speed, else its projected speed; an audio-only output with no audio
   reading stays `run-open-unavailable`.

## Impact

- `services/encode/EncodeRun.js`, `services/encode/EncodeRuns.js`,
  `services/server/wire-outputs.js`, `docs/playback-start-forecast.md`,
  `docs/encode-architecture.md`, the open OpenSpec changes that name the
  `first speed reading` line, a `fix` changeset.
- `fromClosedPiece` stays as `open-measurement` (torrent-tv/meta#481) defines
  it; `openSpeedOf` (`run-open.js`) is unchanged.
- Out of scope: the gap between the `faster` price (1.09x) and the steady speed
  (1.94x) (torrent-tv/meta#540).
