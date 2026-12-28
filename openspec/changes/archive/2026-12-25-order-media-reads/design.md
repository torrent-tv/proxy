# Design: order the waiting media reads once

Issue torrent-tv/meta#582. Node 24.23.0, Apple M5 Pro, 2026-12-25, one run.

## Today

`ContainerOrchestrator.#queueRead` pushes a read to `queue.pending` and sorts
the whole list with `compareReadPriority`. `#drainReadQueue` takes the first
with `shift()`. A withdrawn read is found with `indexOf` and cut out with
`splice`.

The segments of a film follow from its declared duration, and each may wait for
one read. `MediaReadRequests` records 1943 such requests of one film.

`n` reads of one file asked for at once, every one ranked, in ms:

| Asked for in | n | until all are queued | until all are answered |
|---|---|---|---|
| the order they are served | 1250 | 7 | 9 |
| the order they are served | 20,000 | 1885 | 2059 |
| the opposite order | 20,000 | 2001 | 2154 |

Withdrawing 19,999 of 20,000 queued reads, the last first, takes another 80 ms
(2 to 3 ms for 1249 of 1250).

## Decision

1. `pending` is a `Set` of the entries. A read joins with `add`; a withdrawn one
   leaves with `delete`.
2. The queue keeps `order`, the entries from the last to be served to the first,
   and whether it is `sorted`. A read that joins is put at its end and ends
   `sorted`. The next read is taken from the end with `pop()`; an entry that is
   no longer in `pending` is passed over. When `order` is not sorted, the next
   take first drops the entries that are no longer in `pending` and sorts it
   once by `compareReadPriority`.
3. `compareReadPriority` stays as it is. `sequence` makes it a total order, so
   the way the list was built does not change the result.

When a withdrawal or a take leaves more withdrawn entries in `order` than
`pending` holds, they are dropped from `order`, the others keeping their places.
Without this at a withdrawal, a read asked for and withdrawn again and again
during one long read stays in `order` with its parameters until that read ends,
so the queue grows with what was ever asked and not with what waits. Without it
at a take, withdrawn reads that were no more than the waiting ones stay while
those are taken and come to outnumber them. A drop costs one pass over fewer
than twice as many entries as it removes: constant on average for each
withdrawal or take.

A read whose signal has already ended joins and is withdrawn at once, as today,
so the order is made again after it too.

Reads asked for in one turn are sorted once. A read that joins between two takes
costs one sort of what waits, before the next read of the file. That sort finds
the earlier order in place and the new reads after it, which the sort of V8
(TimSort) merges in proportion to `n` comparisons. Sorting `pending` anew, the
first form of this change, takes `n log n`: in review a join between every two
takes of a mixed order cost 0.319 ms per take against 0.039 today with 1943
waiting, and 2.149 against 0.148 with 10,000.

## What stays the same

The order of the reads, one difference apart. `EncodeInputs` changes the
`readPriority` of a waiting read in place. Today the list is sorted when a read
joins and not when one is taken, so a priority changed after the last join is
not seen until another joins. Now it is seen when the order is sorted, at the
next take after a join: the same or a more recent priority. A change made after
that take, with no join after it, is not seen, as today.

One read of a file at a time; a withdrawn read and one that is no longer current
answer `request-obsolete`; `forget` answers every waiting read so; the queue of
a file is dropped once nothing waits and nothing runs.

## Rejected

1. A heap: the priorities of waiting entries change in place, which breaks its
   order without a sign.
2. Inserting by binary search: the same in-place change breaks the sorted list
   it searches.
3. One search for the best entry per take: right for changed priorities, and
   `n` times `n` comparisons for `n` waiting reads.

## The time test

`helpers/packet-growth.js` and `helpers/delivery-growth.js` show the form: `n`
and `16n`, processor time of `thread-time.js`, a ratio below 64. The worst shapes
are the two orders of the table and the withdrawal of all but one.
