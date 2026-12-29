# Design: the proxy states the largest torrent it takes now

Issue torrent-tv/meta#588, criterion 10. It rests on `body-by-free-memory` (proxy pull request 191, on `main` as
`0edc2417`) and on the change `torrent-room-by-values`, which counts every value of a torrent's text in the
place of its files and must be on `main` first. Other code is `origin/main` `009b8258`.

## What is stated, and why two numbers

`BodyRoom` judges a registration twice (`take`, then `takeValues`): the need of the body, read from
`BODY_POINTS`, and the need of the values its text states, read from `VALUE_POINTS` and compared with the free
memory and with the room of the heap. A value is a string, a key, an integer, a list or a dictionary. The server gets a
torrent's body length and its number of values from the page, whose parser (`public/domain/bencode.js`) calls
`decodeNode` once for each value. So the proxy states its free room in
those two units, and the server compares two numbers with two numbers.

| Considered | Result |
|---|---|
| free bytes, and the server computes the need | the points would be in two repositories and drift apart |
| one number, the longest body | wrong for a real torrent: 713 856 bytes with 64 741 values (10 786 files) needs 466 MiB; with 300 MiB free the longest body is 3 711 321 bytes, so it looks taken and is refused |
| one number, the most values | wrong for the largest real torrent: 925 204 bytes with 2 355 values needs 134 MiB for its body; with 100 MiB free the most values are 17 704, so it looks taken and is refused |
| the server asks each proxy about each torrent | exact, but a round trip to every proxy while the viewer waits; torrent-tv/meta#36 removed that |
| **both numbers** | chosen |

What the pair says exactly: a torrent above either number is refused now. One below both is taken
unless its two needs fit alone and not together, or its text has what the proxy counts and the page does not: long names
copied into many files, keys that are numbers, and the separators inside names and paths, each a value here; the page then goes on to the next proxy after the
`409`. The proxy's own decision stays the only one that counts.

## `BodyRoom.largest()`

`needOf(points, x)` is a line between two points and a line through zero outside them, and it
rises. Its inverse is the same function over the points with their two numbers swapped, so there is
no second formula:

```js
/** The largest size whose need is at most `room`: `needOf` read the other way. */
const sizeWithin = (points, room) => Math.floor(needOf(points.map(([size, need]) => [need, size]), room));

/**
 * The longest body and the most values of a torrent that would be taken now, each asked for alone.
 * A torrent above either is refused. A body of one data-channel message is always taken, and so is
 * what needs no more than it, so neither number is below that.
 *
 * @returns {{ bodyBytes: number, values: number }}
 */
largest() {
  const always = bodyNeed(MAX_DC_MESSAGE_BYTES);
  const room = Math.max(this.#freeBytes() - this.#promised(), always);
  const inHeap = Math.floor((this.#heapBytes() - this.#promisedHeap()) / HEAP_PER_VALUE);
  return {
    bodyBytes: sizeWithin(BODY_POINTS, room),
    values: Math.max(sizeWithin(VALUE_POINTS, always), Math.min(sizeWithin(VALUE_POINTS, room), inHeap))
  };
}
```

`#promised()` and `#promisedHeap()` are the sums that `#judge` makes; both use the same methods. The first of
`VALUE_POINTS` has a need of 0; `room` is never below `always`, so nothing is divided by it.
`largest()` promises nothing and writes no line.

Checked on 2026-12-29 with these functions and points copied into a script, over 2 000 000 random rooms
up to 8 GiB for each table (that of the values again after its points changed): the stated size is always taken, and one more is always refused.

The heap is not the limit in this table (64 GiB in the test):

| Free, MiB | `bodyBytes` | `values` |
|---|---|---|
| 0 to 37 | 262 144 | 8 144 |
| 100 | 695 009 | 17 704 |
| 300 | 3 711 321 | 52 365 |
| 512 | 8 107 791 | 99 668 |
| 1024 | 23 854 674 | 274 057 |
| 3172 | 84 660 218 | 1 445 032 |

With 3172 MiB free and 594 000 bytes of heap left, `values` is 8 144; with 594 000 000 it is 1 000 000.

## In the state

`bin/cli.js`, `describeSelf`: `bodyRoom` is made before it (`body-by-free-memory`, section 5).

```js
const { bodyBytes, values } = bodyRoom.largest();
metrics: { ...machine, takesBodyBytes: bodyBytes, takesValues: values, ...(encode ? ... : {}) }
```

