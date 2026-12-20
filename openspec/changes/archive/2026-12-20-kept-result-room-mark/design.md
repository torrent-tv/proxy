# Design: a kept result is true of its stock while the room holds it

## Principle

The read rule of forecast-state ("The forecast's inputs: the read rule") stands: what `predict` reads is a mark, and a leaf of the input that
differs between requests must not end the kept result unless it changes what the forecast computes. The room is read, and it does change what
the forecast computes, but only through one comparison with a quantity the forecast computes itself. The three classes of noise (not read, age,
progress) do not fit it: it is read, it is no age, and it is no progress the forecast extrapolates. It needs its own treatment: the kept result
is true while the comparison gives what it gave.

## Facts the design rests on (proxy `e5d8ee43`)

1. The room is `input.sourceStorageBytes` (`ViewerRequests.js:1373`): `host.sourceStorageBytes(outputKey) ?? null`, which is
   `max(0, capacity - playbackStorageDemand.bytesExcept(outputKey))` when the budget's `capacity` is finite, else null
   (`wire-outputs.js:614-618`); `capacity` is `MachineBudget.capacityOf(segmentsOn)`, the allowance of the last measurement, null when not
   measured (`MachineBudget.js:171`). I did not trace why the number differs between two requests; the field shows it does (53 of 81 pairs).
2. `predict` reads `input.sourceStorageBytes` once (`playback-readiness.js:1076`, `Number(...)`), traced with a recording proxy over the input
   in forecast-state's design and by `grep`: nothing else in `playback-readiness.js`, `request-demand.js` or `ViewerRequests.js` reads it for an
   answer. `Number(null)` is 0 and `Number(undefined)` is NaN: a null room reads as a room of 0.
3. The stock is `cushionBytes` (`playback-readiness.js:1078-1082`): when the wait is finite and the tail has parts, the sum over the parts of the
   bytes already held plus the bytes the part still has to hold by the time the wait ends; otherwise null. The same function computes the wait
   and the stock, from the same input.
4. The comparison (`:1083-1087`): when the wait is finite, the room is a finite number not below 0 and the tail has parts, `cushionBytes >
   storageBytes` returns `cushion-exceeds-storage` with `cushionBytes`, `storageBytes` and `tail`, `ready: false`, `delaySeconds: null`. Such a
   result is not kept (`keepable`: a stated wait is required). Otherwise the answer is the ordinary `minimum-safe-delay` result with
   `cushionBytes` beside it (`:1099`).
5. `ViewerRequests` notes the stock as the viewer's reserve (`:1421-1422`), then keeps a copy of the answer without `cushionBytes`,
   `storageBytes`, `tail` (`:1427`), and `getSessionProgress` deletes the three from the outgoing answer (`:1573-1575`) and turns
   `cushion-exceeds-storage` into the `no-capacity` refusal. The proxy's own `playback readiness` log line prints them (the synced spec: "the
   proxy's own log MAY print them"); in the field run it printed `cushionBytes` of 2.6 to 7.8 GB over 82 lines.
6. The field check: 81 kept results, all `minimum-safe-delay`, stated waits of about 4,800 to 6,700 s, no refusal; the first differing leaf in the
   input's order (`now`, `positionSeconds`, `durationSeconds`, `bufferedAheadSeconds`, `reserveSeconds`, `lookaheadSeconds`,
   `sourceStorageBytes`, `requiredAudio`, `requestDemand`, `sources`, `tracks`, `resources`, `linkReadings`): `sourceStorageBytes` 53,
   `bufferedAheadSeconds` 21, `requestDemand.report.open[]` 6, `requestDemand.report.open[].id` 1.

## The rule

A kept result is a result that was not refused, so at the time it was made the comparison held (the stock fit the room, or there was no stock,
or the room was unknown to the forecast). With the other marks unchanged, the forecast's answer changes with the room only if the comparison
now refuses. So:

1. **What is stored.** `finishForecast` takes, beside `marks` and `predicted`, the stock of the run: `stockBytes = predicted.cushionBytes` when
   it is a finite number, else null. The kept record holds it (`kept.stockBytes`), apart from `predicted`; `servedFrom` spreads `predicted`
   only, so the stored stock is in no answer. The deletion at `ViewerRequests.js:1427` stays as it is.
2. **What is compared.** `keptStillTrue(viewer, output, run, marks, nowMs, room)` takes the request's `input.sourceStorageBytes` and calls
   `stillTrue(kept, marks, nowMs, room)`. The result is untrue by the room when `!stockFitsRoom(kept.stockBytes, room)`.
3. **The one comparison.** `playback-readiness.js` exports `stockFitsRoom(stockBytes, sourceStorageBytes)`: false exactly when `stockBytes` is a finite
   number, `Number(sourceStorageBytes)` is a finite number not below 0, and `stockBytes > Number(sourceStorageBytes)`. `predict` calls it at
   the place of its own `if` (`:1083-1087`), so the forecast and the kept check cannot differ in what "holds" means, the `>` is strict, and
   there is no tolerance and no number.
