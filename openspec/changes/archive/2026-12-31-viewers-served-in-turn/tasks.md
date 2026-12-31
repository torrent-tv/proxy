# Tasks: viewers who wait at different places of one output are served in turn

Issue torrent-tv/meta#574, AC 5.12.

- [x] 1. Test plan and tests, marked `todo: "AC 5.12"`.
- [x] 2. The plan serves viewers at different places in turn, keeps one of the encoders that cover each other, and
  leaves a started encoder to make its first piece.
- [x] 3. `docs/encode-architecture.md` says so; a patch changeset; this change archived.

## Test plan

### Scope and risk

- In scope: `planEncoders` and what it leads to over time.
- Out of scope: how the map and the windows are built; what an encoder's input holds.
- High risk: a viewer who never gets a piece; an encoder started and stopped by turns; a change of what one viewer gets.
- Torrent startup is not reached: an encoder is arithmetic and no process is started.

### Levels and commands

- One plan, and an output played over time by the real map, timeline, coverage and plan
  (`test/no-torrent/support/plan-over-time.js`): `test/no-torrent/plan-serves-viewers-in-turn.test.js`.

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/plan-serves-viewers-in-turn.test.js`

### Cases

1. Positive: two viewers and one encoder over 600 s of film; pieces of 4 s, 10 s and 1 s to 20 s; inputs of one piece,
   four and the film's rest; 1.2x, 1.6x and 5x; the second viewer 43 s, 161 s and 303 s ahead, and the two named the
   other way round. A viewer who moves twice within 2 s.
2. Negative: encoders that cover each other, two and three, with and without a stated end; one viewer with two
   encoders allowed; one viewer with one, which must stay as it is.
3. Boundary: two pieces of equal rank and equal time; an encoder of age 0, 0.5 s and the whole measured start; seven
   speeds from 1x to 154.22x by three costs of a start.
4. One plan, each with its reason in the test: when a turn ends; rank before a turn; whether an encoder on its way serves
   a viewer; two viewers' waits added; when an encoder that has made nothing leaves, and that it is not cut; a road
   that ends before the next encoder; the machine's limit; encoders that slow the one a viewer waits for; what one viewer
   waits not counted for the next; one encoder for two viewers where a second would come no sooner; how far a moved one reaches.
5. `encode-plan-road.test.js`, a run on made film: the run is moved to #3, and nothing is started beside it. Expected
   before were three encoders at once, under which #3 came in 15 s and the viewer had 12 s of film.
6. Not covered: a longest wait where the pieces are not of one length (a window states the time of its first piece
   alone, so which of two viewers is stopped cannot be read off it); more than two viewers over time; what two viewers
   wait with more than one encoder.
7. One viewer, `test/no-torrent/plan-second-encoder.test.js`, 400 s of film. The wait in all with two encoders against
   the wait at 7eb851a6, 48 settings: pieces of 4 s and 10 s, inputs of one, three, four and the rest, 1.2x and 1.6x,
   a second at 1, 1.98 and 3.08. Against one encoder, 270 settings with two allowed and with three: also pieces of
   1 s to 20 s, inputs of two, 2.5x, a start of 1 s, a second at 1.3. No encoder stopped before its first piece.
8. The limit falls to one with two encoders that have made nothing: which stays, and what the viewer waits.
9. Two viewers and one encoder wait 33 s at the most, as at f4136eba.
10. `encode-orchestrator-young-run.test.js`: three states now get their stop from viewers and the limit, not from a second
   encoder of one viewer that is stopped before its first piece.
11. `plan-takes-own-piece-times.test.js`, six states whose decision changed. Each was played on from both plans, and in no
   state does a viewer wait longer in all for the new one. Two stated a viewer waiting now at a rank below that of a piece wanted in
   1000 s, which the map never does; there the viewer's window comes first now. One state became two in three of them:
   a stretch left to one encoder and shared, an encoder about to make the next piece, and the piece past an input's end.
12. `encode-plan-road.test.js`, the logged state of 2026-12-12 without a road: the three encoders are kept there too, and in
   the state of 2026-12-13: there one was moved behind the viewer before its first piece. That the road decides is shown by
   the tests of the road a start and a move carry.
13. `plan-second-encoder.test.js`, an encoder that goes to the film's end: on the piece a viewer waits for it is not started
   again to end sooner, after 6 s, 9 s and 12 s of work; ahead of a viewer who went back it is stopped, at #20 and #30,
   a second at 1.98 and 3.08. In `plan-serves-viewers-in-turn.test.js`: it is given an end where another viewer waits, and
   goes on with its first piece; an encoder started before it leaves it alone; a road past the wanted film in a film
   whose number of pieces is not known.
14. `plan-keeps-started-encoders.test.js`: while nobody seeks no encoder is stopped or moved before its first piece, unless a
   more urgent piece has come to be waited for that nobody goes to, or it is only given an end. Four examples, 400 s of film
   in pieces of 4 s. A grid of 864 settings: one viewer, and two of whom both play or one is paused, 43 s and 161 s apart;
   pieces of 4 s, 10 s and 1 s to 20 s; inputs of two, four and the rest; 1.2x, 1.6x and 5x; a start of 1 s and 6.89 s; up to
   three encoders; a second at 1.98, for one viewer also at 1.
15. `packet-run-states-its-end.test.js`: the real `EncodeRuns` states where a run on a packet input was ordered to end and asks for
   no input past it; the plan counts a run to that end, and a start or a move no further than the end it is ordered. While
   another live run is on its road it states the piece before that one as its end, and the ordered end again once that run is gone or passed;
   it asks for no input another live run holds;
   case 14 is played with the end the real `EncodeRuns` states.

### Rules and exit

Of the 18 tests written before the code 16 failed. The two others guard what holds: the one who still waits is served when the
first has their pieces, and one viewer with one encoder. Time is a number, stepped by 0.25 s. Exit: the file above,
unmarked, and the existing plan tests pass, unchanged but for cases 5, 10, 11 and 12.
