# Tasks: judge-a-stretch-at-its-end (torrent-tv/meta#263, parent #185)

Spec "A piece still to make is due when playback reaches it", `design.md`.

## Acceptance criteria

"Red" is what f27f1c8f gives. Scenes are `pageScene` through `asServed` and `withMissing` of `playback-readiness.test.js`: film 600 s, position 0, held 60, limit 120.042, 400 ms for a piece, unless said.

| id | criterion | check |
|---|---|---|
| AC-1 | A stretch that ends before the film is waited for by its own end. | unit: pieces 15 to 30 to make at 0.5: 8 (red: 4.4); at 0.3: 93.333 (red: 84.4); piece 30 alone at 0.02, 200 s: 80, `holdingBy` `tail`, `production`, segment 30, `atSeconds` 200, `aheadSeconds` 120 (red: 0). Limit 120 with the first piece's `mediaRanges` from 0.042 s and the page holding 0.042 to 60, piece 30 alone: 80.042 (red: 0). The review's: film 800 s, limit 600, held 12, 1,000 ms, pieces 12 to 77 at 0.68, piece 44's source in 159 s: 80.235, segment 30 (red: 0) |
| AC-2 | What is beyond the limit, or held, is counted as before. | unit, green before: pieces 31 to 40 at 0.05: 640.4, segment 31; pieces 30, 60 and 61 at 0.02: 356.4; limit 120, piece 30 alone at 0.02: 80.4 |
| AC-3 | Each track by itself. | unit, a soundtrack of 400,000 bytes a piece, encoder 0.02, only its piece 30 to make: held to 60 s 80, track `audio` (red: 0); held to 124 s 0, green before and red for a rule that does not look at what the page holds. Piece 30 of both to make: 80 (red: 0) |
| AC-4 | No drawn scene of the case stops longer than it must. | unit, seeded: 240 scenes at position 0, a limit of 120.033 to 120.084 s, a film of 50 to 149 pieces, one and two tracks, 0.4 to 2 s of link for a picture piece and a tenth for the sound, each track holding 1 to 29 pieces; in one track a stretch to make that ends with piece 30 and begins 0 to 15 pieces before it but not in what is held, at 0.05 to 0.65 of the film's speed, in half of the scenes a second one of 1 to 6 pieces from piece 32 to 41 on. Against `stopSecondsOf` the stops are at most the least total plus the link time of one piece of each track (red in a run of the generator: 43 to 66 of 240 by seed in the scratch generator of the design; 45 with the test as committed, seed 263). The test counts the scenes with the late stretch in the picture and in the sound, with one and with two stretches, and those a wait of 0 stops, and refuses a count of 0 |

## Tasks

1. [x] Test writer: AC-1 to AC-4 marked `todo`, each red one shown red; the two changed expectations.
2. [x] Implementer, `services/viewer/playback-readiness.js`:
   1. `tailWorkOf` takes the position as media time (`at`) too and gives each row `heldUntilSeconds`, the end of what the page holds of that track without a gap from the position (`contiguousEnd(state.clientRanges, at)` in seconds).
   2. `scheduleTail`, the loop over `madeOfTail`: before the present `holdFor`, which stays, when the piece is known, ends before the track does (`piece.endSeconds < end`) and after `heldUntilSeconds`, and `rest` is null
      or the piece starts before `rest.limitAt`: `constrain` with `at - ahead`, `ahead` the larger of 0 and `piece.startSeconds - position`, kind `production`, the row's track and segment (the tail's first piece not made, by which the encode orchestrator finds the run making it), `at`, `ahead` and the loop's source terms.
   3. The comment over the loop says that a piece is due when playback reaches it and the film's end only when the media after it is.
3. [x] Changeset (patch): "The film no longer starts and then stops at a part just after its first two minutes that is still being made."
4. [x] The change is archived in the commit that completes it; the main specification already has the requirement.

## Existing tests that change

Found by a run of the 45 affected files on a scratch copy (1,649 tests, 2 changed), all of `playback-readiness.test.js`; derived in `design.md`:

| test | now | after |
|---|---|---|
| the film's end that comes after a late piece before the limit is waited for as media beyond the limit | 808 with the probe | 1304 with the probe, as the piece's own deadline is the later one; the same scene without the probe 1508 (1500 + 808 - 800), which keeps the film's end tested |
| the source and the encoder late together: a page that states no limit waits for them too | 34 | 234 |

"a late piece the page already holds puts behind it only what the page lacks" stays at 504.

## Test plan

Scope and high risk: how long pieces still to make just past the near window hold the start. Level: unit, `playback-readiness.test.js`. Out of scope: the page's report, the link schedule, the lines. Run: the affected
files through `refuse-torrent.cjs`, no real torrent. Mutations to kill: the check of what is held, of the limit, of the missing limit, of the film's last piece, and the start of the piece taken for its end.

| AC | red on f27f1c8f (`todo`) | green before the code (unmarked) |
|---|---|---|
| 1 | pieces 15 to 30 at 0.5 (8) and 0.3 (93.333); piece 30 alone (80) and with the first picture at 0.042 s (80.042); pieces 12 to 77 (80.235), and pieces 40, 60 and 61, where the later stretch holds the start (356): both name the first piece to make, 30 and 40; the two changed tests: 1508 without the probe and 1304 with it, 234 without a limit | |
| 2 | | pieces 31 to 40 (640.4); pieces 30, 60 and 61 (356.4); piece 30 at the limit (80.4); a last piece of 6 s that begins before the limit (178.6, where its own start would give 180) |
| 3 | the soundtrack's piece 30 held to 60 s (80); piece 30 of both tracks (80) | the soundtrack held to 124 s (0) |
| 4 | 240 drawn scenes, seed 263, against `stopSecondsOf` | |

The drawn scenes are as AC-4 states them; the second stretch begins with piece 32 to 41. The test refuses a count of 0 of the late track, one and two tracks, one and two stretches,
and of scenes that a wait of 0 stops longer than the bound. A stop as long as the piece's own time on the link is within the bound, so it allows a microsecond for the rounding of the sums.
Added for mutants that lived: a piece held in part, held within the report's 3 us of error, a gap in what is held, a piece at the limit while a probe holds the link, the source terms of a hold, two
equal deadlines, both tracks in one file.
Not covered: a wait longer than needed in the drawn scenes; the unit scenes state each wait exactly.
