# Test plan: a step that a viewer has left is not on their screen (AC 3.5)

## Scope and risk

In scope: `Viewers.leaves` (`services/viewer/Viewers.js`), read through `activeOutputFor`, `stepOnScreenOf` and the
progress route. Out of scope: `Viewers.outputGone`, which clears the note already and is not changed.

Risk: progress and reports of a film are read against an output of another (high); a step still watched is taken off
the screen by leaving another output, or by leaving the step moved from (high).

## Levels and command

Unit: `Viewers` with `activeOutputFor`, outputs as plain values. Integration: the progress route on a manager with
outputs of two films and no planned encoder. All in `test/no-torrent/screen-output.test.js`:

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/screen-output.test.js`

## Cases

| Scenario | Test | Before the code |
|---|---|---|
| A second film in the same page | "a second film in the same page: the output on screen is its picture …" | fails: the output is step 540 |
| | "a second film in the same page: its progress is that film's …" | fails: the progress has the first film's length |
| Another output is left | "another output is left: the step stays on screen" | passes; kept so that the note is not cleared by every departure |
| A move between steps | "a move from step 540 to step 720, and 540 is left …" | passes; the same, for the step moved from |

## Rules and exit

No timer, sleep or network. The two red tests are marked `todo: "AC 3.5"`. Exit: `npm test`.
