# Design: the memory of a torrent is foreseen from all it states

Issue torrent-tv/meta#588, criterion 8. Code is read at `0edc2417`. It follows the change
`body-promised-when-whole` and does not depend on it. How a number was measured is in the archived change
`body-by-free-memory`, "Measurements": Node 24.23.0 on this Mac, 2026-12-29, the median growth of the highest
resident memory of the main thread and of the torrent thread, added, after five small torrents.

## The count

A value is a string, an integer, a list or a dictionary; a key is a string and counts. A file of
the usual form is six values: a dictionary, two keys, a length, a list, a name.

`utils/listed-files.js` becomes `utils/bencoded-values.js`, `readStated(bytes)`: one pass that returns
`{ values, numberKeys, nameBytes }` ("What is not in proportion to the values"). It keeps, for each open container, one
bit: a dictionary or a list (a buffer of an eighth of the text's length, taken once), and whether a key comes next.

1. `e` with a container open: the depth falls. Otherwise one value begins.
2. `d`, `l`: the depth rises. `i`: go on after the next `e`. A digit: step over the string by its
   stated length, so its bytes are never read as a token. Anything else throws.
3. It ends when the depth is 0 again, as the parser does.

It throws on what the count of today throws on: a value in the place of a key and a key without its value too, which the
parser refuses as well. The key `__proto__` is refused wherever it stands: with it the
parser changes the prototype of the dictionary it builds. BEP 3 has no such key, and none of the 574 real files has it.

**Parts of a path in one string.** A path is a list of names, one string each. A `/` or `\` inside such a string, or inside the
name of the torrent, divides it once more where the path is joined and read, and that part takes what a string of its own
would. So each is a value too: the separators in the strings under a key `path` or `path.utf-8`, and those of the name with the
most of them, once for every such key and at least once. None of the 574 real files has one. What stands deeper under such a key
(a list or a dictionary among the names) need not be looked at: the parser refuses it when it joins the path (`path.join` takes
strings only).

Prototype over the 574 real files, read as data: the count equals the values of the parsed
torrent in all 574. Median of 15 runs: 0.010 ms for the largest file, 0.27 ms for 64 741 values.

## The need

`VALUE_POINTS` takes the place of `FILE_POINTS`; a value is the memory together less `bodyNeed` of the body:

| Values | Torrent | Runs | Together, bytes | Less the body |
|---|---|---|---|---|
| 2 355 | the largest real one, 333 files | 11 | the first of `BODY_POINTS` | 0 |
| 34 141 | real, 5 686 files | 11 | 275 775 340 | 217 140 958 |
| 64 741 | real, 10 786 files | 11 | 488 437 536 | 380 736 485 |
| 105 011 | built, 1000 files with 100 parts of a path each | 11 | 625 351 348 | 560 755 702 |
| 180 011 | built, 30 000 files | 11 | 956 314 276 | 746 016 857 |
| 600 013 | built, one list of empty strings | 11 | 2 402 123 196 | 2 209 600 012 |
| 2 000 013 | the same | 5 | 4 457 411 496 | 4 059 352 421 |

The first is not an estimate: that torrent is the first point of the body, so what its 2 355 values need
is in `bodyNeed` already. `needOf` is read as today. From 105 011 on a point is one of
the dearest forms measured at about that size.

Other forms, 1 to 3 runs each, against the two needs added:

| Torrent | Values | Measured, MB | Foreseen, MB |
|---|---|---|---|
| 1000, 2000 and 3500 files | 6 011, 12 011, 21 011 | 102, 138, 185 | 38, 88, 163 |
| strings | 10 013, 64 013, 200 013, 400 013, 1 200 013 | 95, 441, 860, 1476, 2651 | 56, 403, 896, 1663, 3291 |
| one path of 100 000 parts | 100 016 | 615 | 599 |
| parts of paths | 67 211, 210 011, 610 011 | 433, 882, 2290 | 433, 980, 2473 |
| keys | 34 013, 64 013, 600 013 | 217, 400, 1664 | 254, 448, 2560 |
| strings of one byte | 600 013 | 2482 | 2457 |
| 100 000 files | 600 011 | 1629 | 2643 |

A torrent in a small body is foreseen too low by up to 64 MB. The smallest torrent measured already
grows the two threads by 79 MB, which a running proxy has (`body-by-free-memory`, "What was
considered"); with that in the place of a smaller need of the body, only strings of one byte stay above the foreseen, by
1 %.

**The 574 real torrents.** Read as data, the need of each by both rules: none is higher now. By
`takeFiles` 26 are judged, by `takeValues` 3; the others need no more than a body that is always taken. All 334 without
a list of files have at most 107 values, need 0 and are never judged. The torrent of 10 786 files needs 466 MiB
as before.

## What is not in proportion to the values

Read in `parse-torrent` 11.0.24 and `bencode` 4.0.1, the versions pinned here, two things grow faster than the values:

1. **Names.** `parse-torrent` writes the torrent's name into the path of every file. `nameBytes` is the number of keys `path`
   and `path.utf-8`, anywhere, times the length in bytes of the longest string under a key `name` or `name.utf-8`, anywhere.
   One letter outside Latin-1 makes every letter of the path two bytes long, so a copy takes up to twice that.
2. **Keys that are numbers.** V8 keeps a property whose name is an array index in an array as long as the index: at most
   3 880 slots of 8 bytes for two keys, 15 520 bytes a key. `numberKeys` counts the keys that match
   `^(0|[1-9][0-9]{0,9})$` as `bencode` reads them: the text of the key, or its hexadecimal digits when that text has a
   replacement character, so the one byte `0x80` is the key `80`.

Measured in the same way as the values, median of 5 runs less the same text with a short name or with keys that are words, as a
factor of `2 x nameBytes` and of `15520 x numberKeys`:

| Text | Main thread | Torrent thread | Together | Heap, main |
|---|---|---|---|---|
| 400 files, 50, 100, 200, 400 MB of names | 2.71, 3.89, 2.55, 2.45 | 2.42, 3.16, 2.14, 2.59 | 5.13, 7.05, 4.69, 5.04 | 1.00 to 1.01 |
| 5000 files, the same | 4.71, 4.18, 2.80, 2.15 | 3.31, 3.49, 3.00, 2.63 | 8.02, 7.67, 5.80, 4.79 | 1.00 to 1.08 |
| 5000, 20 000, 40 000 number keys, outside `info` | 3.23, 2.49, 1.61 | 3.27, 2.48, 1.72 | 6.50, 4.97, 3.34 | 1.18, 1.12, 1.06 |
| the same inside `info` | 3.29, 2.49, 1.41 | 3.42, 2.43, 1.32 | 6.70, 4.92, 2.72 | 1.15, 1.05, 1.06 |

The highest of each is used: `MEMORY_PER_NAME_BYTE = 16.04` (2 x 8.02), `HEAP_PER_NAME_BYTE = 2.16`,
`MEMORY_PER_NUMBER_KEY = 103_984` (15 520 x 6.70), `HEAP_PER_NUMBER_KEY = 18_314` (15 520 x 1.18, rounded up).
The torrent whose 2 355 values are in the need of a body has 3 330 `nameBytes`, which are in it too: `MEASURED_NAME_BYTES = 3_330` is
taken off first.

The 574 real torrents: none has a number key; the most `nameBytes` are 187 638, 3 MB. Five are judged, two of them for
less than 1 MiB.

## The heap

The points are resident memory. The objects of a thread also have to fit in its heap, whose limit does not
grow with the free memory, so on a machine with much free memory both have to be compared. The limit is
2240 MiB on the Home Assistant host (`memory-report.js:55`), for each thread.

The live part is much smaller than the resident growth. Measured as the lowest `--max-old-space-size` that
passes, found by halving, less that of the smallest torrent (18 MiB main thread, 11 torrent thread):

| Torrent | Values | Lowest limit, MiB: main, torrent thread | Bytes for a value, main |
|---|---|---|---|
| parts of paths | 105 011 | 75, 63 | 569 |
| parts of paths | 610 011 | 363, 363 | 593 |
| strings | 600 013 | 344, 344 | 570 |
| strings | 2 000 013 | 1100, 1100 | 567 |
| keys | 600 013 | 269, 269 | 439 |
| 30 000 files | 180 011 | 59, 53 | 239 |

So `HEAP_PER_VALUE = 594`, the highest, (363 - 18) MiB over 610 011, rounded up. From about 3 350 values on, a value needs at least 2 030 bytes of
free memory and 594 of heap: the heap decides only when its room is below 0.29 of the free memory. With
2240 MiB that is above 7.5 GiB free. The real torrent with the most values needs 37 MiB of heap.

Only the main thread's room is read. The torrent thread has the same limit and needs no more for a parse.
A body is not compared: one of 33 554 344 bytes passes with a limit of 200 MiB, 6 bytes for a byte, against 39 of
free memory.

## `BodyRoom.takeValues(values, sourceBytes)`

In the place of `takeFiles`. `values` is the object `readStated` returns. The need is `valuesNeed(values.values)`, the heap
`values.values * HEAP_PER_VALUE`, and to both is added what names and number keys take. "The need" and "the heap" below
are these sums, each rounded up:

1. `bodyNeed(sourceBytes)` and the need are together at most `bodyNeed(MAX_DC_MESSAGE_BYTES)`, or the need is 0: taken without a
   reading. The second takes the place of "lists no files".
2. Taken when the need is at most `free - promised` and the heap at most `heap - promisedHeap`. A promise holds
   both numbers; that of a body has 0 of the heap.
3. The line:

```
[body] values of a torrent of 697 KiB: 64741 stated, needs 364 MiB; 300 MiB free, 0 MiB promised to 0 other(s); 37 of 2100 MiB of heap: refused
```

   `64741 stated` is followed by `, 24000 of them keys that are numbers` and by `, names copied to 390 MiB` (`nameBytes`, rounded
   up), each only when it adds to the need.
   The heap is what is free of it less `promisedHeap`. The line of a body does not change.

The constructor gets a third port, `heapBytes`; `bin/cli.js` hands it `freeHeapBytes`, new in
`services/storage/machine-memory.js`: `heap_size_limit - used_heap_size` of `v8.getHeapStatistics()`.

`deriveSourceKey`: `admitFiles(files)` becomes `admitValues(stated)`, given the object; `source-registry.js` follows. The error text:
"No memory for what this torrent states."

## Considered

- Files and values both: two counts and two tables for one fact.
- A weight for each kind of value: closer for keys and containers, but five measured tables; the real
  torrents gain nothing.
- The need compared with the heap limit as it is: sound, and more than three times stricter than what is live.
- A parse in a thread of its own with `resourceLimits`: 320 to 586 ms more for a registration; the torrent thread parses
  again and is not covered; and with a limit of 64 MiB one text ended the whole process, not the thread (measured).
- A longest name: it would refuse a torrent made by careless software that the memory allows.

## What the page can count

Its own parser (server `public/domain/bencode.js`) calls `decodeNode` once for each value, keys included. The
number of calls is this count, less the separators inside the name and the paths ("Parts of a path in one string"), which it
does not see. For a torrent that has some, the page states too few, and the proxy still judges it whole. The change `report-free-memory` states the most values taken, in the
place of the most files.

## Files

| File | Change | Lines |
|---|---|---|
| `utils/listed-files.js` to `utils/bencoded-values.js` | the pass | 90, from 104 |
| `services/transport/body-room.js` | points, `valuesNeed`, `takeValues`, the heap, names and number keys | 65 |
| `services/storage/machine-memory.js` | `freeHeapBytes` | 12 |
| `utils/torrent-source-key.js`, `store/source-registry.js`, `bin/cli.js` | the names, the port | 15 |
| `README.md:99`, `docs/layout.md`, `docs/logs.md`, `docs/browser-proxy-contract.md:13` | what a torrent states, in the place of the files it lists; the heap | 15 |
| `openspec/specs/request-body-room/spec.md`, "Purpose" | the same words | 1 |
| `.changeset/` | patch: "The proxy judges the memory of a torrent file by everything in it, not only by its number of files." | 5 |

## Tests

`node:test`, `test/no-torrent/`. Every torrent is built bytes, read as data; none starts one, and no
test builds a large one: a count is stated to `BodyRoom`.

`listed-files.test.js` becomes `bencoded-values.test.js`:
1. The count equals the values of the parsed text (a walk over the `bencode` result, keys included) for: a film, two files,
   a list of strings under another key, a path of many parts, integers, nested and empty lists and
   dictionaries, a `file tree`. Names and hashes that hold the bytes of tokens count once. Bytes after the end
   do not count. A key stated twice: both values count.
2. Throws for: empty, cut, a length with a sign, without digits or past the end, a missing end, no
   bencode. A million nested lists end in an answer, not in a full stack.
3. A key `__proto__` is refused at the top, in `info`, in a file and in a list; the same bytes as a value, and a longer key that begins
   with them, are not. A key without its value and a value in the place of a key throw.
4. The registry asks with the number of values and the length; the checks of refusal, of giving back, of a
   magnet and of the route stay, with the new names. The check of 10 786 files with 465 and 466 MiB stays as it is.

`body-room.test.js`:
5. Each point gives its value. 2 355 values: 0, taken with nothing free, no reading, no line; 8 144 in a body of 0
   bytes: the same; 8 145: judged.
6. 64 741 values: taken with 364 MiB free, refused with 363.
7. The heap: with 64 GiB free, 1 000 000 values are taken with 594 000 000 bytes of heap and refused with one less; a
   promise of values counts there, that of a body does not; given back once.
8. The line of values, taken and refused.
10. `nameBytes` equals files x the longest name for: `name`, `name.utf-8` and both, `path`, `path.utf-8`, a name after `files`, a
    film (0). A string `name` or `path` that is a value, not a key, does not count.
11. `numberKeys`: `0`, `1023`, `4294967295` count; `01`, `-1`, `1.5`, eleven digits, a number as a value or in a path do
    not; the byte `0x80` and the bytes `0x10 0x80` count. Each case is compared with the keys of the parsed text.
12. The need and the heap: for names and for number keys, each taken with exactly enough of both and refused with one byte less of
    either; the first 3 330 `nameBytes` add nothing; the promise holds both sums; the parts of the line, each absent when it adds nothing.
13. A torrent of 400 files whose name has 100 000 letters is refused by the real rule with 256 MiB free, as is one of 2 000
    dictionaries `d4:1023i1e4:2570i1ee`; both are small texts. (Only the pass reads them: nothing is parsed.)
14. Separators: in a part of a path, in both forms of the key, as a path that is one string, in the name with and without files, in
    two names of which the second has more: each is one more value, for the name as often as there are paths. In a string that is
    neither (an address, the piece hashes, a comment, a name under another key) and after the path has ended none is.

`body-room-wiring.test.js`:
9. `bin/cli.js` hands `freeHeapBytes`; `freeHeapBytes()` is above 0 and below `heap_size_limit`.

Mutations worth a check: the hexadecimal key not read (11), a key taken for a value after a nested container (10, 11), keys not counted (1), the heap not compared or compared with a body's promise (7), the
first point dropped (5).
