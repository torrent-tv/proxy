# Tasks: an encoder that has made its last piece takes no place

Issue torrent-tv/meta#574, AC 5.14.

- [x] 1. Test plan and tests, marked `todo: "AC 5.14"`.
- [x] 2. An ended encoder takes no place, and an order names the pieces its encoder makes.
- [x] 3. `docs/encode-architecture.md` says so; a patch changeset; this change archived.

## Test plan

### Scope and risk

- In scope: `planEncoders`, what `EncodeOrchestrator` gives it and carries out, the starts `EncodeRuns` makes.
- Out of scope: how long a process takes to end; what the limit is measured from.
- High risk: an encoder stopped with nothing made; more at work than the machine holds; a run between two pieces taken for
  an ended one.
- Torrent startup is not reached: processes are fakes, and the encoder path names no program.

### Levels and commands

`test/no-torrent/plan-ended-run-takes-no-place.test.js`: the plan alone, the real `EncodeOrchestrator` with the real
`EncodeRuns`, and an output played over time (`test/no-torrent/support/plan-over-time.js`, `endedStaysSec`).

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/plan-ended-run-takes-no-place.test.js`

### Cases

1. The three logged states on the plan: the one that has made nothing and the one at work are kept, and one is started at
   the piece after the ended one's last. The ready pieces are those the log names; their counts are the logged 179, 185 and 207.
2. The same three: the order's road ends where the prepared input does, #211, #224 and #227, and its end is no earlier.
3. The same three with that start made: no fourth is started, and nobody at work is stopped.
4. A run fed piece by piece: with its input's last piece made it takes no place; between two pieces it keeps it.
5. The three states on `EncodeRuns`: the start is made beside the ended one's process, no process at work gets a signal, also
   when the plan is made again before that process is gone and after it; the printed end is the end the run states.
6. The whole machine has room for two: two are at work, before the ended one's process is gone and after it.
7. An output played with every ended encoder there for 1.1 s, 288 settings: one viewer, two near and far, one of them paused;
   pieces of 4 s and 10 s; inputs of two, four and the rest; 1.6x and 5x; a first piece after 1 s and 6.89 s; up to three
   encoders. Nobody is stopped who would be kept with the ended one gone, or before the first piece; somebody is at work
   while a viewer waits; every piece is made.
8. A run fed piece by piece by the real `EncodeRuns`, its process a fake that stays, whose input was closed at #10 because
   another held #11, that other gone: before it has made #10 one is started at #12 beside it; after #10, with one place, one is
   started at #12 to the film's end; it gets no signal.
9. A run fed piece by piece keeps its place: with its input broken off by an error, until its process is gone; with the piece it
   was given made while the next is on its way.
10. An ended one gets no signal while somebody watches, and SIGTERM when nobody does.
11. What an ended one leaves: its speed is known to the plan where nothing else measured one; the machine counts two of three for
   the output; the plan's line says `live=2 ended=1`; with nobody else there and room for none, the log says that nobody makes #12.
12. An ended one at #13, waited for and made, with one place: a start at #20 is not held back for it, and an encoder at work
   at #20 is not paused for it.
13. An ended one that was paused before it ended is let go, with an encoder at work beside it and alone. Behind a more urgent
   encoder an ended one is not paused; one at work is, and stays so when the machine is shared again.
14. Planned as production plans it, with nobody asking for a plan: the last piece has the next encoder started while the process
   of the one that made it is still there; it asks for one plan, the pieces before it for none, and none when it is told again.
15. A process that does not end is stopped when one started later on the same output has made its first piece, not before, and
   once. Six stretches whose processes all stay: each but the last is stopped.
16. No stop: a process that ended by itself before that; an encoder that has not ended; an ended one at its own last piece with
   one started later at work already, nor at a further piece of that one, but at the first of the next start; for the first piece
   of one started before it; for one on another output; for a piece further on told before the first.
17. Plans asked for by an encoder fed piece by piece whose input the test closes. Its piece made, then the input closed with
   nothing to give: 0 and 1. Ended before a piece another holds: 1; closed with that other gone: 1 more; with it still there:
   none. It goes on with that other gone and ends at the next one held: 1 more there.

### Rules and exit

Of the 19 tests of cases 1 to 7 15 fail before the code. The four others guard what holds: case 3, and the run between two
pieces of case 4. Cases 8 to 11 and 13 were written after the code. Each changed line was changed in turn, and a test failed each time.
The two tests of case 12 failed before an ended encoder was left out of the pause rule.
Of cases 14 to 16 the four tests of 14 and 15 fail before the code; the five of 16 guard what holds. Case 17 was written after
the code, and each changed line was changed in turn as before.
Exit: the file above, unmarked, and the existing plan tests pass unchanged.
