# Test plan: order the waiting media reads once

Issue torrent-tv/meta#582. Unit level only: `ContainerOrchestrator` through `inspect` and `forget`, with a stub
container in `cache` that needs no bytes. No torrent.

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/media-read-order.test.js test/no-torrent/media-read-params.test.js test/no-torrent/media-read-results.test.js
```

Exit: `npm test`.

## Scope and risk

- In scope: the queue of `services/media/ContainerOrchestrator.js` (`media-read-order.test.js`); its callers' tests
  `media-read-params.test.js` and `media-read-results.test.js`.
- Out of scope: the statements themselves and `services/encode/EncodeInputs.js`, which the change does not touch. That a
  finished queue is dropped from the map is not seen through the public interface and is left to review.
- High risk: which read is made next; a read that is never answered; a queue that stops.

## AC1: time, `todo`

`n` = 625 and `16n` reads of one file asked for in one turn and awaited, the least of several runs, ratio below 64,
processor time of the test's own thread (`helpers/delivery-growth.js`).

| Test input | On `3c3cce88`, times as long |
| --- | --- |
| asked in the order they are served | 172 |
| asked in the opposite order | 210 |
| unranked | 162 |
| all waiting reads but one withdrawn in the same turn, the last first | 184 |

The withdrawal timed alone, the reads queued before it, measures 25 times on `3c3cce88` and is not a test of its own.

## AC1: comparisons of a read that joins between two takes, `todo`

1943 reads of one file wait, put in order by an earlier take; one more joins and the next is taken. The comparisons of
the join and the take, counted as reads of `rank`, are below 2 per waiting read: a linear merge takes at most that, a
sort of the whole mixed order about `log2(1943) - 1.25 = 9.7`. On `838c5650` it is 9.59.

## AC2: the same reads in the same order

The model in the test sorts the waiting reads when one is taken and others joined since. Sorting at each join instead,
it matched `3c3cce88` in all three generated tests over 5000 sequences each.

| Test | State |
| --- | --- |
| generated asks, ends, withdrawals before and during a read, reads no longer current, `forget`, two files and the chapters queue; priorities unchanged | passes on `3c3cce88` |
| the same with priorities changed in place just before another read of the file joins | passes on `3c3cce88` |
| the same with priorities changed at any time; no ask with an already aborted signal, as the design does not say whether it is a join | `todo` |
| a priority raised after the last read joined is seen at the next take | `todo` |
| a priority changed after a take is not seen until another read joins | passes on `3c3cce88` |
| one read of a file at a time; a higher rank that joins is next; withdrawn and already aborted reads; a read no longer current; a failing read; `forget` | passes on `3c3cce88` |

The generated tests with priorities changed at any time mix joins between takes, withdrawals between them and changes in
place, so the order of an incremental sort is compared there; no test of its own is added for it.

A read withdrawn before the order is sorted again is compared no more (the design drops it before the sort), so the
comparisons stay in proportion to what waits.
