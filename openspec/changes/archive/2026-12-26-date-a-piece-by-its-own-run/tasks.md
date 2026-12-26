# Tasks: date-a-piece-by-its-own-run (torrent-tv/meta#263, parent #185)

Spec "An opening delays only what its run and the later ones make", `design.md`.

## Acceptance criteria

"Red" is what f1882fbc gives. **The even film**: 360 pieces of 10 s, position 0, near window and page limit 120 s, reserve 4 s, a source that is here whole, a transfer of one picture piece in 1 s (the only kept one),
4,000,000 bytes a picture piece and 400,000 a sound piece, encoder at 10 times the film, the page holding pieces 0 to 11, all from piece 12 on to make, no live run; each piece reads its own 2,000,000 bytes, input `original-copy`, nothing copied
before the answer, copy at 100 MB/s, `stretchBytes` 2,000,000 for each piece of a run (one unless said).

| id | criterion | check |
|---|---|---|
| AC-1 | The film of today starts. | unit: the 8 rows of the table in `design.md`: 691 even pieces of 7,194.917 s and 6,709,135,485 bytes; a picture piece reads 40.3 MB around its own place (cut at the file's ends), `copySplitAt` gives the united bytes as deferred; the sound (`packets`, opening 1 s) at 4.4, the picture at 10 times the film; the rest of the row from the table. `delaySeconds` 0 in all 8 (red: over 300 in the first 7). The page holding 1, 5, 9, 10, 12, 12, 12, 12 pieces, the sound made to 3, 6, 16, 18, 28, 43, 43, 44, a live run to piece 100 in the last two, download at 1.99, 3.33, 6.93, 7.18, 8.63, 9.55, 9.57, 9.58 MB/s with the bytes of the made pieces and 40 MB more here; link: 21 kept transfers, by turns 9.7 MB in 4.1 s and 250 kB in 0.1 s |
| AC-2 | A seek starts too. | unit: the film of today at 5,000 s, nothing held or made there, opening 3.81 s, stretch 94.8 MB, copy 24.9 MB/s, download 11.18 MB/s with 276 MB past the position here, encoders at 8.66 and 3.34, no kept transfer and a link sample of 29.8 Mbit/s: under 10 and `holdingBy.stage` `window` (red: over 250, `tail`). The even film at 1,800 s, nothing held, made up to there, opening 4 s: 6, `window`, `delivery` (red: 608) |
| AC-3 | Openings that are too slow hold the start. | unit, the even film with an opening of 12 s: 929 (red: 4052); at 1,800 s with pieces 180 to 191 held: 389 (red: 1892); 11 s and only pieces 12 to 71 to make: 5 (red: 536; 2.111.2 gave 0) |
| AC-4 | The first piece of a run is judged. | unit, runs of 6 that open in 57 s: 104, `atSeconds` 3650, `aheadSeconds` 3550 (red: 3182); the same for `original-file` |
| AC-5 | Each track by its own runs. | unit, two tracks, the picture opening in 4 s and the sound (`original-file`) in 12 s: 929.1, `holdingBy.track` the sound (red: 4052.1); both in 4 s: 0 |
| AC-6 | A live run opens no more. | unit, runs of 3 that open in 4 s, a live run of pieces 12 to 14 with 3 s of its opening left: 0 (red: 339); `packets` with one opening of 4 s: 0, green before |
| AC-7 | A copied run opens again after a late source. | unit, only pieces 12 to 20 to make in one run of 9 that opens in 40 s, piece 16's source in 300 s: 140, `production`, `atSeconds` 346 (red: 135, `source`); `packets`: 135, green before |
| AC-8 | The line says the openings. | unit: AC-3's first scene has `holdingTail` with `openings` 348, `openingSeconds` 4176, `productionStart` 12, `finishedAt` 4524, `processorSpeed` 10 (red: no such fields, `productionStart` 4176) |
| AC-9 | No drawn scene with openings waits needlessly or stops longer than it must. | unit, seeded: 240 scenes of the generator below against `stopSecondsOf`: stops at most the least total, the link time of one piece of each track and what a piece is longer than the reserve; waits at most the needed one, that link time, 8 s (twice the reserve) and the longest opening of the scene, as a run over the end of the near window is counted as two (red: 82 and 99 scenes in the scratch generator, two seeds). It counts, and refuses a count of 0 of: each input kind of the picture, one and two tracks, openings and seeks, live runs, films of 3 h, scenes that need a wait and that need none |

**Generator of AC-9.** Pieces of 2, 4, 6, 10.4 or 12 s; 5, 10, 45, 120 or 180 minutes; limit 30, 60 or 120 s; position 0 (3 in 5), 0.4 or 0.8 of the film; one or two tracks; link time of a picture piece 0.05 to 0.55 of its length, of the sound a fifth or a twentieth;
an opening of 0.7 to 9.2 s, in 1 of 10 to 16.7, 1 to 7 pieces a run, encoder at 0.6 to 1.8 (1 in 4) or 2 to 40 times the film; picture `original-copy` (3 in 5), `original-file` or `packets`, sound `packets` (2 in 3) or `original-file`; to make: all after up to 20 pieces past what is held, or 1 to 3 stretches of
up to 60, or none; half with 1 to 3 live runs one after another from the first of them. Only scenes with a piece to make past the near window. The test's own account of when a piece is made: a track's runs one after another, each its opening (a live one what is left of it), then its pieces.

## Tasks

1. [x] Test writer: AC-1 to AC-9 marked `todo`, each red one shown red; the changed expectation below.
2. [x] Implementer, `services/viewer/playback-readiness.js`:
   1. `tailRunsOf`: each run gets `startSeconds`, its first piece's start, and on `original-copy` `copiedUntilSeconds`, its last piece's end.
   2. `trackChain`, the tail: keep the time before the loop over `tail.runs` (`opensFrom`, after the live run's remainder) and after each run `{ ...run, seconds }`, the seconds since `opensFrom` (`opened`). In `tails` put both, `workSeconds` (the end less the
      start of the work) and `productionStart`: `opensFrom`, plus the first run's seconds when that run makes the first piece to make or no piece is listed. The stages do not change.
   3. `tailWorkOf` passes `opened`, `opensFrom` and `workSeconds` on in its rows.
   4. `madeOfTail`: seconds of work are `workSeconds / work`. Going over the pieces count the runs whose `startSeconds` is not after the piece's. A piece is judged when it is the end of a stretch, or the first or last piece of a run. Its time is `opensFrom`, the seconds of its last counted
      run and its work; the last piece keeps `finishedAt`. After a late source it is not before the arrival, plus the openings since, plus the work from the late piece on; the openings since include the late piece's own run if it is the run's first or lies before its `copiedUntilSeconds`.
   5. `holdingTail`: `processorSpeed` from `workSeconds`; new `openings` and `openingSeconds`.
   6. The comments over the loop in `scheduleTail` and over `madeOfTail` say the rule.
3. [x] `services/viewer/stored-forecast.js`: the line numbers of its anchors.
4. [x] Changeset (patch): "A long film no longer waits minutes to start when it could already play."
5. [x] The change is archived in the commit that completes it; the main specification and the docs already have the rule.

## Existing tests that change

Found by a run of the 35 affected files on a scratch copy with this code (1,272 tests, 1 changed), `forecast-resources.test.js`:

| test | now | after |
|---|---|---|
| a tail hold names the tail: the soundtrack's, from its first piece not made (#2), ... | the other fields of `holdingTail` are `processorModel`, `runningOutputs`, `background` | also `openings` 0 and `openingSeconds` 0; every number stays |

## Test plan

Scope and high risk: how long the start waits for pieces past the near window. Level: unit, `playback-readiness.test.js` and `forecast-resources.test.js` (AC-8). Out of scope: the near window's runs, the schedule of shared resources. Run: the affected files
through `refuse-torrent.cjs`, no real torrent. Mutations to kill: the last run's opening for every piece, no opening for any, the run after the piece's own, a run's first or last piece not judged, an opening again after a late source for packets or for none.

| AC | red on f1882fbc (`todo`) | green before the code (unmarked) |
|---|---|---|
| 1 | the film of the field at its first seven moments: 345 to 1,722 s | the eighth, 10:03:14 |
| 2 | the film of the field at 5,000 s; the even film with 4 s openings from its start and at 1,800 s | |
| 3 | 929, 389 and 5 | |
| 4 | runs of 6 by `original-copy` and by `original-file` | |
| 5 | the soundtrack at 12 s; both tracks at 4 s | |
| 6 | a live run of pieces 12 to 14 | `packets`, one opening |
| 7 | the copied run | `packets`, held by the source |
| 8 | the five fields; the changed test of `forecast-resources.test.js` | |
| 9 | 240 drawn films, seed 263 | the runs of the page model, and a film stopped by its openings, by hand |

The films are in `support/opening-film.js`. When a run of the page model makes its pieces is `madeByRuns` of `support/page-playback.js`, written from the sentences of the specification: openings and work in film order,
a live run once what is left of its opening is over. `stopSecondsOf` finds an edge by halving, as films of 3 h have up to 5,400 pieces; what it says is unchanged. Chosen for the field's film, as its log line does not give them: torrent pieces of 4 MiB, a page limit of 120 s,
9,700,000 and 250,000 bytes for a piece of the picture and of the sound (the transfers of AC-1), a sound piece that reads its own place in the file, and after the seek the bytes here from 5,000 s of the file on.

The drawn films are as AC-9 states them, with these choices: both tracks are held equally, up to the limit; a position is the start of a piece; of several live runs only the first has some of its opening left, as the rule counts no other; and a second live run is drawn
only past the near window. The test refuses a count of 0 of each input kind of the picture, one and two tracks, openings and seeks, one and two or more live runs, usual openings and long ones, tracks of several runs, films of 3 h, and films that need a wait and that need none.

Not covered: several live runs side by side in the near window, which the forecast lets share the processor; what is left of the opening of a second live run; a late source, a copy before the answer and common ranges in the drawn films.

Added after the mutation pass, all green: a run whose last piece is longer than its neighbours; a late source at the first piece by `packets`, in a later run, on the last piece of a copied run and on a live run; `original-file`, which does not open again;
`holdingTail` for a live run, unlisted pieces and the openings of the soundtrack; a second live run in the page model.
