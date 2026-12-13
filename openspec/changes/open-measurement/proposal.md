# Proposal: Measure a copy output's open from a speed reading that does not contain it

Issue: torrent-tv/meta#481. Design: `design.md` beside this file.

## Why

Every copied video input on the Home Assistant host holds one segment, so each
run makes one piece and pays a whole start per segment (1.09 s from a start to a
first piece, measured on that host on 2026-12-12 18:21:23.878, issue "Problem").
An original input's length is sized from this output's measured open
(`EncodeInputs.#sizingFor`, `services/encode/EncodeInputs.js:410–414`), and the
open is always measured as about 0 s: in the census log of 2026-12-13 (proxy
2.107.127), 77 of the 125 runs of the copied video output logged
`opened in 0.00s` and the other 48 `open not measured (… the piece takes longer
than that)`; all 125 runs were one piece (`#n..#n`), and all 125845
`encode input selection` lines carry `"targetBytes":0` (design §1).

The open is the time to the first piece less that piece's encoding at a speed.
For a run that closed one piece the speed used is the run's only reading, whose
baseline is the run's own start (`EncodeRun.js:329`, `:784–792`), so the piece's
encoding at that speed is the whole time to the first piece and the open comes
out 0 by construction. A one-piece stretch then gives the next run one piece,
and the next open is 0 again.

## What changes

1. A speed reading states whether its baseline is the close of an earlier piece
   of the same run (`fromClosedPiece: true`) or the run's start (`false`, the
   run's first reading).
2. The output's speed-readings window keeps that statement.
3. The open of a run is computed with, in this order: the run's own newest
   reading taken from a closed piece; else this output's newest reading taken
   from a closed piece; else this host's startup speed for the output's kind
   (copy: the startup copy measurement; re-encode: the startup benchmark
   prediction), which no run reading has fed. With none, no open is noted.
4. The `opened in` line names which of the three speeds it used.

## Impact

- `services/encode/EncodeRun.js`, `services/encode/SpeedReadings.js`,
  `services/encode/run-open.js`, `services/encode/EncodeRuns.js`,
  `services/encode/quality/EncodeCost.js`, `docs/playback-start-forecast.md`,
  a `fix` changeset.
- No contract with the server or the browser changes.
- Out of scope: how the encode plan prices a start (torrent-tv/meta#478); the
  rule that sizes a stretch from the open (`EncodeInputs.#sizingFor`); whether
  `EncodeCost.learnFrom` should learn from first readings.
