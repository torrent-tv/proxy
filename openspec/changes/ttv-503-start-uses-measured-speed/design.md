# Design: The start forecast uses the speed it has measured

Code: `bf5d11a3`. Logs on the owner's Mac, under `/Users/silentimp/Work/torrent-tv/logs/`: run 1 and run 2 are
`session-logs-2027-01-02b-ttv503/proxy-run1.log` and `proxy-run2.log` (2.125.6); the start of 2.125.0 is
`session-logs-2027-01-02-ttv503/proxy-window.log.gz`. "T+n" is n seconds after the film was chosen.

## Facts

1. `ratesOf` uses a measured speed only when the running set of the interval equals the set of the reading for every active
   track. Otherwise every track gets one price, `C / (p x (sum of c + B))`.
2. Sound runs of one piece overlap, so the picture was read beside two or three sound encoders, while the forecast has one.
   Run 2 at T+33.6: measured 1.16x, used 0.39x. All three starts were released by the first answer in which both tracks'
   newest readings had the set {sound, picture}.
3. One price rests on one reading. The same sound read 78.43x (run 1) and 22.60x (run 2), each over one piece. The penalty
   for one other encoder, measured at startup, was 1.96 and 2.69. The scheduler with the sound price of run 1 in run 2 gives
   1.01x, and with that of run 2 in run 1 0.50x; the penalty alone changes nothing in run 1.
4. `tailRunsOf` sums the bytes of a run from the source maps of its pieces. A piece with no map adds 0 when any other piece
   has one. So all pieces without a map join one run, and `splitOfRun` then charges that run the bytes of all of them, by the
   file's density, before its first piece. Run 2 at T+33.6: 1403 MB at 16.67 MB/s and two openings of 2.87 s are 89.9 s; the
   log says 3 openings, 90.19 s.
5. `predictPlaybackReadiness` on one film of 3,600 s (pieces of 10 s and 1 MB, the first 11 made, copied at 1 MB/s in runs of
   4 MB, opened in 1 s, encoded at 4x) gives a delay of 0 s with all 348 pieces past 120 s mapped, 0 s with none mapped and
   234 s with the first four mapped. With decision 3 on a scratch copy of the file it gives 0 s there too.

## Decision 1: a reading serves every interval it covers

A reading covers an interval when the interval's running set is contained in the reading's set, both as multisets: one entry
per run, the background's runs included. A track with a reading that covers the interval is served at the measured speed; a
track without one is served at the price, as today. The two are decided for each track on its own.

Why: a speed reached beside more encoders is a lower bound of the speed beside fewer of the same ones. A lower bound cannot
promise too much. In an equal set it is the speed itself, as today. No number is chosen.

- The price still counts the cost of every active track, the measured ones too, because they take their part of the machine.
- A cost, a penalty or a capacity is needed, and named when missing, only where a track is served at the price. There the cost
  of every active track is needed, a measured one's too: the price of one track divides by the sum of all. A missing one left
  out would be counted as 0 and promise too much; the measured speed is no cost, as it contains the others' share. For the same
  reason `firstRequiredServices` names the price of both tracks in such an interval, and the completion then has no point.
- Inside one forecast a track passes from its measured speed to the price only when another encoder starts, never when one
  ends. So the completion of the first fragments keeps its point when the sound ends before the picture's piece is made.
- A piece's `processorModel` is that of its own track. In the summary an interval counts as effective when every track in it
  is measured, and as intrinsic otherwise.
- `trackRateReadings` keeps choosing the newest reading that states a set. In all logged answers of the three starts after the
  first picture reading, that set covered the interval or was the picture alone.

Assumption: fewer encoders never make a track slower. Readings also differ by the scene and the proxy's own load, which the
set does not state; that limit exists today for an equal set.

Rejected:

- The greater of price and measurement: it lets a price overrule a picture measured below real time, and the price is the
  term that one reading moved by a factor of three.
