# Design: date a piece by its own run

"The film of today" is the opening of 2026-12-26 10:00:12 UTC (torrent-tv/meta#263): 691 pieces, 7,194.917 s, a copied picture and an encoded soundtrack.

## The cause

`trackChain` schedules the rest of the film as: every opening of every run, one after another, then all the work as one stage. The end of that stage is right, as the sum does not
depend on the order. A time inside it is not: `madeOfTail` dated the first piece after the last run's opening. With 1.4 s an opening and 680 runs it stated 950 s for a piece that
is made 1.4 s after its turn comes.

## The rule

A track makes its pieces in film order. A run opens its input and then makes its pieces, so in the rest of the film

    made(piece) = turn + openings of the runs up to the piece's own + work up to and with the piece

where `turn` is when the near window is made and a live run that makes the first piece has opened. The last piece is made at the present end of the work.

- **Schedule.** The stages stay as they are; the time each opening ends in them is kept. So the end of the work and the shares of the processor and the copy service do not change.
- **Run ends.** Inside a run the time a piece is made and its place in the film both change evenly, so one of the run's ends is latest. Between two runs the time jumps by an opening, so
  the ends of a stretch are not enough: runs of 6 pieces of 10 s that open in 57 s and make a piece in 1 s hold the start by 104 s, by the first piece of the last run, and the
  film's end alone gives 58.
- **Near window.** Checked, no change: there each run is opened when its first piece is due (`newRun`), and its pieces follow.
- **Late source.** Only pieces that are here are copied together, so a copied run ends before a late piece and a new one opens once it is here. What follows the late piece is made after its
  source, that opening and the later ones, and the work from the late piece on. A run fed packet by packet waits and is not opened again.
- **A piece judged at its own end** (`judge-a-stretch-at-its-end`): the same deadlines, now with the right time.
- **Two tracks.** Each has its own runs and openings, side by side with the other's.
- **Live run.** Its pieces are charged no opening but what is left of the first one's.
- **Runs side by side.** The encoder plan keeps up to 3 runs of an output. The forecast makes a track's new runs one after another, in both releases and here, so it can be late by what the
  overlap saves, never early. One rate is measured for the output, so how much is saved is not known.
- **The link.** What the page asks for before playback advances is ready for the link when the first piece of the rest can be made, not when every run is open.

## The film of today

Replayed on the pure modules with the figures of its log (an opening, the copy rate, the stretch size, the download rate); one piece's input is 40.3 MB, the mean of its 121 `encode input selection` lines.

| moment | made | opening s | copy MB/s | stretch MB | 2.111.2 | 2.111.3 and #172 | this change | the log |
|---|---|---|---|---|---|---|---|---|
| 10:01:30 | 3 | 0.99 | 47.6 | 47.1 | 0 | 580.5 | 0 | 675.0 |
| 10:01:48 | 12 | 1.91 | 51.4 | 98.4 | 0 | 523.0 | 0 | 516.4 |
| 10:02:14 | 28 | 2.45 | 46.1 | 112.8 | 0 | 517.9 | 0 | 343.2 |
| 10:02:18 | 31 | 2.47 | 27.4 | 67.7 | 0 | 1303.5 | 0 | 1327.7 |
| 10:02:40 | 50 | 3.5 | 16.9 | 59.3 | 0 | 1721.4 | 0 | 2069.1 |
| 10:03:10 | 84 | 4.39 | 19.6 | 86.2 | 0 | 458.5 | 0 | 506.0 |
| 10:03:12.5 | 88 | 4.28 | 23.7 | 101.6 | 0 | 344.9 | 0 | 376.2 |
| 10:03:14 | 88 | 4.28 | 28.4 | 121.4 | 0 | 0 | 0 | 0 |

The seek to 5,000 s, with an opening of 3.81 s: 7.5, 292.8 and 7.5 s; the log said 346.6. This holds for its first two lines only: the replay took the encoders' speeds of the first line and not the machine's share. The next two lines have a share of 0.0967, not 0.309, and with that share and the logged prices this change still
states over 450 s (`count-an-ended-run-once`).

## Saved sessions

All logs under `torrent-tv/logs` were read, 1,114 openings and seeks in 59 folders. 301 of them, in 47 folders, state an opening, a copy rate and a stretch size of a copied input (633 were too early
or older than those figures, 144 had no copied input, 30 no wait, 6 no piece count). Each was built again from its lines: even pieces, what was made and held at each line, rates, bytes still to come. "Start" is the first line whose
wait is over before the next line. The least wait is by the times the pieces were made. Two with a download rate near 0 (one of 390 million seconds) are left out of the sums.

| | 2.111.2 | 2.111.3 | #172 | this change |
|---|---|---|---|---|
| start, sum of 299, s | 174,097 | 231,468 | 231,468 | 100,917 |
| start, 90th percentile, s | 27.6 | 2,115.8 | 2,115.8 | 27.3 |
| more than 5 s after the least wait | 41 | 134 | 134 | 40 |
| more than 1 s later than 2.111.2, of 301 | | 122 | 122 | 7 |

The 7 are later by 1.2 to 6.5 s (141.2 for 134.7 the most) and all are films whose encoder is stated too slow for the film in both. The first piece of the last run holds them: it has its own opening before it and less of the film. The replay is
a comparison of the rules, not of the sessions: the lines do not state which bytes were here, the live runs of the moment, or the size of each piece.

## Drawn scenes

The generators of the three changes before this one used only packet inputs with an opening of 0, so no scene had a cost of a run. The new one draws films of 5 minutes to 3 hours in pieces of 2 to 12 s, copied, whole-file and
packet inputs, openings of 0.7 to 9.2 s and in 1 of 10 to 16.7, copy at 10 to 77 MB/s (the 5th to 95th percentile of the 1,879 saved lines, and the longest opening), 1 to 7 pieces a run, 0 to 3 live runs, and an independent account of when each run opens and makes, judged by the page model.

240 scenes that have pieces to make past the near window and no late source, from seeds 263 and 7263:

| | 2.111.2 | #172 | this change |
|---|---|---|---|
| stops longer than the least by more than a piece of link of each track and what a piece is longer than the reserve | 6 and 11 | 0 and 0 | 0 and 0 |
| waits longer than needed by more than 8 s, that link time and one opening | 8 and 11 | 82 and 99 | 0 and 0 |

With everything below varied as well (908 scenes): waits longer than needed by more than 5 s, or 1.5 pieces of link if that is more, 53, 337, 337 and 39 scenes for 2.111.2, 2.111.3, #172 and this change; the most 6,152, 10,335, 10,335 and 97 s.
Stops longer than the least by more than a piece of link of each track: 82, 31, 31 and 66 scenes, the most 453, 18, 18 and 42 s; 2.111.3 has fewer because it waits longer.
The 660 scenes of the earlier generator with packet inputs give the same answers as #172.

## The inputs of the forecast and the scenes

| input | before | now |
|---|---|---|
| position, length, near window's pieces, held media, made pieces, partly made piece, encoder rate, piece sizes, link price, an open media request, page processing, planned arrivals, page limit, two tracks | drawn | drawn |
| `openSeconds`, `input.path`, `stretchBytes`, `copyBytesPerSecond`, `copySplitAt` (common ranges), `runs`, `input.prepared`, piece length, films over 40 minutes | none | drawn |
| download priced by the rate alone, `plannedBytes`, `reserveSeconds`, pieces without `sourceInputs` | none | drawn |
| processor prices, share and running set, memory of inputs and `pendingMemory`, a run stopped or still copying, `clockOffsetSeconds`, `mediaRanges`, `tailRateReadings`, several files, no delivering peer, storage room, requests other than media | none | not drawn: their own unit tests state them one by one |
| `lookaheadSeconds` | 120 | 120, the product's one value |

## What stays

- The late piece itself is judged when its source is here, without its own opening and making. With a 40 s opening 42 s of stops are left, and more with several late pieces in a run, as each opens it again (91 s with three of nine); the logs state 9.2 s at the 95th percentile and 16.7 s at most. Judging it changes 25 more tests and took the longest stop of the drawn scenes from 12 to 8 s.
- A piece longer than the reserve can stop the film by the difference, as in `judge-a-stretch-at-its-end`.
- Runs side by side are counted one after another.
- A run that crosses the end of the near window is counted as two, one opening too many. A prepared stretch in the rest of the film is counted as a new run with its own copy. A run that passes over made pieces is charged their bytes (68 s too long in one drawn
  scene). Pieces with no source map are grouped by the file's density (97 s in one, 95 with 2.111.2).
- In the near window of an `original-file` input, or an `original-copy` one with a complete source, whose pieces have no source map, held bytes are counted as 0, so a new run takes all of the window: one opening for 58 pieces in a drawn scene, 245 s of stops. 2.111.2 does the same.

Cost: 1.3 ms before and 1.7 after for the film of today, 5.8 and 7.5 for 3 hours in 4 s pieces with a run for each (this Mac, median of 25).