4. **Order.** `stillTrue` compares the marks first (`changedMark`), then the room, then the stated wait. A kept result that is untrue by a mark
   and by the room is named by the mark; by the room alone, `sourceStorageBytes`; by the wait alone, "its stated wait passed". The cause line
   is `a mark changed: <name>`, `<name>` being `sourceStorageBytes` for the room: a name, no figure.
5. **The room is no longer a mark.** `NOISE_RULES` gets `{ leaf: "sourceStorageBytes", class: "bound", anchor: … }`. The anchor says where it is
   read (`playback-readiness.js:1076-1087`) and that the kept check compares it (`stillTrue`, `stockFitsRoom`). A new class, because the
   guard of the other classes ("changed alone, the answer is deep-equal") would be wrong for it: a room below the stock changes the answer.
   The guard of the class is: changed to any value that leaves `stockFitsRoom` as it was, the answer is deep-equal; changed to a value that
   flips it, the kept check is untrue (the test builds the stock from the scene's own forecast).

### Cases

- **Stock null when kept** (no tail part: the forecast computed none, `:1078-1082`): `stockFitsRoom(null, room)` is true for every room, so
  the result has no room condition and the room is no mark.
- **A room that falls and still holds the stock, or rises**: `stockBytes > room` is false, the result serves. In the field run this is the
  expected case for the 53 pairs, but see "Honest expectation".
- **A room below the stored stock**: untrue; the next request computes; the fresh forecast refuses `cushion-exceeds-storage` when it finds its
  own stock larger than the room, and `getSessionProgress` answers `no-capacity` exactly as without the kept result. The stored stock is the
  stock of the run that made the result, as the stored wait is its wait; the fresh run may find another stock (the field run's stocks moved
  between 2.6 and 7.8 GB), so the check decides when to compute again and the fresh run decides the refusal.
- **A stock that is stale on the other side**: a fresh run might find a larger stock than the stored one, larger than the room, while the stored
  stock still fits; the kept result then serves "not ready, wait D" instead of the refusal until a mark changes or the stated wait passes. This
  is the same staleness the stated wait already has, bounded by it, and the result never authorises playback. No number is added to cover it.
- **The room becomes null** (the budget's measurement lost): the forecast reads null as 0 (fact 2), so a result with a positive stock is untrue
  and the fresh run refuses; this is the forecast's own reading kept by calling the same function, not a decision of this change. (It is a
  pre-existing reading: a start with a positive stock on a machine whose budget has not measured is refused. It is not changed here.)
- **Null to known**: the same function covers it: a result stored with a null room read as 0 can only have been stored with a stock of 0
  (a positive stock would have been refused and not kept), and a stock of 0 fits every room.
- **No figure leaves**: the stored stock lives in the kept record, which `servedFrom` and every outgoing answer ignore; the ended line carries
  the name `sourceStorageBytes` and no number; the `forecast kept` lines have no stock or room figure. The synced requirement "No figure of
  the proxy's room leaves the proxy" bans the keys `storageBytes`, `sourceStorageBytes`, `cushionBytes` and `tail` in an answer or message and
  numbers derived from the room; a log line that names `sourceStorageBytes` as the changed mark is a name, and the proxy's own log may print
  the figures (the owner's rule), so the name breaks nothing. The AC-20 scan (`no-disk-figure.test.js`) reads answers and messages.

## What it costs, and the way back

- A kept result is exact about the room only through the stored stock; between two runs the stock the forecast would find is not recomputed.
- The kept record gains one number and the state one argument; no loop, no timer. The way back: put the room back as a mark (delete the noise
  entry) and drop the argument; the state is memory only.

## Rejected

1. Keeping the raw room as a mark: it ends the result at every movement of a number the forecast reads only in one comparison (the field).
2. A tolerance on the room (a band): a chosen number.
3. Putting the stock in the marks: it changes with every run, and a result is made of one run.
4. Comparing against the room at the run that made the result: the kept result would then ignore a fall of the room below its stock.
5. Not deleting `cushionBytes` from the kept copy: it would be served; the stock stays beside, not inside.

## Honest expectation

The gain is unknown. `bufferedAheadSeconds` (21 endings) and the page's open request set (7) are facts of the viewing and stay marks: the
buffer changes when a fragment is appended, and an open `media`, `control` or `probe` request that comes or goes is demand the forecast reads.
The first differing leaf is named in the input's order and `sourceStorageBytes` precedes `requestDemand`, `sources`, `tracks` and `resources`,
so in the 53 pairs it hid whether those differed too; the 6 and 1 endings by `open[]` are the pairs where the room did not differ. How many of the
53 would have been served is not in the log. After this change the first differing mark is named before the room, so the next cold run shows
what else differed; it needs a swarm that delivers (Laputa did not finish its start). AC-9 measures it.
