# Tasks: a film opened again starts although most of its pieces were made before

Issue torrent-tv/meta#574, AC 5.9.

- [x] 1. Test plan and tests, marked `todo: "AC 5.9"`.
- [x] 2. The plan takes the times of the output's own pieces; a piece nobody makes is later than every deadline.
- [x] 3. `docs/encode-architecture.md` says so; a patch changeset; this change archived.
- [ ] 4. Field check on the Home Assistant host: a film is opened, played, left and opened again, and starts.

## Test plan

### Scope and risk

- In scope: `services/encode/EncodePlan.js`, `EncodeOrchestrator.js` (the plan's call, the need and the film left) and
  their wiring in `services/server/wire-outputs.js`.
- Out of scope: how a timeline is computed; `EncodeInputs` and the forecast, which do not change.
- High risk: a deadline, an arrival or the "never" of the score taken from a length that is not the piece's. A viewer
  then waits for ever, or encoders are placed where none is needed.
- Torrent startup is not reached: the container's answers, the source's bytes and the page are plain values, and the
  encoder is `fakeProcess`.

### Levels and commands

- The plan as a function, and the orchestrator under the wired manager:
  `test/no-torrent/plan-takes-own-piece-times.test.js`.
- The whole case with the real manager, store, plan, inputs and forecast: `test/no-torrent/reopened-film-starts.test.js`
  over `test/no-torrent/support/reopened-film.js`.

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/plan-takes-own-piece-times.test.js test/no-torrent/reopened-film-starts.test.js`

End to end: task 4. It passes when the second opening shows a picture and its log has an `encode-plan` line that starts
an encoder on the picture and no lasting `encoder-input-path-unknown`.

### Cases

1. Positive: the logged picture and soundtrack, each with a second encoder that costs nothing and one that costs 1.98x;
   a film on disk and one read from a copy, opened again in the same process and after a kill.
2. Negative: short pieces for which the 4 s placed an encoder that is not needed; an output cut into no pieces.
3. Boundary: five grids (4 s, 10.4 s, 0.5 s, short then long, long then short) by three stated deadlines (0, the film's
   length, ten times it), three speeds (0.57x, 1x, 154.22x) and two roads (one piece, the film's end), the last three
   pieces missing. Unequal lengths tell the pieces' own times from their mean.
4. Not covered: which piece's length the measured time to a first piece contains; a host that has measured no speed,
   where no arrival is known and the plan is as before.

### Rules and exit

Before the code 13 of the 16 tests fail: no encoder at #425, at #200 or on a piece nobody makes, and decisions taken
from 4 s where the pieces' lengths differ. The two soundtrack cases and the output without pieces pass before the code
and guard what holds. Time is the mocked clock or a number. Exit: the two files above, unmarked, and the existing plan
tests, unchanged, pass.
