# Proposal: the finished start forecast is kept while the room still holds its stock

Issue: torrent-tv/meta#539 (a third follow-up inside it; the merged changes are `openspec/changes/archive/2026-12-20-forecast-state/` and
`openspec/changes/archive/2026-12-20-kept-result-page-traffic/`; the synced spec is `openspec/specs/playback-start-forecast/spec.md`). Code
anchors are proxy `e5d8ee43` (`origin/main`, 2026-12-20).

## Why

The owner's decision of #539 is that the proxy keeps the finished start forecast and serves it to the later requests while it is still
true. The cold-start Home Assistant field check of proxy 2.108.40 (film Laputa, window 20:07:54 to 20:17:57 Europe/Amsterdam, the page's start
never finished) shows it still does not:

- 104 `readiness parts` lines (the parts span 20:09:15 to 20:17:56, 521 s), 0 with `start forecast 0ms (kept)`, 0 `forecast kept … answered
  from` lines; 81 `forecast kept … ended` lines, every one with `k` = 0 (`analyse3.txt`, section 3);
- the first differing leaf of the 81 endings: `sourceStorageBytes` 53 (65%), `bufferedAheadSeconds` 21 (26%),
  `requestDemand.report.open[]` 6 and `requestDemand.report.open[].id` 1;
- the 81 results are `minimum-safe-delay` with stated waits of about 4,800 to 6,700 s (the `delaySeconds` sequence of section 2), so a
  kept result would have been true for far longer than the requests came.

(`/Users/silentimp/Work/torrent-tv/logs/meta539-ha-field3-20261220T2007Z/`, `analyse3.txt` and `proxy-after-offset.log`.)

How it works now, each step read in code:

1. `ViewerRequests` puts the proxy's room into the forecast's input: `sourceStorageBytes`, the machine budget's limit minus the stock the
   other viewers' starts reserve (`ViewerRequests.js:1373`, `wire-outputs.js:614-618`; the limit is `MachineBudget.capacityOf`, the allowance of
   its last measurement, `MachineBudget.js:171`). It is null when the budget has not measured.
2. The marks of a kept result are the leaves of that input that no noise rule names (`forecastMarks`, `stored-forecast.js`). The room has no
   rule, so it is a mark (`stored-forecast-noise.test.js:199` lists it as one): the kept result ends when the number differs, and the number
   differs between requests, 53 times in the 81 pairs the field shows.
3. The forecast reads the room in exactly one place (`playback-readiness.js:1076-1086`): when the stock the start has to hold (`cushionBytes`,
   computed by the same forecast from the tail's parts) is larger than the room, the answer is `cushion-exceeds-storage` and the page is
   refused `no-capacity` (`getSessionProgress`). Otherwise the room decides nothing.
4. A result that is kept is a result that was not refused. The kept copy has the three disk figures deleted
   (`ViewerRequests.js:1427`), so it does not hold the stock.

So the room changes what the forecast computes only through one comparison, and the kept result takes the raw number as a fact that changed
every time it moved, although the comparison gave the same answer. That is the defect.

Root cause: the raw room is a mark; what the forecast reads of it is only whether the stock fits.

## What changes

- The raw `sourceStorageBytes` stops being a mark (a noise entry of a fourth class, "bound": a leaf read only to compare it with a quantity of
  the result). The kept result stores, apart from the answer it serves, the stock its forecast computed (`cushionBytes`, null when it computed
  none), in the kept record only.
- A kept result is untrue when the room of the request does not hold that stock, decided by the forecast's own comparison, one function that
  `predict` and the kept check both call, strict `>`, no tolerance. A room that rises, or falls but still holds the stock, serves.
- The ended line names the cause `a mark changed: sourceStorageBytes` (a name, no figure). When a mark and the room differ together, the mark is
  named (marks first, then the room, then the wait).
- A start whose stock does not fit is refused as `no-capacity` exactly as today: the request that finds the room below the stored stock
  computes, and the fresh forecast refuses.
- No figure of the room or the stock leaves the proxy: the stored stock is not in `predicted`, not served, in no answer, message or log line
  of the kept result.
- Documents: `docs/playback-start-forecast.md`, `docs/logs.md`; a changeset.

No tolerance, no age, no number is chosen; the page's reserve rules and the refusal are unchanged. No page change and no server change.

## Honest expectation

The gain is not known. `bufferedAheadSeconds` (21 endings) and the open request set (7) are facts of the viewing and stay marks. The first
differing leaf is named in the input's order, and `sourceStorageBytes` comes before the page's demand, the sources, the tracks and the resources
(`ViewerRequests.js:1364-1376`); in the 53 pairs it hid whether those differed as well. So how many of the 53 would have been served is not in the
log; it is measured by the next cold run, which needs a swarm that delivers (Laputa did not finish its start). The stock itself changes from run
to run (the readiness lines print `cushionBytes` of 2.6 to 7.8 GB in this run), so the stored stock is the stock of the run that made the result,
as the stored wait is the wait of that run.