- Covering readings only when every active track has one: the picture's reading would then wait for the sound's.

## Decision 2: one reading still prices a track

Without a price the forecast has no answer at all (`processor-cost-unavailable`), so the first reading has to give one.
It now stands only until a reading covers the interval. A median would not have helped: during both starts the sound had
one reading. Nor do a few settle it: run 2's later medians of the sound were 10.70x, 35.89x, 81.72x and 173.30x over 1, 3, 5
and 7 readings. `EncodeCost` and the penalty stay as they are; they also feed admission and the quality offer.

## Decision 3: a piece without a map weighs its share of the file

In `tailRunsOf` the bytes of a piece without a source map are the file's density over the piece, whether other pieces are
mapped or not. They are the bytes `splitOfRun` already charges. The runs are then cut by the stretch bound, and a piece waits
for the copies up to its own run only. The sum of all copies does not change.

## When the forecast still holds

| Case | Why it holds |
|---|---|
| Picture measured below 1x beside the sound | the reading covers the sound's end too; no price replaces it |
| Another encoder starts later | the interval's set has a run the reading's set lacks: price |
| Speed measured alone, then beside the sound | {picture} does not contain {picture, sound}: price |
| Reading of another rendition | another output: another track's readings, and not in the set |
| Reading beside another viewer's film | covers while that film or nothing else runs; not with a third film in its place |

The age of a reading is bounded as today: `SpeedReadings` keeps the forecast's horizon (`LOOKAHEAD_PAUSE_SECONDS`), and the
newest reading is the one used.

## What bounds the start after the change

Each logged answer was replayed through the real `scheduleResources` with the window, the openings and the rest of the film of
that answer. The sound's openings were left out, and the picture's wait before its window was fitted to the logged start of
the rest of the film. Unchanged code gives the logged delays back where the picture has a reading: 229 s for 229 s at T+34.1
in run 1, 385 s for 385 s at T+34.6 in 2.125.0, and within 5 % in run 2. Two answers of run 1 (T+42.4 and T+44.1) and three
of 2.125.0 (T+15 to T+20) are not reproduced, so the figures are predictions.

| Start | Logged | Decision 1 alone | Decisions 1 and 3 | Bound by |
|---|---|---|---|---|
| Run 1 | T+51.8 | T+42 | T+34 | the first picture reading with a known set |
| Run 2 | T+88.2 | T+44 | T+34 | the same |
| 2.125.0 | T+71.4 | no gain shown | T+41 | the window's own pieces and openings |

Before the first picture reading there is only the price. The 1.45x to 1.48x of the calibration are no second measurement:
they are the same price, 1 / 0.367, times the machine's share when the quality was offered, without the sound. Nothing known
is ignored. Between T+19 and T+34 the start therefore stays later than the piece times allow.

Not taken: a set for readings during which it changed (their intersection). The piece times show at most 4 s to gain.

## Cost

- 4 of 100 logged ready answers with an encoded picture read in a known set had the picture below 1x (0.85x to 0.97x, sets of
  two runs). The price served 982 s to 5792 s of each of those forecasts. With the rule they wait for a faster reading.
- Before the first picture reading a measured sound is served at its speed beside the picture (7x to 21x), not at its price,
  so the priced picture shares the machine for longer. The start predicted at T+20 in run 1 moves from T+1104 to T+1275, and at
  T+28 in 2.125.0 from T+120 to T+195. None of the three starts was released there.

## torrent-tv/meta#621

Replayed from `session-logs-20261231-ttv574-attach/ttv574-2.123.0-first-proxy.log.gz`. Its first opening is this fault: the
copied picture was measured at 4.7x to 7.2x and priced at 0.80x to 0.86x. With decision 1 its rest of the film ends after
1466 s to 1924 s and not 7880 s to 8727 s, for 7195 s of film. Its second opening was held by the delivery over the link,
which this change does not touch. The issue stays open.