`collectHealthMetrics` is not changed: it reads the machine, and this is the rule of the transport.

**How old it can be.** The state is described at its events (a torrent added or closed, a file kept
whole, an encoder started or ended, a viewer coming or going) and every 5 s (`LOAD_REFRESH_MS`). No
event says that free memory changed, so the 5 s reading that is already there serves. A promise
lasts as long as one request, so it causes no `changed()`.

**How often it is sent.** A state equal to the last is not sent. Free memory moves all the time, so
in practice one state goes out every 5 s. `memFree` has three decimals and does that already on a
machine whose free memory moves by a thousandth: the field log named below reads 4249, 4239,
4249, 4216 MiB in one second. The two numbers are not rounded further: a step would be a chosen number.

**A server that does not know the numbers** keeps only the metrics on its own list
(`KEPT_METRICS`, server `services/proxy-tunnel-server.js:13`) and checks no others, so this can be
released before or after the server's part.

## What is left out: a measured need of one viewing

The plan had a third number, the largest fall of free memory for one viewer since the process
started. It is not stated, because it does not measure what the next viewer needs. Read from
`proxy-history-since-2.108.70.log.gz` (`budget` lines, about 30 s apart; idle is the last reading with
no viewer, against the lowest reading while one watches):

- 31 viewings, one of them with two viewers: the fall for a viewer is between -38 and 1936 MiB. The largest is kept for
  the life of the process, whatever film it came from.
- Memory does not come back when the viewer leaves: on 2026-12-29 idle read 4454 MiB before the
  first film, 3725 after it and 3247 after the second. Part of a later viewing uses memory the process
  already has, so an idle proxy that has served would look worse than one that never did.
- The fall is the machine's, with every other program in it.
- A proxy without a first viewing has no number, so it would be judged more mildly than one that
  measured itself.
- The proxy refuses nothing by it, so the server would hold a second opinion about the proxy's room.

Before the first viewing and after it the two stated numbers mean the same. Free memory for viewing
still counts through `memFree` in the server's score, as today.

## Files

| File | Change | Lines |
|---|---|---|
| `services/transport/body-room.js` | `#promised()`, `sizeWithin`, `largest()` | 20 |
| `bin/cli.js` | the two metrics in `describeSelf`, with one comment line | 4 |
| `README.md` | "HealthCollector": the table names the two numbers and says that the server chooses (today: the browser scores); the sequence diagram: `proxy-state` states them, and the page asks `POST /api/proxy-clients/choose`, not `GET /api/proxy-clients/health` | 12 |
| `docs/layout.md` | the `body-room.js` entry: also states the largest torrent it takes | 2 |
| `.changeset/` | patch: "The proxy tells the server how large a torrent it can take, so that a viewer is sent to a proxy with the memory for it." | 5 |

## Tests

`node:test`, `test/no-torrent/`. No body is made, no server and no torrent is started. The free
memory is a function of the test (`roomWith(free)` of `body-room.test.js`).

`body-room.test.js`, added:
1. The numbers: with the free memory of each row of the table above, `largest()` equals the row. With 0 free it is
   262 144 and 8 144. The two rows of the heap.
2. It agrees with the decision. For each measured point, for half-way between neighbours, for half the
   first and twice the last: with that need free, `take(bodyBytes)` is taken (give it back) and
   `take(bodyBytes + 1)` refused; `takeValues` with that many values, no key that is a number and no name bytes is taken and with one value more refused; the same where the heap is the limit.
3. A promise counts: with 1024 MiB free and a body of 1 MiB promised, `largest()` equals that of a
   room with `1024 MiB - bodyNeed(1 MiB)` free; after the promise is given back it equals that of 1024 MiB.
4. It leaves nothing behind: no log line, and a body that fits exactly is still taken after ten calls.

`body-room-wiring.test.js`, added (source read as text, as its other checks):
5. `bin/cli.js` calls `bodyRoom.largest()` inside `describeSelf` and puts the results under
   `takesBodyBytes` and `takesValues` in `metrics`.

`no-disk-figure.test.js`: the comment of its `proxy-state` check says that the metrics are rebuilt from
two sources; add `largest()` of a room with a fixed free memory as the third.

Mutations worth a check: the `Math.max` dropped (test 1), the promises ignored (3), the heap ignored (1), `Math.ceil` for
`Math.floor` (2), the two tables exchanged (1).
